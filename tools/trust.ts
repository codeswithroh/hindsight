// npm run trust -- <mainnet ledger>
// Prints the trust set mainnet's own validators signed for at that ledger.
// Every EXTERNALIZE vote commits to its validator's quorum set by hash, and
// the archive keeps the set; this only accepts one that most votes name.

import { createHash } from "node:crypto";
import { StrKey } from "@stellar/stellar-sdk";
import { archiveFile } from "../src/core/chain.ts";
import { NETWORKS } from "../src/core/networks.ts";
import { checkpointOf, externalizes, records } from "../src/core/proof.ts";
import * as x from "../src/core/skip.ts";
import { R } from "../src/core/xdr.ts";

const ledger = Number(process.argv[2]);
if (!ledger) {
  console.error("usage: npm run trust -- <mainnet ledger>");
  process.exit(2);
}
const net = NETWORKS.mainnet;
const file = await archiveFile(net, "scp", checkpointOf(ledger + 1));

const sets = new Map<string, Uint8Array>();
for (const rec of records(file)) {
  const r = new R(rec);
  r.skip(4);
  for (let i = 0, n = r.count(0xffffffff); i < n; i++) {
    const set = r.span(x.x_SCPQuorumSet);
    sets.set(createHash("sha256").update(set).digest("hex"), set);
  }
}

const named = new Map<string, number>();
const votes = externalizes(file, ledger + 1);
for (const v of votes) {
  const r = new R(v.statement);
  r.skip(4 + 32 + 8 + 4 + 4); // node, slot, pledge type, commit.counter
  r.var(0xffffffff); // commit.value
  r.skip(4); // nH
  const hash = Buffer.from(r.take(32)).toString("hex");
  named.set(hash, (named.get(hash) ?? 0) + 1);
}
const [hash, count] = [...named].sort((a, b) => b[1] - a[1])[0]!;
const set = sets.get(hash);
if (!set || count * 2 <= votes.length) throw new Error("no archived quorum set that most of this ledger's votes name");

const r = new R(set);
const threshold = r.u32();
if (r.count(0xffffffff) !== 0) throw new Error("this quorum set names validators outside an organization");
const orgs = [];
for (let i = 0, n = r.count(0xffffffff); i < n; i++) {
  const t = r.u32();
  const validators: string[] = [];
  for (let j = 0, m = r.count(0xffffffff); j < m; j++) {
    r.skip(4);
    validators.push(StrKey.encodeEd25519PublicKey(Buffer.from(r.take(32))));
  }
  if (r.count(0xffffffff) !== 0) throw new Error("this quorum set nests deeper than organizations");
  orgs.push({ name: await nameOf(validators), threshold: t, validators });
}

/** Today's name for the organization if it is still tier-1, otherwise its accounts' home domain. */
async function nameOf(validators: string[]): Promise<string> {
  const known = net.trust.orgs.find((o) => o.validators.some((v) => validators.includes(v)));
  if (known) return known.name;
  const account = await fetch(`${net.horizon}/accounts/${validators[0]}`).then((a) => a.json());
  return account.home_domain ?? "unknown";
}

console.error(`${count} of ${votes.length} votes for slot ${ledger + 1} name quorum set ${hash}`);
console.log(JSON.stringify({ network: "mainnet", threshold, orgs }, null, 2));
