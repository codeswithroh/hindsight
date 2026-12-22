// Everything that touches a network: history archives, Stellar RPC and
// Horizon for reading, and the Hindsight registries on testnet for writing.
// Node only (the web app reaches it through its local server).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { gunzipSync } from "node:zlib";
import { Keypair } from "@stellar/stellar-sdk";
import { basicNodeSigner, Client, Spec, type AssembledTransaction } from "@stellar/stellar-sdk/contract";
import deployment from "../../deployments/testnet.json" with { type: "json" };
import specs from "./spec.json" with { type: "json" };
import { HOME, NETWORKS, type Network, type NetworkName } from "./networks.ts";
import { archivePath } from "./proof.ts";

export { deployment };

const ROOT = join(dirname(new URL(import.meta.url).pathname), "..", "..");
// On Vercel only /tmp is writable, and each instance keeps its own cache.
const CACHE = process.env.VERCEL ? "/tmp/hindsight-archive" : join(ROOT, ".cache", "archive");

export const explorer = (kind: "tx" | "contract" | "account", id: string) =>
  `https://stellar.expert/explorer/testnet/${kind}/${id}`;

export class NotYetArchived extends Error {}

/** One decompressed history archive file. Files never change once published, so they are cached on disk. */
export async function archiveFile(net: Network, category: string, checkpoint: number): Promise<Uint8Array> {
  const path = archivePath(category, checkpoint);
  const cached = join(CACHE, net.name, path.replace(/\.gz$/, ""));
  if (existsSync(cached)) return new Uint8Array(readFileSync(cached));
  const res = await retry(() => fetch(`${net.archive}/${path}`));
  if (res.status === 404 || res.status === 403) {
    throw new NotYetArchived(`${net.name} checkpoint ${checkpoint} is not in the history archive yet`);
  }
  if (!res.ok) throw new Error(`history archive answered ${res.status} for ${path}`);
  const raw = new Uint8Array(gunzipSync(new Uint8Array(await res.arrayBuffer())));
  mkdirSync(dirname(cached), { recursive: true });
  writeFileSync(cached, raw);
  return raw;
}

/** The newest ledger the history archive has published. */
export async function archivedLedger(net: Network): Promise<number> {
  const res = await retry(() => fetch(`${net.archive}/.well-known/stellar-history.json`, { cache: "no-store" }));
  return (await res.json()).currentLedger;
}

async function rpcCall<T>(net: Network, method: string, params?: unknown): Promise<T> {
  const res = await retry(() =>
    fetch(net.rpc, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
  );
  const body = await res.json();
  if (body.error) throw new Error(`${net.name} RPC ${method}: ${body.error.message}`);
  return body.result as T;
}

export async function latestLedger(net: Network): Promise<number> {
  return (await rpcCall<{ sequence: number }>(net, "getLatestLedger")).sequence;
}

export interface FoundTx {
  hash: string;
  ledger: number;
  envelope: string;
  /** TransactionMeta, base64. Only for transactions still in the RPC's window (about a week). */
  meta?: string;
}

/** Where a transaction landed and its envelope: from RPC if recent, otherwise from Horizon. */
export async function findTx(net: Network, hash: string): Promise<FoundTx> {
  const r = await rpcCall<{ status: string; ledger?: number; envelopeXdr?: string; resultMetaXdr?: string }>(
    net,
    "getTransaction",
    { hash },
  );
  if (r.status === "SUCCESS" || r.status === "FAILED") {
    return { hash, ledger: r.ledger!, envelope: r.envelopeXdr!, meta: r.resultMetaXdr };
  }
  const res = await retry(() => fetch(`${net.horizon}/transactions/${hash}`));
  if (res.status === 404) throw new Error(`no ${net.name} transaction ${hash}`);
  if (!res.ok) throw new Error(`Horizon answered ${res.status}`);
  const h = await res.json();
  return { hash, ledger: h.ledger, envelope: h.envelope_xdr };
}

/** The public servers drop a request now and then. Only for reads. */
export async function retry<T>(call: () => Promise<T>): Promise<T> {
  for (let tries = 1; ; tries++) {
    try {
      return await call();
    } catch (e) {
      if (tries === 4 || !/fetch|network|timeout|ECONNRESET|socket|Account not found/i.test(String(e))) throw e;
      await new Promise((r) => setTimeout(r, tries * 800));
    }
  }
}

// ---- The contracts ----------------------------------------------------

/** A registry, named by the network whose ledgers it certifies, or Checkout. */
export type Target = NetworkName | "checkout";

const specs_ = { hindsight: numberErrors(new Spec(specs.hindsight)), checkout: numberErrors(new Spec(specs.checkout)) };

/** The SDK reports a contract error by its doc comment; report the number and name too. */
function numberErrors(s: Spec): Spec {
  const cases = s.errorCases().map((c) => ({ ...c, value: c.value, doc: `Error(Contract, #${c.value}) ${String((c as { name?: unknown }).name ?? "")}` }));
  s.errorCases = () => cases as unknown as ReturnType<Spec["errorCases"]>;
  return s;
}

type Method = (args: Record<string, unknown>, options?: { timeoutInSeconds?: number }) => Promise<AssembledTransaction<unknown>>;

export function registryId(net: NetworkName): string {
  return deployment.registries[net];
}

export function contractId(target: Target): string {
  return target === "checkout" ? deployment.checkout : registryId(target);
}

function method(target: Target, name: string, signer?: Keypair): Method {
  const client = new Client(target === "checkout" ? specs_.checkout : specs_.hindsight, {
    contractId: contractId(target),
    rpcUrl: HOME.rpc,
    networkPassphrase: HOME.passphrase,
    ...(signer && { publicKey: signer.publicKey(), ...basicNodeSigner(signer, HOME.passphrase) }),
  });
  return (client as unknown as Record<string, Method>)[name]!;
}

function unwrap<T>(result: unknown): T {
  if (result && typeof result === "object") {
    if ("isErr" in result && (result as { isErr(): boolean }).isErr()) {
      throw new Error((result as unknown as { unwrapErr(): { message: string } }).unwrapErr().message);
    }
    if ("unwrap" in result) return (result as { unwrap(): T }).unwrap();
  }
  return result as T;
}

export async function read<T>(net: Target, name: string, args: Record<string, unknown> = {}): Promise<T> {
  return unwrap<T>((await retry(() => method(net, name)(args))).result);
}

export interface Sent<T> {
  result: T;
  hash: string;
}

/** Simulates, signs and sends. A contract error stops at simulation, before any fee. */
export async function send<T>(net: Target, name: string, signer: Keypair, args: Record<string, unknown>): Promise<Sent<T>> {
  for (let tries = 1; ; tries++) {
    // Building only reads, so a dropped request is safe to repeat.
    const tx = await retry(() => method(net, name, signer)(args, { timeoutInSeconds: 60 }));
    unwrap<T>(tx.result);
    const sent = await tx.signAndSend({ force: true });
    const status = sent.getTransactionResponse?.status;
    if (status === "SUCCESS") return { result: unwrap<T>(sent.result), hash: sent.sendTransactionResponse!.hash };
    if (status !== "FAILED" || tries === 4) throw new Error(`testnet did not accept ${name} (${status ?? "no answer"})`);
    await new Promise((r) => setTimeout(r, 1500 + Math.random() * 3000));
  }
}

export type WalletName = "relayer" | "merchant" | "customer";

/**
 * Throwaway testnet accounts, made and funded by Friendbot on first use and
 * kept in .stellar/wallets.json (never committed). They hold only free
 * testnet XLM and have no power over any contract.
 *  - relayer pays the fees for certifying and proving
 *  - merchant receives demo invoice payments
 *  - customer pays demo invoices, like any wallet would
 */
export async function testWallet(name: WalletName): Promise<Keypair> {
  if (name === "relayer" && process.env.HINDSIGHT_RELAYER_SECRET) return Keypair.fromSecret(process.env.HINDSIGHT_RELAYER_SECRET);
  if (process.env.VERCEL) return instanceWallet(name);
  const file = join(ROOT, ".stellar", "wallets.json");
  const all: Record<string, { public: string; secret: string }> = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  const legacy = join(ROOT, ".stellar", "relayer.json");
  if (!all.relayer && existsSync(legacy)) all.relayer = JSON.parse(readFileSync(legacy, "utf8"));
  if (all[name]) return Keypair.fromSecret(all[name]!.secret);
  const kp = await funded();
  all[name] = { public: kp.publicKey(), secret: kp.secret() };
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(all, null, 2), { mode: 0o600 });
  return kp;
}

async function funded(): Promise<Keypair> {
  const kp = Keypair.random();
  const res = await retry(() => fetch(`https://friendbot.stellar.org/?addr=${kp.publicKey()}`));
  if (!res.ok) throw new Error(`Friendbot answered ${res.status}`);
  return kp;
}

/**
 * A hosted server keeps no keys: each instance makes its own wallets in
 * memory. That also gives each instance its own relayer, so instances never
 * share a sequence number or a staged transaction set.
 */
const instance = new Map<WalletName, Promise<Keypair>>();
function instanceWallet(name: WalletName): Promise<Keypair> {
  let kp = instance.get(name);
  if (!kp) {
    kp = funded();
    kp.catch(() => instance.delete(name));
    instance.set(name, kp);
  }
  return kp;
}

export const relayer = () => testWallet("relayer");

export interface ChainEvent {
  contract: string;
  ledger: number;
  at: string;
  tx: string;
  topics: unknown[];
  value: unknown;
}

/** Recent events from the given testnet contracts, oldest first. RPC keeps about a week. */
export async function recentEvents(contracts: string[], since: number): Promise<ChainEvent[]> {
  const net = HOME;
  const latest = await latestLedger(net);
  const out: ChainEvent[] = [];
  let params: Record<string, unknown> = {
    startLedger: Math.max(since, latest - 17_280 * 6),
    xdrFormat: "json",
    filters: [{ type: "contract", contractIds: contracts }],
    pagination: { limit: 500 },
  };
  // RPC scans a bounded window per request and hands back a cursor to go on.
  for (let i = 0; i < 20; i++) {
    const r = await rpcCall<{ events: Record<string, unknown>[]; cursor?: string; latestLedger: number }>(net, "getEvents", params);
    for (const e of r.events) {
      out.push({ contract: e.contractId as string, ledger: e.ledger as number, at: e.ledgerClosedAt as string, tx: e.txHash as string, topics: e.topicJson as unknown[], value: e.valueJson });
    }
    const cursorLedger = r.cursor ? Number(BigInt(r.cursor.split("-")[0]!) >> 32n) : latest;
    if (!r.cursor || cursorLedger >= r.latestLedger - 1) break;
    params = { xdrFormat: "json", filters: params.filters, pagination: { cursor: r.cursor, limit: 500 } };
  }
  return out;
}

export { NETWORKS };
