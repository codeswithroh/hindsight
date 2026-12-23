// The whole flow for one transaction: find it, certify its ledger if the
// registry does not know it yet, and have the registry prove it.

import type { Keypair } from "@stellar/stellar-sdk";
import { archivedLedger, archiveFile, findTx, NotYetArchived, read, registryId, send, type FoundTx } from "./chain.ts";
import { NETWORKS, type NetworkName } from "./networks.ts";
import {
  checkpointOf,
  chooseVotes,
  CHUNK,
  findHeader,
  findResults,
  findTxSet,
  invocationPreimage,
  isEmptyValue,
  TooFewVotes,
  type Vote,
} from "./proof.ts";

/** Where a step falls in the chain of proof, for display. */
export type Phase = "find" | "wait" | "votes" | "set" | "stage" | "certified" | "proof" | "proved" | "settled";

/** One line of progress. `tx` links a testnet transaction. */
export type Step = { at: string; text: string; tx?: string; phase?: Phase; data?: Record<string, unknown>; wait?: boolean };

export interface Certification {
  ledger: number;
  hash: string;
  votes: { node: string; org: string }[];
  txSetBytes: number;
  chunks: number;
  transactions: string[];
  alreadyCertified: boolean;
}

export interface ProvenTx {
  ledger: number;
  close_time: bigint;
  hash: Buffer;
  success: boolean;
  fee_charged: bigint;
  source: Buffer;
  memo: { tag: string; values?: unknown[] };
  operations: number;
  payments: {
    op: number;
    from: Buffer;
    to: Buffer;
    to_muxed_id?: bigint;
    code: Buffer;
    issuer?: Buffer;
    amount: bigint;
  }[];
}

export interface Proved {
  network: NetworkName;
  registry: string;
  found: FoundTx;
  certification: Certification;
  proof: { header: Buffer; results: Buffer; envelope: Buffer };
  proven: ProvenTx;
  proveTx?: string;
}

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const log = (onStep: (s: Step) => void, text: string, tx?: string, phase?: Phase, data?: Record<string, unknown>) =>
  onStep({ at: new Date().toISOString(), text, tx, phase, data });

/** Fails with a wait message when the archive has not published what a ledger's proof needs. */
export async function ensureArchived(net: NetworkName, ledger: number): Promise<void> {
  const needed = checkpointOf(ledger + 1);
  const have = await archivedLedger(NETWORKS[net]);
  if (have < needed) {
    const ledgers = needed - have;
    throw new NotYetArchived(
      `ledger ${ledger} is proven from checkpoint ${needed}; the ${net} archive is at ${have}. ` +
        `About ${Math.ceil((ledgers * 5) / 60)} more minute(s).`,
    );
  }
}

/** Certifies ledger `seq` on the registry for `net`, unless it already is. */
export async function certifyLedger(net: NetworkName, seq: number, signer: Keypair, onStep: (s: Step) => void = () => {}): Promise<Certification> {
  const n = NETWORKS[net];
  const known = await read<Buffer | undefined>(net, "header_hash", { seq });
  if (known) {
    log(onStep, `Ledger ${seq} is already certified on the ${net} registry.`, undefined, "certified", { ledger: seq, earlier: true });
    return { ledger: seq, hash: hex(known), votes: [], txSetBytes: 0, chunks: 0, transactions: [], alreadyCertified: true };
  }
  await ensureArchived(net, seq);
  const { header } = findHeader(await archiveFile(n, "ledger", checkpointOf(seq)), seq);
  let votes: Vote[];
  try {
    votes = chooseVotes(await archiveFile(n, "scp", checkpointOf(seq + 1)), seq + 1, n.trust);
  } catch (e) {
    if (!(e instanceof TooFewVotes)) throw e;
    return certifyFromLater(net, seq, signer, onStep, e);
  }
  const orgs = [...new Set(votes.map((v) => v.org))];
  log(onStep, `Found ${votes.length} signed EXTERNALIZE votes for ledger ${seq + 1} from ${orgs.length} organization${orgs.length === 1 ? "" : "s"}: ${orgs.join(", ")}.`, undefined, "votes", { orgs, votes: votes.length, slot: seq + 1 });

  const transactions: string[] = [];
  let nextTxSet: { tag: string; values?: unknown[] };
  let setBytes = 0;
  let chunks = 0;
  if (isEmptyValue(votes[0]!)) {
    log(onStep, `Ledger ${seq + 1} was an empty-tx-set ledger (CAP-83); its value names ledger ${seq} directly.`, undefined, "set", { empty: true });
    nextTxSet = { tag: "None" };
  } else {
    const set = findTxSet(await archiveFile(n, "transactions", checkpointOf(seq + 1)), seq + 1);
    setBytes = set.length;
    if (set.length <= 120_000) {
      log(onStep, `Ledger ${seq + 1}'s transaction set is ${set.length.toLocaleString()} bytes; it fits in one transaction.`, undefined, "set", { bytes: set.length, chunks: 0 });
      nextTxSet = { tag: "Inline", values: [Buffer.from(set)] };
    } else {
      chunks = Math.ceil(set.length / CHUNK);
      log(onStep, `Ledger ${seq + 1}'s transaction set is ${set.length.toLocaleString()} bytes; staging it in ${chunks} chunks.`, undefined, "set", { bytes: set.length, chunks });
      for (let i = 0; i < chunks; i++) {
        const chunk = Buffer.from(set.subarray(i * CHUNK, (i + 1) * CHUNK));
        const sent = await send<bigint>(net, "stage", signer, { owner: signer.publicKey(), chunk, first: i === 0 });
        transactions.push(sent.hash);
        log(onStep, `Staged chunk ${i + 1} of ${chunks}; the registry has hashed ${sent.result.toLocaleString()} bytes so far.`, sent.hash, "stage", { chunk: i + 1, chunks, hashed: Number(sent.result) });
      }
      nextTxSet = { tag: "Staged", values: [signer.publicKey()] };
    }
  }

  const sent = await send<{ ledger: number; hash: Buffer }>(net, "certify", signer, {
    header: Buffer.from(header),
    votes: votes.map((v) => ({ statement: Buffer.from(v.statement), signature: Buffer.from(v.signature) })),
    next_tx_set: nextTxSet,
  });
  transactions.push(sent.hash);
  log(onStep, `The registry checked ${votes.length} signatures and certified ledger ${seq}.`, sent.hash, "certified", { ledger: seq });
  return {
    ledger: seq,
    hash: hex(sent.result.hash),
    votes: votes.map(({ node, org }) => ({ node, org })),
    txSetBytes: setBytes,
    chunks,
    transactions,
    alreadyCertified: false,
  };
}

/** How far past a ledger to look for one whose votes were all archived. */
const REACH = 64;

/**
 * An archive node keeps the votes it happened to hear, and for some slots
 * that is too few. Certifies the nearest later ledger that has enough, then
 * walks back: each header names the hash of the one before it.
 */
async function certifyFromLater(net: NetworkName, seq: number, signer: Keypair, onStep: (s: Step) => void, why: Error): Promise<Certification> {
  const n = NETWORKS[net];
  for (let later = seq + 1; later <= seq + REACH; later++) {
    try {
      await ensureArchived(net, later);
      chooseVotes(await archiveFile(n, "scp", checkpointOf(later + 1)), later + 1, n.trust);
    } catch (e) {
      if (e instanceof TooFewVotes) continue;
      throw e;
    }
    log(onStep, `The archive kept too few votes for ledger ${seq} (${why.message}). Certifying ledger ${later} and walking back.`, undefined, "votes");
    const from = await certifyLedger(net, later, signer, onStep);
    const headers: Buffer[] = [];
    for (let s = later; s >= seq; s--) headers.push(Buffer.from(findHeader(await archiveFile(n, "ledger", checkpointOf(s)), s).header));
    const sent = await send<{ hash: Buffer }>(net, "certify_ancestors", signer, { headers });
    log(onStep, `${later - seq} header hash${later - seq === 1 ? "" : "es"} lead back to ledger ${seq}; the registry certified it.`, sent.hash, "certified", { ledger: seq });
    return { ...from, ledger: seq, hash: hex(sent.result.hash), transactions: [...from.transactions, sent.hash], alreadyCertified: false };
  }
  throw why;
}

/** Builds the proof for a transaction in a certified ledger. */
export async function txProof(net: NetworkName, found: FoundTx) {
  const n = NETWORKS[net];
  const cp = checkpointOf(found.ledger);
  const { header } = findHeader(await archiveFile(n, "ledger", cp), found.ledger);
  const results = findResults(await archiveFile(n, "results", cp), found.ledger);
  return { header: Buffer.from(header), results: Buffer.from(results), envelope: Buffer.from(found.envelope, "base64") };
}

/**
 * Proves a transaction end to end. With `submit`, the proof is also sent as
 * a transaction, so the registry's answer is recorded on testnet.
 */
export async function proveTransaction(
  net: NetworkName,
  hash: string,
  signer: Keypair,
  opts: { submit?: boolean; onStep?: (s: Step) => void } = {},
): Promise<Proved> {
  const onStep = opts.onStep ?? (() => {});
  const found = await findTx(NETWORKS[net], hash);
  log(onStep, `Found ${net} transaction ${hash.slice(0, 12)}… in ledger ${found.ledger}.`, undefined, "find", { ledger: found.ledger });
  const certification = await certifyLedger(net, found.ledger, signer, onStep);
  const proof = await txProof(net, found);
  log(onStep, `Built the proof: header ${proof.header.length} bytes, result set ${proof.results.length.toLocaleString()} bytes, envelope ${proof.envelope.length} bytes.`, undefined, "proof", { header: proof.header.length, results: proof.results.length, envelope: proof.envelope.length });
  let proven: ProvenTx;
  let proveTx: string | undefined;
  if (opts.submit) {
    const sent = await send<ProvenTx>(net, "prove_tx", signer, { proof });
    proven = sent.result;
    proveTx = sent.hash;
    log(onStep, `The registry proved the transaction on-chain.`, sent.hash, "proved");
  } else {
    proven = await read<ProvenTx>(net, "prove_tx", { proof });
    log(onStep, `The registry proved the transaction (simulated, nothing sent).`, undefined, "proved");
  }
  return { network: net, registry: registryId(net), found, certification, proof, proven, proveTx };
}

/** The preimage for a Soroban call's proof, from its meta. */
export function callPreimage(found: FoundTx): Buffer {
  if (!found.meta) throw new Error("this transaction is older than the RPC's window, so its events are not available");
  return Buffer.from(invocationPreimage(Buffer.from(found.meta, "base64")));
}

export interface ProvenCall {
  tx: ProvenTx;
  op: number;
  return_value: Buffer;
  events: { contract?: Buffer; topics: Buffer[]; data: Buffer }[];
}

/**
 * Proves a Soroban call end to end: the transaction, its return value and
 * every contract event it emitted. Needs the transaction's meta, which RPC
 * keeps for about a week.
 */
export async function proveCall(
  net: NetworkName,
  hash: string,
  signer: Keypair,
  opts: { submit?: boolean; onStep?: (s: Step) => void } = {},
): Promise<{ found: FoundTx; certification: Certification; proven: ProvenCall; proveTx?: string }> {
  const onStep = opts.onStep ?? (() => {});
  const found = await findTx(NETWORKS[net], hash);
  const preimage = callPreimage(found);
  log(onStep, `Found ${net} contract call ${hash.slice(0, 12)}… in ledger ${found.ledger}.`, undefined, "find", { ledger: found.ledger });
  const certification = await certifyLedger(net, found.ledger, signer, onStep);
  const proof = await txProof(net, found);
  const args = { proof, op: 0, preimage };
  if (opts.submit) {
    const sent = await send<ProvenCall>(net, "prove_call", signer, args);
    log(onStep, `The registry proved the call and its ${sent.result.events.length} events on-chain.`, sent.hash, "proved");
    return { found, certification, proven: sent.result, proveTx: sent.hash };
  }
  const proven = await read<ProvenCall>(net, "prove_call", args);
  log(onStep, `The registry proved the call and its ${proven.events.length} events (simulated, nothing sent).`, undefined, "proved");
  return { found, certification, proven };
}
