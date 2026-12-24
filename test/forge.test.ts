import { hash, Keypair, StrKey, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { CHEATS, forge, patch, transactionHash, type Evidence, type PaymentFields } from "../src/core/forge.ts";
import { NETWORKS } from "../src/core/networks.ts";
import { chooseVotes, findHeader, findResults } from "../src/core/proof.ts";
import { file, framed, hex, LEDGER, sha } from "./archive.ts";

const { trust, passphrase } = NETWORKS.mainnet;
const networkId = hash(Buffer.from(passphrase));
const RECIPIENT = "GBQAYJN4FSSCJKQPTQDCQL4WJLXIHKUEYF6W4EA74EKQNHXPYLFNXJLL";

type Plain = { toXDR(): Buffer; toJSON?: unknown };
const entry = xdr.TransactionHistoryEntry.fromXDR(Buffer.from(file("mainnet/transactions-64791359"))) as never;

function envelopes(node: unknown, found: Plain[] = []): Plain[] {
  if (!node || typeof node !== "object") return found;
  if (node instanceof (xdr.TransactionEnvelope as never)) found.push(node as Plain);
  else for (const child of Object.values(node)) envelopes(child, found);
  return found;
}

const payment: PaymentFields = { to: StrKey.decodeEd25519PublicKey(RECIPIENT), code: Buffer.alloc(0), amount: 2_455_433_116n };
const envelope = envelopes(entry).map((e) => Buffer.from(e.toXDR())).find((e) => e.includes(Buffer.from(payment.to)))!;
const evidence: Evidence = {
  header: Buffer.from(findHeader(file("mainnet/ledger-03dca33f"), LEDGER).header),
  results: Buffer.from(findResults(framed(file("mainnet/results-64791359")), LEDGER)),
  envelope,
  votes: chooseVotes(file("mainnet/scp-03dca37f"), LEDGER + 1, trust).map((v) => ({
    statement: Buffer.from(v.statement),
    signature: Buffer.from(v.signature),
    value: Buffer.from(v.value),
    node: StrKey.decodeEd25519PublicKey(v.node),
  })),
};
const lie = { amount: payment.amount * 1_000n, to: Keypair.random().rawPublicKey() };
const made = Object.fromEntries(CHEATS.map((c) => [c, forge(evidence, payment, lie, c, passphrase)]));
const proofOf = (c: string) => made[c]!.args.proof as { header: Buffer; results: Buffer; envelope: Buffer };
const certifyOf = (c: string) => made[c]!.args as { header: Buffer; votes: { statement: Buffer; signature: Buffer }[]; next_tx_set: { values: [Buffer] } };
const signs = (v: { statement: Buffer; signature: Buffer }) =>
  Keypair.fromPublicKey(StrKey.encodeEd25519PublicKey(v.statement.subarray(4, 36))).verify(Buffer.concat([networkId, Buffer.from([0, 0, 0, 1]), v.statement]), v.signature);

describe("a forged mainnet payment", () => {
  it("computes the hash the network gave the real one", () => {
    expect(evidence.results.includes(transactionHash(envelope, networkId))).toBe(true);
  });

  it("changes only the amount and the recipient", () => {
    const forged = proofOf("payment").envelope;
    expect(forged.length).toBe(envelope.length);
    expect(forged.includes(Buffer.from(lie.to))).toBe(true);
    expect(patch(patch(forged, lie.to, payment.to), Buffer.from(made.payment!.edits[0]!.after, "hex"), Buffer.from(made.payment!.edits[0]!.before, "hex"))).toEqual(envelope);
    expect(evidence.results.includes(transactionHash(forged, networkId))).toBe(false);
  });

  it("mends one more link with every cheat", () => {
    const { results, header } = proofOf("header");
    expect(results.includes(transactionHash(proofOf("payment").envelope, networkId))).toBe(true);
    expect(hex(header)).toContain(sha(results));
    expect(hex(certifyOf("set").next_tx_set.values[0])).toContain(sha(header));
    expect(hex(certifyOf("votes").votes[0]!.statement)).toContain(sha(certifyOf("set").next_tx_set.values[0]));
  });

  it("can keep signatures valid only by giving up the validators' keys", () => {
    expect(certifyOf("set").votes.every(signs)).toBe(true);
    expect(certifyOf("votes").votes.some(signs)).toBe(false);
    expect(certifyOf("keys").votes.every(signs)).toBe(true);
    const trusted = new Set(evidence.votes.map((v) => hex(v.node)));
    expect(certifyOf("keys").votes.some((v) => trusted.has(hex(v.statement.subarray(4, 36))))).toBe(false);
  });

  it("refuses to patch bytes it cannot find", () => {
    expect(() => forge(evidence, { ...payment, amount: 1n }, lie, "payment", passphrase)).toThrow("not where");
  });
});
