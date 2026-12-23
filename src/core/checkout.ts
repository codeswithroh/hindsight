// Invoices on the Checkout contract: open one, find the payment that pays
// it, and settle it from that payment's proof.

import { Asset, Horizon, Keypair, Memo, Operation, StrKey, TransactionBuilder } from "@stellar/stellar-sdk";
import { contractId, deployment, read, registryId, retry, send, type Sent } from "./chain.ts";
import { certifyLedger, txProof, type Step } from "./hindsight.ts";
import { findTx } from "./chain.ts";
import { HOME, NETWORKS, type NetworkName } from "./networks.ts";

export interface InvoiceAsset {
  /** Empty for XLM. */
  code: string;
  issuer?: string;
}

export interface Invoice {
  id: number;
  network: NetworkName;
  merchant: string;
  payTo: string;
  asset: InvoiceAsset;
  /** In stroops. */
  amount: bigint;
  title: string;
  memo: string;
  opened: number;
  paid: boolean;
}

export interface Receipt {
  tx: string;
  ledger: number;
  closeTime: number;
  payer: string;
  amount: bigint;
}

interface RawInvoice {
  merchant: string;
  terms: { registry: string; pay_to: Buffer; code: Buffer; issuer?: Buffer; amount: bigint; title: string };
  memo: bigint;
  opened: bigint;
  paid: boolean;
}

interface RawReceipt {
  tx: Buffer;
  ledger: number;
  close_time: bigint;
  payer: Buffer;
  amount: bigint;
}

const g = (b: Uint8Array) => StrKey.encodeEd25519PublicKey(Buffer.from(b));
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

/** Which network a registry certifies. */
export function networkOf(registry: string): NetworkName {
  for (const n of Object.keys(deployment.registries) as NetworkName[]) if (registryId(n) === registry) return n;
  throw new Error(`unknown registry ${registry}`);
}

function decode(id: number, r: RawInvoice): Invoice {
  return {
    id,
    network: networkOf(r.terms.registry),
    merchant: r.merchant,
    payTo: g(r.terms.pay_to),
    asset: { code: Buffer.from(r.terms.code).toString(), issuer: r.terms.issuer ? g(r.terms.issuer) : undefined },
    amount: BigInt(r.terms.amount),
    title: r.terms.title,
    memo: r.memo.toString(),
    opened: Number(r.opened),
    paid: r.paid,
  };
}

function decodeReceipt(r: RawReceipt): Receipt {
  return { tx: hex(r.tx), ledger: r.ledger, closeTime: Number(r.close_time), payer: g(r.payer), amount: BigInt(r.amount) };
}

/** "12.5" → 125000000n stroops. */
export function toStroops(amount: string): bigint {
  const m = /^(\d+)(?:\.(\d{1,7}))?$/.exec(amount.trim());
  if (!m) throw new Error(`${amount} is not an amount with at most 7 decimal places`);
  return BigInt(m[1]!) * 10_000_000n + BigInt((m[2] ?? "").padEnd(7, "0"));
}

export function fromStroops(s: bigint): string {
  const whole = s / 10_000_000n;
  const frac = (s % 10_000_000n).toString().padStart(7, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : `${whole}`;
}

export async function openInvoice(
  signer: Keypair,
  o: { network: NetworkName; payTo: string; asset: InvoiceAsset; amount: string; title: string },
): Promise<Sent<Invoice>> {
  if (!StrKey.isValidEd25519PublicKey(o.payTo)) throw new Error("pay to must be a G… account");
  const sent = await send<number>("checkout", "open", signer, {
    merchant: signer.publicKey(),
    terms: {
      registry: registryId(o.network),
      pay_to: Buffer.from(StrKey.decodeEd25519PublicKey(o.payTo)),
      code: Buffer.from(o.asset.code),
      issuer: o.asset.issuer ? Buffer.from(StrKey.decodeEd25519PublicKey(o.asset.issuer)) : undefined,
      amount: toStroops(o.amount),
      title: o.title,
    },
  });
  return { result: await getInvoice(sent.result), hash: sent.hash };
}

export async function getInvoice(id: number): Promise<Invoice> {
  return decode(id, await read<RawInvoice>("checkout", "invoice", { id }));
}

export async function getReceipt(id: number): Promise<Receipt | undefined> {
  const r = await read<RawReceipt | undefined>("checkout", "receipt", { id });
  return r ? decodeReceipt(r) : undefined;
}

export async function invoiceCount(): Promise<number> {
  return read<number>("checkout", "count");
}

/** A SEP-7 link any compliant wallet opens with the payment filled in. */
export function payLink(inv: Invoice): string {
  const p = new URLSearchParams({
    destination: inv.payTo,
    amount: fromStroops(inv.amount),
    memo: inv.memo,
    memo_type: "MEMO_ID",
    network_passphrase: NETWORKS[inv.network].passphrase,
  });
  if (inv.asset.code) {
    p.set("asset_code", inv.asset.code);
    p.set("asset_issuer", inv.asset.issuer!);
  }
  return `web+stellar:pay?${p.toString().replace(/\+/g, "%20")}`;
}

/**
 * The newest transaction that pays this invoice, if one has landed: a
 * payment to its account after it opened, carrying its memo (as ID or
 * text) or sent to the matching muxed address.
 */
export async function findPayment(inv: Request): Promise<string | undefined> {
  const horizon = new Horizon.Server(NETWORKS[inv.network].horizon);
  const page = await retry(() =>
    horizon.payments().forAccount(inv.payTo).order("desc").limit(200).join("transactions").call(),
  );
  for (const p of page.records as unknown as Horizon.ServerApi.PaymentOperationRecord[]) {
    if (Date.parse(p.created_at) / 1000 < inv.opened) break;
    if (p.type !== "payment" && p.type !== "path_payment_strict_receive") continue;
    if (p.to !== inv.payTo) continue;
    const t = (p as unknown as { transaction_attr?: Horizon.ServerApi.TransactionRecord }).transaction_attr;
    const memoOk = t && (t.memo_type === "id" || t.memo_type === "text") && t.memo === inv.memo;
    const muxOk = (p as unknown as { to_muxed_id?: string }).to_muxed_id === inv.memo;
    if (!memoOk && !muxOk) continue;
    if (!t?.successful) continue;
    return p.transaction_hash;
  }
  return undefined;
}

/** Certifies the paying transaction's ledger if needed, then settles the invoice. */
export async function settleInvoice(
  id: number,
  hash: string,
  signer: Keypair,
  onStep: (s: Step) => void = () => {},
): Promise<Sent<Receipt>> {
  const inv = await getInvoice(id);
  const found = await findTx(NETWORKS[inv.network], hash);
  onStep({ at: new Date().toISOString(), text: `Invoice ${id} is paid by ${inv.network} transaction ${hash.slice(0, 12)}… in ledger ${found.ledger}.`, phase: "find", data: { ledger: found.ledger } });
  await certifyLedger(inv.network, found.ledger, signer, onStep);
  const proof = await txProof(inv.network, found);
  const sent = await send<RawReceipt>("checkout", "settle", signer, { id, proof });
  onStep({ at: new Date().toISOString(), text: `Checkout checked the proven payment and marked invoice ${id} paid.`, tx: sent.hash, phase: "settled" });
  return { result: decodeReceipt(sent.result), hash: sent.hash };
}

/**
 * Settles an invoice from a payment sent without its memo. `payer` must be
 * the account that sent it: its signature says which invoice it was for.
 */
export async function rescueInvoice(
  id: number,
  hash: string,
  payer: Keypair,
  signer: Keypair,
  onStep: (s: Step) => void = () => {},
): Promise<Sent<Receipt>> {
  const inv = await getInvoice(id);
  const found = await findTx(NETWORKS[inv.network], hash);
  await certifyLedger(inv.network, found.ledger, signer, onStep);
  const proof = await txProof(inv.network, found);
  const sent = await send<RawReceipt>("checkout", "rescue", payer, { id, payer: payer.publicKey(), proof });
  onStep({ at: new Date().toISOString(), text: `The sender signed for the payment and invoice ${id} is paid.`, tx: sent.hash, phase: "settled" });
  return { result: decodeReceipt(sent.result), hash: sent.hash };
}

/** What a payment must match: an invoice, or a promise. */
export type Request = Pick<Invoice, "network" | "payTo" | "asset" | "amount" | "memo" | "opened">;

/**
 * Pays a testnet invoice in XLM from a throwaway customer account, the way
 * any wallet would: one payment operation with the memo, or without it to
 * show a rescue.
 */
export async function payFromTestWallet(inv: Request, customer: Keypair, withMemo = true): Promise<string> {
  if (inv.network !== "testnet" || inv.asset.code) throw new Error("the test wallet pays testnet XLM invoices only");
  const horizon = new Horizon.Server(HOME.horizon);
  const account = await retry(() => horizon.loadAccount(customer.publicKey()));
  const tx = new TransactionBuilder(account, { fee: "1000", networkPassphrase: HOME.passphrase })
    .addOperation(Operation.payment({ destination: inv.payTo, asset: Asset.native(), amount: fromStroops(inv.amount) }))
    .addMemo(withMemo ? Memo.id(inv.memo) : Memo.none())
    .setTimeout(60)
    .build();
  tx.sign(customer);
  const res = await horizon.submitTransaction(tx);
  return res.hash;
}

export { contractId };
