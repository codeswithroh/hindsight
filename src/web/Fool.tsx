import { ArrowUpRight, BadgeCheck, CircleX, Coins, Dices, FastForward, LoaderCircle, RotateCcw, ShieldCheck, ShieldX, Stamp, UserRound, VenetianMask } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import deployment from "../../deployments/testnet.json";
import mainnetTrust from "../core/trust-mainnet.json";
import { expert, short } from "./api.ts";
import { BIG_LIE, CHEAT_COPY, REAL, reason, refusalLabel, useFool, type Attempt } from "./fool.ts";
import { gAddress } from "./format.ts";
import { Seal } from "./Seal.tsx";
import { CardHead, CopyButton, EASE, reduced, rise, ViewHead } from "./ui.tsx";

const REGISTRY = expert("testnet", "contract", deployment.registries.mainnet);
const readable = (amount: string) => (Number.isFinite(Number(amount)) && amount ? Number(amount).toLocaleString("en-US", { maximumFractionDigits: 7 }) : amount || "0");

function randomAddress() {
  const key = crypto.getRandomValues(new Uint8Array(32));
  return gAddress([...key].map((b) => b.toString(16).padStart(2, "0")).join(""));
}

export function Fool() {
  const params = new URLSearchParams(location.search);
  const [amount, setAmount] = useState(params.get("amount") ?? BIG_LIE);
  const [to, setTo] = useState(REAL.to);
  const fool = useFool();
  const lie = { amount, to };
  const working = !!fool.busy;

  const autorun = useRef(params.get("run") === "1");
  useEffect(() => {
    if (!autorun.current) return;
    autorun.current = false;
    fool.cheat(lie);
  });

  const change = (set: (v: string) => void) => (v: string) => {
    set(v);
    fool.reset();
  };

  return (
    <>
      <ViewHead title="Try to fool it">
        This payment really happened on Stellar mainnet. Change it, then try to make the contract believe you. The live registry
        on testnet checks every attempt as a simulation, so you need no wallet and pay no fee.
      </ViewHead>
      <div className="d-two">
        <div className="d-stack">
          <motion.section className="d-card" {...rise(0)} aria-labelledby="lie-title">
            <CardHead icon={VenetianMask} id="lie-title" title="Your version of events" note={`Mainnet ledger ${REAL.ledger.toLocaleString("en-US")}`} />
            <div className="fl-bill">
              <p className="fl-real">
                <s>{readable(REAL.amount)}</s>
                <a href={expert("mainnet", "tx", REAL.hash)} target="_blank" rel="noreferrer">the real payment <ArrowUpRight size={12} /></a>
              </p>
              <p className="fl-lie">{readable(amount)} <span>{REAL.asset}</span></p>
              <p className="fl-to">to {short(to, 6)}{to === REAL.to ? "" : ", not the real recipient"}</p>
            </div>
            <form
              className="d-form"
              onSubmit={(e) => {
                e.preventDefault();
                fool.cheat(lie);
              }}
            >
              <label className="d-field">
                <span className="d-field-label">Amount paid</span>
                <span className="d-input">
                  <Coins size={16} />
                  <input value={amount} inputMode="decimal" spellCheck={false} autoComplete="off" onChange={(e) => change(setAmount)(e.target.value.replace(/[,\s]/g, ""))} />
                  {REAL.asset}
                </span>
              </label>
              <label className="d-field">
                <span className="d-field-label">Who got it</span>
                <span className="d-input">
                  <UserRound size={16} />
                  <input value={to} spellCheck={false} autoComplete="off" onChange={(e) => change(setTo)(e.target.value.trim())} />
                  <button type="button" className="d-input-btn" title="Pick a random address" aria-label="Pick a random address" onClick={() => change(setTo)(randomAddress())}>
                    <Dices size={15} />
                  </button>
                </span>
              </label>
              {fool.next && (
                <button className="d-btn d-btn-primary d-btn-lg" disabled={working}>
                  {working && fool.busy !== "truth" ? <LoaderCircle size={17} className="d-spin" /> : <VenetianMask size={17} />}
                  {fool.next.action}
                </button>
              )}
              {fool.error && <p className="d-refusal" role="alert"><CircleX size={15} />{fool.error}</p>}
            </form>
            <div className="fl-more">
              {fool.next && (
                <button className="d-btn d-btn-light-b" disabled={working} onClick={() => fool.cheatAll(lie)} title="Runs every remaining cheat, one after another">
                  <FastForward size={15} />Try every cheat
                </button>
              )}
              {fool.attempts.length > 0 && (
                <button className="d-btn d-btn-light-b" onClick={fool.reset}><RotateCcw size={15} />Start over</button>
              )}
            </div>
          </motion.section>
          <motion.section className="d-card" {...rise(1)} aria-labelledby="truth-title">
            <CardHead
              icon={BadgeCheck}
              id="truth-title"
              title="Now the honest version"
              note="The same proof, with nothing changed"
              action={
                <button className="d-btn d-btn-light-b" disabled={working} onClick={fool.tellTruth}>
                  {fool.busy === "truth" ? <LoaderCircle size={15} className="d-spin" /> : <ShieldCheck size={15} />}Send the real one
                </button>
              }
            />
            <AnimatePresence>
              {fool.truth?.accepted && (
                <motion.p className="fl-yes" role="status" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, ease: EASE }}>
                  <ShieldCheck size={18} />Proven: {readable(REAL.amount)} {REAL.asset} to {short(REAL.to, 6)}
                </motion.p>
              )}
            </AnimatePresence>
          </motion.section>
        </div>
        <motion.section className="d-card" {...rise(2)} aria-labelledby="locks-title" aria-live="polite">
          <CardHead
            icon={Stamp}
            id="locks-title"
            title={`${fool.attempts.length} of ${CHEAT_COPY.length} cheats caught`}
            note="Each cheat fixes what gave the last one away"
            action={<a className="d-link" href={REGISTRY} target="_blank" rel="noreferrer">The contract <ArrowUpRight size={12} /></a>}
          />
          <ol className="fl-locks">
            {CHEAT_COPY.map((copy, i) => (
              <Lock key={copy.cheat} step={i + 1} title={copy.action} attempt={fool.attempts[i]} running={fool.busy === copy.cheat} />
            ))}
          </ol>
          <AnimatePresence>{fool.beaten && fool.attempts.every((a) => a.verdict.refused) && <Wall />}</AnimatePresence>
        </motion.section>
      </div>
    </>
  );
}

function Lock({ step, title, attempt, running }: { step: number; title: string; attempt?: Attempt; running: boolean }) {
  const state = attempt ? (attempt.verdict.refused ? "caught" : "passed") : running ? "running" : "waiting";
  return (
    <li className={`fl-lock is-${state}`}>
      <span className="fl-n" aria-hidden="true">{running ? <LoaderCircle size={15} className="d-spin" /> : attempt?.verdict.refused ? <ShieldX size={16} /> : step}</span>
      <div>
        <h3>{attempt ? attempt.copy.did : title}</h3>
        {attempt && (
          <motion.div initial={reduced() ? false : { opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} transition={{ duration: 0.45, ease: EASE }}>
            {attempt.verdict.edits.map((e) => <Diff key={e.before} label={attempt.copy.field} before={e.before} after={e.after} />)}
            {attempt.verdict.refused && (
              <p className="fl-why">
                <motion.b initial={reduced() ? false : { scale: 1.5, opacity: 0, rotate: -5 }} animate={{ scale: 1, opacity: 1, rotate: -1.5 }} transition={{ type: "spring", stiffness: 420, damping: 20, delay: 0.25 }}>
                  {refusalLabel(attempt.verdict)}
                </motion.b>
                <span>{reason(attempt.verdict.refused.name)}</span>
              </p>
            )}
            <p className="fl-call">{attempt.verdict.call} simulated on testnet, answered in {(attempt.ms / 1000).toFixed(1)} s</p>
          </motion.div>
        )}
      </div>
    </li>
  );
}

function Diff({ label, before, after }: { label: string; before: string; after: string }) {
  return (
    <div className="fl-diff" title={`${label}\nwas ${before}\nnow ${after}`}>
      <ByteRow hex={before} against={after} kind="was" />
      <ByteRow hex={after} against={before} kind="now" />
    </div>
  );
}

function ByteRow({ hex, against, kind }: { hex: string; against: string; kind: "was" | "now" }) {
  const bytes = hex.match(/../g) ?? [];
  return (
    <p className={`fl-bytes is-${kind}`}>
      <small>{kind}</small>
      {bytes.map((b, i) => (
        <i key={i} className={against.slice(i * 2, i * 2 + 2) === b ? "" : "x"} style={{ animationDelay: `${i * 14}ms` }}>{b}</i>
      ))}
    </p>
  );
}

function Wall() {
  const link = `${location.origin}/app/fool`;
  return (
    <motion.div className="fl-wall" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, ease: EASE, delay: 0.5 }}>
      <Seal orgs={mainnetTrust.orgs.map((o) => o.name)} signed={[]} threshold={mainnetTrust.threshold} state="refused" label="Your lie" sub="0 signed" caption={`0 of ${mainnetTrust.orgs.length} organizations signed your version`} />
      <div>
        <h3>Now you need the validators' keys.</h3>
        <p>
          Everything you could forge, you forged. To go further, {mainnetTrust.threshold} of these {mainnetTrust.orgs.length} organizations would have to sign your ledger, with
          two validators each. Stellar itself relies on them not doing that. This ledger was certified from their signatures alone.
        </p>
        <p className="fl-share">Think a friend can do better? <span className="m">{link.replace(/^https?:\/\//, "")}</span><CopyButton text={link} label="Copy the link" /></p>
      </div>
    </motion.div>
  );
}
