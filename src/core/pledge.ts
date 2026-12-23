// Promises on the Pledge contract: a bond says a payment will happen by a
// deadline. The payment's proof returns it; silence pays the other side.

import { Asset, StrKey, type Keypair } from "@stellar/stellar-sdk";
import { findTx, read, registryId, send, type Sent } from "./chain.ts";
import { networkOf, toStroops, type InvoiceAsset } from "./checkout.ts";
import { certifyLedger, txProof, type Step } from "./hindsight.ts";
import { HOME, NETWORKS, type NetworkName } from "./networks.ts";

export interface PaymentPromise {
  id: number;
  network: NetworkName;
  promiser: string;
  beneficiary: string;
  payTo: string;
  asset: InvoiceAsset;
  /** In stroops. */
  amount: bigint;
  title: string;
  memo: string;
  opened: number;
  deadline: number;
  grace: number;
  bond: bigint;
  /** The bond's token contract. */
  token: string;
  state: "open" | "kept" | "broken";
  /** The payment that kept the promise. */
  tx?: string;
}

interface Raw {
  promiser: string;
  terms: {
    registry: string;
    pay_to: Buffer;
    code: Buffer;
    issuer?: Buffer;
    amount: bigint;
    deadline: bigint;
    grace: bigint;
    beneficiary: string;
    token: string;
    bond: bigint;
    title: string;
  };
  memo: bigint;
  opened: bigint;
  state: { tag: "Open" | "Kept" | "Broken"; values?: [Buffer] };
}

const account = (b: Uint8Array) => StrKey.encodeEd25519PublicKey(Buffer.from(b));

function decode(id: number, r: Raw): PaymentPromise {
  const t = r.terms;
  return {
    id,
    network: networkOf(t.registry),
    promiser: r.promiser,
    beneficiary: t.beneficiary,
    payTo: account(t.pay_to),
    asset: { code: Buffer.from(t.code).toString(), issuer: t.issuer ? account(t.issuer) : undefined },
    amount: BigInt(t.amount),
    title: t.title,
    memo: r.memo.toString(),
    opened: Number(r.opened),
    deadline: Number(t.deadline),
    grace: Number(t.grace),
    bond: BigInt(t.bond),
    token: t.token,
    state: r.state.tag.toLowerCase() as PaymentPromise["state"],
    tx: r.state.values ? Buffer.from(r.state.values[0]).toString("hex") : undefined,
  };
}

/** Locks a testnet XLM bond behind a payment that must land by `deadline`. */
export async function makePromise(
  promiser: Keypair,
  o: {
    network: NetworkName;
    payTo: string;
    asset: InvoiceAsset;
    amount: string;
    title: string;
    deadline: number;
    grace: number;
    beneficiary: string;
    bondXlm: string;
  },
): Promise<Sent<PaymentPromise>> {
  const sent = await send<number>("pledge", "promise", promiser, {
    promiser: promiser.publicKey(),
    terms: {
      registry: registryId(o.network),
      pay_to: Buffer.from(StrKey.decodeEd25519PublicKey(o.payTo)),
      code: Buffer.from(o.asset.code),
      issuer: o.asset.issuer ? Buffer.from(StrKey.decodeEd25519PublicKey(o.asset.issuer)) : undefined,
      amount: toStroops(o.amount),
      deadline: o.deadline,
      grace: o.grace,
      beneficiary: o.beneficiary,
      token: Asset.native().contractId(HOME.passphrase),
      bond: toStroops(o.bondXlm),
      title: o.title,
    },
  });
  return { result: await getPromise(sent.result), hash: sent.hash };
}

export const getPromise = async (id: number) => decode(id, await read<Raw>("pledge", "get", { id }));
export const promiseCount = () => read<number>("pledge", "count");

/** Certifies the payment's ledger if needed, then returns the bond. */
export async function keepPromise(id: number, hash: string, signer: Keypair, onStep: (s: Step) => void = () => {}): Promise<Sent<PaymentPromise>> {
  const { network } = await getPromise(id);
  const found = await findTx(NETWORKS[network], hash);
  await certifyLedger(network, found.ledger, signer, onStep);
  const sent = await send<Raw>("pledge", "keep", signer, { id, proof: await txProof(network, found) });
  onStep({ at: new Date().toISOString(), text: `Pledge checked the proven payment and returned promise ${id}'s bond.`, tx: sent.hash, phase: "settled" });
  return { result: decode(id, sent.result), hash: sent.hash };
}

/** Pays the bond to the beneficiary once the deadline and grace period are over. */
export async function claimPromise(id: number, signer: Keypair): Promise<Sent<PaymentPromise>> {
  const sent = await send<Raw>("pledge", "claim", signer, { id });
  return { result: decode(id, sent.result), hash: sent.hash };
}
