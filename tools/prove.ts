// npm run prove -- <tx hash> [--mainnet] [--submit]
// Certifies the transaction's ledger on the registry (if needed) and has
// the registry prove the transaction.

import { StrKey } from "@stellar/stellar-sdk";
import { explorer, relayer } from "../src/core/chain.ts";
import { proveTransaction } from "../src/core/hindsight.ts";

const args = process.argv.slice(2);
const hash = args.find((a) => /^[0-9a-f]{64}$/i.test(a));
if (!hash) {
  console.error("usage: npm run prove -- <64-hex tx hash> [--mainnet] [--submit]");
  process.exit(2);
}
const net = args.includes("--mainnet") ? "mainnet" : "testnet";
const signer = await relayer();
const t0 = Date.now();
const r = await proveTransaction(net, hash.toLowerCase(), signer, {
  submit: args.includes("--submit"),
  onStep: (s) => console.log(`• ${s.text}${s.tx ? `\n  ${explorer("tx", s.tx)}` : ""}`),
});
const p = r.proven;
const g = (b: Uint8Array) => StrKey.encodeEd25519PublicKey(Buffer.from(b));
console.log(`\n${p.success ? "SUCCEEDED" : "FAILED"}  ${net} tx ${Buffer.from(p.hash).toString("hex")}`);
console.log(`  ledger ${p.ledger}, closed ${new Date(Number(p.close_time) * 1000).toISOString()}, fee ${p.fee_charged} stroops`);
console.log(`  source ${g(p.source)}, ${p.operations} operation(s), memo ${p.memo.tag}${p.memo.values ? ` ${Buffer.isBuffer(p.memo.values[0]) ? p.memo.values[0].toString() : String(p.memo.values[0])}` : ""}`);
for (const pay of p.payments) {
  const asset = pay.code.length ? `${Buffer.from(pay.code).toString()}:${g(pay.issuer!).slice(0, 6)}…` : "XLM";
  console.log(`  op ${pay.op}: ${g(pay.from).slice(0, 8)}… paid ${g(pay.to).slice(0, 8)}… ${Number(pay.amount) / 1e7} ${asset}`);
}
console.log(`  registry ${explorer("contract", r.registry)}`);
console.log(`  ${((Date.now() - t0) / 1000).toFixed(1)} s`);
