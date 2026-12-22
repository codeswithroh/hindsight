import { useEffect, useState } from "react";
import deployment from "../../deployments/testnet.json";
import { api, expert, short } from "./api.ts";
import { Checkout } from "./Checkout.tsx";
import { Prove } from "./Prove.tsx";

interface Status {
  networks: { network: "testnet" | "mainnet"; registry: string; latest: number; archived: number; newest: number; orgs: number; threshold: number }[];
  checkout: string;
  invoices: number;
}

export function App() {
  return (
    <>
      <header className="masthead">
        <a className="wordmark" href="#prove">
          <svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="13" /><path d="M9 16.5l4.5 4.5L23 11.5" /></svg>
          Hindsight
        </a>
        <nav aria-label="Sections">
          <a href="#prove">Prove</a>
          <a href="#checkout">Checkout</a>
          <a href="#how">How it works</a>
          <a href="#build">Build on it</a>
          <a href="https://github.com/codeswithroh/hindsight">Source</a>
        </nav>
      </header>
      <main>
        <Prove />
        <Checkout />
        <How />
        <Build />
        <Registries />
      </main>
      <footer className="colophon">
        <p>
          Built for Stellar Hacks: Full Orbit. Trust sets and test fixtures from{" "}
          <a href="https://github.com/Externalize-Labs/externalize">Externalize</a> (Apache-2.0), which verifies the same
          chain off-chain. Everything here runs on testnet with throwaway keys.
        </p>
      </footer>
    </>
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
            The signed value starts with the hash of N+1's transaction set. Mainnet sets run to half a megabyte, more than a
            transaction can carry, so the registry can hash one across several transactions and keep the SHA-256 state in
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
