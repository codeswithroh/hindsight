import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { hash } from "@stellar/stellar-sdk";

export const LEDGER = 64_791_359;

export const file = (name: string) => new Uint8Array(gunzipSync(readFileSync(new URL(`../contracts/hindsight/testdata/${name}.xdr.gz`, import.meta.url))));

export const framed = (entry: Uint8Array) => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE((entry.length | 0x80000000) >>> 0);
  return new Uint8Array(Buffer.concat([length, entry]));
};

export const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
export const sha = (b: Uint8Array) => hex(hash(Buffer.from(b)));
