// The proof builder against real mainnet and testnet archive files.

import { hash, Keypair } from "@stellar/stellar-sdk";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { NETWORKS } from "../src/core/networks.ts";
import { allHeaders, archivePath, batchHeaders, checkpointOf, chooseVotes, findHeader, findResults, findTxSet, headerSeq, TooFewVotes } from "../src/core/proof.ts";

const file = (name: string) => new Uint8Array(gunzipSync(readFileSync(new URL(`../contracts/hindsight/testdata/${name}.xdr.gz`, import.meta.url))));
/** The results fixture is one entry; archive files put a length before each. */
const framed = (entry: Uint8Array) => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE((entry.length | 0x80000000) >>> 0);
  return new Uint8Array(Buffer.concat([length, entry]));
};
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const sha = (b: Uint8Array) => hex(hash(Buffer.from(b)));

const LEDGER = 64_791_359;
const headers = allHeaders(file("mainnet/ledger-03dca33f"));
const { header } = findHeader(file("mainnet/ledger-03dca33f"), LEDGER);
const scp = file("mainnet/scp-03dca37f");
const { trust, passphrase } = NETWORKS.mainnet;

describe("archive files", () => {
  it("finds the checkpoint that holds a ledger", () => {
    expect(checkpointOf(LEDGER)).toBe(LEDGER);
    expect(checkpointOf(LEDGER + 1)).toBe(LEDGER + 64);
    expect(archivePath("scp", LEDGER)).toBe("scp/03/dc/a3/scp-03dca33f.xdr.gz");
  });

  it("cuts out 64 headers, each naming the hash of the one before", () => {
    expect(headers.size).toBe(64);
    for (const [seq, h] of headers) {
      expect(headerSeq(h)).toBe(seq);
      const before = headers.get(seq - 1);
      if (before) expect(hex(h.subarray(4, 36))).toBe(sha(before));
    }
  });

  it("takes only whole batches of current headers for a zero-knowledge proof", () => {
    const current = new Map([...Array(8)].map((_, i) => [100 + i, new Uint8Array(436).fill(i)]));
    expect(batchHeaders(current, 107).map((h) => h[0])).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(() => batchHeaders(headers, LEDGER)).toThrow("428 bytes, not 436");
    expect(() => batchHeaders(current, 108)).toThrow("not in the headers given");
  });
});

describe("a mainnet ledger's chain of evidence", () => {
  const votes = chooseVotes(scp, LEDGER + 1, trust);

  it("picks just enough votes, all for one value", () => {
    expect(new Set(votes.map((v) => v.org)).size).toBe(trust.threshold);
    expect(new Set(votes.map((v) => hex(v.value))).size).toBe(1);
  });

  it("picks votes whose signatures are real", () => {
    const prefix = Buffer.concat([hash(Buffer.from(passphrase)), Buffer.from([0, 0, 0, 1])]);
    for (const v of votes) expect(Keypair.fromPublicKey(v.node).verify(Buffer.concat([prefix, v.statement]), Buffer.from(v.signature))).toBe(true);
  });

  it("leads from the signed value to the set, the header and the results", () => {
    const set = findTxSet(file("mainnet/transactions-64791360"), LEDGER + 1);
    expect(sha(set)).toBe(hex(votes[0]!.value.subarray(0, 32)));
    expect(hex(set).includes(sha(header))).toBe(true);
    expect(hex(header).includes(sha(findResults(framed(file("mainnet/results-64791359")), LEDGER)))).toBe(true);
  });

  it("refuses when too few organizations signed", () => {
    const missing = new Set(votes.slice(0, 2).map((v) => v.org));
    const orgs = trust.orgs.filter((o) => !missing.has(o.name)).slice(0, trust.threshold - 1);
    expect(() => chooseVotes(scp, LEDGER + 1, { ...trust, orgs })).toThrow(TooFewVotes);
    expect(() => chooseVotes(scp, LEDGER + 5_000, trust)).toThrow(TooFewVotes);
  });
});
