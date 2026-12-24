// npm run test:packages
// Packs both npm packages, installs them in an empty folder like a stranger
// would, and uses them: the SDK's types, the command, and the MCP server.
// Reads testnet and mainnet; sends nothing. With --published it tests the
// packages on npm instead: npx tsx tools/smoke-packages.ts --published

import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const dir = mkdtempSync(join(tmpdir(), "hindsight-smoke-"));
const env = { ...process.env, HINDSIGHT_HOME: join(dir, "home") };
const run = (cmd: string, ...args: string[]) => execFileSync(cmd, args, { cwd: dir, env, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
try {
  const published = process.argv.includes("--published");
  const packed = ["hindsight-stellar", "hindsight-stellar-mcp"].map((p) =>
    published ? `${p}@latest` : join(dir, run("npm", "pack", resolve("packages", p), "--silent").trim().split("\n").at(-1)!),
  );
  writeFileSync(join(dir, "package.json"), '{"private":true,"type":"module"}');
  run("npm", "install", "--silent", "--no-audit", "--no-fund", ...packed);
  console.log(`• installed from ${published ? "npm" : "tarballs"}`);

  writeFileSync(
    join(dir, "use.ts"),
    `import { getPrice, transactionFacts, type Invoice, type ProvenTx, NETWORKS } from "hindsight-stellar";
export const facts = (p: ProvenTx, i: Invoice): string => transactionFacts(p).hash + i.memo + NETWORKS.mainnet.name;
// @ts-expect-error feeds are numbered
getPrice("one");
`,
  );
  execFileSync(resolve("node_modules/.bin/tsc"), ["--noEmit", "--strict", "--target", "ES2022", "--module", "NodeNext", "--moduleResolution", "NodeNext", "--types", "node", "--typeRoots", resolve("node_modules/@types"), "--skipLibCheck", "false", "use.ts"], { cwd: dir, stdio: "inherit" });
  console.log("• types resolve");

  const bin = join(dir, "node_modules/.bin/hindsight");
  const shown = JSON.parse(run(bin, "invoice", "show", "1"));
  assert.equal(shown.id, 1);
  console.log("• command reads invoice 1 from testnet");

  const client = new Client({ name: "smoke", version: "1.0.0" });
  await client.connect(
    new StdioClientTransport({ command: join(dir, "node_modules/.bin/hindsight-stellar-mcp"), env: { ...getDefaultEnvironment(), HINDSIGHT_HOME: env.HINDSIGHT_HOME } }),
  );
  const { tools } = await client.listTools();
  assert.equal(tools.length, 15);
  assert.ok(tools.every((t) => t.description && t.annotations));
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: args });
    return { error: r.isError === true, text: (r.content as { text: string }[])[0]!.text, data: r.structuredContent as Record<string, any> };
  };
  const status = await call("hindsight_status");
  assert.ok(status.data.networks.length === 3, status.text);
  const feeds = await call("hindsight_list_feeds", { limit: 2 });
  assert.equal(feeds.data.feeds.length, 2, feeds.text);
  assert.equal(feeds.data.next_offset, 2);
  const invoice = await call("hindsight_get_invoice", { invoice: 1 });
  assert.equal(invoice.data.id, 1, invoice.text);
  assert.ok((await call("hindsight_prove_transaction", { network: "mainnet", hash: "abc" })).error);
  const refused = await call("hindsight_get_invoice", { invoice: 999_999 });
  assert.ok(refused.error && /refused/.test(refused.text), refused.text);
  await client.close();
  console.log(`• MCP server answers ${tools.length} tools`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log("ok");
