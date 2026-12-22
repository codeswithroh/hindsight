// npm run demo: a fresh, complete run on testnet, recorded in
// deployments/demo.json. About 6 to 10 minutes, most of it waiting for the
// history archive to publish the payment's checkpoint.
//
//  1. Opens a testnet invoice on Checkout (12.5 XLM to the demo merchant).
//  2. Pays it from the demo customer's wallet: one payment with the memo.
//  3. Waits for the archive, then certifies the ledger from SDF's signatures
//     and settles the invoice from the payment's proof.
//  4. Proves a recent mainnet payment from tier-1 signatures.

import { writeFileSync } from "node:fs";
import { deployment, explorer, testWallet } from "../src/core/chain.ts";
import { findPayment, fromStroops, openInvoice, payFromTestWallet, settleInvoice } from "../src/core/checkout.ts";
import { ensureArchived, proveTransaction, type Step } from "../src/core/hindsight.ts";
import { NETWORKS } from "../src/core/networks.ts";

const t0 = Date.now();
const say = (s: Step | string) => {
  const step = typeof s === "string" ? { text: s } : s;
  console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s] ${step.text}${"tx" in step && step.tx ? `\n        ${explorer("tx", step.tx)}` : ""}`);
};

const [relayer, merchant, customer] = await Promise.all([testWallet("relayer"), testWallet("merchant"), testWallet("customer")]);

const opened = await openInvoice(relayer, {
  network: "testnet",
  payTo: merchant.publicKey(),
  asset: { code: "" },
  amount: "12.5",
  title: "Demo order",
});
const inv = opened.result;
say({ at: "", text: `Opened invoice ${inv.id}: ${fromStroops(inv.amount)} XLM to the merchant, memo ${inv.memo}.`, tx: opened.hash });

const paid = await payFromTestWallet(inv, customer);
say({ at: "", text: `The customer paid it with an ordinary payment, memo ${inv.memo}.`, tx: paid });

let detected: string | undefined;
for (let i = 0; i < 10 && !detected; i++) {
  detected = await findPayment(inv);
  if (!detected) await new Promise((r) => setTimeout(r, 2000));
}
if (detected !== paid) throw new Error(`payment detection found ${detected ?? "nothing"}`);
say("Found the payment on Horizon by its account and memo.");

const res = await fetch(`${NETWORKS.testnet.horizon}/transactions/${paid}`).then((r) => r.json());
for (;;) {
  try {
    await ensureArchived("testnet", res.ledger);
    break;
  } catch (e) {
    say(`Waiting: ${(e as Error).message}`);
    await new Promise((r) => setTimeout(r, 30_000));
  }
}
const settled = await settleInvoice(inv.id, paid, relayer, say);
say(`Invoice ${inv.id} settled: ${fromStroops(settled.result.amount)} XLM from ${settled.result.payer.slice(0, 8)}…, ledger ${settled.result.ledger}.`);

// A mainnet payment from a few checkpoints back, so it is surely archived.
const archive = await fetch(`${NETWORKS.mainnet.archive}/.well-known/stellar-history.json`).then((r) => r.json());
const ledger = archive.currentLedger - 300;
const pays = await fetch(`${NETWORKS.mainnet.horizon}/ledgers/${ledger}/payments?limit=200`).then((r) => r.json());
const usdc = pays._embedded.records.find((p: { type: string; asset_code?: string }) => p.type === "payment" && p.asset_code === "USDC")
  ?? pays._embedded.records.find((p: { type: string }) => p.type === "payment");
const mainnet = await proveTransaction("mainnet", usdc.transaction_hash, relayer, { submit: true, onStep: say });

const record = {
  ranAt: new Date().toISOString(),
  contracts: { registries: deployment.registries, checkout: deployment.checkout },
  checkout: {
    invoice: inv.id,
    memo: inv.memo,
    amountXlm: fromStroops(inv.amount),
    merchant: merchant.publicKey(),
    open: opened.hash,
    payment: paid,
    certified: settled.result.ledger,
    settle: settled.hash,
  },
  mainnet: {
    transaction: mainnet.found.hash,
    ledger: mainnet.found.ledger,
    headerHash: mainnet.certification.hash,
    votes: mainnet.certification.votes,
    txSetBytes: mainnet.certification.txSetBytes,
    certifyTransactions: mainnet.certification.transactions,
    prove: mainnet.proveTx,
    payment: { amount: usdc.amount, asset: usdc.asset_code ?? "XLM", to: usdc.to },
  },
};
writeFileSync(new URL("../deployments/demo.json", import.meta.url), JSON.stringify(record, null, 2) + "\n");
say(`Done. Recorded in deployments/demo.json.`);
