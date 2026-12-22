import { useEffect, useState } from "react";
import demo from "../../deployments/demo.json";
import deployment from "../../deployments/testnet.json";
import mainnetTrust from "../core/trust-mainnet.json";
import { Wordmark } from "./App.tsx";
import { api, expert, short, type Status } from "./api.ts";
import { A } from "./router.tsx";
import { Seal } from "./Seal.tsx";

const SOURCE = "https://github.com/codeswithroh/hindsight";
const signedOrgs = [...new Set(demo.mainnet.votes.map((v) => v.org))];
const rerun = `/app/prove?network=mainnet&tx=${demo.mainnet.transaction}&run=1`;

export function Landing() {
  return (
    <div className="landing">
      <header className="masthead">
        <Wordmark />
        <nav aria-label="Sections">
          <a href="#how">How it works</a>
          <a href="#checkout">Checkout</a>
          <a href="#build">Build on it</a>
          <a href={SOURCE}>Source</a>
          <A className="primary small" href="/app">Open the app</A>
        </nav>
      </header>
      <main>
        <Hero />
        <CheckoutPitch />
        <How />
        <Build />
        <Registries />
        <section className="closing" aria-labelledby="closing-title">
          <h2 id="closing-title">Paste a transaction. Watch a contract check it.</h2>
          <p>Any hash from mainnet or testnet. It takes about a minute once the ledger is in the history archive.</p>
          <A className="primary" href="/app/prove">Prove a transaction</A>
        </section>
      </main>
      <footer className="colophon">
        <p>
          Built for Stellar Hacks: Full Orbit. Trust sets and test fixtures from{" "}
          <a href="https://github.com/Externalize-Labs/externalize">Externalize</a> (Apache-2.0), which verifies the same
          chain off-chain. Everything here runs on testnet with throwaway keys. <a href={SOURCE}>Source on GitHub</a>.
        </p>
      </footer>
    </div>
  );
}

function Hero() {
  return (
    <section className="hero" aria-labelledby="hero-title">
      <div>
        <h1 id="hero-title">Contracts can't see payments. Now they can check them.</h1>
        <p className="lede">
          Hindsight proves any Stellar transaction inside a Soroban contract, from the validators' own signatures. No
          oracle, no indexer, nobody to trust. A contract on testnet can even check what happened on mainnet.
        </p>
        <div className="actions">
          <A className="primary" href="/app/prove">Prove a transaction</A>
          <A className="secondary" href="/app/checkout">Open an invoice</A>
        </div>
      </div>
      <aside className="certificate specimen" aria-label="A proof made on testnet of a mainnet payment">
        <p className="specimen-no">Certificate of mainnet ledger {demo.mainnet.ledger.toLocaleString("en-US")}</p>
        <Seal
          orgs={mainnetTrust.orgs.map((o) => o.name)}
          signed={signedOrgs}
          threshold={mainnetTrust.threshold}
          state="certified"
          label={`#${demo.mainnet.ledger.toLocaleString("en-US")}`}
          sub="mainnet"
          caption={`${demo.mainnet.votes.length} signatures from ${signedOrgs.length} tier-1 organizations; ${mainnetTrust.threshold} needed`}
        />
        <dl>
          <dt>Transaction</dt>
          <dd className="mono"><a href={expert("mainnet", "tx", demo.mainnet.transaction)}>{short(demo.mainnet.transaction, 8)}</a>, a USDC payment on mainnet</dd>
          <dt>Set</dt>
          <dd>{demo.mainnet.txSetBytes.toLocaleString("en-US")} bytes, hashed on-chain in {demo.mainnet.certifyTransactions.length - 1} parts</dd>
          <dt>Proven</dt>
          <dd className="mono"><a href={expert("testnet", "tx", demo.mainnet.prove)}>{short(demo.mainnet.prove, 8)}</a> on testnet</dd>
        </dl>
        <A className="link" href={rerun}>Run this proof again</A>
      </aside>
    </section>
  );
}

function CheckoutPitch() {
  return (
    <section className="pitch" id="checkout" aria-labelledby="pitch-title">
      <header className="section-head">
        <h2 id="pitch-title">Get paid from any wallet or exchange. Settle on-chain.</h2>
        <p>
          An exchange can't call your contract. It can send a payment with a memo. Checkout opens an invoice with a memo,
          watches for the payment, and settles the invoice from its proof. Nobody in between is trusted, including the
          server: it only pays the fees.
        </p>
      </header>
      <ol className="steps">
        <li>
          <h3>Open an invoice</h3>
          <p>The contract gives it a 9-digit memo and a code any Stellar wallet can scan.</p>
          <a className="txlink" href={expert("testnet", "tx", demo.checkout.open)}>Invoice {demo.checkout.invoice}, memo {demo.checkout.memo}</a>
        </li>
        <li>
          <h3>Anyone pays it</h3>
          <p>From an exchange, a phone wallet or a script: an ordinary payment with the memo, on testnet or mainnet.</p>
          <a className="txlink" href={expert("testnet", "tx", demo.checkout.payment)}>{demo.checkout.amountXlm} XLM paid</a>
        </li>
        <li>
          <h3>It settles from the proof</h3>
          <p>The registry certifies the payment's ledger; Checkout checks the payment and marks the invoice paid, once.</p>
          <a className="txlink" href={expert("testnet", "tx", demo.checkout.settle)}>Settled after ledger {demo.checkout.certified.toLocaleString("en-US")}</a>
        </li>
      </ol>
      <A className="secondary" href="/app/checkout">Try it with a test wallet</A>
    </section>
  );
}

function How() {
  return (
    <section className="how" id="how" aria-labelledby="how-title">
      <header className="section-head">
        <h2 id="how-title">A chain of hashes, anchored by signatures</h2>
        <p>
          Every link below is a hash the network already commits to. The registry checks each one in Soroban; the server
          that builds the proof could lie about any byte and would only get a refusal.
        </p>
      </header>
      <ol className="links">
        <li>
          <h3>Validators sign the next ledger</h3>
          <p>
            To close ledger N+1, validators sign an SCP EXTERNALIZE statement naming its value. The registry holds a trust
            set fixed at deployment: on mainnet 7 of the 10 tier-1 organizations, each with 2 of 3 validators. It checks
            every ed25519 signature itself.
          </p>
        </li>
        <li>
          <h3>The value names a transaction set</h3>
          <p>
            The signed value starts with the hash of N+1's transaction set. Mainnet sets run past half a megabyte, more than
            a transaction can carry, so the registry hashes one across several transactions and keeps the SHA-256 state in
            between.
          </p>
        </li>
        <li>
          <h3>The set names ledger N</h3>
          <p>Its first field is the hash of ledger N's header. The registry stores that hash: ledger N is now certified.</p>
        </li>
        <li>
          <h3>The header names its results</h3>
          <p>
            Ledger N's header holds the hash of its transaction results. Each result carries its transaction's hash and
            outcome; for a contract call, the hash of its return value and events.
          </p>
        </li>
        <li>
          <h3>The transaction proves itself</h3>
          <p>
            A transaction's hash covers the network and everything it signed, so the registry decodes the envelope, finds its
            hash in the results and returns what happened: who paid whom, how much, which memo, whether it succeeded.
          </p>
        </li>
      </ol>
      <p className="aside">
        Older ledgers follow from newer ones: each header names its predecessor, so <code>certify_ancestors</code> walks
        back as far as you like from one certified ledger. Every parser is strict XDR and is checked against the reference
        decoder on whole mainnet ledgers.
      </p>
    </section>
  );
}

function Build() {
  return (
    <section className="build" id="build" aria-labelledby="build-title">
      <header className="section-head">
        <h2 id="build-title">Call it from your contract</h2>
        <p>
          <code>prove_tx</code> returns a typed transaction; <code>prove_call</code> adds a contract call's return value and
          events. Both change nothing, so any contract can call them, and the answer can't be forged.
        </p>
      </header>
      <pre className="code"><code>{`#[contractclient(name = "RegistryClient")]
pub trait Registry {
    fn prove_tx(env: Env, proof: TxProof) -> ProvenTx;
}

pub fn unlock(env: Env, proof: TxProof) {
    let tx = RegistryClient::new(&env, &registry(&env)).prove_tx(&proof);
    assert!(tx.success);
    let paid = tx.payments.iter().any(|p| {
        p.to == treasury(&env) && p.code == usdc() && p.amount >= PRICE
    });
    assert!(paid && tx.close_time >= opened_at(&env));
    // ... grant access, release escrow, mint a receipt
}`}</code></pre>
      <ul className="uses">
        <li><strong>Exchange deposits</strong>Into contracts, by memo, with no custodian watching the chain.</li>
        <li><strong>Payment history</strong>As collateral: prove past repayments or volume to a lending contract.</li>
        <li><strong>Facts from another network</strong>Mainnet payments checked on testnet, or one network's events driving another, with no bridge operator.</li>
      </ul>
    </section>
  );
}

function Registries() {
  const [status, setStatus] = useState<Status>();
  useEffect(() => {
    api<Status>("/status").then(setStatus).catch(() => {});
  }, []);
  const contracts = [
    { name: "Registry for mainnet ledgers", id: deployment.registries.mainnet, net: "mainnet" as const },
    { name: "Registry for testnet ledgers", id: deployment.registries.testnet, net: "testnet" as const },
    { name: "Checkout", id: deployment.checkout },
  ];
  return (
    <section className="registries" id="contracts" aria-labelledby="contracts-title">
      <h2 id="contracts-title">On testnet now</h2>
      <table>
        <thead>
          <tr>
            <th scope="col">Contract</th>
            <th scope="col">Address</th>
            <th scope="col">Newest certified</th>
            <th scope="col">Archive at</th>
          </tr>
        </thead>
        <tbody>
          {contracts.map((c) => {
            const s = c.net && status?.networks.find((n) => n.network === c.net);
            return (
              <tr key={c.id}>
                <th scope="row">{c.name}</th>
                <td className="mono"><a href={expert("testnet", "contract", c.id)}>{short(c.id, 6)}</a></td>
                <td>{s ? (s.newest ? `#${s.newest.toLocaleString("en-US")}` : "none yet") : c.net ? "…" : status ? `${status.invoices} invoices` : "…"}</td>
                <td>{s ? `#${s.archived.toLocaleString("en-US")} (${s.latest - s.archived} behind)` : ""}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
