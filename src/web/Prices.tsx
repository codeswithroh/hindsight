// Prices from every trade in proven ledgers, and the February 2026 exploit
// they would have stopped, replayed on testnet from mainnet's own records.

import { ArrowUpRight, CandlestickChart, CircleX, Crosshair, LoaderCircle, RefreshCw, Scale, ShieldAlert } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useState } from "react";
import apps from "../../deployments/apps.json";
import feeds from "../../deployments/feeds.json";
import deployment from "../../deployments/testnet.json";
import { api, expert, short, useRun } from "./api.ts";
import { ago, CardHead, EASE, reduced, rise, Skeleton, ViewHead } from "./ui.tsx";

interface Trades {
  ledger: number;
  base?: string;
  quote?: string;
  fills?: number;
}
interface Price {
  price: string;
  timestamp: string;
  ledger: number;
  low: string;
  high: string;
  volume: string;
  fills: number;
}
interface FeedView {
  feed: { id: number; window: number; minVolume: string; maxSpread: number };
  price?: Price;
  trades: Trades[];
}

const LIVE = feeds["xlm-usdc"];
const ATTACK_FEED = feeds["ustry-usdc-2026-02"];
const ATTACK = apps.exploit;

const units = (stroops: string) => Number(stroops) / 1e7;
const priceOf = (t: Trades) => (Number(t.base) > 0 ? Number(t.quote) / Number(t.base) : undefined);
const price = (p: string, digits = 5) => (Number(p) / 1e14).toFixed(digits);
const fmt = (n: number, digits = 0) => n.toLocaleString("en-US", { maximumFractionDigits: digits });

function useFeed(id: number, ledger?: number): [FeedView | undefined, () => void] {
  const [view, setView] = useState<FeedView>();
  const load = () => void api<FeedView>(`/feeds/${id}${ledger ? `?ledger=${ledger}` : ""}`).then(setView).catch(() => {});
  useEffect(load, [id, ledger]);
  return [view, load];
}

export function Prices() {
  const [live, reload] = useFeed(LIVE);
  const run = useRun<{ price: Price; tx?: string }>();
  useEffect(() => {
    if (run.result) reload();
  }, [run.result]);
  const p = run.result?.price ?? live?.price;

  return (
    <>
      <ViewHead title="Prices">
        A price no reporter can fake. The contract proves each ledger, reads every order book and pool trade in it, and takes the
        volume-weighted median. If too little traded, it refuses to answer.
      </ViewHead>

      <div className="d-grid p-grid">
        <motion.section className="d-card" {...rise(0)} aria-labelledby="live-title">
          <CardHead icon={CandlestickChart} id="live-title" title="XLM in USDC, mainnet" note="Published on testnet from proven mainnet trades" />
          {!p || !live ? (
            <Skeleton rows={4} />
          ) : (
            <>
              <p className="p-price">{price(p.price)} <span>USDC</span></p>
              <dl className="z-dl">
                <div><dt>Ledgers</dt><dd className="d-mono">{fmt(p.ledger - live.feed.window + 1)} to {fmt(p.ledger)}</dd></div>
                <div><dt>Traded</dt><dd>{fmt(units(p.volume))} XLM in {p.fills} fills, {ago(Number(p.timestamp) * 1000)}</dd></div>
                <div><dt>Middle half</dt><dd className="d-mono">{price(p.low)} to {price(p.high)}</dd></div>
                <div><dt>Refuses if</dt><dd>under {fmt(units(live.feed.minVolume))} XLM traded, or prices are over {live.feed.maxSpread / 100}% apart</dd></div>
              </dl>
              <Volumes trades={live.trades} />
              <button className="d-btn d-btn-primary" disabled={run.running} onClick={() => run.start(`/feeds/${LIVE}/update`, {})}>
                {run.running ? <LoaderCircle size={15} className="d-spin" /> : <RefreshCw size={15} />}
                {run.running ? "Proving ledgers…" : "Prove a newer price"}
              </button>
              {run.steps.length > 0 && (
                <p className="p-step" aria-live="polite">
                  {run.steps.length} step{run.steps.length === 1 ? "" : "s"}. {run.steps.at(-1)!.text}{" "}
                  {run.steps.at(-1)!.tx && <a href={expert("testnet", "tx", run.steps.at(-1)!.tx!)} target="_blank" rel="noreferrer">See it <ArrowUpRight size={11} /></a>}
                </p>
              )}
              {!run.steps.length && <p className="p-step">Takes about two minutes: {live.feed.window} ledgers, each proven on its own.</p>}
              {run.error && <p className="d-refusal" role="alert"><CircleX size={15} />{run.error}</p>}
            </>
          )}
        </motion.section>

        <Exploit />
      </div>

      <motion.section className="d-card" {...rise(3)} aria-labelledby="limits-title">
        <CardHead icon={Scale} id="limits-title" title="What it does not do" />
        <ul className="z-says">
          <li><b>It lags.</b> A ledger can be proven 2 to 6 minutes after it closes. Use it to check a price, or where minutes are fine.</li>
          <li><b>It counts classic trades.</b> Swaps inside Soroban contracts are not in the ledger's results, so they are left out.</li>
          <li><b>Volume can be bought.</b> Someone can still trade with themselves. They need to move the feed's full minimum at real cost, not five dollars.</li>
          <li><b>The publisher picks when.</b> Anyone can publish, and only newer windows are accepted. The contract checks every rule itself.</li>
        </ul>
        <p className="z-reg">Contract: <a href={expert("testnet", "contract", deployment.tape)} target="_blank" rel="noreferrer" className="d-mono">{short(deployment.tape, 6)}</a></p>
      </motion.section>
    </>
  );
}

/** Volume by ledger across the priced window. */
function Volumes({ trades }: { trades: Trades[] }) {
  const max = Math.max(1, ...trades.map((t) => units(t.base ?? "0")));
  return (
    <figure className="p-vol">
      <div>
        {trades.map((t, i) => {
          const v = units(t.base ?? "0");
          return (
            <span key={t.ledger} title={`Ledger ${fmt(t.ledger)}: ${fmt(v, 2)} XLM in ${t.fills ?? 0} fills`}>
              <motion.i initial={reduced() ? false : { height: 0 }} animate={{ height: v ? `${Math.max(5, (v / max) * 100)}%` : "2px" }} transition={{ duration: 0.6, ease: EASE, delay: i * 0.02 }} className={v ? "" : "none"} />
            </span>
          );
        })}
      </div>
      <figcaption>XLM traded in each of the {trades.length} ledgers</figcaption>
    </figure>
  );
}

function Exploit() {
  const [view] = useFeed(ATTACK_FEED, ATTACK.window[1]);
  const [answer, setAnswer] = useState<{ refused?: string; price?: Price; failed?: string }>();
  const [asking, setAsking] = useState(false);
  const ask = async () => {
    setAsking(true);
    setAnswer(await api<{ refused?: string; price?: Price }>(`/feeds/${ATTACK_FEED}/quote?ledger=${ATTACK.window[1]}`).catch((e: Error) => ({ failed: e.message })));
    setAsking(false);
  };
  const total = view?.trades.reduce((n, t) => n + units(t.base ?? "0"), 0);

  return (
    <motion.section className="d-card" {...rise(1)} aria-labelledby="exploit-title">
      <CardHead icon={ShieldAlert} id="exploit-title" title="The trade that cost $10 million" note="YieldBlox, February 22, 2026, replayed from proven mainnet ledgers" />
      <p className="d-muted p-lead">
        Someone sold {units(ATTACK.trade.base)} USTRY, about five cents' worth of tokens, at {Number(ATTACK.attackPrice).toFixed(2)} USDC each. It was
        nearly the only trade in a dead market, so the pool's oracle took it as the price, and{" "}
        <a href="https://x.com/script3official/status/2029289721114051073" target="_blank" rel="noreferrer">about $10 million was borrowed against it</a>.
      </p>
      {view ? <Bubbles trades={view.trades} /> : <Skeleton rows={4} />}
      <button className="d-btn d-btn-ink" onClick={ask} disabled={asking}>
        {asking ? <LoaderCircle size={15} className="d-spin" /> : <Crosshair size={15} />}
        Ask our contract for that price
      </button>
      {answer?.refused && (
        <p className="d-refusal" role="status">
          <CircleX size={15} />
          <span>
            {answer.refused} {total !== undefined && view && <>Only {fmt(total, 2)} USTRY traded in these {view.feed.window} ledgers, and this feed wants {fmt(units(view.feed.minVolume))}.</>} No price, so nothing to borrow against.
          </span>
        </p>
      )}
      {answer?.price && <p className="d-receipt">It answered {price(answer.price.price)}.</p>}
      {answer?.failed && <p className="d-refusal" role="alert"><CircleX size={15} />{answer.failed}</p>}
    </motion.section>
  );
}

/** Each trade by ledger and price, on a log scale. */
function Bubbles({ trades }: { trades: Trades[] }) {
  const [W, H, L, B] = [520, 210, 44, 26];
  const [lo, hi] = [0.5, 200];
  const y = (p: number) => 12 + (H - B - 12) * (1 - Math.log(p / lo) / Math.log(hi / lo));
  const x = (i: number) => L + ((W - L - 20) * (i + 0.5)) / trades.length;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="p-bubbles" role="img" aria-label="USTRY trades by ledger and price">
      {[1, 10, 100].map((p) => (
        <g key={p}>
          <line x1={L} x2={W} y1={y(p)} y2={y(p)} />
          <text x={L - 8} y={y(p) + 4} textAnchor="end">${p}</text>
        </g>
      ))}
      {trades.map((t, i) => {
        const p = priceOf(t);
        const attack = t.ledger === ATTACK.ledger;
        return (
          <g key={t.ledger}>
            <text x={x(i)} y={H - 6} textAnchor="middle" className={attack ? "bad" : ""}>…{String(t.ledger).slice(-3)}</text>
            {p && (
              <motion.g initial={reduced() ? false : { opacity: 0, y: -14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease: EASE, delay: 0.2 + i * 0.08 }}>
                <circle cx={x(i)} cy={y(p)} r={7} className={attack ? "bad" : ""}>
                  <title>{`Ledger ${fmt(t.ledger)}: ${fmt(units(t.base!), 7)} USTRY at ${p.toFixed(4)}`}</title>
                </circle>
                <text x={x(i) + (i > trades.length / 2 ? -13 : 13)} y={y(p) + 4} textAnchor={i > trades.length / 2 ? "end" : "start"} className={attack ? "bad tag" : "tag"}>
                  {units(t.base!).toLocaleString("en-US", { maximumSignificantDigits: 2 })} at ${p.toFixed(2)}
                </text>
              </motion.g>
            )}
          </g>
        );
      })}
    </svg>
  );
}
