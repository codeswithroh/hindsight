// A proven transaction in plain values: G… addresses, decimal amounts, text.

import { StrKey } from "@stellar/stellar-sdk";
import { fromStroops } from "../core/checkout.ts";
import type { ProvenTx } from "../core/hindsight.ts";

export interface TransactionFacts {
  hash: string;
  ledger: number;
  closedAt: string;
  success: boolean;
  source: string;
  feeStroops: string;
  operations: number;
  memo?: { type: string; value: string };
  payments: { from: string; to: string; toMuxedId?: string; amount: string; asset: string }[];
}

const account = (b: Uint8Array) => StrKey.encodeEd25519PublicKey(Buffer.from(b));

export function transactionFacts(p: ProvenTx): TransactionFacts {
  const memo = p.memo.values?.[0];
  return {
    hash: Buffer.from(p.hash).toString("hex"),
    ledger: p.ledger,
    closedAt: new Date(Number(p.close_time) * 1000).toISOString(),
    success: p.success,
    source: account(p.source),
    feeStroops: p.fee_charged.toString(),
    operations: p.operations,
    memo:
      memo === undefined
        ? undefined
        : { type: p.memo.tag.toLowerCase(), value: Buffer.isBuffer(memo) ? memo.toString(p.memo.tag === "Text" ? "utf8" : "hex") : String(memo) },
    payments: p.payments.map((x) => ({
      from: account(x.from),
      to: account(x.to),
      toMuxedId: x.to_muxed_id?.toString(),
      amount: fromStroops(BigInt(x.amount)),
      asset: x.code.length ? `${Buffer.from(x.code)}:${account(x.issuer!)}` : "XLM",
    })),
  };
}
