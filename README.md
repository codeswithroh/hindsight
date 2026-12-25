<div align="center">

<img src="public/seal.svg" width="88" alt="Hindsight seal">

# Hindsight

**Soroban contracts can't see payments. Now they can check them.**

[![CI](https://github.com/codeswithroh/hindsight/actions/workflows/ci.yml/badge.svg)](https://github.com/codeswithroh/hindsight/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/hindsight-stellar?label=hindsight-stellar)](https://www.npmjs.com/package/hindsight-stellar)
[![npm](https://img.shields.io/npm/v/hindsight-stellar-mcp?label=hindsight-stellar-mcp)](https://www.npmjs.com/package/hindsight-stellar-mcp)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)

[Live app](https://hindsight-tawny.vercel.app/app) · [Try to fool it](https://hindsight-tawny.vercel.app/app/fool) · [Prove a live payment](https://hindsight-tawny.vercel.app/app/prove?fresh=1) · [Video](https://www.youtube.com/watch?v=M7d2Py-EkxE)

<a href="https://hindsight-tawny.vercel.app/app/fool"><img src="docs/fool.gif" width="820" alt="Six forgeries of a real mainnet payment, each refused by the registry for a different reason"></a>

</div>

Soroban contracts can't see Stellar payments. A payment from an exchange, a wallet or another contract's past leaves no trace a contract can read, so apps fall back on an oracle or their own server to say "this was paid".

Hindsight removes that trust. Its registry contract checks the validators' own SCP signatures, certifies the ledger they signed, and proves any transaction in it: whether it succeeded, who paid whom, how much, in which asset, with which memo, and for a contract call its return value and events. Nobody in between is trusted. The server that builds a proof can change any byte, and the contract will only refuse it.

Because the trust set is just data, a registry on testnet can certify **mainnet**. The registry below checks 7 of mainnet's 10 tier-1 organizations, each with 2 of its 3 validators, and has proven real mainnet USDC payments on testnet.

Older history costs one proof per eight ledgers. A zero-knowledge circuit shows that eight ledger headers hash into a certified one, and the registry checks the Groth16 proof with Soroban's BN254 pairing: 384 bytes and 12% of a transaction's budget, where signatures would need eight sets of tier-1 votes and transaction sets. Each proof also certifies the ledger before the batch, so proofs chain back through history.

## Two minutes with it

Nothing to install, no wallet.

| Try this | What happens |
| --- | --- |
| [Forge a payment](https://hindsight-tawny.vercel.app/app/fool) | Six cheats against the deployed registry, each refused in well under a second |
| [Prove a payment from minutes ago](https://hindsight-tawny.vercel.app/app/prove?fresh=1) | A random real mainnet payment is certified from its validators' signatures and proven while you watch, usually in under a minute |
| [Ask for the $10M price](https://hindsight-tawny.vercel.app/app/prices) | The price contract refuses the thin market that broke YieldBlox |
| [Pay without the memo](https://hindsight-tawny.vercel.app/app/checkout) | Open an invoice, pay it from the page's test wallet, forget the memo and rescue it. It settles when Stellar's archive publishes, in 2 to 6 minutes |
| [Break a promise](https://hindsight-tawny.vercel.app/app/promises) | Lock a bond behind a payment, and see who gets it |
| [Walk back through history](https://hindsight-tawny.vercel.app/app/history) | One zero-knowledge proof for every eight ledgers |

## Contents

- [Try to fool it](#try-to-fool-it)
- [What it fixes](#what-it-fixes)
- [How to run](#how-to-run)
- [On testnet](#on-testnet)
- [How it works](#how-it-works)
- [Zero-knowledge history](#zero-knowledge-history)
- [Use it from a contract](#use-it-from-a-contract)
- [Limits](#limits)
- [Layout](#layout)

## Try to fool it

Open **https://hindsight-tawny.vercel.app/app/fool**, take a real 285.89 USDC mainnet payment and change it. No wallet, no fee: the deployed registry checks every attempt in a simulation. Each cheat repairs what gave the last one away.

| You forge | The registry answers | Because |
| --- | --- | --- |
| the amount or the recipient | `NotInLedger` | the payment's hash changed, and the ledger has no such transaction |
| the ledger's results too | `ResultsMismatch` | the header holds the hash of the real results |
| the ledger header too | `NotCertified` | the validators certified another hash for that ledger |
| a transaction set that names your header | `TxSetMismatch` | the validators voted for another set |
| the validators' votes too | the host's ed25519 check fails | each signature covers every byte of its vote |
| the signatures, with your own keys | `Untrusted` | your keys are not in the trust set |

What is left is getting 7 of mainnet's 10 tier-1 organizations to sign your ledger. `src/core/forge.ts` builds the forgeries, and `npm run verify` sends all six to the live contract.

## What it fixes

Three contracts use the registry, each for a problem that has cost Stellar users money.

| Problem | What happened | With a proof |
| --- | --- | --- |
| **One trade sets the price** | In February 2026 a single 0.05 USTRY trade at about 107 USDC, 100 times the real price, became the oracle's price, and [about $10M was borrowed from a YieldBlox pool](https://x.com/script3official/status/2029289721114051073) against it. | **Tape** adds up every classic trade in proven ledgers and refuses to price a thin market. We proved that same mainnet ledger and asked: it answers `TooThin`. |
| **A forgotten memo** | A payment without its memo can't be matched to anyone. People have been [posting](https://www.reddit.com/r/Stellar/comments/7fei7r) [about](https://www.reddit.com/r/Stellar/comments/k0ejx6) [it](https://www.reddit.com/r/Stellar/comments/x2vcsq) for years. | **Checkout** settles invoices from any wallet or exchange by memo. If the memo is missing, the sender signs once and `rescue` settles the invoice from the payment's proof. |
| **A payment that was promised** | Refunds and off-ramp payouts happen outside any contract, so nothing can hold the sender to them. | **Pledge** locks a bond behind a promise. Prove the payment on time and the bond comes back; miss the deadline and the other side takes it. |

## Who it is for

- **Soroban developers** whose contract has to act on a payment made outside it: a deposit, an off-ramp payout, a refund.
- **Merchants and apps** that take payments from any wallet or exchange and need to match each one to an order.
- **Lending protocols** that want a second price to check their oracle against.
- **AI agents** that bill for work, or need to know they were paid before they start.

## How to run

Watch the [two-minute demo](https://www.youtube.com/watch?v=M7d2Py-EkxE) (it was recorded before the forgery challenge, prices, promises and rescues were added).

Live: **https://hindsight-tawny.vercel.app** (the app is at [/app](https://hindsight-tawny.vercel.app/app)). Or run it yourself:

```bash
npm install && npm run dev
```

Open http://localhost:5173. Needs Node 22.12+; no keys. Paste any mainnet or testnet transaction hash and watch a contract prove it. Or open an invoice, pay it with the test wallet on the page, and watch it settle, usually 2 to 6 minutes later (see "Limits").

```bash
npm run verify    # rechecks every record below, sends nothing
cargo test        # all four contracts against real mainnet and testnet archive data, and a real Groth16 proof
npm test          # the proof builder against the same archive data
npm run keep      # saves the contracts' events and extends every testnet entry the demo reads to 150 days
```

### From an AI agent

The MCP server has 15 tools: prove a payment, bill for work and settle the invoice, rescue a payment, make a promise, read a price. Hosted, with shared test wallets:

```bash
claude mcp add --transport http hindsight https://hindsight-tawny.vercel.app/api/mcp
```

Or on your own machine, with wallets only you hold:

```bash
claude mcp add hindsight -- npx -y hindsight-stellar-mcp
```

### From your code

[`hindsight-stellar`](https://www.npmjs.com/package/hindsight-stellar) is the same proof builder as a typed library and a command. Prove any mainnet payment without cloning anything:

```bash
npx hindsight-stellar prove 3be4feae4ef9eecffbe7a10a3368a23df1074bedb6b57851fe625dabec2a16ff
```

Both packages are built from `packages/`. `npm run test:packages` packs both packages, installs them in an empty folder and uses them there.

```ts
import { proveTransaction, testWallet, transactionFacts } from "hindsight-stellar";

const { proven } = await proveTransaction("mainnet", hash, await testWallet("relayer"));
transactionFacts(proven).payments; // what the contract returned
```

## On testnet

| Contract | Address |
| --- | --- |
| Registry for mainnet ledgers (tier-1, 7 of 10) | [`CBXSM2GY2QL5RS3WGJAV6THRSK2JFUVYFLFXA4RLZVAOTAK343E27MVX`](https://stellar.expert/explorer/testnet/contract/CBXSM2GY2QL5RS3WGJAV6THRSK2JFUVYFLFXA4RLZVAOTAK343E27MVX) |
| Registry for testnet ledgers (SDF, 2 of 3) | [`CBXPKB7HRJBFB2BD6NBHXC3VMFWYIGYRUZKFX3CZCWRLTXCB35DUC3MP`](https://stellar.expert/explorer/testnet/contract/CBXPKB7HRJBFB2BD6NBHXC3VMFWYIGYRUZKFX3CZCWRLTXCB35DUC3MP) |
| Registry for mainnet ledgers of February 2026 (5 of 7) | [`CASI55L2J3X5Q2NWDST3IJRHQ2CVZZTN4G4JSLJI4QCO7CRL3BJMSGTF`](https://stellar.expert/explorer/testnet/contract/CASI55L2J3X5Q2NWDST3IJRHQ2CVZZTN4G4JSLJI4QCO7CRL3BJMSGTF) |
| Checkout, invoices | [`CD37FNXQ7GAMHTEXRD7TVJA47RB4ZN6Y5HFHLENRDCTWOIRTZYCUFHIR`](https://stellar.expert/explorer/testnet/contract/CD37FNXQ7GAMHTEXRD7TVJA47RB4ZN6Y5HFHLENRDCTWOIRTZYCUFHIR) |
| Tape, prices | [`CC2AMVOZMPVG66KDYHGT3JXSUDN6UGCR2NGM6DFF3QBYEPDEIZDAZWMQ`](https://stellar.expert/explorer/testnet/contract/CC2AMVOZMPVG66KDYHGT3JXSUDN6UGCR2NGM6DFF3QBYEPDEIZDAZWMQ) |
| Pledge, promises | [`CDPADUFN3TN4TAAAMBNAWPFNKI5TTZTAEPRZFNJRE7OXBOVABVDFSC7J`](https://stellar.expert/explorer/testnet/contract/CDPADUFN3TN4TAAAMBNAWPFNKI5TTZTAEPRZFNJRE7OXBOVABVDFSC7J) |

<details>
<summary><b>Every recorded transaction</b>: the mainnet proof, invoices, the exploit replay, promises and zero-knowledge walks</summary>

A recorded run (`npm run demo`, in `deployments/demo.json`):

- Mainnet transaction [`3be4feae4e…`](https://stellar.expert/explorer/public/tx/3be4feae4ef9eecffbe7a10a3368a23df1074bedb6b57851fe625dabec2a16ff), a 285.89 USDC payment in mainnet ledger 66,152,275: 14 tier-1 signatures from 7 organizations, a 271,220-byte transaction set hashed across 3 transactions, then certified: [`e3758b7cf2…`](https://stellar.expert/explorer/testnet/tx/e3758b7cf239f4f4e95e65f13fd3bf2e68c4baccb36528ff9266e158b27eb23e), [`e178dfe6db…`](https://stellar.expert/explorer/testnet/tx/e178dfe6db639581ebb06c7f1c6b5396d1827ed1eca2ecfaa250447ea230ec29), [`24bf041565…`](https://stellar.expert/explorer/testnet/tx/24bf041565284213d4faa66202b0bc6feacbdf287c652ec3a6b961057e3605f0), [`a24b07c41d…`](https://stellar.expert/explorer/testnet/tx/a24b07c41dfeddb78d8c2860a5cc6b7afd75cf89a20537a4c73bd1e9ccc93b2c). Proven: [`1b44e358c2…`](https://stellar.expert/explorer/testnet/tx/1b44e358c2aa6d77caa7878678829252f2f1ed78d18a3d0b7839fc2d3a71f4c1).
- Checkout invoice 2: opened [`dfa34640c3…`](https://stellar.expert/explorer/testnet/tx/dfa34640c388ec3f2296a2b8627d0333b42ecb3df839d40d4385ab5dbbdeca41), paid 12.5 XLM with memo 335379912 by an ordinary payment [`c3d12d42f3…`](https://stellar.expert/explorer/testnet/tx/c3d12d42f37d879f5d90dbf2290cbc037bcb1efb88e9e7e2407d8c43f537f8ae), settled [`164ac70017…`](https://stellar.expert/explorer/testnet/tx/164ac70017887b87e835c53d5258fbf4a53b1d320e13e4b921f3c2dff4163c0e) after ledger 6,406,083 was certified.

The apps (`npm run demo:apps`, in `deployments/apps.json`):

- **The exploit, replayed.** Mainnet ledgers 61,340,262 to 61,340,269, certified on testnet and read trade by trade. Ledger 61,340,263 holds 0.0501003 USTRY sold for 5.3475699 USDC, 106.7372 each. `quote` refuses with `TooThin`.
- **A live price.** 1 XLM = 0.1146113 USDC from 15 fills in 24 mainnet ledgers ending at 66,152,445: [`15db7d2aac…`](https://stellar.expert/explorer/testnet/tx/15db7d2aac00d4843b324e029824c461120a8cde8aa78c4bfdfba4274023ab60).
- **A rescue.** Invoice 1 was paid without its memo [`47a69edff7…`](https://stellar.expert/explorer/testnet/tx/47a69edff740bd21cc539c2fde6f441ab1a47010d8a7a0bd0218711f8b44511f). `settle` refuses with `NoPayment`; the sender signed `rescue` [`0bd5cba733…`](https://stellar.expert/explorer/testnet/tx/0bd5cba733d04187123d4c22f96574b7b836115c0d1ca3f75eea9615f821250f) and the invoice is paid.
- **A promise kept.** Promise 1: refund paid [`7e34c39027…`](https://stellar.expert/explorer/testnet/tx/7e34c390271c2a83f3427d10de044b2d6b160bc7296bb18e8f060c94fbc12aaa), proven, bond returned [`3c15dd50d0…`](https://stellar.expert/explorer/testnet/tx/3c15dd50d046827b3afa34cb2dfb0dd738033c24ff6164ccbe8e90a956f2f7e5).
- **A promise broken.** Promise 2: never paid. Claiming early is refused with `NotDue`; after the grace period the customer got the bond [`76ad7daa9a…`](https://stellar.expert/explorer/testnet/tx/76ad7daa9aaf332bb5d383eab6e70d22816d1d6ce5442a2f4ca3537c08469e6b).

Zero-knowledge walks (`npm run zk -- walk`, in `deployments/zk-mainnet.json` and `zk-testnet.json`):

- Mainnet ledger 66,131,518, certified from tier-1 signatures [`838703a645…`](https://stellar.expert/explorer/testnet/tx/838703a6450e6341c4b6c1a7948f4e3de726271c7431bf43d4d0c5e0767d4dcb), then walked back to 66,131,486 by four proofs: [`52a427b70f…`](https://stellar.expert/explorer/testnet/tx/52a427b70f50329ac1c5a06046deb3c92cadbbafe35821e00cbbf1738535e238), [`70f115a76b…`](https://stellar.expert/explorer/testnet/tx/70f115a76b03a6943d5463b6b0c0e79bbe2eeb74b427086bace49c82985e211b), [`0ef9fed56a…`](https://stellar.expert/explorer/testnet/tx/0ef9fed56a1c0c45685eddc1ea95750b32cda39715f0be1de03a41ac4a51d3f7), [`4f1a9dfcdc…`](https://stellar.expert/explorer/testnet/tx/4f1a9dfcdc9e90ccd55a8397d958b480641044bc55abedb9f8cc3897520b3a75). One ledger of each batch opened from its Merkle path: [`97486eac35…`](https://stellar.expert/explorer/testnet/tx/97486eac357d86c4e8f92308a2a0b5a9c547301772c60952b037745a26d178fa), [`e8ca0807b0…`](https://stellar.expert/explorer/testnet/tx/e8ca0807b0c20a96eae7ee3cba2b07ae5e69b75ef795895a2cb19004cfe29a93), [`4fe0b33f96…`](https://stellar.expert/explorer/testnet/tx/4fe0b33f96454d0ea83483ff744c9b58661d999c1e2da17231af75577ca859b1), [`8bfa4876d3…`](https://stellar.expert/explorer/testnet/tx/8bfa4876d327140f5b20f63574521587c935b51ac515c2ff66aeb129926b7348).
- Mainnet transaction [`d70a9555ce…`](https://stellar.expert/explorer/public/tx/d70a9555ce3dd93227566e1ffa40f1a48611f7889430dcbbb41c864228781213), a 923.7002197 XLM payment in ledger 66,131,491, which only a proof certified: proven by `prove_tx` [`9c66f486ac…`](https://stellar.expert/explorer/testnet/tx/9c66f486ac6a250438c5738ea06194f4e811ba53fe7e7e3b78f2c15f65d825f2).
- Testnet ledger 6,385,022 from SDF's signatures [`37ef431481…`](https://stellar.expert/explorer/testnet/tx/37ef431481f2adf07882b5dbc3df9c7d2bd8a2a1f27dfdb1d4ea5a7bff83adac), walked back to 6,384,990: [`5a24741262…`](https://stellar.expert/explorer/testnet/tx/5a24741262f2c07a90fd4ab3b8b3ac8bbb35cf9cea902a57b9ebd8fd4152eb96), [`4c6b339f05…`](https://stellar.expert/explorer/testnet/tx/4c6b339f055e092803a12ca63eb0104c7bb5ad164625cff0b1de764f43ae2521), [`23a7693613…`](https://stellar.expert/explorer/testnet/tx/23a7693613518c65ad1c5df29b85a8605728645f7af40ee36fe3cbf3ddc60a4c), [`ee0b3308f2…`](https://stellar.expert/explorer/testnet/tx/ee0b3308f2fad3b3a458ebc5ca886b62d684bf5fd5dda20f161b32eb743ab10b).

</details>

## How it works

1. To close ledger N+1, validators sign an SCP `EXTERNALIZE` statement naming its value. The registry's trust set is fixed at deployment; it checks every ed25519 signature and counts organizations.
2. The signed value starts with the hash of N+1's transaction set. Mainnet sets run past half a megabyte, more than a transaction can carry (132 KB), so `stage` hashes a set across transactions and keeps the SHA-256 midstate in temporary storage.
3. The set's first field is the hash of ledger N's header. The registry stores it: N is certified. Ledgers with empty sets (CAP-83) name the previous hash in the value itself; those are handled too.
4. The header holds the hash of the ledger's transaction results. Each result names its transaction's hash, and for a contract call the hash of its return value and events.
5. A transaction's hash is the hash of the network ID and the signed transaction, so `prove_tx` decodes the envelope, finds its result, and returns the facts as typed values. `prove_call` also checks the return value and events against the result.

`certify_ancestors` walks back from any certified ledger through each header's link to its predecessor. Proofs are built from the public history archives, which carry the SCP messages; RPC does not.

Every byte the contract reads is checked by a strict XDR reader (padding, discriminants, lengths) generated from the stellar-xdr definitions (`tools/gen-xdr.ts`). The tests prove all 293 transactions of a mainnet ledger and compare each answer with the reference decoder, and they try forgeries: a changed header, a missing organization, the wrong network, an altered set, votes for the wrong slot, tampered results.

Measured: certifying a mainnet ledger takes about 24M instructions of the 400M a transaction allows; the registry's code is 56 KB of the 128 KB allowed.

## Prices, promises and rescues

**Tape** (`contracts/tape`). A ledger's header commits to its result set, and the result set lists every fill on the classic order books and pools. `record` checks a result set against a certified header and adds up the pair's fills. `quote` needs an unbroken window of recorded ledgers, so nobody can leave one out. It takes the median of the ledgers' average prices, weighted by base volume, and refuses if the window traded under the feed's minimum (`TooThin`) or its middle half is spread too wide (`Unsteady`). Volume counts in the base asset, because an attacker who inflates the price inflates quote volume with it. A feed's terms never change, so a contract that relies on one knows what it gets.

**Pledge** (`contracts/pledge`). `promise` locks a bond with an amount, a recipient, a memo and a deadline. `keep` takes the payment's proof, checks its close time against the deadline, and returns the bond. After the deadline and a grace period of at least 15 minutes, which covers the archive's delay, `claim` sends the bond to the other side.

**Rescue** (`contracts/checkout`). A payment without a memo proves who sent it but not what for. `rescue` asks the paying account to authorize which invoice it meant, then checks everything else as usual. Each transaction still settles one invoice once.

**Registries for past eras.** Tier-1 changes over the years, and a trust set never does. So history from an older tier-1 gets its own registry: `npm run trust` reads who was voting in the archive at the time and builds the set. The February 2026 one is how the exploit's ledgers could be certified ten months later.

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
- **Tape sees classic trades only.** Swaps inside Soroban contracts are not in the result set. Prices lag by the archive's delay, so use them as a check on a faster oracle or where minutes are fine.
- **Volume can be bought.** Someone with enough capital can trade with themselves past a feed's minimum. That costs real money and leaves a wide spread; it does not cost five dollars. Whoever publishes also chooses which newer window to publish.
- **Rescue needs the sender's signature.** A withdrawal sent by an exchange can only be rescued by that exchange.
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
contracts/checkout    invoices settled from proofs, and rescued without a memo
contracts/tape        prices from every classic trade in proven ledgers
contracts/pledge      promised payments backed by a bond
src/core              proof builder (archive files to proofs), the only network code in chain.ts
src/sdk, src/mcp      the library, command line and MCP server; packages/ builds them for npm
server/api.ts         the API the page uses: Vite middleware locally, one Vercel function hosted
src/web               the page
tools                 upkeep of the testnet records, XDR generator, prove CLI, zero-knowledge walk, era trust sets, demos, verify
```

## Credits

Built on the verification design and data of [Externalize](https://github.com/Externalize-Labs/externalize) (Apache-2.0), which checks the same chain off-chain. Its trust sets and test fixtures are in `contracts/hindsight/testdata` with its license. The circuit uses [gnark](https://github.com/Consensys/gnark) (Apache-2.0). Hindsight's code is Apache-2.0.
