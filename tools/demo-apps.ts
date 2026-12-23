// npm run demo:apps [-- exploit | prices | payments]
// Runs Tape, Pledge and Checkout's rescue on testnet and records what
// happened in deployments/apps.json. `payments` takes about 17 minutes: a
// broken promise has to wait out its grace period.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { explorer, findTx, NETWORKS, testWallet } from "../src/core/chain.ts";
import { findPayment, openInvoice, payFromTestWallet, rescueInvoice, settleInvoice } from "../src/core/checkout.ts";
import { ensureArchived, type Step } from "../src/core/hindsight.ts";
import { claimPromise, keepPromise, makePromise } from "../src/core/pledge.ts";
import { formatPrice, getFeed, getTrades, lastBusyEnd, publishPrice, quotePrice, recordWindow } from "../src/core/tape.ts";
import feeds from "../deployments/feeds.json" with { type: "json" };

const FILE = new URL("../deployments/apps.json", import.meta.url);
const t0 = Date.now();
const say = (s: Pick<Step, "text" | "tx">) =>
  console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s] ${s.text}${s.tx ? `\n        ${explorer("tx", s.tx)}` : ""}`);
const save = (part: string, data: Record<string, unknown>) => {
  const all = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : {};
  all[part] = { ranAt: new Date().toISOString(), ...data };
  writeFileSync(FILE, JSON.stringify(all, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
};
/** The contract's reason for refusing, or a failure if it did not refuse. */
const refusal = (call: Promise<unknown>) =>
  call.then(
    () => Promise.reject(new Error("the contract accepted what it should refuse")),
    (e) => /Error\(Contract, #\d+\)\s*(\w+)/.exec(String(e))?.[1] ?? Promise.reject(e),
  );
const sleepUntil = (at: number) => new Promise((r) => setTimeout(r, Math.max(0, at - Date.now())));

const relayer = await testWallet("relayer");

/**
 * The trade behind February 2026's $10M YieldBlox loss. One 0.05 USTRY fill at
 * about 100 times the price was all the oracle had to go on.
 */
async function exploit() {
  const ATTACK = 61_340_263;
  const end = ATTACK + 6;
  const feed = await getFeed(feeds["ustry-usdc-2026-02"]);
  const transactions = await recordWindow(feed, end, relayer, say);
  const trade = (await getTrades(feed.id, ATTACK))!;
  const attackPrice = formatPrice((BigInt(trade.quote) * 10n ** 14n) / BigInt(trade.base), 4);
  say({ text: `Ledger ${ATTACK} traded ${Number(trade.base) / 1e7} USTRY for ${Number(trade.quote) / 1e7} USDC: ${attackPrice} each.` });
  const refused = await refusal(quotePrice(feed.id, end));
  say({ text: `Asked for a price from that window, the contract refused: ${refused}.` });
  save("exploit", { feed: feed.id, ledger: ATTACK, window: [end - feed.window + 1, end], trade, attackPrice, refused, transactions });
}

async function prices() {
  const feed = await getFeed(feeds["xlm-usdc"]);
  const end = await lastBusyEnd(feed);
  const transactions = await recordWindow(feed, end, relayer, say);
  const p = await publishPrice(feed.id, end, relayer);
  say({ text: `1 XLM = ${formatPrice(p.result.price)} USDC over ledgers ${end - feed.window + 1} to ${end}, ${p.result.fills} fills.`, tx: p.hash });
  save("prices", { feed: feed.id, price: p.result, publish: p.hash, transactions });
}

async function payments() {
  const [merchant, customer] = [await testWallet("merchant"), await testWallet("customer")];
  const xlm = { code: "" };

  const inv = await openInvoice(relayer, { network: "testnet", payTo: merchant.publicKey(), asset: xlm, amount: "7.5", title: "Order paid without a memo" });
  say({ text: `Opened invoice ${inv.result.id}, memo ${inv.result.memo}.`, tx: inv.hash });
  const lost = await payFromTestWallet(inv.result, customer, false);
  say({ text: "The customer paid it and forgot the memo.", tx: lost });

  const now = Math.floor(Date.now() / 1000);
  const promise = { network: "testnet" as const, payTo: customer.publicKey(), asset: xlm, beneficiary: customer.publicKey(), bondXlm: "10", grace: 900 };
  const kept = await makePromise(merchant, { ...promise, amount: "4", title: "Refund, paid", deadline: now + 600 });
  say({ text: `The merchant promised a 4 XLM refund, backed by 10 XLM.`, tx: kept.hash });
  const refund = await payFromTestWallet(kept.result, merchant);
  say({ text: "The merchant paid it.", tx: refund });
  const broken = await makePromise(merchant, { ...promise, amount: "4", title: "Refund, never paid", deadline: now + 120 });
  say({ text: `The merchant promised a second refund and will not pay it.`, tx: broken.hash });

  const ledgerOf = async (hash: string) => (await findTx(NETWORKS.testnet, hash)).ledger;
  for (const last = Math.max(await ledgerOf(lost), await ledgerOf(refund)); ; await sleepUntil(Date.now() + 20_000)) {
    const wait = await ensureArchived("testnet", last).catch((e: Error) => e.message);
    if (!wait) break;
    say({ text: `Waiting: ${wait}` });
  }

  if (await findPayment(inv.result)) throw new Error("the payment was not supposed to carry the memo");
  const unsettled = await refusal(settleInvoice(inv.result.id, lost, relayer));
  say({ text: `Settling without the memo is refused: ${unsettled}.` });
  const rescued = await rescueInvoice(inv.result.id, lost, customer, relayer, say);
  const returned = await keepPromise(kept.result.id, refund, relayer, say);
  const early = await refusal(claimPromise(broken.result.id, relayer));
  say({ text: `Claiming the second bond early is refused: ${early}.` });
  await sleepUntil((broken.result.deadline + broken.result.grace + 15) * 1000);
  const claimed = await claimPromise(broken.result.id, relayer);
  say({ text: `The grace period passed with no proof. The customer got the 10 XLM bond.`, tx: claimed.hash });

  save("payments", {
    rescue: { invoice: inv.result.id, open: inv.hash, payment: lost, refused: unsettled, rescue: rescued.hash },
    kept: { promise: kept.result.id, open: kept.hash, payment: refund, keep: returned.hash, state: returned.result.state },
    broken: { promise: broken.result.id, open: broken.hash, refusedEarly: early, claim: claimed.hash, state: claimed.result.state },
  });
}

const parts = { exploit, prices, payments };
const asked = process.argv.slice(2).filter((a): a is keyof typeof parts => a in parts);
for (const part of asked.length ? asked : (Object.keys(parts) as (keyof typeof parts)[])) await parts[part]();
say({ text: "Done. Recorded in deployments/apps.json." });
