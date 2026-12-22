// The API behind the web app: mounted by vite.config.ts at /api locally, and
// run as one Vercel function (server/vercel.ts) when hosted. Proving needs
// history archive files (no CORS) and a funded testnet key, so it runs in
// Node. Long work streams its steps back in the response itself.

import type { IncomingMessage, ServerResponse } from "node:http";
import { StrKey } from "@stellar/stellar-sdk";
import { archivedLedger, deployment, findTx, latestLedger, read, recentEvents, testWallet, type ChainEvent, type WalletName } from "../src/core/chain.ts";
import {
  findPayment,
  fromStroops,
  getInvoice,
  getReceipt,
  invoiceCount,
  openInvoice,
  payFromTestWallet,
  payLink,
  settleInvoice,
  type Invoice,
} from "../src/core/checkout.ts";
import { ensureArchived, proveCall, proveTransaction, type Step } from "../src/core/hindsight.ts";
import { NETWORKS, type NetworkName } from "../src/core/networks.ts";
import { checkpointOf } from "../src/core/proof.ts";

// ---- Runs -----------------------------------------------------------------

/**
 * One relayer key sends every transaction from this process, and staging
 * keys its state by that key, so chain writes run one at a time. Waiting for
 * the archive happens outside the lock.
 */
let chainLock: Promise<unknown> = Promise.resolve();
function exclusive<T>(work: () => Promise<T>): Promise<T> {
  const run = chainLock.then(work, work);
  chainLock = run.catch(() => {});
  return run;
}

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
function describe(e: ChainEvent): { kind: string; id?: number; ledger?: number; memo?: string; amount?: string; payment?: string } {
  const t = e.topics as Record<string, unknown>[];
  const kind = String(t[0]?.symbol ?? "event");
  const v = e.value as Record<string, unknown>;
  if (kind === "certified") return { kind, ledger: Number(t[1]?.u32) };
  if (kind === "opened") return { kind, id: Number(t[1]?.u32), memo: String(v.u64 ?? "") };
  if (kind === "paid") {
    const [payment, , amount] = (v.vec as Record<string, unknown>[]) ?? [];
    return { kind, id: Number(t[1]?.u32), payment: String(payment?.bytes ?? ""), amount: fromStroops(BigInt(String(amount?.i64 ?? 0))) };
  }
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

function invoiceView(inv: Invoice) {
  return { ...inv, amountText: fromStroops(inv.amount), payLink: payLink(inv) };
}

// ---- Routes -----------------------------------------------------------------

export async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/", "http://local");
  const path = url.pathname.replace(/^\/api/, "");
  try {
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
      const hash = await payFromTestWallet(invoice, await testWallet("customer"));
      return send(res, 200, { tx: hash });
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

    // GET /invoices → the newest invoices, for the dashboard
    if (req.method === "GET" && path === "/invoices") {
      const count = await invoiceCount();
      const ids = Array.from({ length: Math.min(count, 12) }, (_, i) => count - i);
      const list = await Promise.all(ids.map(async (id) => invoiceView(await getInvoice(id))));
      return send(res, 200, { count, invoices: list });
    }

    // GET /activity → what the registries and Checkout did lately, newest first
    if (req.method === "GET" && path === "/activity") {
      const names: Record<string, string> = {
        [deployment.registries.testnet]: "testnet",
        [deployment.registries.mainnet]: "mainnet",
        [deployment.checkout]: "checkout",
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
    send(res, 500, { error: friendly(e as Error) });
  }
}
