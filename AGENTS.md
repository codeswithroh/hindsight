# Hindsight

On-chain proofs of Stellar history: a Soroban registry certifies ledgers from validator signatures and proves transactions in them; Checkout (invoices), Tape (prices) and Pledge (bonded promises) act on those proofs. `packages/` ships the library, CLI and MCP server. Everything runs on testnet. See README.md for the design and its limits.

## How to run

```bash
npm install && npm run dev
```

Serves http://localhost:5173. Needs Node 22.12+. No keys or environment variables: the local server makes throwaway testnet accounts with Friendbot on first use (kept in `.stellar/wallets.json`).

## Check it

```bash
npm run verify      # rechecks every record in deployments/ on testnet and mainnet, sends nothing
cargo test          # all four contracts, against real mainnet and testnet archive data
npm test            # the proof builder, amounts and links
npm run typecheck
npm run prove -- <tx hash> [--mainnet] [--submit]   # prove any transaction from the command line
npm run zk -- walk testnet 4   # optional: prove 4 batches of headers and submit them (needs zk/bin and zk/keys, see README)
npm run test:packages  # packs both npm packages, installs them in an empty folder and runs them
npm run check:mcp   # calls the MCP endpoint of a running `npm run dev`; --long also publishes a price
npm run demo:apps   # optional: exploit replay, live price, rescue and promises on testnet, about 25 minutes
npm run demo        # optional: a fresh invoice paid, certified and settled on testnet, about 4 minutes
```

`npm run verify` also compares your local build in `target/` with the deployed code, if you have run `stellar contract build`.

## Rules

- The contract parses XDR with the generated code in `contracts/hindsight/src/skip.rs`; the proof builder uses `src/core/skip.ts`. Both come from `tools/gen-xdr.ts`. Never edit them by hand: change the generator and run `npm run gen`.
- The registry's types (`TxProof`, `ProvenTx`, `Payment`, `Memo`) are mirrored in `contracts/checkout/src/registry.rs`, which Pledge shares. Change both or neither; the tests of both call the real registry and catch drift.
- A trust set is fixed when a registry is deployed. Never add a way to change it. Ledgers from an older tier-1 get their own registry: `npm run trust`.
- Tape compiles the registry's parsers from the same files (`#[path]`). Its feed terms never change after a feed opens.
- `deployments/forge.json` is the evidence behind `/app/fool`: the demo's mainnet payment with its votes. After `npm run demo` picks a new payment, run `npx tsx tools/forge-target.ts`.
- RPC forgets events after a week and testnet drops contract entries after about a month. `npm run keep` saves the events to `deployments/activity.json` and extends the entries in `deployments/kept.json`. Run it after new demo runs.
- MCP tools must answer within 15 seconds: wrap longer work in `long()`, and make repeating the same call safe.
- Contracts must never extend their own instance TTL: that also extends the code, whose rent costs thousands of times more. `scripts/deploy.sh` extends code and instances once.
- Authorize with `require_auth_for_args` and no arguments in calls that take large inputs (`stage`, staged `certify`). `require_auth` copies every argument into the auth entry and doubles the transaction.
- Nothing random may decide which storage a call touches: simulation and execution would disagree.
- Only `src/core/chain.ts` may use the network.
- The batch size is defined three times: `Batch`/`Depth` in `zk/circuit.go`, `BATCH`/`DEPTH` in `contracts/hindsight/src/zk.rs`, `BATCH` in `src/core/proof.ts`. Change all or none, then run a new setup.
- Never edit `contracts/hindsight/src/zk_consts.rs` by hand: `zk/bin/hindsight-zk rust keys contracts/hindsight/src/zk_consts.rs` writes it from `zk/keys/vk.json` and gnark-crypto's Poseidon2 constants. A new verifying key needs a new registry.
- The leaf and node hash of the batch tree (`compress` in `zk/circuit.go`, `Compress` in `zk/native.go`, `Poseidon2::compress` in `zk.rs`) must stay identical; `poseidon2_matches_gnark` checks the permutation.
- After a redeploy with `scripts/deploy.sh`, run `npm run demo` and `npm run demo:apps` to refresh `deployments/demo.json` and `deployments/apps.json`.
