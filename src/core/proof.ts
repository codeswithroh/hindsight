// Builds Hindsight proofs from history archive files. Pure: no network.
// Everything is cut out of the archive as exact byte spans with the same
// generated XDR reader the contract uses. Nothing here is trusted by the
// contract; a wrong byte only makes it refuse.

import { StrKey } from "@stellar/stellar-sdk";
import type { TrustSetJson } from "./networks.ts";
import * as x from "./skip.ts";
import { R, XdrError } from "./xdr.ts";

export const CHECKPOINT = 64;

/** Largest chunk of a transaction set sent in one Soroban transaction. */
export const CHUNK = 100_000;

/** The checkpoint whose archive files hold ledger `seq`. */
export function checkpointOf(seq: number): number {
  return Math.floor(seq / CHECKPOINT) * CHECKPOINT + CHECKPOINT - 1;
}

/** Archive path of a checkpoint file, e.g. `scp/00/4d/19/scp-004d19ff.xdr.gz`. */
export function archivePath(category: string, checkpoint: number): string {
  const h = checkpoint.toString(16).padStart(8, "0");
  return `${category}/${h.slice(0, 2)}/${h.slice(2, 4)}/${h.slice(4, 6)}/${category}-${h}.xdr.gz`;
}

/** Splits decompressed archive bytes into RFC 5531 records. */
export function records(raw: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = [];
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  let p = 0;
  while (p < raw.length) {
    const len = view.getUint32(p) & 0x7fffffff;
    out.push(raw.subarray(p + 4, p + 4 + len));
    p += 4 + len;
  }
  return out;
}

function whole(b: Uint8Array, f: (r: R) => void): R {
  const r = new R(b);
  f(r);
  if (!r.done) throw new XdrError("trailing bytes");
  return new R(b);
}

/** Reads a `LedgerHeader`'s sequence number. */
export function headerSeq(header: Uint8Array): number {
  const r = new R(header);
  r.skip(4 + 32);
  x.x_StellarValue(r);
  r.skip(32 + 32);
  return r.u32();
}

/** Every header in a `ledger` archive file: sequence → `LedgerHeader` XDR. */
export function allHeaders(ledgerFile: Uint8Array): Map<number, Uint8Array> {
  const out = new Map<number, Uint8Array>();
  for (const rec of records(ledgerFile)) {
    const r = whole(rec, x.x_LedgerHeaderHistoryEntry);
    r.skip(32);
    const header = r.span(x.x_LedgerHeader);
    out.set(headerSeq(header), header);
  }
  return out;
}

export function findHeader(ledgerFile: Uint8Array, seq: number): { header: Uint8Array } {
  const header = allHeaders(ledgerFile).get(seq);
  if (!header) throw new Error(`ledger ${seq} is not in this checkpoint's headers`);
  return { header };
}

export interface Vote {
  statement: Uint8Array;
  signature: Uint8Array;
  node: string;
  org: string;
  value: Uint8Array;
}

const SCP_ST_EXTERNALIZE = 2;

/** Every EXTERNALIZE statement for `slot` in an `scp` archive file. */
export function externalizes(scpFile: Uint8Array, slot: number): Omit<Vote, "org">[] {
  const out: Omit<Vote, "org">[] = [];
  for (const rec of records(scpFile)) {
    const r = whole(rec, x.x_SCPHistoryEntry);
    if (r.u32() !== 0) throw new XdrError("SCPHistoryEntry version");
    for (let i = 0, n = r.count(0xffffffff); i < n; i++) x.x_SCPQuorumSet(r);
    if (r.u32() !== slot) continue;
    for (let i = 0, n = r.count(0xffffffff); i < n; i++) {
      const statement = r.span(x.x_SCPStatement);
      const signature = r.var(64);
      const s = new R(statement);
      if (s.u32() !== 0) continue;
      const key = s.take(32);
      if (s.u64() !== BigInt(slot) || s.u32() !== SCP_ST_EXTERNALIZE) continue;
      s.skip(4); // commit.counter
      const value = s.var(0xffffffff);
      out.push({ statement, signature, node: StrKey.encodeEd25519PublicKey(Buffer.from(key)), value });
    }
  }
  return out;
}

/** An archive holds too few votes for a slot to certify its ledger directly. */
export class TooFewVotes extends Error {}

const hexOf = (b: Uint8Array) => Buffer.from(b).toString("hex");

/**
 * The fewest trusted EXTERNALIZE votes for `slot` that satisfy the trust set:
 * each chosen organization's threshold of validators, for the set's
 * threshold of organizations, all for the same value.
 */
export function chooseVotes(scpFile: Uint8Array, slot: number, trust: TrustSetJson): Vote[] {
  const byNode = new Map<string, Vote>();
  for (const v of externalizes(scpFile, slot)) {
    const org = trust.orgs.find((o) => o.validators.includes(v.node));
    if (org && !byNode.has(v.node)) byNode.set(v.node, { ...v, org: org.name });
  }
  const counts = new Map<string, number>();
  for (const v of byNode.values()) counts.set(hexOf(v.value), (counts.get(hexOf(v.value)) ?? 0) + 1);
  const value = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];

  const chosen: Vote[] = [];
  let orgs = 0;
  for (const org of trust.orgs) {
    if (orgs === trust.threshold) break;
    const mine = org.validators.map((n) => byNode.get(n)).filter((v): v is Vote => !!v && hexOf(v.value) === value);
    if (mine.length >= org.threshold) {
      chosen.push(...mine.slice(0, org.threshold));
      orgs++;
    }
  }
  if (orgs < trust.threshold) {
    throw new TooFewVotes(`slot ${slot}: only ${orgs} of the ${trust.threshold} organizations needed have archived votes`);
  }
  return chosen;
}

/** True when a vote's value is a CAP-83 empty-tx-set value, which names the previous ledger itself. */
export function isEmptyValue(vote: Vote): boolean {
  const r = new R(vote.value);
  r.skip(32 + 8);
  for (let i = 0, n = r.count(6); i < n; i++) r.var(128);
  const v = r.u32();
  return v === 2 || v === 4;
}

/** Ledger `seq`'s `GeneralizedTransactionSet` XDR from a `transactions` archive file. */
export function findTxSet(txFile: Uint8Array, seq: number): Uint8Array {
  for (const rec of records(txFile)) {
    const r = whole(rec, x.x_TransactionHistoryEntry);
    if (r.u32() !== seq) continue;
    x.x_TransactionSet(r);
    if (r.u32() !== 1) throw new Error(`ledger ${seq} has a legacy transaction set`);
    return r.span(x.x_GeneralizedTransactionSet);
  }
  throw new Error(`ledger ${seq} is not in this checkpoint's transaction sets`);
}

/** Ledger `seq`'s `TransactionResultSet` XDR from a `results` archive file. */
export function findResults(resultsFile: Uint8Array, seq: number): Uint8Array {
  for (const rec of records(resultsFile)) {
    const r = whole(rec, x.x_TransactionHistoryResultEntry);
    if (r.u32() !== seq) continue;
    return r.span(x.x_TransactionResultSet);
  }
  // A ledger with no transactions has no entry; its result set is empty.
  return new Uint8Array(4);
}

/**
 * The `InvokeHostFunctionSuccessPreImage` (return value, then the contract
 * events) of operation 0 of a Soroban transaction, from its
 * `TransactionMeta` v3 or v4.
 */
export function invocationPreimage(meta: Uint8Array): Uint8Array {
  const r = whole(meta, x.x_TransactionMeta);
  const v = r.u32();
  let ret: Uint8Array | undefined;
  const events: Uint8Array[] = [];
  if (v === 4) {
    r.skip(4); // ext
    x.x_LedgerEntryChanges(r);
    for (let i = 0, n = r.count(0xffffffff); i < n; i++) {
      r.skip(4);
      x.x_LedgerEntryChanges(r);
      for (let j = 0, m = r.count(0xffffffff); j < m; j++) {
        const e = r.span(x.x_ContractEvent);
        if (i === 0) events.push(e);
      }
    }
    x.x_LedgerEntryChanges(r);
    if (!r.bool()) throw new Error("not a Soroban transaction");
    x.x_SorobanTransactionMetaExt(r);
    ret = r.bool() ? r.span(x.x_SCVal) : new Uint8Array([0, 0, 0, 1]); // SCV_VOID
  } else if (v === 3) {
    r.skip(4);
    x.x_LedgerEntryChanges(r);
    for (let i = 0, n = r.count(0xffffffff); i < n; i++) x.x_OperationMeta(r);
    x.x_LedgerEntryChanges(r);
    if (!r.bool()) throw new Error("not a Soroban transaction");
    x.x_SorobanTransactionMetaExt(r);
    for (let j = 0, m = r.count(0xffffffff); j < m; j++) events.push(r.span(x.x_ContractEvent));
    ret = r.span(x.x_SCVal);
  } else {
    throw new Error(`transaction meta v${v} has no Soroban result`);
  }
  const count = new Uint8Array(4);
  new DataView(count.buffer).setUint32(0, events.length);
  return Buffer.concat([ret, count, ...events]);
}

/** Headers in one zero-knowledge batch (`BATCH` in contracts/hindsight/src/zk.rs). */
export const BATCH = 8;
/** The only header size the circuit takes: current headers, with the v1 extension. */
export const BATCH_HEADER_LEN = 436;

/**
 * The `BATCH` headers ending at ledger `end`, oldest first, from the headers of
 * one or two checkpoints. Throws if one is missing or has another size.
 */
export function batchHeaders(headers: Map<number, Uint8Array>, end: number): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (let seq = end - BATCH + 1; seq <= end; seq++) {
    const h = headers.get(seq);
    if (!h) throw new Error(`ledger ${seq} is not in the headers given`);
    if (h.length !== BATCH_HEADER_LEN) throw new Error(`ledger ${seq}'s header is ${h.length} bytes, not ${BATCH_HEADER_LEN}`);
    out.push(h);
  }
  return out;
}
