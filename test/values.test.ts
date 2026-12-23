// Amounts, prices and links: what people and agents read and pay from.

import { describe, expect, it } from "vitest";
import { fromStroops, payLink, toStroops, type Invoice } from "../src/core/checkout.ts";
import { formatPrice } from "../src/core/tape.ts";
import { transactionFacts } from "../src/sdk/facts.ts";

const G = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";

describe("amounts", () => {
  it.each([["12.5", 125_000_000n], ["0.0000001", 1n], ["3", 30_000_000n]])("reads %s and writes it back", (text, stroops) => {
    expect(toStroops(text)).toBe(stroops);
    expect(fromStroops(stroops)).toBe(text);
  });

  it.each(["", "-1", "1.23456789", "1e5", "1,000"])("refuses %j", (text) => {
    expect(() => toStroops(text)).toThrow("is not an amount");
  });

  it("writes 14-decimal prices", () => {
    expect(formatPrice(11_461_132_522_602n)).toBe("0.1146113");
    expect(formatPrice(10_673_728_460_707_820n, 4)).toBe("106.7372");
  });
});

it("fills in every payment detail a wallet needs", () => {
  const link = payLink({ network: "mainnet", payTo: G, amount: 125_000_000n, memo: "976304642", asset: { code: "USDC", issuer: G } } as Invoice);
  const q = new URL(link).searchParams;
  expect(link.startsWith("web+stellar:pay?")).toBe(true);
  expect(Object.fromEntries(q)).toEqual({
    destination: G,
    amount: "12.5",
    memo: "976304642",
    memo_type: "MEMO_ID",
    network_passphrase: "Public Global Stellar Network ; September 2015",
    asset_code: "USDC",
    asset_issuer: G,
  });
});

it("turns what the contract returned into plain facts", () => {
  const key = Buffer.alloc(32, 7);
  const facts = transactionFacts({
    hash: Buffer.alloc(32, 1),
    ledger: 9,
    close_time: 1_798_053_640n,
    success: true,
    source: key,
    fee_charged: 100n,
    operations: 1,
    memo: { tag: "Text", values: [Buffer.from("rent")] },
    payments: [{ from: key, to: key, to_muxed_id: undefined, amount: 15_000_000n, code: Buffer.alloc(0), issuer: undefined }],
  } as unknown as Parameters<typeof transactionFacts>[0]);
  expect(facts).toMatchObject({ closedAt: "2026-12-23T19:20:40.000Z", memo: { type: "text", value: "rent" }, payments: [{ amount: "1.5", asset: "XLM" }] });
});
