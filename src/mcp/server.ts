// The MCP server: Hindsight as tools an AI agent can call. Served over stdio
// by the npm package and over HTTP at /api/mcp.

import { McpServer } from "@modelcontextprotocol/server";
import { StrKey } from "@stellar/stellar-sdk";
import * as z from "zod/v4";
import { archivedLedger, exclusive, explorer, findTx, latestLedger, NotYetArchived, read, testWallet } from "../core/chain.ts";
import {
  findPayment,
  fromStroops,
  getInvoice,
  getReceipt,
  openInvoice,
  payFromTestWallet,
  payLink,
  rescueInvoice,
  settleInvoice,
  type InvoiceAsset,
} from "../core/checkout.ts";
import { ensureArchived, proveCall, proveTransaction, type Step } from "../core/hindsight.ts";
import { NETWORKS, type NetworkName } from "../core/networks.ts";
import { claimPromise, getPromise, keepPromise, makePromise } from "../core/pledge.ts";
import { feedCount, formatPrice, getFeed, getPrice, quotePrice, updatePrice, type Price } from "../core/tape.ts";
import { transactionFacts } from "../sdk/facts.ts";

// ---- Long work --------------------------------------------------------------

/** Clients give up on a call after about a minute, so answer before that. */
const ANSWER_WITHIN = 15_000;

interface Job {
  steps: Step[];
  done: Promise<unknown>;
}
const jobs = new Map<string, Job>();

/** Tells the host that work goes on after the answer. Without it, a serverless host freezes the job mid-transaction. */
let keepAlive: (work: Promise<unknown>) => void = () => {};

/**
 * Proving can take minutes. A call that is not done in time returns its steps
 * so far, and the same call joins the work again. Nothing is lost if this
 * process stops: what a contract has certified or recorded stays done.
 */
async function long(key: string, work: (step: (s: Step) => void) => Promise<unknown>) {
  let job = jobs.get(key);
  if (!job) {
    const steps: Step[] = [];
    job = { steps, done: work((s) => steps.push(s)) };
    jobs.set(key, job);
    keepAlive(job.done.catch(() => {}));
    const forget = () => setTimeout(() => jobs.delete(key), 60_000).unref();
    job.done.then(forget, () => jobs.delete(key));
  }
  const late = Symbol();
  let timer: NodeJS.Timeout | undefined;
  const result = await Promise.race([job.done, new Promise((r) => (timer = setTimeout(r, ANSWER_WITHIN, late)))]).finally(() => clearTimeout(timer));
  const steps = job.steps.map((s) => ({ text: s.text, transaction: s.tx && explorer("tx", s.tx) }));
  if (result === late) return answer({ status: "running", next: "Call this tool again with the same arguments to get the result.", steps });
  return answer({ status: "done", result, steps });
}

/**
 * A repeated call can reach another server that is doing the same work, and
 * only one of them gets to finish it. `done` answers from the chain: before
 * starting, and again if the work fails.
 */
async function once<T>(done: () => Promise<T | undefined>, work: () => Promise<T>): Promise<T> {
  const before = await done();
  if (before) return before;
  try {
    return await work();
  } catch (e) {
    const after = await done();
    if (after) return after;
    throw e;
  }
}

/** The invoice, if this payment is the one that settled it. */
async function settledBy(invoice: number, payment: string) {
  const view = await invoiceView(invoice);
  return view.receipt?.tx === payment ? view : undefined;
}

/** The promise, if this payment is the one that kept it. */
async function keptBy(promise: number, payment: string) {
  const view = await promiseView(promise);
  return view.state === "kept" && view.tx === payment ? view : undefined;
}

// ---- Answers ----------------------------------------------------------------

function answer(value: unknown) {
  const text = JSON.stringify(
    value,
    (_k, v) => {
      if (typeof v === "bigint") return v.toString();
      return v?.type === "Buffer" && Array.isArray(v.data) ? Buffer.from(v.data).toString("hex") : v;
    },
    2,
  );
  return { content: [{ type: "text" as const, text }], structuredContent: JSON.parse(text) as Record<string, unknown> };
}

/** Runs a tool and turns a failure into something the agent can act on. */
const guard =
  <A>(work: (args: A) => Promise<ReturnType<typeof answer>>) =>
  async (args: A) => {
    try {
      return await work(args);
    } catch (e) {
      console.error(e); // stderr: stdout carries the protocol
      const text = String((e as Error).message ?? e).split("\n")[0]!;
      const next = e instanceof NotYetArchived ? " Wait that long, then call this tool again with the same arguments." : "";
      const refused = /Error\(Contract, #(\d+)\)\s*(\w+)?/.exec(text);
      return { isError: true, content: [{ type: "text" as const, text: refused ? `The contract refused: ${refused[2] ?? refused[1]}.` : text + next }] };
    }
  };

async function invoiceView(id: number) {
  const inv = await getInvoice(id);
  const receipt = inv.paid ? await getReceipt(id) : undefined;
  return {
    ...inv,
    asset: assetText(inv.asset),
    amount: fromStroops(inv.amount),
    openedAt: when(inv.opened),
    payLink: payLink(inv),
    receipt: receipt && { ...receipt, amount: fromStroops(receipt.amount), closeTime: when(receipt.closeTime) },
    paymentSeen: receipt ? undefined : ((await findPayment(inv)) ?? null),
  };
}

async function promiseView(id: number) {
  const p = await getPromise(id);
  return {
    ...p,
    asset: assetText(p.asset),
    amount: fromStroops(p.amount),
    bondXlm: fromStroops(p.bond),
    openedAt: when(p.opened),
    deadline: when(p.deadline),
    claimableFrom: when(p.deadline + p.grace),
  };
}

const priceView = (p: Price) => ({
  price: formatPrice(p.price),
  low: formatPrice(p.low),
  high: formatPrice(p.high),
  ledger: p.ledger,
  at: when(Number(p.timestamp)),
  volume: fromStroops(BigInt(p.volume)),
  fills: p.fills,
});

const when = (seconds: number) => new Date(seconds * 1000).toISOString();
const assetText = (a: InvoiceAsset) => (a.code ? `${a.code}:${a.issuer}` : "XLM");
function parseAsset(s: string): InvoiceAsset {
  if (s === "XLM") return { code: "" };
  const [code, issuer] = s.split(":");
  return { code: code!, issuer };
}

/** Finds a transaction and waits for nothing: says how long if its ledger is not archived yet. */
async function archived(network: NetworkName, hash: string) {
  const found = await findTx(NETWORKS[network], hash);
  await ensureArchived(network, found.ledger);
}

// ---- Arguments --------------------------------------------------------------

const Network = z
  .enum(Object.keys(NETWORKS) as [NetworkName, ...NetworkName[]])
  .describe("The network the transaction is on. Use mainnet-2026-02 for mainnet ledgers from around February 2026, when the validators were different.");
const Hash = z.string().regex(/^[0-9a-fA-F]{64}$/).transform((h) => h.toLowerCase()).describe("Transaction hash, 64 hex characters");
const Account = z.string().refine((s) => StrKey.isValidEd25519PublicKey(s), "must be a G... account").describe("A G... account");
const Amount = z.string().regex(/^\d+(\.\d{1,7})?$/).describe('Amount in whole units, for example "12.5"');
const AssetArg = z
  .string()
  .refine((s) => s === "XLM" || (/^[A-Za-z0-9]{1,12}:G/.test(s) && StrKey.isValidEd25519PublicKey(s.split(":")[1]!)), "must be XLM or CODE:ISSUER")
  .default("XLM")
  .describe("XLM, or CODE:ISSUER");
const Id = z.number().int().min(1);

const READS = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };
const WRITES = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true };
const OPENS = { ...WRITES, idempotentHint: false };

const INSTRUCTIONS = `Hindsight proves Stellar history to Soroban contracts. A registry contract on testnet checks the validators' own signatures, so a proven answer does not rest on any server, this one included.
Everything is written to testnet and paid for by a throwaway testnet wallet. Mainnet is only read.
A payment can be proven 2 to 6 minutes after it lands, once the history archive publishes its ledger. Tools that prove something may answer status "running": call again with the same arguments.`;

export function createServer(host: { keepAlive?: typeof keepAlive } = {}): McpServer {
  if (host.keepAlive) keepAlive = host.keepAlive;
  const server = new McpServer({ name: "hindsight-stellar-mcp", version: "0.1.0" }, { instructions: INSTRUCTIONS });

  server.registerTool(
    "hindsight_status",
    {
      title: "Registry status",
      description: "Shows each registry's address, trust threshold, newest certified ledger, and how far the history archive has published. Use it to see whether a recent ledger can be proven yet.",
      annotations: READS,
    },
    guard(async () =>
      answer({
        networks: await Promise.all(
          (Object.keys(NETWORKS) as NetworkName[]).map(async (n) => {
            const [latest, archive, newest] = await Promise.all([latestLedger(NETWORKS[n]), archivedLedger(NETWORKS[n]), read<number>(n, "newest")]);
            const { threshold, orgs } = NETWORKS[n].trust;
            return { network: n, latestLedger: latest, archivedThrough: archive, newestCertified: newest, trust: `${threshold} of ${orgs.length} organizations` };
          }),
        ),
      }),
    ),
  );

  server.registerTool(
    "hindsight_prove_transaction",
    {
      title: "Prove a transaction",
      description:
        "Has the registry contract prove a Stellar transaction: whether it succeeded, when, who paid whom, how much, in which asset and with which memo. Use it when you must be certain a payment happened and not just trust an API. Certifies the ledger first if needed, which takes up to a few minutes on mainnet.",
      inputSchema: z.strictObject({ network: Network, hash: Hash }),
      annotations: WRITES,
    },
    guard(async ({ network, hash }) => {
      await archived(network, hash);
      return long(`prove ${network} ${hash}`, async (step) => {
        const signer = await testWallet("relayer");
        const r = await exclusive(() => proveTransaction(network, hash, signer, { submit: true, onStep: step }));
        return { registry: explorer("contract", r.registry), provenBy: explorer("tx", r.proveTx!), ...transactionFacts(r.proven) };
      });
    }),
  );

  server.registerTool(
    "hindsight_prove_call",
    {
      title: "Prove a contract call",
      description:
        "Has the registry contract prove a Soroban contract call with its return value and every event it emitted (as XDR hex). Works for calls from about the last week. For ordinary payments use hindsight_prove_transaction.",
      inputSchema: z.strictObject({ network: Network, hash: Hash }),
      annotations: WRITES,
    },
    guard(async ({ network, hash }) => {
      await archived(network, hash);
      return long(`call ${network} ${hash}`, async (step) => {
        const signer = await testWallet("relayer");
        const r = await exclusive(() => proveCall(network, hash, signer, { submit: true, onStep: step }));
        return { provenBy: explorer("tx", r.proveTx!), ...transactionFacts(r.proven.tx), returnValueXdr: r.proven.return_value, events: r.proven.events };
      });
    }),
  );

  server.registerTool(
    "hindsight_open_invoice",
    {
      title: "Open an invoice",
      description:
        "Opens an invoice on the Checkout contract that anyone can pay from any wallet or exchange. Returns the memo the payment must carry and a pay link. The invoice settles from a proof of the payment, so neither side has to trust a server. Each call opens a new invoice.",
      inputSchema: z.strictObject({
        network: Network.describe("Where the payer pays: testnet or mainnet"),
        pay_to: Account.describe("The G... account that receives the payment"),
        amount: Amount,
        asset: AssetArg,
        title: z.string().min(1).max(60).describe("What the invoice is for"),
      }),
      annotations: OPENS,
    },
    guard(async (a) => {
      const signer = await testWallet("relayer");
      const sent = await exclusive(() => openInvoice(signer, { network: a.network, payTo: a.pay_to, asset: parseAsset(a.asset), amount: a.amount, title: a.title }));
      return answer({ ...(await invoiceView(sent.result.id)), openedBy: explorer("tx", sent.hash) });
    }),
  );

  server.registerTool(
    "hindsight_get_invoice",
    {
      title: "Look up an invoice",
      description: "Shows an invoice, its receipt if it is paid, and otherwise the hash of a payment that has landed but is not settled yet (paymentSeen).",
      inputSchema: z.strictObject({ invoice: Id.describe("Invoice number") }),
      annotations: READS,
    },
    guard(async ({ invoice }) => answer(await invoiceView(invoice))),
  );

  server.registerTool(
    "hindsight_pay_invoice",
    {
      title: "Pay an invoice from the test wallet",
      description: "Pays an unpaid testnet XLM invoice from this server's throwaway testnet wallet. For trying the flow; it cannot spend real money. Each call sends a payment.",
      inputSchema: z.strictObject({ invoice: Id.describe("Invoice number") }),
      annotations: OPENS,
    },
    guard(async ({ invoice }) => {
      const inv = await getInvoice(invoice);
      if (inv.paid) throw new Error(`invoice ${invoice} is already paid`);
      const seen = await findPayment(inv);
      if (seen) throw new Error(`a payment for invoice ${invoice} has already landed (${seen}). Settle it with hindsight_settle_invoice.`);
      const hash = await payFromTestWallet(inv, await testWallet("customer"));
      return answer({ payment: hash, transaction: explorer("tx", hash), next: "Call hindsight_settle_invoice in 2 to 6 minutes." });
    }),
  );

  server.registerTool(
    "hindsight_settle_invoice",
    {
      title: "Settle an invoice",
      description: "Proves the payment for an invoice and marks it paid on-chain. Finds the payment by its memo unless you give its hash. If the payment was sent without the memo, use hindsight_rescue_invoice.",
      inputSchema: z.strictObject({ invoice: Id.describe("Invoice number"), payment: Hash.optional() }),
      annotations: WRITES,
    },
    guard(async ({ invoice, payment }) => {
      const inv = await getInvoice(invoice);
      if (inv.paid) return answer({ status: "done", result: await invoiceView(invoice) });
      const hash = payment ?? (await findPayment(inv));
      if (!hash) throw new Error(`no payment with memo ${inv.memo} has reached ${inv.payTo} yet`);
      await archived(inv.network, hash);
      return long(`settle ${invoice} ${hash}`, async (step) => {
        const signer = await testWallet("relayer");
        return once(
          () => settledBy(invoice, hash),
          async () => {
            const sent = await exclusive(() => settleInvoice(invoice, hash, signer, step));
            return { settledBy: explorer("tx", sent.hash), ...(await invoiceView(invoice)) };
          },
        );
      });
    }),
  );

  server.registerTool(
    "hindsight_rescue_invoice",
    {
      title: "Rescue a payment sent without its memo",
      description:
        "Settles an invoice from a payment that had no memo or the wrong one. The account that sent the payment must sign, so this works for payments from this server's own testnet wallet (or the account in HINDSIGHT_CUSTOMER_SECRET). It cannot help with a withdrawal from an exchange, because the exchange is the sender.",
      inputSchema: z.strictObject({ invoice: Id.describe("Invoice number"), payment: Hash }),
      annotations: WRITES,
    },
    guard(async ({ invoice, payment }) => {
      const inv = await getInvoice(invoice);
      await archived(inv.network, payment);
      return long(`rescue ${invoice} ${payment}`, async (step) => {
        const [payer, signer] = [await testWallet("customer"), await testWallet("relayer")];
        return once(
          () => settledBy(invoice, payment),
          async () => {
            const sent = await exclusive(() => rescueInvoice(invoice, payment, payer, signer, step));
            return { settledBy: explorer("tx", sent.hash), ...(await invoiceView(invoice)) };
          },
        );
      });
    }),
  );

  server.registerTool(
    "hindsight_list_feeds",
    {
      title: "List price feeds",
      description: "Lists the price feeds on the Tape contract with each one's rules and latest price. Prices come from every order book and pool trade in proven ledgers, not from a reporter. Trades inside Soroban contracts are not counted.",
      inputSchema: z.strictObject({ limit: z.number().int().min(1).max(20).default(10), offset: z.number().int().min(0).default(0) }),
      annotations: READS,
    },
    guard(async ({ limit, offset }) => {
      const total = await feedCount();
      const ids = Array.from({ length: Math.max(0, Math.min(limit, total - offset)) }, (_, i) => offset + i + 1);
      const feeds = await Promise.all(
        ids.map(async (id) => {
          const [f, p] = await Promise.all([getFeed(id), getPrice(id)]);
          return {
            feed: id,
            pair: `${assetText(f.base)} / ${assetText(f.quote)}`,
            network: f.network,
            windowLedgers: f.window,
            minVolume: fromStroops(f.minVolume),
            maxSpreadPercent: f.maxSpread / 100,
            latest: p ? priceView(p) : null,
          };
        }),
      );
      const next = offset + feeds.length;
      return answer({ total, feeds, ...(next < total && { next_offset: next }) });
    }),
  );

  server.registerTool(
    "hindsight_quote_price",
    {
      title: "Quote a price at a ledger",
      description: "Asks the Tape contract for a feed's price over the window ending at a ledger, from trades already recorded. Refuses with TooThin if too little traded, Unsteady if prices disagree too much, or Gap if ledgers are missing (record them with hindsight_update_price).",
      inputSchema: z.strictObject({ feed: Id.describe("Feed number, from hindsight_list_feeds"), ledger: Id.describe("Last ledger of the window") }),
      annotations: READS,
    },
    guard(async ({ feed, ledger }) => answer(priceView(await quotePrice(feed, ledger)))),
  );

  server.registerTool(
    "hindsight_update_price",
    {
      title: "Update a price feed",
      description: "Proves the newest archived ledgers in which the pair traded enough, records their trades and publishes a fresh price for a feed. Takes a few minutes, so expect status \"running\" and call again.",
      inputSchema: z.strictObject({ feed: Id.describe("Feed number, from hindsight_list_feeds") }),
      annotations: WRITES,
    },
    guard(async ({ feed }) =>
      long(`price ${feed}`, async (step) => {
        const signer = await testWallet("relayer");
        const r = await exclusive(() => updatePrice(feed, signer, step));
        return { publishedBy: r.hash ? explorer("tx", r.hash) : "already up to date", ...priceView(r.price) };
      }),
    ),
  );

  server.registerTool(
    "hindsight_make_promise",
    {
      title: "Promise a payment, backed by a bond",
      description:
        "Locks a testnet XLM bond from this server's wallet behind a promise to pay someone by a deadline: a refund, a payout, a delivery fee. Proof of the payment returns the bond. If no proof comes, the beneficiary gets the bond. Each call makes a new promise.",
      inputSchema: z.strictObject({
        network: Network.describe("Where the promised payment will be made"),
        pay_to: Account.describe("The G... account to be paid"),
        amount: Amount,
        asset: AssetArg,
        beneficiary: Account.describe("The G... account that gets the bond if the promise is broken"),
        bond_xlm: Amount.describe("Testnet XLM to lock"),
        minutes: z.number().int().min(2).max(60 * 24 * 30).describe("Minutes from now until the payment is due"),
        title: z.string().min(1).max(60),
      }),
      annotations: OPENS,
    },
    guard(async (a) => {
      const signer = await testWallet("relayer");
      const sent = await exclusive(() =>
        makePromise(signer, {
          network: a.network,
          payTo: a.pay_to,
          asset: parseAsset(a.asset),
          amount: a.amount,
          title: a.title,
          deadline: Math.floor(Date.now() / 1000) + a.minutes * 60,
          grace: 1800,
          beneficiary: a.beneficiary,
          bondXlm: a.bond_xlm,
        }),
      );
      return answer({ ...(await promiseView(sent.result.id)), madeBy: explorer("tx", sent.hash) });
    }),
  );

  server.registerTool(
    "hindsight_get_promise",
    {
      title: "Look up a promise",
      description: "Shows a promise: what must be paid, with which memo, by when, the bond, and whether it is open, kept or broken.",
      inputSchema: z.strictObject({ promise: Id.describe("Promise number") }),
      annotations: READS,
    },
    guard(async ({ promise }) => answer(await promiseView(promise))),
  );

  server.registerTool(
    "hindsight_keep_promise",
    {
      title: "Prove a promise was kept",
      description: "Proves the promised payment and returns the bond to whoever locked it. The payment must carry the promise's memo and have landed before the deadline.",
      inputSchema: z.strictObject({ promise: Id.describe("Promise number"), payment: Hash }),
      annotations: WRITES,
    },
    guard(async ({ promise, payment }) => {
      const { network } = await getPromise(promise);
      await archived(network, payment);
      return long(`keep ${promise} ${payment}`, async (step) => {
        const signer = await testWallet("relayer");
        return once(
          () => keptBy(promise, payment),
          async () => {
            const sent = await exclusive(() => keepPromise(promise, payment, signer, step));
            return { keptBy: explorer("tx", sent.hash), ...(await promiseView(promise)) };
          },
        );
      });
    }),
  );

  server.registerTool(
    "hindsight_claim_promise",
    {
      title: "Claim a broken promise's bond",
      description: "Pays the bond of an unkept promise to its beneficiary. Works only after the deadline and grace period (claimableFrom in hindsight_get_promise). Anyone may call it; the money only ever goes to the beneficiary.",
      inputSchema: z.strictObject({ promise: Id.describe("Promise number") }),
      annotations: WRITES,
    },
    guard(async ({ promise }) => {
      const signer = await testWallet("relayer");
      const sent = await exclusive(() => claimPromise(promise, signer));
      return answer({ claimedBy: explorer("tx", sent.hash), ...(await promiseView(promise)) });
    }),
  );

  return server;
}
