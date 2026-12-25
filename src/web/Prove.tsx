import { ArrowRight, ArrowUpRight, CircleCheck, CircleX, ClipboardPaste, FlaskConical, Globe, Hash, LoaderCircle, Search, ShieldCheck, Sparkles, Zap } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import demo from "../../deployments/demo.json";
import testnetTrust from "../core/trust-testnet.json";
import mainnetTrust from "../core/trust-mainnet.json";
import { api, expert, short, useRun, type NetworkName, type Step } from "./api.ts";
import { amount, gAddress, hexText, memoText, when, type RawMemo } from "./format.ts";
import { Seal, type SealState } from "./Seal.tsx";
import { ago, CardHead, CopyButton, EASE, rise, ViewHead } from "./ui.tsx";

interface ProvenTx {
  ledger: number;
  close_time: string;
  hash: string;
  success: boolean;
  fee_charged: string;
  source: string;
  memo: RawMemo;
  operations: number;
  payments: { op: number; from: string; to: string; to_muxed_id?: string; code: string; issuer?: string; amount: string }[];
}

interface Result {
  found: { hash: string; ledger: number };
  certification: { ledger: number; votes: { node: string; org: string }[]; txSetBytes: number; chunks: number; transactions: string[]; alreadyCertified: boolean };
  proven: ProvenTx | { tx: ProvenTx; op: number; return_value: string; events: { contract?: string; topics: string[]; data: string }[] };
  proveTx?: string;
}

const EXAMPLES: { label: string; network: NetworkName; hash: string; call?: boolean }[] = [
  { label: "A USDC payment on mainnet", network: "mainnet", hash: demo.mainnet.transaction },
  { label: "The demo invoice's payment on testnet", network: "testnet", hash: demo.checkout.payment },
  { label: "The settle call itself, with its events", network: "testnet", hash: demo.checkout.settle, call: true },
];

interface Recent {
  hash: string;
  ledger: number;
  at: string;
  amount: string;
  code: string;
}

const TRUST = { testnet: testnetTrust, mainnet: mainnetTrust };

export function Prove() {
  // A link can name the transaction: /app/prove?network=mainnet&tx=…&run=1
  const params = new URLSearchParams(location.search);
  const [network, setNetwork] = useState<NetworkName>(params.get("network") === "testnet" ? "testnet" : "mainnet");
  const [hash, setHash] = useState(params.get("tx") ?? "");
  const [call, setCall] = useState(params.get("call") === "1");
  const [error, setError] = useState<string>();
  const [submitted, setSubmitted] = useState<{ network: NetworkName; hash: string }>();
  const state = useRun<Result>();

  function start(n: NetworkName, h: string, isCall: boolean) {
    setError(undefined);
    const clean = h.trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(clean)) return setError("A transaction hash is 64 hexadecimal characters.");
    setSubmitted({ network: n, hash: clean });
    state.start("/prove", { network: n, hash: clean, call: isCall });
  }

  const [recent, setRecent] = useState<Recent>();
  const [picking, setPicking] = useState(false);

  function choose(n: NetworkName, h: string, isCall = false) {
    setNetwork(n);
    setHash(h);
    setCall(isCall);
    start(n, h, isCall);
  }

  async function proveRecent() {
    setPicking(true);
    setError(undefined);
    try {
      const found = await api<Recent>("/recent?network=mainnet");
      setRecent(found);
      choose("mainnet", found.hash);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPicking(false);
    }
  }

  const autorun = useRef(params.get("run") === "1" ? () => start(network, hash, call) : params.get("fresh") === "1" ? proveRecent : undefined);
  useEffect(() => {
    const go = autorun.current;
    autorun.current = undefined;
    void go?.();
  });

  const clean = hash.trim().toLowerCase();
  const valid = /^[0-9a-f]{64}$/.test(clean);

  return (
    <>
      <ViewHead title="Prove a transaction">
        Paste any transaction from mainnet or testnet. The registry checks the validators' signatures for its ledger, then
        finds the transaction in that ledger's results and decodes it on-chain.
      </ViewHead>
      <div className="d-two">
        <motion.section className="d-card" {...rise(0)} aria-labelledby="prove-title">
          <CardHead icon={Search} id="prove-title" title="Transaction" note="Any transaction hash from either network" />
          <form
            className="d-form"
            onSubmit={(e) => {
              e.preventDefault();
              start(network, hash, call);
            }}
          >
            <div className="d-seg d-seg-wide" role="radiogroup" aria-label="Network">
              {(["mainnet", "testnet"] as const).map((n) => (
                <button type="button" key={n} role="radio" aria-checked={network === n} onClick={() => setNetwork(n)}>
                  {network === n && <motion.span layoutId="net-ink" className="d-seg-ink" transition={{ type: "spring", stiffness: 420, damping: 36 }} />}
                  <span>{n === "mainnet" ? <Globe size={15} /> : <FlaskConical size={15} />}{n === "mainnet" ? "Mainnet" : "Testnet"}</span>
                </button>
              ))}
            </div>
            <label className="d-field">
              <span className="d-field-label">
                Transaction hash
                <em className={valid ? "ok" : ""}>{valid ? <><CircleCheck size={12} />Valid</> : `${clean.length}/64`}</em>
              </span>
              <span className={`d-input ${valid ? "is-ok" : ""}`}>
                <Hash size={16} />
                <input value={hash} onChange={(e) => setHash(e.target.value)} placeholder="e.g. 4ff5be76…3ac7df" spellCheck={false} autoComplete="off" />
                <button
                  type="button"
                  className="d-input-btn"
                  title="Paste"
                  aria-label="Paste from the clipboard"
                  onClick={async () => {
                    const t = await navigator.clipboard?.readText().catch(() => "");
                    if (t) setHash(t.trim());
                  }}
                >
                  <ClipboardPaste size={15} />
                </button>
              </span>
            </label>
            <label className="d-switch">
              <input type="checkbox" checked={call} onChange={(e) => setCall(e.target.checked)} />
              <i aria-hidden="true" />
              <span>It's a contract call: also prove its return value and events</span>
            </label>
            <button className="d-btn d-btn-primary d-btn-lg" disabled={state.running}>
              {state.running ? <LoaderCircle size={17} className="d-spin" /> : <ShieldCheck size={17} />}
              {state.running ? "Proving on testnet…" : "Prove it on-chain"}
            </button>
            {error && <p className="d-refusal" role="alert"><CircleX size={15} />{error}</p>}
          </form>
          <div className="d-examples">
            <p className="d-side-label">No hash at hand?</p>
            <button className="d-example d-example-fresh" disabled={state.running || picking} onClick={proveRecent}>
              <span className="d-ico">{picking ? <LoaderCircle size={15} className="d-spin" /> : <Zap size={15} />}</span>
              <span>
                {recent ? "Prove another payment from minutes ago" : "Prove a payment from minutes ago"}
                <small>
                  {picking
                    ? "Picking a real payment from Stellar mainnet…"
                    : recent
                      ? `Picked ${Number(recent.amount).toLocaleString("en-US")} ${recent.code}, paid ${ago(recent.at)}`
                      : "A random one from Stellar mainnet, usually in under a minute"}
                </small>
              </span>
              <ArrowRight size={15} className="d-example-go" />
            </button>
            {EXAMPLES.map((ex) => (
              <button
                key={ex.hash}
                className="d-example"
                disabled={state.running || picking}
                onClick={() => choose(ex.network, ex.hash, ex.call)}
              >
                <span className="d-ico">{ex.network === "mainnet" ? <Globe size={15} /> : <Sparkles size={15} />}</span>
                <span>
                  {ex.label}
                  <small>{ex.network}, {short(ex.hash, 6)}</small>
                </span>
                <ArrowRight size={15} className="d-example-go" />
              </button>
            ))}
          </div>
        </motion.section>
        <Certificate network={submitted?.network ?? network} hash={submitted?.hash} steps={state.steps} result={state.result} error={state.error} running={state.running} />
      </div>
    </>
  );
}

function Certificate(props: { network: NetworkName; hash?: string; steps: Step[]; result?: Result; error?: string; running: boolean }) {
  const { network, hash, steps, result, error, running } = props;
  const trust = TRUST[network];
  const of = (p: Step["phase"]) => steps.filter((s) => s.phase === p);
  const last = (p: Step["phase"]) => of(p).at(-1);
  const find = last("find");
  const votes = of("votes").filter((s) => s.data).at(-1);
  const set = last("set");
  const stage = last("stage");
  const certified = last("certified");
  const proof = last("proof");
  const proved = last("proved");
  const wait = last("wait");
  const waiting = wait && !votes && !certified;
  const earlier = !!certified?.data?.earlier;
  const signed = (votes?.data?.orgs as string[]) ?? [];
  const sealState: SealState = error ? "refused" : certified ? "certified" : running ? "working" : "idle";
  const ledger = (find?.data?.ledger as number) ?? result?.found.ledger;

  if (!hash) {
    return (
      <motion.aside className="d-card d-cert d-cert-empty" aria-label="Proof" {...rise(1)}>
        <Seal orgs={trust.orgs.map((o) => o.name)} signed={[]} threshold={trust.threshold} state="idle" label={network === "mainnet" ? "Mainnet" : "Testnet"} sub="trust set" />
        <p>
          {network === "mainnet"
            ? "Mainnet ledgers are certified by tier-1: 7 of these 10 organizations, each with 2 of its 3 validators."
            : "Testnet ledgers are certified by SDF's validators, 2 of 3."}
        </p>
        <p className="d-muted">Start a proof and each link of the chain checks off here as the registry verifies it.</p>
      </motion.aside>
    );
  }

  const tx = result ? ("tx" in result.proven ? result.proven.tx : result.proven) : undefined;

  return (
    <motion.aside className="d-card d-cert" aria-label="Proof" aria-live="polite" {...rise(1)}>
      <header className="d-cert-head">
        <span className="d-ico"><ShieldCheck size={16} /></span>
        <h2>Certificate</h2>
        <span className={`d-state s-${sealState}`}>
          {sealState === "working" ? <LoaderCircle size={13} className="d-spin" /> : sealState === "certified" ? <CircleCheck size={13} /> : sealState === "refused" ? <CircleX size={13} /> : null}
          {result ? "Proven" : { idle: "Ready", working: "Working", certified: "Certified", refused: "Refused" }[sealState]}
        </span>
      </header>
      <Seal
        orgs={trust.orgs.map((o) => o.name)}
        signed={signed}
        threshold={trust.threshold}
        state={sealState}
        label={ledger ? `#${ledger.toLocaleString("en-US")}` : "…"}
        sub={network}
        caption={earlier ? `Ledger certified earlier from ${trust.threshold} of ${trust.orgs.length} organizations' signatures` : undefined}
      />
      <ol className="d-chain">
        <Link done={!!find} active={!find && running} title="Find the transaction">
          {find ? <>In {network} ledger <a href={expert(network, "ledger", ledger!)}>{ledger?.toLocaleString("en-US")}</a>.</> : `Looking up ${short(hash, 8)}…`}
          {waiting && wait?.data && (
            <p className="d-wait">
              Its proof comes from checkpoint {String(wait.data.checkpoint)}. The history archive publishes it in about{" "}
              {String(wait.data.minutes)} min; this page keeps going on its own.
            </p>
          )}
        </Link>
        <Link done={!!votes || !!certified?.data?.earlier} active={!!find && !votes && !certified && running} title="A quorum signed the next ledger">
          {certified?.data?.earlier
            ? "Already certified on the registry by an earlier proof."
            : votes
              ? `${votes.data!.votes} EXTERNALIZE signatures for ledger ${(votes.data!.slot as number).toLocaleString("en-US")}, from ${(votes.data!.orgs as string[]).join(", ")}.`
              : "Validators sign what they externalize. The registry checks each signature against its fixed trust set."}
        </Link>
        <Link done={!!set && (!set.data?.chunks || stage?.data?.chunk === set.data.chunks) || !!certified} active={!!votes && !certified && running} title="Their vote names a transaction set">
          {set?.data?.empty
            ? "An empty ledger: the vote names the previous ledger's hash directly."
            : set
              ? set.data!.chunks
                ? <>
                    {(set.data!.bytes as number).toLocaleString("en-US")} bytes, too big for one transaction, so the registry hashes it in {String(set.data!.chunks)} parts.
                    {stage && <progress max={set.data!.chunks as number} value={stage.data!.chunk as number} aria-label="Parts hashed" />}
                  </>
                : `${(set.data!.bytes as number).toLocaleString("en-US")} bytes, hashed in the same transaction.`
              : certified?.data?.earlier ? "Checked by the earlier proof." : "Its hash is inside the signed value."}
        </Link>
        <Link done={!!certified} active={!!set && !certified && running} title="The set names this ledger" tx={certified?.tx}>
          {certified ? `The set's first field is the hash of ledger ${(certified.data!.ledger as number).toLocaleString("en-US")}, now stored on the registry.` : "Each transaction set starts with the previous ledger's hash."}
        </Link>
        <Link done={!!proof} active={!!certified && !proof && running} title="The ledger commits to its results">
          {proof ? `Header ${proof.data!.header} bytes, result set ${(proof.data!.results as number).toLocaleString("en-US")} bytes, envelope ${proof.data!.envelope} bytes.` : "The header holds the hash of every result in the ledger."}
        </Link>
        <Link done={!!proved} active={!!proof && !proved && running} title="The results include the transaction" tx={proved?.tx ?? result?.proveTx}>
          {proved ? "Found by its hash, with its outcome, and decoded on-chain." : "A transaction's hash covers the network and every byte it signed."}
        </Link>
      </ol>
      {error && <p className="d-refusal" role="alert"><CircleX size={15} />{error}</p>}
      <AnimatePresence>{tx && result && <Facts network={network} tx={tx} call={"tx" in result.proven ? result.proven : undefined} />}</AnimatePresence>
    </motion.aside>
  );
}

function Link(props: { done: boolean; active: boolean; title: string; tx?: string; children: React.ReactNode }) {
  const cls = props.done ? "done" : props.active ? "active" : "";
  return (
    <li className={cls}>
      <span className="d-chain-mark" aria-hidden="true">
        {props.done ? <CircleCheck size={18} /> : props.active ? <LoaderCircle size={18} className="d-spin" /> : <i />}
      </span>
      <div>
        <h3>{props.title}</h3>
        <div className="d-chain-body">{props.children}</div>
        {props.tx && (
          <a className="d-txlink" href={expert("testnet", "tx", props.tx)} target="_blank" rel="noreferrer">
            Testnet transaction {short(props.tx, 5)} <ArrowUpRight size={12} />
          </a>
        )}
      </div>
    </li>
  );
}

function Facts({ network, tx, call }: { network: NetworkName; tx: ProvenTx; call?: { return_value: string; events: { contract?: string; topics: string[]; data: string }[] } }) {
  return (
    <motion.div className="d-facts" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease: EASE }}>
      <p className={tx.success ? "d-verdict ok" : "d-verdict no"}>
        {tx.success ? <CircleCheck size={20} /> : <CircleX size={20} />}
        {tx.success ? "Succeeded" : "Failed"} on {network}
        <small>{when(tx.close_time)}</small>
      </p>
      {tx.payments.length > 0 && (
        <ul className="d-payments">
          {tx.payments.map((p) => (
            <li key={p.op}>
              <b>{amount(p.amount)} <span>{p.code ? hexText(p.code) : "XLM"}</span></b>
              <span>to <span className="m">{short(gAddress(p.to), 6)}</span>{p.to_muxed_id && <> (muxed ID {p.to_muxed_id})</>}</span>
            </li>
          ))}
        </ul>
      )}
      <dl className="d-dl">
        <dt>Transaction</dt>
        <dd className="m"><a href={expert(network, "tx", tx.hash)} target="_blank" rel="noreferrer">{short(tx.hash, 10)}</a><CopyButton text={tx.hash} /></dd>
        <dt>Source</dt>
        <dd className="m">{short(gAddress(tx.source), 8)}<CopyButton text={gAddress(tx.source)} /></dd>
        <dt>Memo</dt>
        <dd>{memoText(tx.memo)}</dd>
        <dt>Fee</dt>
        <dd>{amount(tx.fee_charged)} XLM, {tx.operations} operation{tx.operations === 1 ? "" : "s"}</dd>
      </dl>
      {call && (
        <p className="d-muted">
          The call's return value and all {call.events.length} contract event{call.events.length === 1 ? "" : "s"} are proven too, as XDR a contract can decode.
        </p>
      )}
    </motion.div>
  );
}
