// npm run tape -- <feed> [end ledger]
// Certifies, records and prices the newest archived window of a feed that
// traded enough (or the one ending at the given ledger).

import { explorer, relayer } from "../src/core/chain.ts";
import { formatPrice, getFeed, lastBusyEnd, publishPrice, recordWindow } from "../src/core/tape.ts";

const [id, at] = process.argv.slice(2).map(Number);
if (!id) {
  console.error("usage: npm run tape -- <feed number> [end ledger]");
  process.exit(2);
}
const feed = await getFeed(id);
const end = at || (await lastBusyEnd(feed));
const signer = await relayer();
await recordWindow(feed, end, signer, (s) => console.log(`• ${s.text}${s.tx ? `\n  ${explorer("tx", s.tx)}` : ""}`));
const p = await publishPrice(id, end, signer);
console.log(`\n1 ${feed.base.code || "XLM"} = ${formatPrice(p.result.price)} ${feed.quote.code || "XLM"}`);
console.log(`  ledgers ${end - feed.window + 1}..${end}, ${p.result.fills} fills, ${Number(p.result.volume) / 1e7} ${feed.base.code || "XLM"} traded`);
console.log(`  ${explorer("tx", p.hash)}`);
