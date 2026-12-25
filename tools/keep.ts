import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { xdr } from "@stellar/stellar-sdk";
import { allActivity } from "../src/core/activity.ts";
import { chunks, extendLifetime, footprintOf, latestLedger, lifetimes, testWallet } from "../src/core/chain.ts";
import { HOME } from "../src/core/networks.ts";

const LEDGERS_PER_DAY = 17_280;
const DAYS = 150;
const ENTRIES_PER_TRANSACTION = 40;
const LOOKUPS_AT_ONCE = 8;

const folder = new URL("../deployments/", import.meta.url);
const file = (name: string) => new URL(name, folder);
const save = (name: string, value: unknown) => writeFileSync(file(name), JSON.stringify(value, null, 1) + "\n");

const activity = await allActivity();
save("activity.json", activity);
console.log(`${activity.length} contract events saved to deployments/activity.json`);

const records = readdirSync(folder).filter((name) => !["activity.json", "forge.json", "kept.json"].includes(name));
const recorded = records.flatMap((name) => readFileSync(file(name), "utf8").match(/\b[0-9a-f]{64}\b/g) ?? []);
const hashes = [...new Set([...recorded, ...activity.map((a) => a.tx)])];

const known: string[] = JSON.parse(readFileSync(file("kept.json"), "utf8"));
const keys = new Set(known);
for (const part of chunks(hashes, LOOKUPS_AT_ONCE)) {
  const found = await Promise.all(part.map((hash) => footprintOf(hash).catch(() => [])));
  for (const key of found.flat()) keys.add(key);
}
const lasting = [...keys].filter((key) => {
  const json = JSON.stringify(xdr.LedgerKey.fromXDR(key, "base64"), (_k, v) => (typeof v === "bigint" ? String(v) : v));
  return /contract_code|"persistent"/.test(json);
});

const wanted = DAYS * LEDGERS_PER_DAY;
const now = await latestLedger(HOME);
const alive = await lifetimes(lasting);
save("kept.json", alive.map((e) => e.key).sort());
const short = alive.filter((e) => e.until - now < wanted - LEDGERS_PER_DAY).map((e) => e.key);
console.log(`${alive.length} contract entries found, ${short.length} to extend`);

const signer = await testWallet("relayer");
for (const part of chunks(short, ENTRIES_PER_TRANSACTION)) console.log(`${part.length} entries extended to ${DAYS} days: ${await extendLifetime(part, wanted, signer)}`);

const soonest = Math.min(...(await lifetimes(lasting)).map((e) => e.until));
console.log(`Every entry now lives at least ${Math.floor((soonest - now) / LEDGERS_PER_DAY)} more days.`);
