import { useEffect, useRef, useState } from "react";
import demo from "../../deployments/demo.json";
import testnetTrust from "../core/trust-testnet.json";
import mainnetTrust from "../core/trust-mainnet.json";
import { expert, short, useRun, type NetworkName, type Step } from "./api.ts";
import { amount, gAddress, hexText, memoText, when, type RawMemo } from "./format.ts";
import { Seal, type SealState } from "./Seal.tsx";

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

  const autorun = useRef(params.get("run") === "1");
  useEffect(() => {
    if (autorun.current) {
      autorun.current = false;
      start(network, hash, call);
    }
  });

  return (
    <section className="prove" id="prove" aria-labelledby="prove-title">
      <div className="prove-intro">
        <h1 id="prove-title" className="view-title">Prove a transaction</h1>
        <p className="lede">
          Paste any transaction from mainnet or testnet. The registry on testnet checks the validators' signatures for its
          ledger, then finds the transaction in that ledger's results and decodes it on-chain.
        </p>
        <form
          className="prove-form"
          onSubmit={(e) => {
            e.preventDefault();
            start(network, hash, call);
          }}
        >
          <div className="segmented" role="radiogroup" aria-label="Network">
            {(["mainnet", "testnet"] as const).map((n) => (
              <button type="button" key={n} role="radio" aria-checked={network === n} onClick={() => setNetwork(n)}>
                {n === "mainnet" ? "Mainnet" : "Testnet"}
              </button>
            ))}
          </div>
          <label className="field">
            <span>Transaction hash</span>
            <input
              value={hash}
              onChange={(e) => setHash(e.target.value)}
              placeholder="e.g. 4ff5be76…3ac7df"
              spellCheck={false}
              autoComplete="off"
              className="mono"
            />
          </label>
          <label className="check">
            <input type="checkbox" checked={call} onChange={(e) => setCall(e.target.checked)} />
            <span>It's a contract call: also prove its return value and events</span>
          </label>
          <button className="primary" disabled={state.running}>
            {state.running ? "Proving…" : "Prove it on-chain"}
          </button>
          {error && <p className="refusal" role="alert">{error}</p>}
        </form>
        <div className="examples">
          <span>Or try</span>
          {EXAMPLES.map((ex) => (
            <button
              key={ex.hash}
              className="link"
              disabled={state.running}
              onClick={() => {
                setNetwork(ex.network);
                setHash(ex.hash);
                setCall(!!ex.call);
                start(ex.network, ex.hash, !!ex.call);
              }}
            >
              {ex.label}
            </button>
          ))}
        </div>
      </div>
      <Certificate network={submitted?.network ?? network} hash={submitted?.hash} steps={state.steps} result={state.result} error={state.error} running={state.running} />
    </section>
  );
}

function Certificate(props: { network: NetworkName; hash?: string; steps: Step[]; result?: Result; error?: string; running: boolean }) {
  const { network, hash, steps, result, error, running } = props;
  const trust = TRUST[network];
  const of = (p: Step["phase"]) => steps.filter((s) => s.phase === p);
  const last = (p: Step["phase"]) => of(p).at(-1);
  const find = last("find");
  const votes = last("votes");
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
      <aside className="certificate certificate-empty" aria-label="Proof">
        <Seal orgs={trust.orgs.map((o) => o.name)} signed={[]} threshold={trust.threshold} state="idle" label={network === "mainnet" ? "Mainnet" : "Testnet"} sub="trust set" />
        <p>
          {network === "mainnet"
            ? "Mainnet ledgers are certified by tier-1: 7 of these 10 organizations, each with 2 of its 3 validators."
            : "Testnet ledgers are certified by SDF's validators, 2 of 3."}
        </p>
      </aside>
    );
  }

  const tx = result ? ("tx" in result.proven ? result.proven.tx : result.proven) : undefined;

  return (
    <aside className="certificate" aria-label="Proof" aria-live="polite">
      <Seal
        orgs={trust.orgs.map((o) => o.name)}
        signed={signed}
        threshold={trust.threshold}
        state={sealState}
        label={ledger ? `#${ledger.toLocaleString("en-US")}` : "…"}
        sub={network}
        caption={earlier ? `Ledger certified earlier from ${trust.threshold} of ${trust.orgs.length} organizations' signatures` : undefined}
      />
      <ol className="chain">
        <Link done={!!find} active={!find && running} title="Find the transaction">
          {find ? <>In {network} ledger <a href={expert(network, "ledger", ledger!)}>{ledger?.toLocaleString("en-US")}</a>.</> : `Looking up ${short(hash, 8)}…`}
          {waiting && wait?.data && (
            <p className="wait">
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
      {error && <p className="refusal" role="alert">{error}</p>}
      {tx && result && <Facts network={network} tx={tx} call={"tx" in result.proven ? result.proven : undefined} />}
    </aside>
  );
}

function Link(props: { done: boolean; active: boolean; title: string; tx?: string; children: React.ReactNode }) {
  return (
    <li className={props.done ? "done" : props.active ? "active" : ""}>
      <h3>{props.title}</h3>
      <div>{props.children}</div>
      {props.tx && (
        <a className="txlink" href={expert("testnet", "tx", props.tx)}>
          Testnet transaction {short(props.tx, 5)}
        </a>
      )}
    </li>
  );
}

function Facts({ network, tx, call }: { network: NetworkName; tx: ProvenTx; call?: { return_value: string; events: { contract?: string; topics: string[]; data: string }[] } }) {
  return (
    <div className="facts">
      <p className={tx.success ? "verdict ok" : "verdict failed"}>
        {tx.success ? "Succeeded" : "Failed"} on {network}, {when(tx.close_time)}
      </p>
      <dl>
        <dt>Transaction</dt>
        <dd className="mono"><a href={expert(network, "tx", tx.hash)}>{short(tx.hash, 10)}</a></dd>
        <dt>Source</dt>
        <dd className="mono">{short(gAddress(tx.source), 8)}</dd>
        <dt>Memo</dt>
        <dd>{memoText(tx.memo)}</dd>
        <dt>Fee</dt>
        <dd>{amount(tx.fee_charged)} XLM, {tx.operations} operation{tx.operations === 1 ? "" : "s"}</dd>
      </dl>
      {tx.payments.length > 0 && (
        <ul className="payments">
          {tx.payments.map((p) => (
            <li key={p.op}>
              <strong>{amount(p.amount)} {p.code ? hexText(p.code) : "XLM"}</strong> to <span className="mono">{short(gAddress(p.to), 6)}</span>
              {p.to_muxed_id && <> (muxed ID {p.to_muxed_id})</>}
            </li>
          ))}
        </ul>
      )}
      {call && (
        <p className="events">
          The call's return value and all {call.events.length} contract event{call.events.length === 1 ? "" : "s"} are proven too,
          as XDR a contract can decode.
        </p>
      )}
    </div>
  );
}
