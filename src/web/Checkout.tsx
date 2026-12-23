import { ArrowUpRight, CircleCheck, CircleHelp, CircleX, FilePlus2, FlaskConical, Globe, LifeBuoy, LoaderCircle, QrCode, Receipt, ShieldCheck, Wallet } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { renderSVG } from "uqr";
import { api, expert, short, useRun, type NetworkName } from "./api.ts";
import deployment from "../../deployments/testnet.json";
import { amount, gAddress } from "./format.ts";
import { CardHead, CopyButton, EASE, rise, ViewHead } from "./ui.tsx";

const checkoutId = deployment.checkout;

const USDC = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";

interface InvoiceView {
  id: number;
  network: NetworkName;
  payTo: string;
  asset: { code: string; issuer?: string };
  amount: string;
  amountText: string;
  title: string;
  memo: string;
  opened: number;
  paid: boolean;
  payLink: string;
}

interface InvoiceStatus {
  invoice: InvoiceView;
  receipt?: { tx: string; ledger: number; closeTime: number; payer: string; amount: string };
  payment?: string;
  archive?: { ledger: number; checkpoint: number; archived: number };
}

export function Checkout() {
  const [network, setNetwork] = useState<NetworkName>("testnet");
  const [payTo, setPayTo] = useState("");
  const [asset, setAsset] = useState<"XLM" | "USDC">("XLM");
  const [amt, setAmt] = useState("12.5");
  const [title, setTitle] = useState("Order 1042");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  // The open invoice lives in the address, so a reload or a shared link resumes it.
  const [invoice, setInvoice] = useState<{ id: number; tx?: string } | undefined>(() => {
    const id = Number(new URLSearchParams(location.search).get("invoice"));
    return id > 0 ? { id } : undefined;
  });

  async function open(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const r = await api<{ invoice: InvoiceView; tx: string }>("/invoices", {
        body: {
          network,
          payTo: network === "mainnet" ? payTo : undefined,
          code: asset === "USDC" ? "USDC" : "",
          issuer: asset === "USDC" ? USDC : undefined,
          amount: amt,
          title,
        },
      });
      setInvoice({ id: r.invoice.id, tx: r.tx });
      history.replaceState(null, "", `/app/checkout?invoice=${r.invoice.id}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <ViewHead title="Checkout">
        Open an invoice anyone can pay from any wallet or exchange with its memo. Once the payment's ledger is in the
        history archive, the invoice settles on-chain from the payment's proof. This server only pays the fees.
      </ViewHead>
      <div className="d-two d-two-checkout">
        <motion.section className="d-card" {...rise(0)} aria-labelledby="checkout-title">
          <CardHead icon={FilePlus2} id="checkout-title" title="Open an invoice" note="It lives on the Checkout contract on testnet" />
          <form className="d-form" onSubmit={open}>
            <div className="d-seg d-seg-wide" role="radiogroup" aria-label="Paid on">
              {(["testnet", "mainnet"] as const).map((n) => (
                <button type="button" key={n} role="radio" aria-checked={network === n} onClick={() => { setNetwork(n); if (n === "testnet") setAsset("XLM"); }}>
                  {network === n && <motion.span layoutId="pay-ink" className="d-seg-ink" transition={{ type: "spring", stiffness: 420, damping: 36 }} />}
                  <span>{n === "testnet" ? <FlaskConical size={15} /> : <Globe size={15} />}{n === "testnet" ? "Paid on testnet" : "Paid on mainnet"}</span>
                </button>
              ))}
            </div>
            <p className="d-hint">
              {network === "testnet"
                ? "The demo merchant receives it, and a test wallet on this page can pay it for you."
                : "Pay it for real from any wallet or exchange; a single stroop works. The invoice itself lives on testnet."}
            </p>
            <AnimatePresence initial={false}>
              {network === "mainnet" && (
                <motion.label className="d-field" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.25, ease: EASE }}>
                  <span className="d-field-label">Pay to (a mainnet account)</span>
                  <span className="d-input"><Wallet size={16} /><input value={payTo} onChange={(e) => setPayTo(e.target.value)} placeholder="G…" spellCheck={false} required /></span>
                </motion.label>
              )}
            </AnimatePresence>
            <div className="d-row">
              <label className="d-field">
                <span className="d-field-label">Amount</span>
                <span className="d-input"><input value={amt} onChange={(e) => setAmt(e.target.value)} inputMode="decimal" required /></span>
              </label>
              <label className="d-field">
                <span className="d-field-label">Asset</span>
                <span className="d-input">
                  <select value={asset} onChange={(e) => setAsset(e.target.value as "XLM" | "USDC")} disabled={network === "testnet"}>
                    <option>XLM</option>
                    <option>USDC</option>
                  </select>
                </span>
              </label>
            </div>
            <label className="d-field">
              <span className="d-field-label">What it's for</span>
              <span className="d-input"><Receipt size={16} /><input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={60} /></span>
            </label>
            <button className="d-btn d-btn-primary d-btn-lg" disabled={busy}>
              {busy ? <LoaderCircle size={17} className="d-spin" /> : <FilePlus2 size={17} />}
              {busy ? "Opening on testnet…" : "Open invoice"}
            </button>
            {error && <p className="d-refusal" role="alert"><CircleX size={15} />{error}</p>}
          </form>
        </motion.section>
        {invoice ? <Slip id={invoice.id} openTx={invoice.tx} /> : <EmptySlip />}
      </div>
    </>
  );
}

function EmptySlip() {
  return (
    <motion.div className="d-card d-slip d-slip-empty" {...rise(1)}>
      <span className="d-empty-ico"><QrCode size={28} /></span>
      <h2>No invoice open</h2>
      <p>Your invoice appears here, with its memo and a code any Stellar wallet can scan.</p>
    </motion.div>
  );
}

function Slip({ id, openTx }: { id: number; openTx?: string }) {
  const [status, setStatus] = useState<InvoiceStatus>();
  const [paying, setPaying] = useState(false);
  const [payError, setPayError] = useState<string>();
  const settling = useRun<{ result: unknown; hash: string }>();
  const started = useRef(false);
  // A payment this page's test payer sent without the memo. Kept for the tab, with that payer's throwaway testnet key.
  const lostKey = `lost-${id}`;
  const [lost, setLost] = useState<{ tx: string; payer: string } | undefined>(() => JSON.parse(sessionStorage.getItem(lostKey) ?? "null") ?? undefined);

  useEffect(() => {
    let stop = false;
    const tick = async () => {
      try {
        const s = await api<InvoiceStatus>(`/invoices/${id}`);
        if (!stop) setStatus(s);
      } catch {
        /* keep polling */
      }
    };
    tick();
    const t = setInterval(tick, 4000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [id]);

  useEffect(() => {
    if (status?.payment && !status.receipt && !started.current) {
      started.current = true;
      settling.start(`/invoices/${id}/settle`, { hash: status.payment });
    }
  }, [status, id]);

  const pay = async (memo: boolean) => {
    setPaying(true);
    setPayError(undefined);
    try {
      const r = await api<{ tx: string; payer?: string }>(`/invoices/${id}/pay`, { method: "POST", body: { memo } });
      if (r.payer) {
        const l = { tx: r.tx, payer: r.payer };
        sessionStorage.setItem(lostKey, JSON.stringify(l));
        setLost(l);
        setPaying(false);
      }
    } catch (e) {
      setPayError((e as Error).message);
      setPaying(false);
    }
  };

  if (!status)
    return (
      <div className="d-card d-slip d-slip-empty">
        <LoaderCircle size={24} className="d-spin" />
        <p>Opening invoice {id}…</p>
      </div>
    );
  const inv = status.invoice;
  const net = inv.network;
  const qr = renderSVG(inv.payLink, { border: 1 });
  const stage = status.receipt ? 4 : settling.steps.some((s) => s.phase === "certified") ? 3 : status.payment ? 2 : 1;
  const wait = settling.steps.filter((s) => s.phase === "wait").at(-1);
  const steps = [
    {
      icon: Wallet,
      title: status.payment ? "Payment seen" : "Waiting for payment",
      body: status.payment ? <a href={expert(net, "tx", status.payment)} target="_blank" rel="noreferrer">{short(status.payment, 6)} <ArrowUpRight size={11} /></a> : `Any payment with memo ${inv.memo}`,
    },
    {
      icon: ShieldCheck,
      title: stage > 2 ? "Ledger certified" : "Certify its ledger",
      body: stage > 2 ? "From validator signatures" : wait?.data ? `Archive publishes checkpoint ${wait.data.checkpoint} in about ${String(wait.data.minutes)} min` : "From validator signatures",
    },
    {
      icon: CircleCheck,
      title: status.receipt ? "Settled" : "Settle from the proof",
      body: status.receipt ? (
        settling.result?.hash ? <a href={expert("testnet", "tx", settling.result.hash)} target="_blank" rel="noreferrer">{short(settling.result.hash, 6)} <ArrowUpRight size={11} /></a> : <a href={expert("testnet", "contract", checkoutId)} target="_blank" rel="noreferrer">See the contract <ArrowUpRight size={11} /></a>
      ) : "Checkout checks the payment, once",
    },
  ];

  return (
    <motion.article className={`d-card d-slip ${status.receipt ? "is-paid" : ""}`} aria-live="polite" {...rise(1)}>
      <header className="d-slip-head">
        <div>
          <span className="d-side-label">Invoice {inv.id}</span>
          <h2>{inv.title}</h2>
        </div>
        <span className={`d-state ${status.receipt ? "s-certified" : status.payment ? "s-working" : "s-idle"}`}>
          {status.receipt ? <CircleCheck size={13} /> : status.payment ? <LoaderCircle size={13} className="d-spin" /> : null}
          {status.receipt ? "Paid" : status.payment ? "Settling" : "Open"}
        </span>
      </header>
      <div className="d-slip-main">
        <div>
          <p className="d-slip-amount">{inv.amountText} <span>{inv.asset.code || "XLM"}</span></p>
          <dl className="d-dl">
            <dt>Pay to</dt>
            <dd className="m">{short(inv.payTo, 8)} on {net}<CopyButton text={inv.payTo} /></dd>
            <dt>Memo</dt>
            <dd className="d-slip-memo">{inv.memo}<CopyButton text={inv.memo} label="Copy memo" /></dd>
            {openTx && (
              <>
                <dt>Opened</dt>
                <dd><a href={expert("testnet", "tx", openTx)} target="_blank" rel="noreferrer">{short(openTx, 6)} <ArrowUpRight size={11} /></a></dd>
              </>
            )}
          </dl>
        </div>
        {!status.receipt && <div className="d-qr" dangerouslySetInnerHTML={{ __html: qr }} aria-label="Payment request code (SEP-7)" />}
        <AnimatePresence>
          {status.receipt && (
            <motion.div className="d-stamp" initial={{ scale: 1.8, opacity: 0, rotate: -14 }} animate={{ scale: 1, opacity: 1, rotate: -6 }} transition={{ type: "spring", stiffness: 320, damping: 16 }}>
              <CircleCheck size={22} />
              Settled
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      {!status.receipt && (
        <div className="d-slip-pay">
          <a className="d-btn d-btn-light-b" href={inv.payLink}><QrCode size={15} />Open in a Stellar wallet</a>
          {net === "testnet" && !inv.asset.code && !status.payment && (
            <>
              <button className="d-btn d-btn-primary" disabled={paying || !!lost} onClick={() => pay(true)}>
                {paying ? <LoaderCircle size={15} className="d-spin" /> : <Wallet size={15} />}
                {paying ? "Paying…" : "Pay with the test wallet"}
              </button>
              {!lost && <button className="d-btn d-btn-light-b" disabled={paying} onClick={() => pay(false)}><CircleHelp size={15} />Pay, but forget the memo</button>}
            </>
          )}
        </div>
      )}
      {lost && !status.receipt && (
        <div className="d-lost">
          <p>
            <b>This payment has no memo, so nothing links it to the invoice.</b> At an exchange it would wait for support.{" "}
            <a href={expert("testnet", "tx", lost.tx)} target="_blank" rel="noreferrer">{short(lost.tx, 6)} <ArrowUpRight size={11} /></a>
          </p>
          <button className="d-btn d-btn-primary" disabled={settling.running} onClick={() => settling.start(`/invoices/${id}/rescue`, { hash: lost.tx, payer: lost.payer })}>
            {settling.running ? <LoaderCircle size={15} className="d-spin" /> : <LifeBuoy size={15} />}
            {settling.running ? "Rescuing…" : "Sign as the sender and rescue it"}
          </button>
          {settling.running && <p>{settling.steps.at(-1)?.text}</p>}
        </div>
      )}
      {payError && <p className="d-refusal"><CircleX size={15} />{payError}</p>}
      <ol className="d-steps">
        {steps.map((st, i) => {
          const cls = stage > i + 1 ? "done" : stage === i + 1 ? "active" : "";
          return (
            <li key={i} className={cls}>
              <span className="d-steps-mark">{cls === "done" ? <CircleCheck size={16} /> : cls === "active" ? <LoaderCircle size={16} className="d-spin" /> : <st.icon size={16} />}</span>
              <b>{st.title}</b>
              <span>{st.body}</span>
            </li>
          );
        })}
      </ol>
      {settling.error && !status.receipt && <p className="d-refusal" role="alert"><CircleX size={15} />{settling.error}</p>}
      {status.receipt && (
        <p className="d-receipt" role="status">
          <CircleCheck size={16} />
          Paid {amount(status.receipt.amount)} {inv.asset.code || "XLM"} from {short(status.receipt.payer, 6)} in ledger {status.receipt.ledger.toLocaleString("en-US")}.
        </p>
      )}
    </motion.article>
  );
}

export { gAddress };
