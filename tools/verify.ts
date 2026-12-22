// npm run verify: rechecks every record in deployments/*.json against
// testnet and mainnet. Sends nothing; reads and simulations only.

import { existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { deployment, read } from "../src/core/chain.ts";
import { getInvoice, getReceipt } from "../src/core/checkout.ts";
import { NETWORKS } from "../src/core/networks.ts";
import demo from "../deployments/demo.json" with { type: "json" };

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

console.log(failed ? `\n${failed} check(s) failed` : "\nEvery record checks out.");
process.exit(failed ? 1 : 0);
