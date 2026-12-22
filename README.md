# Hindsight

Soroban contracts can't see Stellar payments. A payment from an exchange, a wallet or another contract's past leaves no trace a contract can read, so apps fall back on an oracle or their own server to say "this was paid".

Hindsight removes that trust. Its registry contract checks the validators' own SCP signatures, certifies the ledger they signed, and proves any transaction in it: whether it succeeded, who paid whom, how much, in which asset, with which memo, and for a contract call its return value and events. Nobody in between is trusted. The server that builds a proof can change any byte, and the contract will only refuse it.

Because the trust set is just data, a registry on testnet can certify **mainnet**. The registry below checks 7 of mainnet's 10 tier-1 organizations, each with 2 of its 3 validators, and has proven real mainnet USDC payments on testnet.

Checkout is built on it: an invoice anyone can pay from any wallet or exchange, with a memo, that settles on-chain from the payment's proof.

## Try it

Live: **https://hindsight-tawny.vercel.app** (the app is at [/app](https://hindsight-tawny.vercel.app/app)). Or run it yourself:

```bash
npm install && npm run dev
```

Open http://localhost:5173. Needs Node 22.12+; no keys. Paste any mainnet or testnet transaction hash and watch a contract prove it. Or open an invoice, pay it with the test wallet on the page, and watch it settle, usually 2 to 6 minutes later (see "Limits").

```bash
npm run verify    # rechecks every record below, sends nothing
cargo test        # both contracts against real mainnet and testnet archive data
```

## On testnet

| Contract | Address |
| --- | --- |
| Registry for mainnet ledgers (tier-1, 7 of 10) | [`CCXVRQHN3JT2FHYXD6GY2DMI7AR2XETM7BIBFDW744F2VV63FKXPKXNC`](https://stellar.expert/explorer/testnet/contract/CCXVRQHN3JT2FHYXD6GY2DMI7AR2XETM7BIBFDW744F2VV63FKXPKXNC) |
| Registry for testnet ledgers (SDF, 2 of 3) | [`CDM4FSLCBJJ74AFLREQOD3DUAOS7AD4ZVOAMUIRWL64VE4KFYXO3VAB4`](https://stellar.expert/explorer/testnet/contract/CDM4FSLCBJJ74AFLREQOD3DUAOS7AD4ZVOAMUIRWL64VE4KFYXO3VAB4) |
| Checkout | [`CDOZTAEAIHBVL3AH6JK2B6YYZRPEANVHTPEF7QQSK2BBEJOMYRCSVVBR`](https://stellar.expert/explorer/testnet/contract/CDOZTAEAIHBVL3AH6JK2B6YYZRPEANVHTPEF7QQSK2BBEJOMYRCSVVBR) |

A recorded run (`npm run demo`, in `deployments/demo.json`):

- Mainnet transaction [`fff4114f7a…`](https://stellar.expert/explorer/public/tx/fff4114f7a5b47ac4b1fa327803ab0965cb74e52def11eaa6880de957790c4a1) in mainnet ledger 66,120,659: 14 tier-1 signatures from 7 organizations, a 170,464-byte transaction set hashed across 2 transactions, then certified: [`6887175ae8…`](https://stellar.expert/explorer/testnet/tx/6887175ae89397c52b5b2cc8fbe344f106956a585513ffe892a810294b06a194), [`acdfc90d7d…`](https://stellar.expert/explorer/testnet/tx/acdfc90d7db6afc59684de11aa36b51733e0530ad5407455367cb86da6533aa0), [`85c4f5795a…`](https://stellar.expert/explorer/testnet/tx/85c4f5795a0a11cb6f3921644fa604f5d805fe7037577f5590dfb06eb4f880b0). Proven: [`821e1f9253…`](https://stellar.expert/explorer/testnet/tx/821e1f9253e8f957227154577ef670d1edc792d73d94bfe9639ac77c68ac8f5e).
- Checkout invoice 1: opened [`5eb85f2436…`](https://stellar.expert/explorer/testnet/tx/5eb85f24360c91cd49616a4dc6b996ce368cfafa1c5c7a93243a96a639cd6ae0), paid 12.5 XLM with memo 391615057 by an ordinary payment [`c736b1eb22…`](https://stellar.expert/explorer/testnet/tx/c736b1eb22ed3d162ffeb5d1783924937d896685fe92078c3bbf64bfb2e74cc5), settled [`ebbf25b4a0…`](https://stellar.expert/explorer/testnet/tx/ebbf25b4a07016606e42d7ead27fe026ccf87478638d1e1d6e88c6e1a61e144c) after ledger 6,374,506 was certified.

## How it works

1. To close ledger N+1, validators sign an SCP `EXTERNALIZE` statement naming its value. The registry's trust set is fixed at deployment; it checks every ed25519 signature and counts organizations.
2. The signed value starts with the hash of N+1's transaction set. Mainnet sets run past half a megabyte, more than a transaction can carry (132 KB), so `stage` hashes a set across transactions and keeps the SHA-256 midstate in temporary storage.
3. The set's first field is the hash of ledger N's header. The registry stores it: N is certified. Ledgers with empty sets (CAP-83) name the previous hash in the value itself; those are handled too.
4. The header holds the hash of the ledger's transaction results. Each result names its transaction's hash, and for a contract call the hash of its return value and events.
5. A transaction's hash is the hash of the network ID and the signed transaction, so `prove_tx` decodes the envelope, finds its result, and returns the facts as typed values. `prove_call` also checks the return value and events against the result.

`certify_ancestors` walks back from any certified ledger through each header's link to its predecessor. Proofs are built from the public history archives, which carry the SCP messages; RPC does not.

Every byte the contract reads is checked by a strict XDR reader (padding, discriminants, lengths) generated from the stellar-xdr definitions (`tools/gen-xdr.ts`). The tests prove all 293 transactions of a mainnet ledger and compare each answer with the reference decoder, and they try forgeries: a changed header, a missing organization, the wrong network, an altered set, votes for the wrong slot, tampered results.

Measured: certifying a mainnet ledger takes about 24M instructions of the 400M a transaction allows; the registry's code is 48 KB of the 128 KB allowed.

## Use it from a contract

```rust
#[contractclient(name = "RegistryClient")]
pub trait Registry {
    fn prove_tx(env: Env, proof: TxProof) -> ProvenTx;
}

let tx = RegistryClient::new(&env, &registry).prove_tx(&proof);
```

`contracts/checkout` is a complete example: it settles an invoice when a proven, successful transaction pays the invoice's account in its asset, with its memo (as ID or text, or a muxed address), after the invoice opened. Each transaction settles one invoice once.

## Limits

- **Waiting for the archive.** SCP messages are published with each checkpoint, every 64 ledgers. A payment can be proven 2 to 6 minutes after it lands. Contracts get a delayed but trustless view, not an instant one.
- **The trust set is fixed.** If tier-1 membership changes, deploy a new registry. Updating a trust set in place would put back exactly the trusted party this removes.
- **Trust is in a quorum.** A registry believes what 7 of 10 tier-1 organizations signed, the same assumption every Stellar node makes.
- **Contract calls need recent meta.** `prove_call` needs the transaction's return value and events, which RPC keeps for about a week. `prove_tx` works for any ledger in the archive.
- **Testnet only.** The registries run on testnet and hold no funds. Certifying costs a few testnet XLM, mostly for large mainnet sets.

## Layout

```
contracts/hindsight   the registry: certify, stage, certify_ancestors, prove_tx, prove_call
contracts/checkout    invoices settled from proofs
src/core              proof builder (archive files to proofs), the only network code in chain.ts
server/api.ts         the API the page uses: Vite middleware locally, one Vercel function hosted
src/web               the page
tools                 XDR generator, prove CLI, demo, verify
```

## Credits

Built on the verification design and data of [Externalize](https://github.com/Externalize-Labs/externalize) (Apache-2.0), which checks the same chain off-chain. Its trust sets and test fixtures are in `contracts/hindsight/testdata` with its license. Hindsight's code is Apache-2.0.
