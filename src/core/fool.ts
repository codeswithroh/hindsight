import { StrKey } from "@stellar/stellar-sdk";
import target from "../../deployments/forge.json" with { type: "json" };
import { read, registryId } from "./chain.ts";
import { toStroops } from "./checkout.ts";
import { forge, type Cheat, type Edit, type Evidence, type Lie, type PaymentFields } from "./forge.ts";
import type { ProvenTx } from "./hindsight.ts";
import { NETWORKS } from "./networks.ts";

const NETWORK = "mainnet";
const MAX_AMOUNT = 2n ** 63n - 1n;

const bytes = (s: string) => Buffer.from(s, "base64");
const key = (g: string) => StrKey.decodeEd25519PublicKey(g);

const evidence: Evidence = {
  header: bytes(target.header),
  results: bytes(target.results),
  envelope: bytes(target.envelope),
  votes: target.votes.map((v) => ({ statement: bytes(v.statement), signature: bytes(v.signature), value: bytes(v.value), node: key(v.node) })),
};

const payment: PaymentFields = {
  to: key(target.payment.to),
  code: Buffer.from(target.payment.code),
  issuer: key(target.payment.issuer),
  amount: BigInt(target.payment.stroops),
};

export interface Verdict {
  call: "prove_tx" | "certify";
  registry: string;
  edits: Edit[];
  accepted?: ProvenTx;
  refused?: { name: string; code?: number };
}

export class BadLie extends Error {}

export function readLie(amount: string, to: string): Lie {
  if (!StrKey.isValidEd25519PublicKey(to)) throw new BadLie("the recipient must be a Stellar address starting with G");
  let stroops: bigint;
  try {
    stroops = toStroops(amount);
  } catch {
    throw new BadLie("the amount must be a number with up to 7 decimals");
  }
  if (stroops <= 0n || stroops > MAX_AMOUNT) throw new BadLie("the amount must be between 0.0000001 and 922,337,203,685");
  const lie = { amount: stroops, to: key(to) };
  if (lie.amount === payment.amount && to === target.payment.to) throw new BadLie("that is the real payment: change the amount or the recipient first");
  return lie;
}

function refusal(e: Error): { name: string; code?: number } {
  const contract = /Error\(Contract, #(\d+)\)\s*(\w+)?/.exec(e.message);
  if (contract) return { code: Number(contract[1]), name: contract[2] ?? `Error ${contract[1]}` };
  if (/Error\(Crypto, InvalidInput\)/.test(e.message)) return { name: "BadSignature" };
  throw e;
}

export async function tellTruth(): Promise<Verdict> {
  const { header, results, envelope } = evidence;
  const accepted = await read<ProvenTx>(NETWORK, "prove_tx", { proof: { header, results, envelope } });
  return { call: "prove_tx", registry: registryId(NETWORK), edits: [], accepted };
}

export async function tryToFool(lie: Lie, cheat: Cheat): Promise<Verdict> {
  const { call, args, edits } = forge(evidence, payment, lie, cheat, NETWORKS[NETWORK].passphrase);
  const base = { call, registry: registryId(NETWORK), edits };
  return read<ProvenTx>(NETWORK, call, args).then(
    (accepted) => ({ ...base, accepted }),
    (e: Error) => ({ ...base, refused: refusal(e) }),
  );
}
