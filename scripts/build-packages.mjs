// Builds the npm packages in packages/ from src/. Run with `npm run build:packages`.

import { execSync } from "node:child_process";
import { chmodSync, copyFileSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "esbuild";

const common = { bundle: true, platform: "node", format: "esm", target: "node22", packages: "external", splitting: true, logLevel: "warning" };
const [sdk, mcp] = ["packages/hindsight-stellar", "packages/hindsight-stellar-mcp"];
for (const p of [sdk, mcp]) {
  rmSync(`${p}/dist`, { recursive: true, force: true });
  copyFileSync("LICENSE", `${p}/LICENSE`);
}

await build({ ...common, entryPoints: { index: "src/sdk/index.ts", cli: "src/sdk/cli.ts" }, outdir: `${sdk}/dist` });
await build({ ...common, entryPoints: { index: "src/mcp/stdio.ts" }, outdir: `${mcp}/dist` });
chmodSync(`${sdk}/dist/cli.js`, 0o755);
chmodSync(`${mcp}/dist/index.js`, 0o755);

const types = `${sdk}/dist/types`;
execSync(`npx tsc src/sdk/index.ts --declaration --emitDeclarationOnly --allowImportingTsExtensions --resolveJsonModule --skipLibCheck --target ES2022 --module ESNext --moduleResolution Bundler --types node --rootDir . --outDir ${types}`, { stdio: "inherit" });
// Declarations keep the source's ".ts" imports; the files they name are now ".js" and ".d.ts".
for (const f of readdirSync(types, { recursive: true })) {
  const file = join(types, f);
  if (statSync(file).isFile()) writeFileSync(file, readFileSync(file, "utf8").replace(/(from\s+"\.[^"]*)\.ts"/g, '$1.js"'));
}
console.log(`built ${sdk} and ${mcp}`);
