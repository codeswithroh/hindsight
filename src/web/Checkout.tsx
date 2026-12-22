import { useEffect, useRef, useState } from "react";
import { renderSVG } from "uqr";
import { api, expert, short, useJob, type NetworkName } from "./api.ts";
import deployment from "../../deployments/testnet.json";
import { amount, gAddress } from "./format.ts";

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
      history.replaceState(null, "", `?invoice=${r.invoice.id}#checkout`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="checkout" id="checkout" aria-labelledby="checkout-title">
      <header className="section-head">
        <h2 id="checkout-title">Get paid from any wallet or exchange. Settle on-chain.</h2>
        <p>
          An exchange can't call your contract. It can send a payment with a memo. Checkout opens an invoice with a memo,
          watches for the payment, and settles the invoice from its proof. Nobody in between is trusted, including this
          server: it only pays the fees.
        </p>
      </header>
      <div className="counter">
        <form className="invoice-form" onSubmit={open}>
          <div className="segmented" role="radiogroup" aria-label="Pay on">
            {(["testnet", "mainnet"] as const).map((n) => (
              <button type="button" key={n} role="radio" aria-checked={network === n} onClick={() => { setNetwork(n); if (n === "testnet") setAsset("XLM"); }}>
                {n === "testnet" ? "Paid on testnet" : "Paid on mainnet"}
              </button>
            ))}
          </div>
          <p className="hint">
            {network === "testnet"
              ? "The demo merchant receives it, and a test wallet on this page can pay it for you."
              : "Pay it for real from any wallet or exchange; a single stroop works. The invoice itself lives on testnet."}
          </p>
          {network === "mainnet" && (
            <label className="field">
              <span>Pay to (a mainnet account)</span>
              <input className="mono" value={payTo} onChange={(e) => setPayTo(e.target.value)} placeholder="G…" spellCheck={false} required />
            </label>
          )}
          <div className="row">
            <label className="field">
              <span>Amount</span>
              <input value={amt} onChange={(e) => setAmt(e.target.value)} inputMode="decimal" required />
            </label>
            <label className="field">
              <span>Asset</span>
              <select value={asset} onChange={(e) => setAsset(e.target.value as "XLM" | "USDC")} disabled={network === "testnet"}>
                <option>XLM</option>
                <option>USDC</option>
              </select>
            </label>
          </div>
          <label className="field">
            <span>What it's for</span>
            <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={60} />
          </label>
          <button className="primary" disabled={busy}>{busy ? "Opening…" : "Open invoice"}</button>
          {error && <p className="refusal" role="alert">{error}</p>}
        </form>
        {invoice ? <Slip id={invoice.id} openTx={invoice.tx} /> : <EmptySlip />}
      </div>
    </section>
  );
}

function EmptySlip() {
  return (
    <div className="slip slip-empty">
      <p>Your invoice appears here, with its memo and a code any Stellar wallet can scan.</p>
    </div>
  );
}

function Slip({ id, openTx }: { id: number; openTx?: string }) {
  const [status, setStatus] = useState<InvoiceStatus>();
  const [paying, setPaying] = useState(false);
  const [payError, setPayError] = useState<string>();
  const [job, setJob] = useState<string>();
  const settling = useJob<{ result: unknown; hash: string }>(job);
  const started = useRef(false);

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
      api<{ job: string }>(`/invoices/${id}/settle`, { body: { hash: status.payment } }).then((r) => setJob(r.job));
    }
  }, [status, id]);

  if (!status) return <div className="slip"><p>Opening invoice {id}…</p></div>;
  const inv = status.invoice;
  const net = inv.network;
  const qr = renderSVG(inv.payLink, { border: 1 });
  const stage = status.receipt ? 4 : settling.steps.some((s) => s.phase === "certified") ? 3 : status.payment ? 2 : 1;
  const wait = settling.steps.filter((s) => s.phase === "wait").at(-1);

  return (
    <article className={`slip ${status.receipt ? "slip-paid" : ""}`} aria-live="polite">
      <header>
        <span className="slip-no">Invoice {inv.id}</span>
        <h3>{inv.title}</h3>
        {openTx && <a className="txlink" href={expert("testnet", "tx", openTx)}>Opened on testnet</a>}
      </header>
      <p className="slip-amount">
        {inv.amountText} <span>{inv.asset.code || "XLM"}</span>
      </p>
      <dl>
        <dt>Pay to</dt>
        <dd className="mono">{short(inv.payTo, 8)} on {net}</dd>
        <dt>Memo</dt>
        <dd className="slip-memo">{inv.memo}</dd>
      </dl>
      {!status.receipt && (
        <div className="slip-pay">
          <div className="qr" dangerouslySetInnerHTML={{ __html: qr }} aria-label="Payment request code (SEP-7)" />
          <div>
            <p>Send exactly this, with memo {inv.memo} (as ID or text), from any wallet.</p>
            <a href={inv.payLink}>Open in a Stellar wallet</a>
            {net === "testnet" && !inv.asset.code && !status.payment && (
              <button
                className="primary small"
                disabled={paying}
                onClick={async () => {
                  setPaying(true);
                  setPayError(undefined);
                  try {
                    await api(`/invoices/${id}/pay`, { method: "POST", body: {} });
                  } catch (e) {
                    setPayError((e as Error).message);
                    setPaying(false);
                  }
                }}
              >
                {paying ? "Paying…" : "Pay with the test wallet"}
              </button>
            )}
            {payError && <p className="refusal">{payError}</p>}
          </div>
        </div>
      )}
      <ol className="progress">
        <li className={stage > 1 ? "done" : "active"}>
          {status.payment ? <>Payment seen: <a href={expert(net, "tx", status.payment)}>{short(status.payment, 6)}</a></> : "Waiting for a payment with this memo"}
        </li>
        <li className={stage > 2 ? "done" : stage === 2 ? "active" : ""}>
          {stage > 2
            ? "Its ledger is certified from validator signatures"
            : wait?.data
              ? `Waiting for the history archive to publish checkpoint ${wait.data.checkpoint} (about ${String(wait.data.minutes)} min)`
              : "Certify its ledger from validator signatures"}
        </li>
        <li className={stage > 3 ? "done" : stage === 3 ? "active" : ""}>
          {status.receipt ? <>Settled: {settling.result ? <a href={expert("testnet", "tx", settling.result.hash)}>{short(settling.result.hash, 6)}</a> : <a href={expert("testnet", "contract", checkoutId)}>see the Checkout contract</a>}</> : "Settle the invoice from the payment's proof"}
        </li>
      </ol>
      {settling.error && <p className="refusal" role="alert">{settling.error}</p>}
      {status.receipt && (
        <p className="stamp" role="status">
          Paid. {amount(status.receipt.amount)} {inv.asset.code || "XLM"} from {short(status.receipt.payer, 6)} in ledger {status.receipt.ledger.toLocaleString("en-US")}.
        </p>
      )}
    </article>
  );
}

export { gAddress };
