# Hindsight

On-chain proofs of Stellar history: a Soroban registry certifies ledgers from validator signatures and proves transactions in them; Checkout settles invoices from those proofs. Everything runs on testnet. See README.md for the design and its limits.

## How to run

```bash
npm install && npm run dev
```

Serves http://localhost:5173. Needs Node 22.12+. No keys or environment variables: the local server makes throwaway testnet accounts with Friendbot on first use (kept in `.stellar/wallets.json`).

## Check it

```bash
npm run verify      # rechecks every record in deployments/ on testnet and mainnet, sends nothing
cargo test          # both contracts, against real mainnet and testnet archive data
npm run typecheck
npm run prove -- <tx hash> [--mainnet] [--submit]   # prove any transaction from the command line
npm run zk -- walk testnet 4   # optional: prove 4 batches of headers and submit them (needs zk/bin and zk/keys, see README)
npm run demo        # optional: a fresh invoice paid, certified and settled on testnet, about 4 minutes
```

`npm run verify` also compares your local build in `target/` with the deployed code, if you have run `stellar contract build`.

## Rules

- The contract parses XDR with the generated code in `contracts/hindsight/src/skip.rs`; the proof builder uses `src/core/skip.ts`. Both come from `tools/gen-xdr.ts`. Never edit them by hand: change the generator and run `npm run gen`.
- The registry's types (`TxProof`, `ProvenTx`, `Payment`, `Memo`) are mirrored in `contracts/checkout/src/lib.rs`. Change both or neither; the checkout tests call the real registry and catch drift.
- A trust set is fixed when a registry is deployed. Never add a way to change it.
- Contracts must never extend their own instance TTL: that also extends the code, whose rent costs thousands of times more. `scripts/deploy.sh` extends code and instances once.
- Authorize with `require_auth_for_args` and no arguments in calls that take large inputs (`stage`, staged `certify`). `require_auth` copies every argument into the auth entry and doubles the transaction.
- Nothing random may decide which storage a call touches: simulation and execution would disagree.
- Only `src/core/chain.ts` may use the network.
- The batch size is defined three times: `Batch`/`Depth` in `zk/circuit.go`, `BATCH`/`DEPTH` in `contracts/hindsight/src/zk.rs`, `BATCH` in `src/core/proof.ts`. Change all or none, then run a new setup.
- Never edit `contracts/hindsight/src/zk_consts.rs` by hand: `zk/bin/hindsight-zk rust keys contracts/hindsight/src/zk_consts.rs` writes it from `zk/keys/vk.json` and gnark-crypto's Poseidon2 constants. A new verifying key needs a new registry.
- The leaf and node hash of the batch tree (`compress` in `zk/circuit.go`, `Compress` in `zk/native.go`, `Poseidon2::compress` in `zk.rs`) must stay identical; `poseidon2_matches_gnark` checks the permutation.
- After a redeploy with `scripts/deploy.sh`, run `npm run demo` to refresh `deployments/demo.json`.
