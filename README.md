# Hindsight

Soroban contracts can't see Stellar payments. A payment from an exchange, a wallet or another contract's past leaves no trace a contract can read, so apps fall back on an oracle or their own server to say "this was paid".

Hindsight removes that trust. Its registry contract checks the validators' own SCP signatures, certifies the ledger they signed, and proves any transaction in it: whether it succeeded, who paid whom, how much, in which asset, with which memo, and for a contract call its return value and events. Nobody in between is trusted. The server that builds a proof can change any byte, and the contract will only refuse it.

Because the trust set is just data, a registry on testnet can certify **mainnet**. The registry below checks 7 of mainnet's 10 tier-1 organizations, each with 2 of its 3 validators, and has proven real mainnet USDC payments on testnet.

Older history costs one proof per eight ledgers. A zero-knowledge circuit shows that eight ledger headers hash into a certified one, and the registry checks the Groth16 proof with Soroban's BN254 pairing: 384 bytes and 12% of a transaction's budget, where signatures would need eight sets of tier-1 votes and transaction sets. Each proof also certifies the ledger before the batch, so proofs chain back through history.

Checkout is built on it: an invoice anyone can pay from any wallet or exchange, with a memo, that settles on-chain from the payment's proof.

## Try it

Live: **https://hindsight-tawny.vercel.app** (the app is at [/app](https://hindsight-tawny.vercel.app/app)). Or run it yourself:

```bash
npm install && npm run dev
```

Open http://localhost:5173. Needs Node 22.12+; no keys. Paste any mainnet or testnet transaction hash and watch a contract prove it. Or open an invoice, pay it with the test wallet on the page, and watch it settle, usually 2 to 6 minutes later (see "Limits").

```bash
npm run verify    # rechecks every record below, sends nothing
cargo test        # both contracts against real mainnet and testnet archive data, and a real Groth16 proof
```

## On testnet

| Contract | Address |
| --- | --- |
| Registry for mainnet ledgers (tier-1, 7 of 10) | [`CBXSM2GY2QL5RS3WGJAV6THRSK2JFUVYFLFXA4RLZVAOTAK343E27MVX`](https://stellar.expert/explorer/testnet/contract/CBXSM2GY2QL5RS3WGJAV6THRSK2JFUVYFLFXA4RLZVAOTAK343E27MVX) |
| Registry for testnet ledgers (SDF, 2 of 3) | [`CBXPKB7HRJBFB2BD6NBHXC3VMFWYIGYRUZKFX3CZCWRLTXCB35DUC3MP`](https://stellar.expert/explorer/testnet/contract/CBXPKB7HRJBFB2BD6NBHXC3VMFWYIGYRUZKFX3CZCWRLTXCB35DUC3MP) |
| Checkout | [`CDOZTAEAIHBVL3AH6JK2B6YYZRPEANVHTPEF7QQSK2BBEJOMYRCSVVBR`](https://stellar.expert/explorer/testnet/contract/CDOZTAEAIHBVL3AH6JK2B6YYZRPEANVHTPEF7QQSK2BBEJOMYRCSVVBR) |

A recorded run (`npm run demo`, in `deployments/demo.json`):

- Mainnet transaction [`2b6948d796…`](https://stellar.expert/explorer/public/tx/2b6948d7964e26e3273671884778fdb73fbb67e310634220f246c8c2f680abf3) in mainnet ledger 66,131,411: 14 tier-1 signatures from 7 organizations, a 229,700-byte transaction set hashed across 3 transactions, then certified: [`f314567913…`](https://stellar.expert/explorer/testnet/tx/f314567913f4f30dd19c6f7d3eca5c9b3e19757cfbe04f397d46761e99708f79), [`f0d368c458…`](https://stellar.expert/explorer/testnet/tx/f0d368c45820482f796ef4586529bed20e398a54cb42ebb1fe3ebd2e7266ef71), [`6a4666d030…`](https://stellar.expert/explorer/testnet/tx/6a4666d030972306e6d4a5792930df48663b8a049e1e447181f01c02e6d5732f), [`4c6fdfc114…`](https://stellar.expert/explorer/testnet/tx/4c6fdfc11494a940d936c3ac382fc327cdf0a5d85e103705a2ec75de2a68908f). Proven: [`68734cbf06…`](https://stellar.expert/explorer/testnet/tx/68734cbf06a25fd9ab6abfc4bb379c78d4c5072a744c8b0569aae03bf89a54fb).
- Checkout invoice 7: opened [`0f92c87c35…`](https://stellar.expert/explorer/testnet/tx/0f92c87c35b0df4da5a585d60e7ca1c4d0c7b23b08958fb9a26d82d45a2ca82c), paid 12.5 XLM with memo 976304642 by an ordinary payment [`1c2dde229e…`](https://stellar.expert/explorer/testnet/tx/1c2dde229e92867979c6df8a8836dff987277789e1e70d040a471f9c04abacc2), settled [`6e7987b3b4…`](https://stellar.expert/explorer/testnet/tx/6e7987b3b44ff6a12f32399eca74920e7959cf833360b09ae284c5b966bdb976) after ledger 6,385,232 was certified.

Zero-knowledge walks (`npm run zk -- walk`, in `deployments/zk-mainnet.json` and `zk-testnet.json`):

- Mainnet ledger 66,131,518, certified from tier-1 signatures [`838703a645…`](https://stellar.expert/explorer/testnet/tx/838703a6450e6341c4b6c1a7948f4e3de726271c7431bf43d4d0c5e0767d4dcb), then walked back to 66,131,486 by four proofs: [`52a427b70f…`](https://stellar.expert/explorer/testnet/tx/52a427b70f50329ac1c5a06046deb3c92cadbbafe35821e00cbbf1738535e238), [`70f115a76b…`](https://stellar.expert/explorer/testnet/tx/70f115a76b03a6943d5463b6b0c0e79bbe2eeb74b427086bace49c82985e211b), [`0ef9fed56a…`](https://stellar.expert/explorer/testnet/tx/0ef9fed56a1c0c45685eddc1ea95750b32cda39715f0be1de03a41ac4a51d3f7), [`4f1a9dfcdc…`](https://stellar.expert/explorer/testnet/tx/4f1a9dfcdc9e90ccd55a8397d958b480641044bc55abedb9f8cc3897520b3a75). One ledger of each batch opened from its Merkle path: [`97486eac35…`](https://stellar.expert/explorer/testnet/tx/97486eac357d86c4e8f92308a2a0b5a9c547301772c60952b037745a26d178fa), [`e8ca0807b0…`](https://stellar.expert/explorer/testnet/tx/e8ca0807b0c20a96eae7ee3cba2b07ae5e69b75ef795895a2cb19004cfe29a93), [`4fe0b33f96…`](https://stellar.expert/explorer/testnet/tx/4fe0b33f96454d0ea83483ff744c9b58661d999c1e2da17231af75577ca859b1), [`8bfa4876d3…`](https://stellar.expert/explorer/testnet/tx/8bfa4876d327140f5b20f63574521587c935b51ac515c2ff66aeb129926b7348).
- Mainnet transaction [`d70a9555ce…`](https://stellar.expert/explorer/public/tx/d70a9555ce3dd93227566e1ffa40f1a48611f7889430dcbbb41c864228781213), a 923.7002197 XLM payment in ledger 66,131,491, which only a proof certified: proven by `prove_tx` [`9c66f486ac…`](https://stellar.expert/explorer/testnet/tx/9c66f486ac6a250438c5738ea06194f4e811ba53fe7e7e3b78f2c15f65d825f2).
- Testnet ledger 6,385,022 from SDF's signatures [`37ef431481…`](https://stellar.expert/explorer/testnet/tx/37ef431481f2adf07882b5dbc3df9c7d2bd8a2a1f27dfdb1d4ea5a7bff83adac), walked back to 6,384,990: [`5a24741262…`](https://stellar.expert/explorer/testnet/tx/5a24741262f2c07a90fd4ab3b8b3ac8bbb35cf9cea902a57b9ebd8fd4152eb96), [`4c6b339f05…`](https://stellar.expert/explorer/testnet/tx/4c6b339f055e092803a12ca63eb0104c7bb5ad164625cff0b1de764f43ae2521), [`23a7693613…`](https://stellar.expert/explorer/testnet/tx/23a7693613518c65ad1c5df29b85a8605728645f7af40ee36fe3cbf3ddc60a4c), [`ee0b3308f2…`](https://stellar.expert/explorer/testnet/tx/ee0b3308f2fad3b3a458ebc5ca886b62d684bf5fd5dda20f161b32eb743ab10b).

## How it works

1. To close ledger N+1, validators sign an SCP `EXTERNALIZE` statement naming its value. The registry's trust set is fixed at deployment; it checks every ed25519 signature and counts organizations.
2. The signed value starts with the hash of N+1's transaction set. Mainnet sets run past half a megabyte, more than a transaction can carry (132 KB), so `stage` hashes a set across transactions and keeps the SHA-256 midstate in temporary storage.
3. The set's first field is the hash of ledger N's header. The registry stores it: N is certified. Ledgers with empty sets (CAP-83) name the previous hash in the value itself; those are handled too.
4. The header holds the hash of the ledger's transaction results. Each result names its transaction's hash, and for a contract call the hash of its return value and events.
5. A transaction's hash is the hash of the network ID and the signed transaction, so `prove_tx` decodes the envelope, finds its result, and returns the facts as typed values. `prove_call` also checks the return value and events against the result.

`certify_ancestors` walks back from any certified ledger through each header's link to its predecessor. Proofs are built from the public history archives, which carry the SCP messages; RPC does not.

Every byte the contract reads is checked by a strict XDR reader (padding, discriminants, lengths) generated from the stellar-xdr definitions (`tools/gen-xdr.ts`). The tests prove all 293 transactions of a mainnet ledger and compare each answer with the reference decoder, and they try forgeries: a changed header, a missing organization, the wrong network, an altered set, votes for the wrong slot, tampered results.

Measured: certifying a mainnet ledger takes about 24M instructions of the 400M a transaction allows; the registry's code is 56 KB of the 128 KB allowed.

## Zero-knowledge history

`certify_ancestors` hashes every header on-chain. A batch proof replaces that with one pairing check, and its size does not depend on what the headers hold.

- **The circuit** (`zk/circuit.go`, gnark, Groth16 over BN254) takes 8 consecutive headers as private input and proves that SHA-256 of each is the previous-ledger field of the next. Its public inputs are the newest header's hash, the hash the oldest names (the ledger before the batch), and a Poseidon2 Merkle root of all 8 hashes. Current headers are 436 bytes, 7 SHA-256 blocks each: 56 compressions, 2,103,370 constraints, about 10 s to prove on a laptop.
- **`certify_batch(end, before, root, proof)`** requires `end` to be certified, computes the input commitment with `g1_mul` and `g1_add`, checks gnark's BSB22 commitment and the Groth16 equation with one `pairing_check`, stores the root, and certifies ledger `end - 8`. That ledger is the anchor for the next batch back. 48.8M instructions.
- **`certify_in_batch(header, end, path)`** hashes a header, finds its place in the batch from its sequence number, and checks three Poseidon2 siblings against the root with Soroban's `poseidon2_permutation` host function. 2.4M instructions. After that, `prove_tx` and `prove_call` work as for any certified ledger.
- **Matching both sides.** The contract's Poseidon2 constants are generated from gnark-crypto (`hindsight-zk rust`), and a test checks the host function against gnark's output. The verifying key is compiled in, like the trust set. The contract tests verify a real proof over testnet headers and reject a changed root, a changed ledger before, swapped proof points, a header on the wrong path and an altered header.

Build the prover and prove a batch yourself:

```bash
cd zk && go build -o bin/hindsight-zk . && ./bin/hindsight-zk count     # 2,103,370 constraints
./bin/hindsight-zk setup keys      # about 4 minutes and 1.5 GB of memory; writes a new key
npm run --silent zk -- input testnet 6384895 | ./bin/hindsight-zk prove keys
```

A new setup makes a new verifying key, so its proofs only verify on a registry built with it (`hindsight-zk rust keys ../contracts/hindsight/src/zk_consts.rs`). The deployed registries use the key in `zk/keys/vk.json`.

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
- **The trusted setup.** Groth16 needs a setup per circuit, and this one was run by one party, the author. Whoever kept its secret could forge a batch and certify a false ledger through it. Ledgers certified by signatures do not depend on it. A multi-party ceremony (gnark's `mpcsetup`) would remove that trust as long as one participant is honest; it has not been run.
- **Headers of one size.** The circuit takes 436-byte headers, which is every header since the current header extension. A batch containing an older or upgraded header cannot be proven; certify those ledgers from signatures or with `certify_ancestors`.
- **Testnet only.** The registries run on testnet and hold no funds. Certifying costs a few testnet XLM, mostly for large mainnet sets.

## Layout

```
contracts/hindsight   the registry: certify, stage, certify_ancestors, certify_batch, certify_in_batch, prove_tx, prove_call
zk                    the header-chain circuit and prover (Go, gnark), and the verifying key
contracts/checkout    invoices settled from proofs
src/core              proof builder (archive files to proofs), the only network code in chain.ts
server/api.ts         the API the page uses: Vite middleware locally, one Vercel function hosted
src/web               the page
tools                 XDR generator, prove CLI, zero-knowledge walk, demo, verify
```

## Credits

Built on the verification design and data of [Externalize](https://github.com/Externalize-Labs/externalize) (Apache-2.0), which checks the same chain off-chain. Its trust sets and test fixtures are in `contracts/hindsight/testdata` with its license. The circuit uses [gnark](https://github.com/Consensys/gnark) (Apache-2.0). Hindsight's code is Apache-2.0.
