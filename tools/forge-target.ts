import { writeFileSync } from "node:fs";
import { hash as sha256, StrKey, xdr } from "@stellar/stellar-sdk";
import demo from "../deployments/demo.json" with { type: "json" };
import { archiveFile, read } from "../src/core/chain.ts";
import { transactionHash } from "../src/core/forge.ts";
import { txProof, type ProvenTx } from "../src/core/hindsight.ts";
import { NETWORKS } from "../src/core/networks.ts";
import { checkpointOf, chooseVotes, findTxSet } from "../src/core/proof.ts";

const net = "mainnet";
const network = NETWORKS[net];
const { transaction: hash, ledger } = demo.mainnet;

function* envelopes(node: unknown): Generator<Buffer> {
  if (!node || typeof node !== "object") return;
  if (node instanceof xdr.TransactionEnvelope) yield Buffer.from(node.toXDR());
  else for (const child of Object.values(node)) yield* envelopes(child);
}

function findEnvelope(set: Uint8Array): Buffer {
  const networkId = sha256(Buffer.from(network.passphrase));
  for (const envelope of envelopes(xdr.GeneralizedTransactionSet.fromXDR(Buffer.from(set)))) {
    if (envelope.readUInt32BE(0) !== 0 && transactionHash(envelope, networkId).toString("hex") === hash) return envelope;
  }
  throw new Error(`${hash} is not in ledger ${ledger}`);
}

const envelope = findEnvelope(findTxSet(await archiveFile(network, "transactions", checkpointOf(ledger)), ledger));
const proof = await txProof(net, { hash, ledger, envelope: envelope.toString("base64") });
const proven = await read<ProvenTx>(net, "prove_tx", { proof });
const paid = proven.payments[0];
if (!paid?.issuer) throw new Error("pick a transaction that pays an issued asset");

const slot = ledger + 1;
const votes = chooseVotes(await archiveFile(network, "scp", checkpointOf(slot)), slot, network.trust);
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");
const address = (b: Uint8Array) => StrKey.encodeEd25519PublicKey(b);

const target = {
  hash,
  ledger,
  payment: { from: address(paid.from), to: address(paid.to), code: Buffer.from(paid.code).toString(), issuer: address(paid.issuer), stroops: String(paid.amount) },
  header: b64(proof.header),
  results: b64(proof.results),
  envelope: b64(proof.envelope),
  votes: votes.map((v) => ({ node: v.node, org: v.org, statement: b64(v.statement), signature: b64(v.signature), value: b64(v.value) })),
};
writeFileSync(new URL("../deployments/forge.json", import.meta.url), JSON.stringify(target, null, 2) + "\n");
console.log(`Wrote deployments/forge.json: ${target.payment.code} payment in ledger ${target.ledger}, ${votes.length} votes, ${proof.results.length} bytes of results.`);
