// Prices on the Tape contract: certify a run of ledgers, record what each
// one traded, and publish the price the contract works out from them.

import { Asset, StrKey, type Keypair } from "@stellar/stellar-sdk";
import { archivedLedger, archiveFile, read, recentVolume, registryId, send, sideBySide, type Sent } from "./chain.ts";
import { networkOf, type InvoiceAsset } from "./checkout.ts";
import { certifyLedger, ensureArchived, type Step } from "./hindsight.ts";
import { NETWORKS, type NetworkName } from "./networks.ts";
import { checkpointOf, findHeader, findResults } from "./proof.ts";

export interface Feed {
  id: number;
  network: NetworkName;
  base: InvoiceAsset;
  quote: InvoiceAsset;
  /** Consecutive ledgers a price covers. */
  window: number;
  /** Least base volume in the window, in stroops. */
  minVolume: bigint;
  /** Widest gap between the quarter and three-quarter prices, in 1/100 of a percent. */
  maxSpread: number;
}

export interface LedgerTrades {
  close_time: bigint;
  base: bigint;
  quote: bigint;
  fills: number;
}

/** Every price is quote units per base unit, times 10^14. */
export interface Price {
  price: bigint;
  timestamp: bigint;
  ledger: number;
  low: bigint;
  high: bigint;
  volume: bigint;
  fills: number;
}

interface RawTerms {
  registry: string;
  base: Buffer;
  quote: Buffer;
  window: number;
  min_volume: bigint;
  max_spread: number;
}

const toAsset = (a: InvoiceAsset) => (a.code ? new Asset(a.code, a.issuer) : Asset.native());
const assetXdr = (a: InvoiceAsset) => Buffer.from(toAsset(a).toXDRObject().toXDR());

function fromXdr(b: Uint8Array): InvoiceAsset {
  const kind = Buffer.from(b).readUInt32BE(0);
  if (kind === 0) return { code: "" };
  const len = kind === 1 ? 4 : 12;
  const code = Buffer.from(b.subarray(4, 4 + len)).toString().replace(/\0+$/, "");
  return { code, issuer: StrKey.encodeEd25519PublicKey(Buffer.from(b.subarray(8 + len, 40 + len))) };
}

/** "1.0574" from a 14-decimal price. */
export function formatPrice(p: bigint, digits = 7): string {
  const s = p.toString().padStart(15, "0");
  return `${s.slice(0, -14)}.${s.slice(-14).slice(0, digits)}`;
}

export async function openFeed(
  signer: Keypair,
  f: { network: NetworkName; base: InvoiceAsset; quote: InvoiceAsset; window: number; minVolume: bigint; maxSpread: number },
): Promise<Sent<number>> {
  return send<number>("tape", "open", signer, {
    terms: {
      registry: registryId(f.network),
      base: assetXdr(f.base),
      quote: assetXdr(f.quote),
      window: f.window,
      min_volume: f.minVolume,
      max_spread: f.maxSpread,
    },
  });
}

export async function getFeed(id: number): Promise<Feed> {
  const t = await read<RawTerms>("tape", "feed", { id });
  return {
    id,
    network: networkOf(t.registry),
    base: fromXdr(t.base),
    quote: fromXdr(t.quote),
    window: t.window,
    minVolume: BigInt(t.min_volume),
    maxSpread: t.max_spread,
  };
}

export const feedCount = () => read<number>("tape", "count");

/** The feed's latest published price. */
export const getPrice = async (feed: number) => (await read<Price | undefined>("tape", "price", { feed })) ?? undefined;

/** What the feed would answer for the window ending at `ledger`. Throws the contract's reason if it refuses. */
export const quotePrice = (feed: number, ledger: number) => read<Price>("tape", "quote", { feed, ledger });

export const getTrades = async (feed: number, ledger: number) =>
  (await read<LedgerTrades | undefined>("tape", "trades", { feed, ledger })) ?? undefined;

/**
 * Records every ledger of the window ending at `end`. The newest is certified
 * from signatures; each older one from the chain of headers leading back to
 * it, so all of them can be certified, then recorded, side by side.
 */
export async function recordWindow(feed: Feed, end: number, signer: Keypair, onStep: (s: Step) => void = () => {}): Promise<string[]> {
  const n = NETWORKS[feed.network];
  const say = (text: string, tx?: string) => onStep({ at: new Date().toISOString(), text, tx, phase: "proof" });
  await ensureArchived(feed.network, end);
  const window = Array.from({ length: feed.window }, (_, i) => end - feed.window + 1 + i);
  const headers = new Map<number, Buffer>();
  for (const seq of window) headers.set(seq, Buffer.from(findHeader(await archiveFile(n, "ledger", checkpointOf(seq)), seq).header));
  const sent: string[] = [];

  await certifyLedger(feed.network, end, signer, onStep);
  const certify = async (seq: number, by: Keypair) => {
    if (await read<Buffer | undefined>(feed.network, "header_hash", { seq })) return;
    const back = window.filter((s) => s >= seq).reverse();
    const r = await send(feed.network, "certify_ancestors", by, { headers: back.map((s) => headers.get(s)!) });
    sent.push(r.hash);
    say(`Ledger ${seq} certified: ${end - seq} header hashes lead back to it.`, r.hash);
  };
  await sideBySide(window.slice(0, -1).map((seq) => (by) => certify(seq, by)));

  const record = async (seq: number, by: Keypair) => {
    if (await getTrades(feed.id, seq)) return;
    const results = Buffer.from(findResults(await archiveFile(n, "results", checkpointOf(seq)), seq));
    const r = await send<LedgerTrades[]>("tape", "record", by, { feeds: [feed.id], header: headers.get(seq)!, results });
    sent.push(r.hash);
    say(`Ledger ${seq}: ${r.result[0]!.fills} fills of this pair among ${results.length.toLocaleString()} bytes of results.`, r.hash);
  };
  await sideBySide(window.map((seq) => (by) => record(seq, by)));
  return sent;
}

/**
 * The newest archived window with enough volume for the feed, by Horizon's
 * count. The contract counts for itself and still refuses if this is wrong.
 */
export async function lastBusyEnd(feed: Feed): Promise<number> {
  const newest = (await archivedLedger(NETWORKS[feed.network])) - 1;
  const volume = await recentVolume(NETWORKS[feed.network], toAsset(feed.base), toAsset(feed.quote));
  const need = Number(feed.minVolume) / 1e7;
  const oldest = volume.at(-1)?.ledger ?? newest;
  for (let end = newest; end - feed.window >= oldest; end--) {
    if (volume.reduce((sum, v) => (v.ledger <= end && v.ledger > end - feed.window ? sum + v.volume : sum), 0) >= need) return end;
  }
  return newest;
}

/** Prices the window ending at `ledger` on-chain and makes it the feed's latest. */
export const publishPrice = (feed: number, ledger: number, signer: Keypair) => send<Price>("tape", "publish", signer, { feed, ledger });

/**
 * Proves the newest window that traded enough and publishes its price. If the
 * feed already has that window's price, returns it and sends nothing.
 */
export async function updatePrice(id: number, signer: Keypair, onStep: (s: Step) => void = () => {}): Promise<{ price: Price; hash?: string }> {
  const [feed, latest] = await Promise.all([getFeed(id), getPrice(id)]);
  const end = await lastBusyEnd(feed);
  if (latest && latest.ledger >= end) {
    onStep({ at: new Date().toISOString(), text: `The feed already has the newest price the archive allows, from ledger ${latest.ledger}.` });
    return { price: latest };
  }
  await recordWindow(feed, end, signer, onStep);
  try {
    const sent = await publishPrice(id, end, signer);
    return { price: sent.result, hash: sent.hash };
  } catch (e) {
    // Somebody else published this window, or a newer one, in the meantime.
    const now = await getPrice(id);
    if (now && now.ledger >= end) return { price: now };
    throw e;
  }
}
