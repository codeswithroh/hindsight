import { useEffect, useState } from "react";
import deployment from "../../deployments/testnet.json";
import { Wordmark } from "./App.tsx";
import { api, expert, short, type NetworkName, type Status } from "./api.ts";
import { Checkout } from "./Checkout.tsx";
import { Prove } from "./Prove.tsx";
import { A } from "./router.tsx";

interface Activity {
  kind: "certified" | "opened" | "paid" | string;
  source: "testnet" | "mainnet" | "checkout";
  ledger: number;
  at: string;
  tx: string;
  id?: number;
  memo?: string;
  amount?: string;
}

interface InvoiceRow {
  id: number;
  network: NetworkName;
  asset: { code: string };
  amountText: string;
  title: string;
  memo: string;
  paid: boolean;
}

const VIEWS = [
  { path: "/app", label: "Overview" },
  { path: "/app/prove", label: "Prove" },
  { path: "/app/checkout", label: "Checkout" },
];

/** Polls an API path while the page is open. */
function usePoll<T>(path: string, ms: number): T | undefined {
  const [value, setValue] = useState<T>();
  useEffect(() => {
    let live = true;
    const tick = () => api<T>(path).then((v) => live && setValue(v)).catch(() => {});
    tick();
    const t = setInterval(tick, ms);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [path, ms]);
  return value;
}

export function Dashboard({ path }: { path: string }) {
  const status = usePoll<Status>("/status", 15_000);
  const testnet = status?.networks.find((n) => n.network === "testnet");
  return (
    <div className="app">
      <header className="appbar">
        <Wordmark />
        <nav aria-label="App">
          {VIEWS.map((v) => (
            <A key={v.path} href={v.path} aria-current={path === v.path ? "page" : undefined}>
              {v.label}
            </A>
          ))}
        </nav>
        <p className="pulse" aria-live="off">
          <span className={status ? "dot live" : "dot"} aria-hidden="true" />
          {testnet ? `Testnet ledger ${testnet.latest.toLocaleString("en-US")}` : "Connecting to testnet…"}
        </p>
      </header>
      <main className="view">
        {path === "/app/prove" ? <Prove /> : path === "/app/checkout" ? <Checkout /> : <Overview status={status} />}
      </main>
    </div>
  );
}

function Overview({ status }: { status?: Status }) {
  const activity = usePoll<{ events: Activity[] }>("/activity", 20_000);
  const invoices = usePoll<{ count: number; invoices: InvoiceRow[] }>("/invoices", 20_000);
  const net = (n: NetworkName) => status?.networks.find((s) => s.network === n);
  const paid = invoices?.invoices.filter((i) => i.paid).length;

  return (
    <>
      <header className="view-head">
        <div>
          <h1 className="view-title">Overview</h1>
          <p>What the registries have certified and what Checkout has settled, read live from testnet.</p>
        </div>
        <div className="actions">
          <A className="primary" href="/app/prove">Prove a transaction</A>
          <A className="secondary" href="/app/checkout">Open an invoice</A>
        </div>
      </header>

      <section className="panels" aria-label="Contracts">
        <RegistryPanel title="Mainnet registry" trust="Tier-1: 7 of 10 organizations, 2 of 3 validators each" s={net("mainnet")} id={deployment.registries.mainnet} />
        <RegistryPanel title="Testnet registry" trust="SDF: 2 of 3 validators" s={net("testnet")} id={deployment.registries.testnet} />
        <article className="panel">
          <h2>Checkout</h2>
          <p className="figure">{status ? status.invoices.toLocaleString("en-US") : "…"}<span> invoices</span></p>
          <p className="panel-note">
            {paid === undefined ? "…" : `${paid} of the newest ${invoices!.invoices.length} paid and settled from proofs`}
          </p>
          <a className="txlink mono" href={expert("testnet", "contract", deployment.checkout)}>{short(deployment.checkout, 6)}</a>
        </article>
      </section>

      <div className="columns">
        <section className="ledgerbook" aria-labelledby="activity-title">
          <h2 id="activity-title">Activity</h2>
          {!activity ? (
            <p className="muted">Reading contract events…</p>
          ) : activity.events.length === 0 ? (
            <p className="muted">Nothing in the last six days. Prove a transaction to certify its ledger.</p>
          ) : (
            <ol className="feed">
              {activity.events.map((e) => (
                <li key={`${e.tx}-${e.kind}-${e.id ?? e.ledger}`} className={`feed-${e.kind}`}>
                  <span className="feed-what">{describe(e, invoices?.invoices)}</span>
                  <span className="feed-when">
                    {ago(e.at)}, <a href={expert("testnet", "tx", e.tx)}>{short(e.tx, 4)}</a>
                  </span>
                </li>
              ))}
            </ol>
          )}
        </section>

        <section className="ledgerbook" aria-labelledby="invoices-title">
          <h2 id="invoices-title">Invoices</h2>
          {!invoices ? (
            <p className="muted">Reading invoices…</p>
          ) : invoices.invoices.length === 0 ? (
            <p className="muted">No invoices yet. <A href="/app/checkout">Open the first one.</A></p>
          ) : (
            <table className="invoices">
              <thead>
                <tr>
                  <th scope="col">No.</th>
                  <th scope="col">For</th>
                  <th scope="col" className="num">Amount</th>
                  <th scope="col">Memo</th>
                  <th scope="col">State</th>
                </tr>
              </thead>
              <tbody>
                {invoices.invoices.map((i) => (
                  <tr key={i.id}>
                    <td><A href={`/app/checkout?invoice=${i.id}`}>{i.id}</A></td>
                    <td>{i.title}</td>
                    <td className="num">{i.amountText} {i.asset.code || "XLM"}</td>
                    <td className="mono">{i.memo}</td>
                    <td><span className={i.paid ? "tag paid" : "tag open"}>{i.paid ? "Paid" : `Open on ${i.network}`}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </>
  );
}

function RegistryPanel({ title, trust, s, id }: { title: string; trust: string; s?: Status["networks"][number]; id: string }) {
  const behind = s ? s.latest - s.archived : 0;
  return (
    <article className="panel">
      <h2>{title}</h2>
      <p className="figure">{s ? (s.newest ? `#${s.newest.toLocaleString("en-US")}` : "None yet") : "…"}</p>
      <p className="panel-note">Newest certified ledger. {trust}.</p>
      {s && (
        <p className="panel-note">
          {s.network === "mainnet" ? "Mainnet" : "Testnet"} archive at {s.archived.toLocaleString("en-US")},{" "}
          {behind <= 64 ? `${behind} ledgers behind` : `${behind.toLocaleString("en-US")} behind`}.
        </p>
      )}
      <a className="txlink mono" href={expert("testnet", "contract", id)}>{short(id, 6)}</a>
    </article>
  );
}

function describe(e: Activity, invoices?: InvoiceRow[]): string {
  const asset = invoices?.find((i) => i.id === e.id)?.asset.code || (invoices ? "XLM" : "");
  if (e.kind === "certified") return `Certified ${e.source} ledger ${e.ledger.toLocaleString("en-US")}`;
  if (e.kind === "opened") return `Invoice ${e.id} opened, memo ${e.memo}`;
  if (e.kind === "paid") return `Invoice ${e.id} settled from the proof of a ${e.amount} ${asset} payment`.replace("  ", " ");
  return `${e.kind} on ${e.source}`;
}

function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 90) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86_400 * 2) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86_400)} days ago`;
}
