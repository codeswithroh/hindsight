# hindsight-stellar

Prove Stellar transactions to Soroban contracts. A registry contract checks the validators' own signatures, so your contract can act on a payment without an oracle or a server to trust. [How it works](https://github.com/codeswithroh/hindsight).

The registries run on **testnet** and can prove both testnet and **mainnet** transactions.

## Command line

```bash
npx hindsight-stellar prove <mainnet tx hash>
```

Prints who paid whom, how much and with which memo, as the contract returned it. `npx hindsight-stellar --help` lists the rest: contract calls, invoices, promises, prices.

## In code

```ts
import { proveTransaction, testWallet, transactionFacts } from "hindsight-stellar";

const signer = await testWallet("relayer"); // or your own Keypair with testnet XLM
const { proven } = await proveTransaction("mainnet", hash, signer);
console.log(transactionFacts(proven).payments);
```

To use a proof in your own contract, build it here and pass it to the registry's `prove_tx` there:

```ts
import { certifyLedger, findTx, NETWORKS, txProof } from "hindsight-stellar";

const found = await findTx(NETWORKS.mainnet, hash);
await certifyLedger("mainnet", found.ledger, signer);
const proof = await txProof("mainnet", found); // { header, results, envelope }
```

```rust
let tx = RegistryClient::new(&env, &registry).prove_tx(&proof);
```

| For | Functions |
| --- | --- |
| Proofs | `proveTransaction`, `proveCall`, `certifyLedger`, `txProof` |
| Invoices | `openInvoice`, `findPayment`, `settleInvoice`, `rescueInvoice` (paid without a memo) |
| Promises backed by a bond | `makePromise`, `keepPromise`, `claimPromise` |
| Prices from proven trades | `openFeed`, `updatePrice`, `getPrice`, `quotePrice` |

A payment can be proven 2 to 6 minutes after it lands, when the history archive publishes its ledger. Before that, calls throw `NotYetArchived` with the wait.

Node 22.12 or newer. `testWallet` makes throwaway testnet accounts in `~/.hindsight` (change it with `HINDSIGHT_HOME`), or uses `HINDSIGHT_RELAYER_SECRET`.

Apache-2.0
