#!/usr/bin/env node
// The `hindsight` command.

import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import {
  certifyLedger,
  deployment,
  explorer,
  findPayment,
  findTx,
  formatPrice,
  fromStroops,
  getFeed,
  getInvoice,
  getPrice,
  getPromise,
  keepPromise,
  NETWORKS,
  openInvoice,
  payLink,
  proveCall,
  proveTransaction,
  rescueInvoice,
  settleInvoice,
  testWallet,
  transactionFacts,
  txProof,
  type NetworkName,
  type Step,
} from "./index.ts";

const USAGE = `hindsight: prove Stellar transactions to Soroban contracts

  hindsight prove <hash>              prove a transaction; prints what the contract returned
  hindsight call <hash>               prove a contract call with its events
  hindsight certify <ledger>          certify a ledger from validator signatures
  hindsight proof <hash> [-o file]    write the proof your own contract passes to prove_tx
  hindsight invoice open <amount> --to G... [--asset CODE:ISSUER] [--title text]
  hindsight invoice show <id>
  hindsight invoice settle <id> [payment hash]
  hindsight invoice rescue <id> <payment hash>    for a payment sent without its memo
  hindsight promise show <id>
  hindsight promise keep <id> <payment hash>
  hindsight price <feed>              the latest price of a feed
  hindsight contracts                 contract addresses

  -n, --network   mainnet (default for prove, call, certify, proof), testnet or mainnet-2026-02
  -s, --submit    also record the registry's answer in a testnet transaction
      --json      print JSON only

Fees are paid on testnet by a throwaway wallet made on first use in ~/.hindsight,
or by HINDSIGHT_RELAYER_SECRET. A rescue is signed by HINDSIGHT_CUSTOMER_SECRET,
the account that sent the payment.`;

const { values: o, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    network: { type: "string", short: "n" },
    submit: { type: "boolean", short: "s" },
    json: { type: "boolean" },
    out: { type: "string", short: "o" },
    to: { type: "string" },
    asset: { type: "string" },
    title: { type: "string" },
    help: { type: "boolean", short: "h" },
  },
});

class Usage extends Error {}

const onStep = (s: Step) => {
  if (!o.json) console.error(`• ${s.text}${s.tx ? `\n  ${explorer("tx", s.tx)}` : ""}`);
};
const plain = (_k: string, v: unknown) => {
  if (typeof v === "bigint") return v.toString();
  const b = v as { type?: string; data?: number[] } | null;
  return b?.type === "Buffer" && Array.isArray(b.data) ? Buffer.from(b.data).toString("hex") : v;
};
const print = (v: unknown) => console.log(JSON.stringify(v, plain, 2));

function network(fallback: NetworkName): NetworkName {
  const n = o.network ?? fallback;
  if (!(n in NETWORKS)) throw new Usage(`unknown network ${n}`);
  return n as NetworkName;
}
function hashArg(s: string | undefined): string {
  if (!s || !/^[0-9a-f]{64}$/i.test(s)) throw new Usage("give a 64-character transaction hash");
  return s.toLowerCase();
}
function numberArg(s: string | undefined, what: string): number {
  if (!s || !/^\d+$/.test(s)) throw new Usage(`give ${what}`);
  return Number(s);
}
const invoiceView = async (id: number) => {
  const inv = await getInvoice(id);
  return { ...inv, amount: fromStroops(inv.amount), payLink: payLink(inv) };
};

async function invoice([action, a, b]: string[]) {
  if (action === "open") {
    if (!a || !o.to) throw new Usage("give an amount and --to");
    const [code = "", issuer] = (o.asset ?? "").split(":");
    const sent = await openInvoice(await testWallet("relayer"), { network: network("testnet"), payTo: o.to, asset: { code, issuer }, amount: a, title: o.title ?? "Invoice" });
    return print({ ...(await invoiceView(sent.result.id)), openedBy: sent.hash });
  }
  const id = numberArg(a, "an invoice number");
  if (action === "show") return print(await invoiceView(id));
  if (action === "settle") {
    const hash = b ? hashArg(b) : await findPayment(await getInvoice(id));
    if (!hash) throw new Error("no payment with this invoice's memo has reached its account yet");
    return print(await settleInvoice(id, hash, await testWallet("relayer"), onStep));
  }
  if (action === "rescue") return print(await rescueInvoice(id, hashArg(b), await testWallet("customer"), await testWallet("relayer"), onStep));
  throw new Usage("invoice open, show, settle or rescue");
}

async function promise([action, a, b]: string[]) {
  const id = numberArg(a, "a promise number");
  if (action === "show") return print(await getPromise(id));
  if (action === "keep") return print(await keepPromise(id, hashArg(b), await testWallet("relayer"), onStep));
  throw new Usage("promise show or keep");
}

const commands: Record<string, (args: string[]) => Promise<unknown> | void> = {
  async prove([h]) {
    const r = await proveTransaction(network("mainnet"), hashArg(h), await testWallet("relayer"), { submit: o.submit, onStep });
    print({ registry: r.registry, ...transactionFacts(r.proven), provenBy: r.proveTx });
  },
  async call([h]) {
    const r = await proveCall(network("mainnet"), hashArg(h), await testWallet("relayer"), { submit: o.submit, onStep });
    print({ ...transactionFacts(r.proven.tx), returnValueXdr: r.proven.return_value, events: r.proven.events, provenBy: r.proveTx });
  },
  async certify([seq]) {
    print(await certifyLedger(network("mainnet"), numberArg(seq, "a ledger number"), await testWallet("relayer"), onStep));
  },
  async proof([h]) {
    const net = network("mainnet");
    const found = await findTx(NETWORKS[net], hashArg(h));
    const body = JSON.stringify({ registry: deployment.registries[net], ledger: found.ledger, proof: await txProof(net, found) }, plain, 2);
    if (!o.out) return console.log(body);
    writeFileSync(o.out, body + "\n");
    console.error(`Wrote ${o.out}. The registry must have certified ledger ${found.ledger}: hindsight certify ${found.ledger} -n ${net}`);
  },
  invoice,
  promise,
  async price([id]) {
    const n = numberArg(id, "a feed number");
    const [feed, p] = [await getFeed(n), await getPrice(n)];
    const price = p && { price: formatPrice(p.price), low: formatPrice(p.low), high: formatPrice(p.high), ledger: p.ledger, at: new Date(Number(p.timestamp) * 1000).toISOString(), volume: fromStroops(BigInt(p.volume)), fills: p.fills };
    print({ pair: `${feed.base.code || "XLM"}/${feed.quote.code || "XLM"}`, network: feed.network, windowLedgers: feed.window, latest: price ?? null });
  },
  contracts: () => print(deployment),
};

const [command = "", ...args] = positionals;
try {
  if (o.help || !commands[command]) {
    console.log(USAGE);
    process.exitCode = o.help || !command ? 0 : 2;
  } else await commands[command](args);
} catch (e) {
  console.error((e as Error).message.split("\n")[0]);
  process.exitCode = e instanceof Usage ? 2 : 1;
}
