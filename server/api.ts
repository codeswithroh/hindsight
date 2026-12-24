// The API behind the web app: mounted by vite.config.ts at /api locally, and
// run as one Vercel function (server/vercel.ts) when hosted. Proving needs
// history archive files (no CORS) and a funded testnet key, so it runs in
// Node. Long work streams its steps back in the response itself.

import type { IncomingMessage, ServerResponse } from "node:http";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { waitUntil } from "@vercel/functions";
import { archivedLedger, deployment, exclusive, findTx, freshWallet, latestLedger, read, recentEvents, testWallet, type ChainEvent, type WalletName } from "../src/core/chain.ts";
import {
  findPayment,
  fromStroops,
  getInvoice,
  getReceipt,
  invoiceCount,
  openInvoice,
  payFromTestWallet,
  payLink,
  rescueInvoice,
  settleInvoice,
  type Invoice,
} from "../src/core/checkout.ts";
import { CHEATS, type Cheat } from "../src/core/forge.ts";
import { BadLie, readLie, tellTruth, tryToFool } from "../src/core/fool.ts";
import { ensureArchived, proveCall, proveTransaction, type Step } from "../src/core/hindsight.ts";
import { NETWORKS, type NetworkName } from "../src/core/networks.ts";
import { claimPromise, getPromise, keepPromise, makePromise, promiseCount, type PaymentPromise } from "../src/core/pledge.ts";
import { checkpointOf } from "../src/core/proof.ts";
import { feedCount, getFeed, getPrice, getTrades, quotePrice, updatePrice } from "../src/core/tape.ts";
import { createServer } from "../src/mcp/server.ts";

/** The MCP server over HTTP. Stateless and public, like the rest of this API: it holds only testnet play money. */
const mcp = toNodeHandler(createMcpHandler(() => createServer({ keepAlive: waitUntil }), { keepAliveMs: 5_000 }));

// ---- Runs -----------------------------------------------------------------

/** The archive hasn't published yet and this request has waited long enough: the page asks again. */
class AskAgain extends Error {}

/**
 * How long one request waits for the archive before the page asks again.
 * Short requests survive proxies and function limits; the page keeps the steps.
 */
const WAIT_BUDGET = 40_000;

/**
 * Long work answers with a stream of JSON lines, one per step, then a result,
 * an error, or "again" (the page repeats the request after a pause). Nothing
 * outlives the request, so it works the same on one machine and on many.
 */
async function run(res: ServerResponse, work: (step: (s: Step) => void) => Promise<unknown>) {
  res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store", "x-accel-buffering": "no" });
  const write = (event: string, data: unknown) => res.write(JSON.stringify({ event, data: toJson(data) }) + "\n");
  // A line every few seconds keeps idle connections from being cut.
  const beat = setInterval(() => write("tick", {}), 8_000);
  try {
    write("result", await work((s) => write("step", s)));
  } catch (e) {
    if (e instanceof AskAgain) write("again", { after: 15 });
    else write("error", { message: friendly(e as Error) });
  } finally {
    clearInterval(beat);
  }
  res.end();
}

function friendly(e: Error): string {
  const m = String(e?.message ?? e);
  const code = /Error\(Contract, #(\d+)\)\s*(\w+)?/.exec(m);
  if (code) return `The contract refused: ${code[2] ?? `error ${code[1]}`}.`;
  return m.split("\n")[0]!.slice(0, 400);
}

async function archiveEta(net: NetworkName, ledger: number) {
  const checkpoint = checkpointOf(ledger + 1);
  const [archived, latest] = await Promise.all([archivedLedger(NETWORKS[net]), latestLedger(NETWORKS[net])]);
  // The checkpoint closes after its last ledger, then takes a minute or two to publish.
  const seconds = Math.max(0, checkpoint - latest) * 5.5 + 90;
  return { checkpoint, archived, minutes: Math.max(1, Math.round(seconds / 60)) };
}

/** Waits for the archive to publish what a ledger's proof needs, reporting progress. */
async function waitForArchive(net: NetworkName, ledger: number, step: (s: Step) => void) {
  const until = Date.now() + WAIT_BUDGET;
  for (let i = 0; ; i++) {
    try {
      return await ensureArchived(net, ledger);
    } catch (e) {
      if (!/archive is at/.test(String(e))) throw e;
      if (i % 3 === 0) step({ at: new Date().toISOString(), text: `Waiting for the ${net} history archive: ${(e as Error).message}`, phase: "wait", data: await archiveEta(net, ledger) });
      if (Date.now() + 10_000 > until) throw new AskAgain();
      await new Promise((r) => setTimeout(r, 10_000));
    }
  }
}

// ---- Activity -------------------------------------------------------------

const memo = new Map<string, { until: number; value: Promise<unknown> }>();
function cached<T>(key: string, ms: number, load: () => Promise<T>): Promise<T> {
  const hit = memo.get(key);
  if (hit && hit.until > Date.now()) return hit.value as Promise<T>;
  const value = load();
  value.catch(() => memo.delete(key));
  memo.set(key, { until: Date.now() + ms, value });
  return value;
}

/** Turns a contract event, as RPC gives it in JSON, into what happened. */
function describe(e: ChainEvent): { kind: string; id?: number; ledger?: number; memo?: string; amount?: string; payment?: string; price?: string } {
  const t = e.topics as Record<string, unknown>[];
  const kind = String(t[0]?.symbol ?? "event");
  const v = e.value as Record<string, unknown>;
  if (kind === "certified") return { kind, ledger: Number(t[1]?.u32) };
  if (kind === "opened") return { kind, id: Number(t[1]?.u32), memo: String(v.u64 ?? "") };
  if (kind === "paid") {
    const [payment, , amount] = (v.vec as Record<string, unknown>[]) ?? [];
    return { kind, id: Number(t[1]?.u32), payment: String(payment?.bytes ?? ""), amount: fromStroops(BigInt(String(amount?.i64 ?? 0))) };
  }
  const id = Number(t[1]?.u32);
  if (kind === "priced") {
    const [ledger, price] = (v.vec as Record<string, unknown>[]) ?? [];
    return { kind, id, ledger: Number(ledger?.u32), price: String(price?.i128 ?? "0") };
  }
  if (kind === "promised" || kind === "kept" || kind === "broken") return { kind, id };
  return { kind };
}

// ---- JSON helpers ---------------------------------------------------------

const toJson = (v: unknown): unknown =>
  JSON.parse(
    JSON.stringify(v, (_k, x) => {
      if (typeof x === "bigint") return x.toString();
      if (x && typeof x === "object" && x.type === "Buffer" && Array.isArray(x.data)) return Buffer.from(x.data).toString("hex");
      if (x instanceof Uint8Array) return Buffer.from(x).toString("hex");
      return x;
    }),
  );

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(toJson(body)));
}

async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  return raw ? JSON.parse(raw) : {};
}

const isHash = (h: unknown): h is string => typeof h === "string" && /^[0-9a-f]{64}$/i.test(h);
const isNet = (n: unknown): n is NetworkName => n === "testnet" || n === "mainnet";

function promiseView(p: PaymentPromise) {
  return { ...p, amountText: fromStroops(p.amount), bondText: fromStroops(p.bond) };
}

/** A feed and its latest price, with what each ledger behind that price traded. */
async function feedView(id: number, at?: number) {
  const [feed, price] = await Promise.all([getFeed(id), getPrice(id)]);
  const end = at ?? price?.ledger;
  const window = end ? Array.from({ length: feed.window }, (_, i) => end - feed.window + 1 + i) : [];
  const trades = await Promise.all(window.map(async (ledger) => ({ ledger, ...(await getTrades(id, ledger)) })));
  return { feed, price, trades };
}

function invoiceView(inv: Invoice) {
  return { ...inv, amountText: fromStroops(inv.amount), payLink: payLink(inv) };
}

// ---- Routes -----------------------------------------------------------------

export async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/", "http://local");
  const path = url.pathname.replace(/^\/api/, "");
  try {
    if (path === "/mcp") return await mcp(req, res);

    if (req.method === "GET" && path === "/status") {
      const nets = await Promise.all(
        (["testnet", "mainnet"] as const).map(async (n) => {
          const [latest, archived, newest] = await Promise.all([
            latestLedger(NETWORKS[n]),
            archivedLedger(NETWORKS[n]),
            read<number>(n, "newest"),
          ]);
          return { network: n, registry: deployment.registries[n], latest, archived, newest, orgs: NETWORKS[n].trust.orgs.length, threshold: NETWORKS[n].trust.threshold };
        }),
      );
      return send(res, 200, { networks: nets, checkout: deployment.checkout, invoices: await invoiceCount() });
    }

    // POST /prove {network, hash, call?} → job
    if (req.method === "POST" && path === "/prove") {
      const b = await body(req);
      if (!isNet(b.network) || !isHash(b.hash)) return send(res, 400, { error: "give a network and a 64-character transaction hash" });
      const net = b.network;
      const hash = b.hash.toLowerCase();
      return run(res, async (step) => {
        const found = await findTx(NETWORKS[net], hash);
        await waitForArchive(net, found.ledger, step);
        const signer = await testWallet("relayer");
        if (b.call) return exclusive(() => proveCall(net, hash, signer, { submit: true, onStep: step }));
        return exclusive(() => proveTransaction(net, hash, signer, { submit: true, onStep: step }));
      });
    }

    // POST /invoices {network, payTo?, code?, issuer?, amount, title} → invoice
    if (req.method === "POST" && path === "/invoices") {
      const b = await body(req);
      if (!isNet(b.network)) return send(res, 400, { error: "network must be testnet or mainnet" });
      const payTo = typeof b.payTo === "string" && b.payTo ? b.payTo.trim() : b.network === "testnet" ? (await testWallet("merchant")).publicKey() : "";
      if (!StrKey.isValidEd25519PublicKey(payTo)) return send(res, 400, { error: "pay to must be a G… account" });
      const asset = typeof b.code === "string" && b.code ? { code: b.code, issuer: String(b.issuer ?? "") } : { code: "" };
      if (asset.code && !StrKey.isValidEd25519PublicKey(asset.issuer!)) return send(res, 400, { error: "the asset's issuer must be a G… account" });
      const relayer = await testWallet("relayer");
      const opened = await exclusive(() =>
        openInvoice(relayer, { network: b.network as NetworkName, payTo, asset, amount: String(b.amount ?? ""), title: String(b.title ?? "Invoice").slice(0, 60) }),
      );
      return send(res, 201, { invoice: invoiceView(opened.result), tx: opened.hash });
    }

    // GET /invoices/:id → invoice, receipt, the paying transaction if seen, archive ETA
    const inv = /^\/invoices\/(\d+)$/.exec(path);
    if (req.method === "GET" && inv) {
      const id = Number(inv[1]);
      const invoice = await getInvoice(id);
      const receipt = invoice.paid ? await getReceipt(id) : undefined;
      const payment = receipt ? receipt.tx : await findPayment(invoice);
      let archive: { checkpoint: number; archived: number; ledger: number } | undefined;
      if (payment && !receipt) {
        const tx = await fetch(`${NETWORKS[invoice.network].horizon}/transactions/${payment}`).then((r) => r.json());
        archive = { ledger: tx.ledger, checkpoint: checkpointOf(tx.ledger + 1), archived: await archivedLedger(NETWORKS[invoice.network]) };
      }
      return send(res, 200, { invoice: invoiceView(invoice), receipt, payment, archive });
    }

    // POST /invoices/:id/pay → the demo customer pays a testnet XLM invoice
    const pay = /^\/invoices\/(\d+)\/pay$/.exec(path);
    if (req.method === "POST" && pay) {
      const invoice = await getInvoice(Number(pay[1]));
      if ((await body(req)).memo === false) {
        // The page keeps this payer's key, as a wallet would: only the sender
        // can rescue the payment. The account is new and holds testnet XLM only.
        const payer = await freshWallet();
        return send(res, 200, { tx: await payFromTestWallet(invoice, payer, false), payer: payer.secret() });
      }
      const hash = await payFromTestWallet(invoice, await testWallet("customer"));
      return send(res, 200, { tx: hash });
    }

    // POST /invoices/:id/rescue {hash, payer} → job: settles a payment sent without its memo
    const rescue = /^\/invoices\/(\d+)\/rescue$/.exec(path);
    if (req.method === "POST" && rescue) {
      const b = await body(req);
      const id = Number(rescue[1]);
      if (!isHash(b.hash) || !StrKey.isValidEd25519SecretSeed(String(b.payer))) return send(res, 400, { error: "give the payment's hash and the test payer" });
      const [hash, payer] = [b.hash.toLowerCase(), Keypair.fromSecret(String(b.payer))];
      return run(res, async (step) => {
        const invoice = await getInvoice(id);
        if (invoice.paid) return { result: await getReceipt(id) };
        const found = await findTx(NETWORKS[invoice.network], hash);
        await waitForArchive(invoice.network, found.ledger, step);
        const signer = await testWallet("relayer");
        return exclusive(() => rescueInvoice(id, hash, payer, signer, step));
      });
    }

    // POST /invoices/:id/settle {hash} → job
    const settle = /^\/invoices\/(\d+)\/settle$/.exec(path);
    if (req.method === "POST" && settle) {
      const b = await body(req);
      const id = Number(settle[1]);
      return run(res, async (step) => {
        const invoice = await getInvoice(id);
        // Asking twice is harmless: a paid invoice answers with its receipt.
        if (invoice.paid) return { result: await getReceipt(id) };
        const hash = isHash(b.hash) ? b.hash.toLowerCase() : await findPayment(invoice);
        if (!hash) throw new Error("no payment with this invoice's memo has reached its account yet");
        const found = await findTx(NETWORKS[invoice.network], hash);
        await waitForArchive(invoice.network, found.ledger, step);
        const signer = await testWallet("relayer");
        return exclusive(() => settleInvoice(id, hash, signer, step));
      });
    }

    if (req.method === "POST" && path === "/fool") {
      const b = await body(req);
      if (b.cheat === undefined) return send(res, 200, await cached("truth", 5_000, tellTruth));
      if (!CHEATS.includes(b.cheat as Cheat)) return send(res, 400, { error: `cheat must be one of: ${CHEATS.join(", ")}` });
      return send(res, 200, await tryToFool(readLie(String(b.amount ?? ""), String(b.to ?? "")), b.cheat as Cheat));
    }

    // GET /invoices → the newest invoices, for the dashboard
    if (req.method === "GET" && path === "/invoices") {
      const count = await invoiceCount();
      const ids = Array.from({ length: Math.min(count, 12) }, (_, i) => count - i);
      const list = await Promise.all(ids.map(async (id) => invoiceView(await getInvoice(id))));
      return send(res, 200, { count, invoices: list });
    }

    // GET /feeds → every price feed with its latest price
    if (req.method === "GET" && path === "/feeds") {
      const ids = Array.from({ length: await feedCount() }, (_, i) => i + 1);
      return send(res, 200, { feeds: await Promise.all(ids.map(async (id) => ({ ...(await getFeed(id)), latest: await getPrice(id) }))) });
    }

    // GET /feeds/:id?ledger= → the feed, its price and the trades of that window
    const feed = /^\/feeds\/(\d+)$/.exec(path);
    if (req.method === "GET" && feed) {
      const at = Number(url.searchParams.get("ledger")) || undefined;
      return send(res, 200, await cached(`feed ${feed[1]} ${at}`, 10_000, () => feedView(Number(feed[1]), at)));
    }

    // GET /feeds/:id/quote?ledger= → the contract's price for a window, or its reason to refuse
    const quote = /^\/feeds\/(\d+)\/quote$/.exec(path);
    if (req.method === "GET" && quote) {
      const asked = quotePrice(Number(quote[1]), Number(url.searchParams.get("ledger")));
      return send(res, 200, await asked.then((price) => ({ price }), (e: Error) => ({ refused: friendly(e) })));
    }

    // POST /feeds/:id/update → job: proves the newest busy window and publishes its price
    const update = /^\/feeds\/(\d+)\/update$/.exec(path);
    if (req.method === "POST" && update) {
      const id = Number(update[1]);
      return run(res, async (step) => {
        const signer = await testWallet("relayer");
        const { price, hash } = await exclusive(() => updatePrice(id, signer, step));
        return { price, tx: hash };
      });
    }

    // GET /promises → the newest promises
    if (req.method === "GET" && path === "/promises") {
      const count = await promiseCount();
      const ids = Array.from({ length: Math.min(count, 12) }, (_, i) => count - i);
      return send(res, 200, { count, promises: await Promise.all(ids.map(async (id) => promiseView(await getPromise(id)))) });
    }

    // POST /promises {amount, bond, minutes, title} → a testnet promise from the demo merchant's side
    if (req.method === "POST" && path === "/promises") {
      const b = await body(req);
      const minutes = Number(b.minutes);
      if (!(minutes >= 2 && minutes <= 1440)) return send(res, 400, { error: "the deadline must be 2 minutes to a day away" });
      const [signer, customer] = [await testWallet("relayer"), (await testWallet("customer")).publicKey()];
      const made = await exclusive(() =>
        makePromise(signer, {
          network: "testnet",
          payTo: customer,
          asset: { code: "" },
          amount: String(b.amount ?? ""),
          title: String(b.title ?? "Refund").slice(0, 60),
          deadline: Math.floor(Date.now() / 1000) + Math.round(minutes * 60),
          grace: 900,
          beneficiary: customer,
          bondXlm: String(b.bond ?? ""),
        }),
      );
      return send(res, 201, { promise: promiseView(made.result), tx: made.hash });
    }

    const act = /^\/promises\/(\d+)\/(pay|keep|claim)$/.exec(path);
    if (req.method === "GET" && /^\/promises\/\d+$/.test(path)) {
      const p = await getPromise(Number(path.split("/")[2]));
      return send(res, 200, { promise: promiseView(p), payment: p.tx ?? (p.state === "open" ? await findPayment(p) : undefined) });
    }
    if (req.method === "POST" && act) {
      const id = Number(act[1]);
      const p = await getPromise(id);
      // POST /promises/:id/pay → the demo merchant makes the promised payment
      if (act[2] === "pay") return send(res, 200, { tx: await payFromTestWallet(p, await testWallet("merchant")) });
      // POST /promises/:id/claim → the bond of a broken promise goes to its beneficiary
      if (act[2] === "claim") {
        const signer = await testWallet("relayer");
        const sent = await exclusive(() => claimPromise(id, signer));
        return send(res, 200, { promise: promiseView(sent.result), tx: sent.hash });
      }
      // POST /promises/:id/keep → job: proves the payment and returns the bond
      return run(res, async (step) => {
        const hash = await findPayment(p);
        if (!hash) throw new Error("no payment with this promise's memo has landed yet");
        await waitForArchive(p.network, (await findTx(NETWORKS[p.network], hash)).ledger, step);
        const signer = await testWallet("relayer");
        const sent = await exclusive(() => keepPromise(id, hash, signer, step));
        return { promise: promiseView(sent.result), tx: sent.hash };
      });
    }

    // GET /activity → what the contracts did lately, newest first
    if (req.method === "GET" && path === "/activity") {
      const names: Record<string, string> = {
        [deployment.registries.testnet]: "testnet",
        [deployment.registries.mainnet]: "mainnet",
        [deployment.checkout]: "checkout",
        [deployment.tape]: "tape",
        [deployment.pledge]: "pledge",
      };
      const events = await cached("activity", 20_000, () => recentEvents(Object.keys(names), 6_373_000));
      return send(res, 200, {
        events: events
          .map((e) => ({ source: names[e.contract], at: e.at, tx: e.tx, ...describe(e) }))
          .reverse()
          .slice(0, 40),
      });
    }

    // GET /wallets → the demo accounts' public keys
    if (req.method === "GET" && path === "/wallets") {
      const names: WalletName[] = ["merchant", "customer"];
      const keys = await Promise.all(names.map(async (n) => [n, (await testWallet(n)).publicKey()]));
      return send(res, 200, Object.fromEntries(keys));
    }

    send(res, 404, { error: `no route ${req.method} ${path}` });
  } catch (e) {
    if (e instanceof BadLie) return send(res, 400, { error: e.message });
    console.error(req.method, path, e);
    send(res, 500, { error: friendly(e as Error) });
  }
}
