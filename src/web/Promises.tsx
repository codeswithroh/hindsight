// Payments promised by a deadline, each backed by a bond in the Pledge contract.

import { ArrowUpRight, CircleCheck, CircleX, Handshake, HandCoins, LoaderCircle, Timer, Wallet } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import deployment from "../../deployments/testnet.json";
import { api, expert, short, useRun } from "./api.ts";
import { when } from "./format.ts";
import { CardHead, rise, Skeleton, ViewHead } from "./ui.tsx";

interface PromiseView {
  id: number;
  title: string;
  asset: { code: string };
  amountText: string;
  bondText: string;
  memo: string;
  payTo: string;
  deadline: number;
  grace: number;
  state: "open" | "kept" | "broken";
  tx?: string;
}

const STATE = { open: "Open", kept: "Kept", broken: "Broken" };

export function Promises() {
  const [list, setList] = useState<PromiseView[]>();
  const [sel, setSel] = useState<number | undefined>(() => Number(new URLSearchParams(location.search).get("promise")) || undefined);
  const [form, setForm] = useState({ title: "Refund for order 1042", amount: "4", bond: "10", minutes: "10" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  const load = () => void api<{ promises: PromiseView[] }>("/promises").then((r) => setList(r.promises)).catch(() => {});
  useEffect(() => {
    load();
    const t = setInterval(load, 10_000);
    return () => clearInterval(t);
  }, []);

  async function make(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const r = await api<{ promise: PromiseView }>("/promises", { body: { ...form, minutes: Number(form.minutes) } });
      setSel(r.promise.id);
      load();
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  }

  return (
    <>
      <ViewHead title="Promises">
        "We'll refund you by Friday" is just words. Here it comes with a bond: prove the payment on time and the bond comes back. Otherwise the
        other side keeps it.
      </ViewHead>
      <div className="d-two">
        <motion.section className="d-card" {...rise(0)} aria-labelledby="make-title">
          <CardHead icon={Handshake} id="make-title" title="Make a promise" note="On testnet, from a test merchant to a test customer" />
          <form className="d-form" onSubmit={make}>
            <Field label="What for"><input value={form.title} onChange={set("title")} maxLength={60} required /></Field>
            <div className="d-row">
              <Field label="Will pay, XLM"><input value={form.amount} onChange={set("amount")} inputMode="decimal" pattern="\d+(\.\d{1,7})?" required /></Field>
              <Field label="Bond, XLM"><input value={form.bond} onChange={set("bond")} inputMode="decimal" pattern="\d+(\.\d{1,7})?" required /></Field>
            </div>
            <Field label="Due in, minutes"><input value={form.minutes} onChange={set("minutes")} inputMode="numeric" pattern="\d+" required /></Field>
            <p className="d-hint">After the deadline there are 15 more minutes to prove a payment that was made on time.</p>
            <button className="d-btn d-btn-primary d-btn-lg" disabled={busy}>
              {busy ? <LoaderCircle size={16} className="d-spin" /> : <Handshake size={16} />}
              {busy ? "Locking the bond…" : "Lock the bond and promise"}
            </button>
            {error && <p className="d-refusal" role="alert"><CircleX size={15} />{error}</p>}
          </form>
          <p className="z-reg">Contract: <a href={expert("testnet", "contract", deployment.pledge)} target="_blank" rel="noreferrer" className="d-mono">{short(deployment.pledge, 6)}</a></p>
        </motion.section>

        <div className="d-stack">
          <AnimatePresence mode="wait">{sel && <Slip key={sel} id={sel} onChange={load} />}</AnimatePresence>
          <motion.section className="d-card" {...rise(1)} aria-labelledby="list-title">
            <CardHead icon={HandCoins} id="list-title" title="Promises" note="Newest first, read from the contract" />
            {!list ? (
              <Skeleton rows={4} />
            ) : (
              <table className="d-table">
                <thead><tr><th scope="col">No.</th><th scope="col">For</th><th scope="col" className="r">Pays</th><th scope="col" className="r">Bond</th><th scope="col">State</th></tr></thead>
                <tbody>
                  {list.map((p) => (
                    <tr key={p.id} tabIndex={0} onClick={() => setSel(p.id)} onKeyDown={(e) => e.key === "Enter" && setSel(p.id)} aria-label={`Promise ${p.id}, ${p.title}`}>
                      <td className="m">{p.id}</td>
                      <td>{p.title}</td>
                      <td className="r m">{p.amountText}</td>
                      <td className="r m">{p.bondText}</td>
                      <td><State p={p} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </motion.section>
        </div>
      </div>
    </>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="d-field">
      <span className="d-field-label">{label}</span>
      <span className="d-input">{children}</span>
    </label>
  );
}

function State({ p }: { p: PromiseView }) {
  const Icon = p.state === "kept" ? CircleCheck : p.state === "broken" ? CircleX : Timer;
  return <span className={`d-pill ${p.state === "kept" ? "ok" : p.state === "broken" ? "no" : ""}`}><Icon size={12} />{STATE[p.state]}</span>;
}

function Slip({ id, onChange }: { id: number; onChange: () => void }) {
  const [view, setView] = useState<{ promise: PromiseView; payment?: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [now, setNow] = useState(() => Date.now() / 1000);
  const keep = useRun<{ promise: PromiseView; tx: string }>();
  const load = () => void api<{ promise: PromiseView; payment?: string }>(`/promises/${id}`).then(setView).catch((e: Error) => setError(e.message));
  useEffect(() => {
    load();
    const t = setInterval(() => {
      load();
      setNow(Date.now() / 1000);
    }, 5000);
    return () => clearInterval(t);
  }, [id]);
  useEffect(() => {
    if (keep.result) {
      load();
      onChange();
    }
  }, [keep.result]);
  const act = async (path: string) => {
    setBusy(true);
    setError(undefined);
    try {
      await api(`/promises/${id}/${path}`, { method: "POST", body: {} });
      load();
      onChange();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };

  if (!view) return <div className="d-card">{error ? <p className="d-refusal"><CircleX size={15} />{error}</p> : <Skeleton rows={3} />}</div>;
  const { promise: p, payment } = view;
  const code = p.asset.code || "XLM";
  const due = p.deadline - now;
  const claimable = now > p.deadline + p.grace;
  const last = keep.steps.at(-1);
  return (
    <motion.article className={`d-card d-slip ${p.state === "kept" ? "is-paid" : ""}`} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} aria-live="polite">
      <header className="d-slip-head">
        <div><span className="d-side-label">Promise {p.id}</span><h2>{p.title}</h2></div>
        <State p={p} />
      </header>
      <p className="d-slip-amount">{p.amountText} <span>{code}</span></p>
      <dl className="d-dl">
        <dt>Pay to</dt><dd className="m">{short(p.payTo, 8)}, memo {p.memo}</dd>
        <dt>By</dt><dd>{when(p.deadline)}{p.state === "open" && due > 0 && `, ${Math.ceil(due / 60)} min left`}</dd>
        <dt>Bond</dt>
        <dd>{p.bondText} XLM, {p.state === "kept" ? "returned to the promiser" : p.state === "broken" ? "paid to the customer" : "locked in the contract"}</dd>
        {payment && <><dt>Payment</dt><dd><a href={expert("testnet", "tx", payment)} target="_blank" rel="noreferrer" className="d-mono">{short(payment, 8)} <ArrowUpRight size={11} /></a></dd></>}
      </dl>
      {p.state === "open" && (
        <div className="d-slip-pay">
          {payment ? (
            <button className="d-btn d-btn-primary" disabled={keep.running} onClick={() => keep.start(`/promises/${id}/keep`, {})}>
              {keep.running ? <LoaderCircle size={15} className="d-spin" /> : <CircleCheck size={15} />}
              {keep.running ? "Proving the payment…" : "Prove it and return the bond"}
            </button>
          ) : claimable ? (
            <button className="d-btn d-btn-primary" disabled={busy} onClick={() => act("claim")}><HandCoins size={15} />Pay the bond to the customer</button>
          ) : due > 0 ? (
            <button className="d-btn d-btn-primary" disabled={busy} onClick={() => act("pay")}>
              {busy ? <LoaderCircle size={15} className="d-spin" /> : <Wallet size={15} />}
              Pay it from the test wallet
            </button>
          ) : (
            <p className="d-hint">The deadline passed without a payment. The customer can take the bond after {when(p.deadline + p.grace)}.</p>
          )}
        </div>
      )}
      {keep.running && last && <p className="p-step">{last.text}</p>}
      {(error || keep.error) && <p className="d-refusal" role="alert"><CircleX size={15} />{error ?? keep.error}</p>}
    </motion.article>
  );
}
