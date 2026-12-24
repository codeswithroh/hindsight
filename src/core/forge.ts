import { hash, Keypair } from "@stellar/stellar-sdk";
import { x_FeeBumpTransaction, x_Transaction } from "./skip.ts";
import { R } from "./xdr.ts";

export interface Evidence {
  header: Buffer;
  results: Buffer;
  envelope: Buffer;
  votes: { statement: Buffer; signature: Buffer; value: Uint8Array; node: Uint8Array }[];
}

export interface PaymentFields {
  to: Uint8Array;
  code: Uint8Array;
  issuer?: Uint8Array;
  amount: bigint;
}

export interface Lie {
  amount: bigint;
  to: Uint8Array;
}

export interface Edit {
  before: string;
  after: string;
}

export interface Forgery {
  call: "prove_tx" | "certify";
  args: Record<string, unknown>;
  edits: Edit[];
}

export const CHEATS = ["payment", "results", "header", "set", "votes", "keys"] as const;
export type Cheat = (typeof CHEATS)[number];

const TX_SET_V1 = Buffer.from([0, 0, 0, 1]);
const ENVELOPE_TYPE_SCP = Buffer.from([0, 0, 0, 1]);
const NO_PHASES = Buffer.alloc(4);
const HASH_LENGTH = 32;

const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};
const i64 = (n: bigint) => {
  const b = Buffer.alloc(8);
  b.writeBigInt64BE(n);
  return b;
};
const sha256 = (b: Uint8Array) => Buffer.from(hash(Buffer.from(b)));
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const edit = (before: Uint8Array, after: Uint8Array): Edit => ({ before: hex(before), after: hex(after) });

export function patch(whole: Buffer, before: Uint8Array, after: Uint8Array): Buffer {
  const at = whole.indexOf(before);
  if (at < 0 || before.length !== after.length) throw new Error("these bytes are not where the forgery expects them");
  return Buffer.concat([whole.subarray(0, at), after, whole.subarray(at + before.length)]);
}

function assetXdr({ code, issuer }: PaymentFields): Buffer {
  if (!issuer) return u32(0);
  const width = code.length <= 4 ? 4 : 12;
  return Buffer.concat([u32(width === 4 ? 1 : 2), code, Buffer.alloc(width - code.length), u32(0), issuer]);
}

const paymentXdr = (p: PaymentFields) => Buffer.concat([u32(0), p.to, assetXdr(p), i64(p.amount)]);

const HASHED_PART: Record<number, (r: R) => void> = { 2: x_Transaction, 5: x_FeeBumpTransaction };

export function transactionHash(envelope: Buffer, networkId: Uint8Array): Buffer {
  const r = new R(envelope);
  const type = r.u32();
  const part = HASHED_PART[type];
  if (!part) throw new Error("this envelope type cannot be forged here");
  return sha256(Buffer.concat([networkId, u32(type), r.span(part)]));
}

export function forge(evidence: Evidence, payment: PaymentFields, lie: Lie, cheat: Cheat, passphrase: string): Forgery {
  const networkId = sha256(Buffer.from(passphrase));
  const depth = CHEATS.indexOf(cheat);
  const lied = { ...payment, ...lie };

  const envelope = patch(evidence.envelope, paymentXdr(payment), paymentXdr(lied));
  const proof: Record<"header" | "results" | "envelope", Buffer> = { header: evidence.header, results: evidence.results, envelope };
  const payEdits = [
    ...(lie.amount === payment.amount ? [] : [edit(i64(payment.amount), i64(lie.amount))]),
    ...(Buffer.compare(lie.to, payment.to) === 0 ? [] : [edit(payment.to, lie.to)]),
  ];
  if (depth === 0) return { call: "prove_tx", args: { proof }, edits: payEdits };

  const [realTx, fakeTx] = [evidence.envelope, envelope].map((e) => transactionHash(e, networkId)) as [Buffer, Buffer];
  proof.results = patch(evidence.results, realTx, fakeTx);
  if (depth === 1) return { call: "prove_tx", args: { proof }, edits: [edit(realTx, fakeTx)] };

  const [realResults, fakeResults] = [sha256(evidence.results), sha256(proof.results)];
  proof.header = patch(evidence.header, realResults, fakeResults);
  if (depth === 2) return { call: "prove_tx", args: { proof }, edits: [edit(realResults, fakeResults)] };

  const set: Buffer = Buffer.concat([TX_SET_V1, sha256(proof.header), NO_PHASES]);
  const certify = (votes: { statement: Buffer; signature: Buffer }[], edits: Edit[]): Forgery => ({
    call: "certify",
    args: {
      header: proof.header,
      votes: votes.map(({ statement, signature }) => ({ statement, signature })),
      next_tx_set: { tag: "Inline", values: [set] },
    },
    edits,
  });
  if (depth === 3) return certify(evidence.votes, [edit(sha256(evidence.header), sha256(proof.header))]);

  const realSet = evidence.votes[0]!.value.subarray(0, HASH_LENGTH);
  const rewritten = evidence.votes.map((v) => ({ ...v, statement: patch(v.statement, realSet, sha256(set)) }));
  if (depth === 4) return certify(rewritten, [edit(realSet, sha256(set))]);

  const keys = rewritten.map(() => Keypair.random());
  const signed = rewritten.map((v, i) => {
    const key = keys[i]!;
    const statement = patch(v.statement, v.node, key.rawPublicKey());
    return { statement, signature: Buffer.from(key.sign(Buffer.concat([networkId, ENVELOPE_TYPE_SCP, statement]))) };
  });
  return certify(signed, [edit(rewritten[0]!.node, keys[0]!.rawPublicKey())]);
}
