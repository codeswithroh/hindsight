// Zero-knowledge header chains on the registry.
//
//   npm run zk -- input <testnet|mainnet> <end>   prover input for the 8 headers ending at `end`
//   npm run zk -- walk <testnet|mainnet> <batches> [--from <ledger>]
//       Certifies a ledger from signatures (the newest archived checkpoint, or
//       --from), then walks back through history one proof at a time: each
//       certify_batch proves 8 headers and certifies the ledger before them.
//       Opens one ledger from each batch with certify_in_batch, and records
//       every transaction in deployments/zk-<network>.json.
//
// Proofs come from zk/bin/hindsight-zk (cd zk && go build -o bin/hindsight-zk .)
// with the keys in zk/keys (hindsight-zk setup keys).

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { archivedLedger, archiveFile, explorer, read, relayer, send } from "../src/core/chain.ts";
import { certifyLedger } from "../src/core/hindsight.ts";
import { NETWORKS, type NetworkName } from "../src/core/networks.ts";
import { allHeaders, BATCH, batchHeaders, checkpointOf } from "../src/core/proof.ts";

const ROOT = join(dirname(new URL(import.meta.url).pathname), "..");
const PROVER = join(ROOT, "zk", "bin", "hindsight-zk");
const KEYS = join(ROOT, "zk", "keys");

const args = process.argv.slice(2);
const [cmd, netArg = "testnet"] = args;
const netName = netArg as NetworkName;
const net = NETWORKS[netName];
if (!net || (cmd !== "input" && cmd !== "walk")) {
  console.error("usage: npm run zk -- input <testnet|mainnet> <end> | walk <testnet|mainnet> <batches> [--from <ledger>]");
  process.exit(2);
}

async function headersEndingAt(end: number): Promise<Uint8Array[]> {
  const headers = new Map<number, Uint8Array>();
  for (const cp of new Set([checkpointOf(end - BATCH + 1), checkpointOf(end)])) {
    for (const [seq, h] of allHeaders(await archiveFile(net, "ledger", cp))) headers.set(seq, h);
  }
  return batchHeaders(headers, end);
}

interface Proved {
  proof: { a: string; b: string; c: string; commitments: string[]; commitment_pok: string };
  publics: string[];
  root: string;
  paths: string[][];
  seconds: number;
}

function prove(end: number, headers: Uint8Array[]): Proved {
  if (!existsSync(PROVER)) throw new Error("build the prover first: cd zk && go build -o bin/hindsight-zk .");
  const input = JSON.stringify({ end, headers: headers.map((h) => Buffer.from(h).toString("hex")) });
  const r = spawnSync(PROVER, ["prove", KEYS], { input, maxBuffer: 1 << 26, stdio: ["pipe", "pipe", "inherit"] });
  if (r.status !== 0) throw new Error(`prover failed for ledger ${end}`);
  return JSON.parse(r.stdout.toString());
}

const b = (h: string) => Buffer.from(h, "hex");
const big = (h: string) => BigInt(`0x${h}`);

if (cmd === "input") {
  const end = Number(args[2]);
  const headers = await headersEndingAt(end);
  console.log(JSON.stringify({ network: netName, end, headers: headers.map((h) => Buffer.from(h).toString("hex")) }));
  process.exit(0);
}

const batches = Number(args[2] ?? 4);
const fromIdx = args.indexOf("--from");
const signer = await relayer();
const start = fromIdx > 0 ? Number(args[fromIdx + 1]) : checkpointOf((await archivedLedger(net)) - 64) - 1;

console.log(`• anchor: ledger ${start} from validator signatures`);
const anchor = await certifyLedger(netName, start, signer, (s) => console.log(`  ${s.text}${s.tx ? `\n  ${explorer("tx", s.tx)}` : ""}`));

const record: Record<string, unknown>[] = [];
let end = start;
for (let i = 0; i < batches; i++) {
  const headers = await headersEndingAt(end);
  const known = await read<bigint | null | undefined>(netName, "batch_root", { end });
  const p = prove(end, headers);
  if (known != null && BigInt(known) !== big(p.root)) throw new Error(`registry holds another root for ${end}`);
  console.log(`• batch ${i + 1}/${batches}: ledgers ${end - BATCH + 1}..${end}, proved in ${p.seconds.toFixed(1)} s`);
  const sent = await send<number>(netName, "certify_batch", signer, {
    end,
    before: Buffer.from(headers[0]!.subarray(4, 36)),
    root: big(p.root),
    proof: { a: b(p.proof.a), b: b(p.proof.b), c: b(p.proof.c), commitment: b(p.proof.commitments[0]!), commitment_pok: b(p.proof.commitment_pok) },
  });
  console.log(`  certify_batch: ledger ${sent.result} certified\n  ${explorer("tx", sent.hash)}`);
  // Open the middle ledger of the batch from its Merkle path.
  const k = BATCH / 2;
  const opened = await send<{ ledger: number; hash: Buffer }>(netName, "certify_in_batch", signer, {
    header: Buffer.from(headers[k]!),
    end,
    path: p.paths[k]!.map(big),
  });
  console.log(`  certify_in_batch: ledger ${opened.result.ledger} certified\n  ${explorer("tx", opened.hash)}`);
  record.push({
    end,
    first: end - BATCH + 1,
    before: end - BATCH,
    root: p.root,
    prove_seconds: Number(p.seconds.toFixed(1)),
    certify_batch: sent.hash,
    opened: opened.result.ledger,
    certify_in_batch: opened.hash,
  });
  end -= BATCH;
}

const out = join(ROOT, "deployments", `zk-${netName}.json`);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(
  out,
  `${JSON.stringify(
    {
      network: netName,
      batch: BATCH,
      anchor: { ledger: start, hash: anchor.hash, transactions: anchor.transactions },
      batches: record,
      oldest_certified: end,
      at: new Date().toISOString(),
    },
    null,
    2,
  )}\n`,
);
console.log(`\n${batches} proofs walked ledger ${start} back to ${end}; wrote ${out}`);
