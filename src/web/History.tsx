// Zero-knowledge history: ledgers the registries certified eight at a time
// from Groth16 proofs, walking back from a ledger certified by signatures.
// Everything shown is a recorded run (deployments/zk-*.json) and links to the
// transactions on testnet.

import { ArrowUpRight, Binary, Cpu, FileCheck2, KeyRound, Layers, ShieldCheck, Workflow } from "lucide-react";
import { motion } from "motion/react";
import { useState } from "react";
import deployment from "../../deployments/testnet.json";
import zkMainnet from "../../deployments/zk-mainnet.json";
import zkTestnet from "../../deployments/zk-testnet.json";
import { expert, short, type NetworkName } from "./api.ts";
import { A } from "./router.tsx";
import { CardHead, CopyButton, EASE, reduced, rise, ViewHead } from "./ui.tsx";

interface Batch {
  end: number;
  first: number;
  before: number;
  root: string;
  prove_seconds: number;
  certify_batch: string;
  opened: number;
  certify_in_batch: string;
}
interface Walk {
  network: string;
  batch: number;
  anchor: { ledger: number; hash: string; transactions: string[] };
  batches: Batch[];
  oldest_certified: number;
}

const WALKS: Record<NetworkName, Walk> = { mainnet: zkMainnet, testnet: zkTestnet };

// Measured: `hindsight-zk count`, `cargo test zk_test -- --nocapture`.
const CIRCUIT = {
  constraints: 2_103_370,
  sha: 8 * 7,
  proofBytes: 64 + 128 + 64 + 64 + 64,
  verify: 48_799_855,
  open: 2_354_397,
  limit: 400_000_000,
};

const fmt = (n: number) => n.toLocaleString("en-US");

export function History() {
  const [network, setNetwork] = useState<NetworkName>("mainnet");
  const walk = WALKS[network];
  const [sel, setSel] = useState(0);
  const batch = walk.batches[Math.min(sel, walk.batches.length - 1)]!;
  const proofs = zkMainnet.batches.length + zkTestnet.batches.length;
  const avg = [...zkMainnet.batches, ...zkTestnet.batches].reduce((s, b) => s + b.prove_seconds, 0) / proofs;

  return (
    <>
      <ViewHead
        title="ZK history"
        actions={
          <A className="d-btn d-btn-light" href={`/app/prove?network=mainnet&tx=${zkMainnet.proven_tx.mainnet_tx}&run=1`}>
            <ShieldCheck size={16} />
            Prove a payment from it
          </A>
        }
      >
        One ledger certified by validator signatures, then one Groth16 proof for every eight ledgers before it. The registry checks each proof
        with Soroban's BN254 pairing and never sees the headers.
      </ViewHead>

      <section className="d-kpis" aria-label="Proof totals">
        <Fact i={0} icon={Layers} label="Ledgers under proofs" value={fmt(proofs * zkMainnet.batch)} note="Committed in on-chain Merkle roots" />
        <Fact i={1} icon={FileCheck2} label="Proofs verified" value={String(proofs)} note="By the registries, on testnet" />
        <Fact i={2} icon={Cpu} label="Verify cost" value={`${Math.round((CIRCUIT.verify / CIRCUIT.limit) * 100)}%`} note={`${fmt(CIRCUIT.verify)} of 400M instructions`} />
        <Fact i={3} icon={Binary} label="Proving time" value={`${avg.toFixed(1)}s`} note={`${fmt(CIRCUIT.constraints)} constraints, 8-core laptop`} />
      </section>

      <motion.section className="d-card z-walk" {...rise(4)} aria-labelledby="walk-title">
        <CardHead
          icon={Workflow}
          id="walk-title"
          title="The walk back"
          note={`Newest on the left. Ledger ${fmt(walk.anchor.ledger)} back to ${fmt(walk.oldest_certified)}, ${walk.network === "mainnet" ? "mainnet history on the mainnet registry" : "testnet history on the testnet registry"}.`}
          action={
            <div className="d-seg" role="radiogroup" aria-label="Network">
              {(["mainnet", "testnet"] as const).map((n) => (
                <button key={n} role="radio" aria-checked={network === n} onClick={() => { setNetwork(n); setSel(0); }}>
                  {network === n && <motion.span layoutId="zk-net-ink" className="d-seg-ink" transition={{ type: "spring", stiffness: 420, damping: 36 }} />}
                  <span>{n === "mainnet" ? "Mainnet" : "Testnet"}</span>
                </button>
              ))}
            </div>
          }
        />
        <Strip key={network} walk={walk} sel={sel} onSelect={setSel} />
        <ol className="z-legend" aria-label="Legend">
          <li><i className="z-k-sig" />Certified by signatures</li>
          <li><i className="z-k-zk" />Hash in a proven root</li>
          <li><i className="z-k-open" />Opened from its Merkle path</li>
          <li><i className="z-k-before" />Certified by a proof, anchors the next</li>
        </ol>
      </motion.section>

      <div className="d-grid z-grid">
        <motion.section className="d-card" {...rise(5)} aria-labelledby="batch-title">
          <CardHead icon={FileCheck2} id="batch-title" title={`Batch ${fmt(batch.first)} to ${fmt(batch.end)}`} note={`Proved in ${batch.prove_seconds.toFixed(1)} s, then checked on-chain`} />
          <dl className="z-dl">
            <div><dt>Anchor</dt><dd>ledger {fmt(batch.end)}, already certified</dd></div>
            <div><dt>Proves</dt><dd>8 headers hash into each other, ending at the anchor</dd></div>
            <div><dt>Root</dt><dd className="d-mono">{short(batch.root, 10)} <CopyButton text={batch.root} /></dd></div>
            <div><dt>Certifies</dt><dd>ledger {fmt(batch.before)}, the hash the oldest header names</dd></div>
            <div>
              <dt>certify_batch</dt>
              <dd><a href={expert("testnet", "tx", batch.certify_batch)} target="_blank" rel="noreferrer" className="d-mono">{short(batch.certify_batch, 8)} <ArrowUpRight size={12} /></a></dd>
            </div>
            <div>
              <dt>certify_in_batch</dt>
              <dd>
                ledger {fmt(batch.opened)}: <a href={expert("testnet", "tx", batch.certify_in_batch)} target="_blank" rel="noreferrer" className="d-mono">{short(batch.certify_in_batch, 8)} <ArrowUpRight size={12} /></a>
              </dd>
            </div>
          </dl>
        </motion.section>

        <motion.section className="d-card" {...rise(6)} aria-labelledby="circuit-title">
          <CardHead icon={Cpu} id="circuit-title" title="What one proof says" note="gnark Groth16 over BN254; verified by the contract" />
          <ul className="z-says">
            <li><b>SHA-256</b> of header <i>i</i> is the previous-ledger field of header <i>i</i>+1, for 8 secret headers: {CIRCUIT.sha} compressions in the circuit.</li>
            <li><b>Public:</b> the anchor's hash, the hash before the batch, and a Poseidon2 Merkle root of all 8 hashes (5 field elements).</li>
            <li><b>On-chain:</b> 6 G1 multiplications and one 4-pair pairing check with <span className="d-mono">bn254</span>, plus gnark's commitment check. {fmt(CIRCUIT.verify)} instructions.</li>
            <li><b>Opening</b> a ledger: its header, 3 Poseidon2 siblings, recomputed with Soroban's Poseidon2 host function. {fmt(CIRCUIT.open)} instructions.</li>
            <li><b>Proof</b>: {CIRCUIT.proofBytes} bytes for 8 headers of 436 bytes; signatures for each would mean 8 × 7 orgs of votes and transaction sets.</li>
          </ul>
        </motion.section>
      </div>

      <div className="d-grid z-grid">
        <motion.section className="d-card" {...rise(7)} aria-labelledby="proven-title">
          <CardHead icon={ShieldCheck} id="proven-title" title="A mainnet payment, proven from a ZK-opened ledger" note={`Ledger ${fmt(zkMainnet.proven_tx.ledger)} was never signed into the registry; a proof put it there`} />
          <p className="d-muted">
            {zkMainnet.proven_tx.what} on mainnet, transaction{" "}
            <a href={expert("mainnet", "tx", zkMainnet.proven_tx.mainnet_tx)} target="_blank" rel="noreferrer" className="d-mono">{short(zkMainnet.proven_tx.mainnet_tx, 8)}</a>. The registry proved it with{" "}
            <a href={expert("testnet", "tx", zkMainnet.proven_tx.prove_tx)} target="_blank" rel="noreferrer" className="d-mono">{short(zkMainnet.proven_tx.prove_tx, 8)}</a>, the same{" "}
            <span className="d-mono">prove_tx</span> as any other ledger.
          </p>
          <A className="d-btn d-btn-light-b" href={`/app/prove?network=mainnet&tx=${zkMainnet.proven_tx.mainnet_tx}&run=1`}>Prove it again <ArrowUpRight size={14} /></A>
        </motion.section>

        <motion.section className="d-card" {...rise(8)} aria-labelledby="setup-title">
          <CardHead icon={KeyRound} id="setup-title" title="The trusted setup" note="Read this before relying on a batch" />
          <p className="d-muted">
            Groth16 needs a setup per circuit. This one was run by one party, the author, on one laptop; whoever holds its secret could forge a
            batch. Ledgers certified by signatures do not depend on it. A multi-party ceremony (gnark's <span className="d-mono">mpcsetup</span>)
            removes that trust as long as one participant is honest.
          </p>
          <p className="z-reg">
            Registries:{" "}
            <a href={expert("testnet", "contract", deployment.registries.mainnet)} target="_blank" rel="noreferrer" className="d-mono">{short(deployment.registries.mainnet, 5)}</a>{" "}
            and <a href={expert("testnet", "contract", deployment.registries.testnet)} target="_blank" rel="noreferrer" className="d-mono">{short(deployment.registries.testnet, 5)}</a>
          </p>
        </motion.section>
      </div>
    </>
  );
}

function Fact({ i, icon: Icon, label, value, note }: { i: number; icon: typeof Cpu; label: string; value: string; note: string }) {
  return (
    <motion.div className="d-kpi" {...rise(i)}>
      <div>
        <span className="d-kpi-top"><span className="d-ico"><Icon size={14} /></span>{label}</span>
        <span className="d-kpi-n">{value}</span>
        <span className="d-kpi-note">{note}</span>
      </div>
    </motion.div>
  );
}

/** The ledgers as cells, newest first: the anchor, then each batch's eight. */
function Strip({ walk, sel, onSelect }: { walk: Walk; sel: number; onSelect: (i: number) => void }) {
  const still = reduced();
  let n = 0;
  const cell = (kind: string, seq: number, label: string) => {
    const d = still ? 0 : 0.12 + n++ * 0.028;
    return (
      <motion.li
        key={`${kind}${seq}`}
        className={`z-cell z-${kind}`}
        title={`${label}: ledger ${fmt(seq)}`}
        initial={still ? false : { opacity: 0, scale: 0.6 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.4, ease: EASE, delay: d }}
      />
    );
  };
  return (
    <div className="z-strip" role="list">
      <div className="z-group z-anchor" role="listitem">
        <ol aria-label={`Ledger ${walk.anchor.ledger}, certified by signatures`}>{cell("sig", walk.anchor.ledger, "Certified by signatures")}</ol>
        <a href={expert("testnet", "tx", walk.anchor.transactions[0] ?? "")} target="_blank" rel="noreferrer" className="z-cap">
          <b>{fmt(walk.anchor.ledger)}</b>
          <span>signatures</span>
        </a>
      </div>
      {walk.batches.map((b, i) => (
        <button key={b.end} className="z-group" aria-pressed={sel === i} onClick={() => onSelect(i)} role="listitem">
          <ol aria-label={`Ledgers ${b.first} to ${b.end}`}>
            {/* The batch's newest header is the anchor, drawn in the group before. */}
            {Array.from({ length: walk.batch - 1 }, (_, k) => {
              const seq = b.end - 1 - k;
              return cell(seq === b.opened ? "open" : "zk", seq, seq === b.opened ? "Opened from its Merkle path" : "Hash in a proven root");
            })}
            {cell("before", b.before, "Certified by the proof")}
          </ol>
          <span className="z-cap">
            <b>proof {i + 1}</b>
            <span>{b.prove_seconds.toFixed(1)} s</span>
          </span>
          {sel === i && <motion.span layoutId="z-sel" className="z-sel" transition={{ type: "spring", stiffness: 380, damping: 34 }} />}
        </button>
      ))}
    </div>
  );
}
