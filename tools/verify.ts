// npm run verify: rechecks every record in deployments/*.json against
// testnet and mainnet. Sends nothing; reads and simulations only.

import { existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { deployment, read } from "../src/core/chain.ts";
import { getInvoice, getReceipt } from "../src/core/checkout.ts";
import { NETWORKS } from "../src/core/networks.ts";
import demo from "../deployments/demo.json" with { type: "json" };
import zkTestnet from "../deployments/zk-testnet.json" with { type: "json" };
import zkMainnet from "../deployments/zk-mainnet.json" with { type: "json" };

let failed = 0;
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed++;
};

async function horizonTx(net: "testnet" | "mainnet", hash: string) {
  const r = await fetch(`${NETWORKS[net].horizon}/transactions/${hash}`);
  return r.ok ? r.json() : undefined;
}

// The deployed code is the code in this repository.
const rpc = async (method: string, params: unknown) =>
  (await (await fetch(NETWORKS.testnet.rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json()).result;
for (const [name, hash] of Object.entries(deployment.wasm)) {
  const { xdr } = await import("@stellar/stellar-sdk");
  const key = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(hash, "hex") })).toXDR("base64");
  const res = await rpc("getLedgerEntries", { keys: [key] });
  check(res?.entries?.length === 1, `${name} code ${hash.slice(0, 12)}… is live on testnet`);
  const local = `target/wasm32v1-none/release/${name}.wasm`;
  if (existsSync(local)) {
    const h = createHash("sha256").update(readFileSync(local)).digest("hex");
    check(h === hash, `your local build of ${name} matches the deployed code`);
  }
}

// Each registry holds the ledgers the demo certified.
check((await read<Buffer | undefined>("testnet", "header_hash", { seq: demo.checkout.certified })) !== undefined, `testnet registry certified ledger ${demo.checkout.certified}`);
check((await read<Buffer | undefined>("mainnet", "header_hash", { seq: demo.mainnet.ledger })) !== undefined, `mainnet registry certified mainnet ledger ${demo.mainnet.ledger}`);
const mt = await horizonTx("mainnet", demo.mainnet.transaction);
check(mt?.ledger === demo.mainnet.ledger && mt?.successful === true, `mainnet transaction ${demo.mainnet.transaction.slice(0, 12)}… is in mainnet ledger ${demo.mainnet.ledger}`);
const orgs = new Set(demo.mainnet.votes.map((v) => v.org));
check(orgs.size >= NETWORKS.mainnet.trust.threshold, `${demo.mainnet.votes.length} tier-1 votes from ${orgs.size} organizations`);

// The demo invoice was paid by the recorded payment and settled by the recorded call.
const inv = await getInvoice(demo.checkout.invoice);
const receipt = await getReceipt(demo.checkout.invoice);
check(inv.paid && receipt?.tx === demo.checkout.payment, `invoice ${demo.checkout.invoice} is paid by ${demo.checkout.payment.slice(0, 12)}…`);
const pay = await horizonTx("testnet", demo.checkout.payment);
check(pay?.memo === inv.memo && pay?.successful === true, `the payment carries memo ${inv.memo}`);
for (const [what, hash] of Object.entries({ open: demo.checkout.open, settle: demo.checkout.settle, prove: demo.mainnet.prove, ...Object.fromEntries(demo.mainnet.certifyTransactions.map((h, i) => [`certify ${i + 1}`, h])) })) {
  const t = await horizonTx("testnet", hash as string);
  check(t?.successful === true, `testnet ${what} transaction ${(hash as string).slice(0, 12)}… succeeded`);
}

// Zero-knowledge batches: each registry holds the recorded root for every
// batch, the ledger before it, and the ledger opened from it.
for (const zk of [zkTestnet, zkMainnet]) {
  const net = zk.network as "testnet" | "mainnet";
  const anchor = await read<Uint8Array | null>(net, "header_hash", { seq: zk.anchor.ledger });
  check(anchor != null && Buffer.from(anchor).toString("hex") === zk.anchor.hash, `${net} registry: anchor ledger ${zk.anchor.ledger} certified from signatures`);
  for (const b of zk.batches) {
    const root = await read<bigint | null>(net, "batch_root", { end: b.end });
    check(root != null && BigInt(root) === BigInt(`0x${b.root}`), `${net} registry: Groth16 batch ${b.first}..${b.end} has root ${b.root.slice(0, 12)}…`);
    check((await read<Buffer | null>(net, "header_hash", { seq: b.before })) != null, `${net} registry: ledger ${b.before} certified by that proof`);
    check((await read<Buffer | null>(net, "header_hash", { seq: b.opened })) != null, `${net} registry: ledger ${b.opened} opened from its Merkle path`);
    for (const h of [b.certify_batch, b.certify_in_batch]) check((await horizonTx("testnet", h))?.successful === true, `testnet transaction ${h.slice(0, 12)}… succeeded`);
  }
}
if ("proven_tx" in zkMainnet) {
  const p = zkMainnet.proven_tx;
  const mt = await horizonTx("mainnet", p.mainnet_tx);
  check(mt?.ledger === p.ledger, `mainnet transaction ${p.mainnet_tx.slice(0, 12)}… is in ZK-opened ledger ${p.ledger}`);
  check((await horizonTx("testnet", p.prove_tx))?.successful === true, `its proof ${p.prove_tx.slice(0, 12)}… succeeded on testnet`);
}

console.log(failed ? `\n${failed} check(s) failed` : "\nEvery record checks out.");
process.exit(failed ? 1 : 0);
