// npm run check:mcp [-- <url>] [--long]
// Calls the hosted MCP endpoint the way an agent would: lists the tools, then
// proves a mainnet payment. --long also proves and publishes a newer price, about two minutes.
// Needs a server: `npm run dev` for the default address, or pass the live one.

import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import demo from "../deployments/demo.json" with { type: "json" };
import feeds from "../deployments/feeds.json" with { type: "json" };

const args = process.argv.slice(2);
const url = args.find((a) => !a.startsWith("--")) ?? "http://localhost:5173/api/mcp";
const client = new Client({ name: "check-mcp", version: "1.0.0" });
await client.connect(new StreamableHTTPClientTransport(new URL(url)));

/** Calls a tool, and calls it again while it answers "running", as its description asks. */
async function call(name: string, input: Record<string, unknown>) {
  const t0 = Date.now();
  let dropped = 0;
  for (;;) {
    const r = await client.callTool({ name, arguments: input }, { timeout: 30_000 }).catch((e) => {
      // A dropped connection loses the answer, not the work: ask again.
      if (++dropped > 3 || !/timed out/.test(String(e))) throw e;
      console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${name}: no answer in 30 seconds, asking again`);
    });
    if (!r) continue;
    const text = (r.content as { text?: string }[]).map((c) => c.text ?? "").join("\n");
    console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${name}: ${text.slice(0, 600)}`);
    if (r.isError) throw new Error(`${name} failed`);
    if (JSON.parse(text).status !== "running") return;
    if (Date.now() - t0 > 420_000) throw new Error(`${name} is still running after seven minutes`);
  }
}

const { tools } = await client.listTools();
console.log(`${tools.length} tools: ${tools.map((t) => t.name).join(", ")}`);
if (!tools.length) throw new Error("no tools");
await call("hindsight_prove_transaction", { network: "mainnet", hash: demo.mainnet.transaction });
if (args.includes("--long")) await call("hindsight_update_price", { feed: feeds["xlm-usdc"] });
await client.close();
