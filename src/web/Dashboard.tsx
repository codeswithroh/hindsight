import {
  Activity as ActivityIcon,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Blocks,
  CandlestickChart,
  CircleCheck,
  Command,
  FilePlus2,
  FileText,
  Globe,
  Handshake,
  Layers,
  LayoutDashboard,
  Network,
  Receipt,
  Search,
  ShieldCheck,
  Timer,
  VenetianMask,
  Wallet,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import demo from "../../deployments/demo.json";
import deployment from "../../deployments/testnet.json";
import mainnetTrust from "../core/trust-mainnet.json";
import { expert, short, type NetworkName, type Status } from "./api.ts";
import { Checkout } from "./Checkout.tsx";
import { Fool } from "./Fool.tsx";
import { History } from "./History.tsx";
import { Prices } from "./Prices.tsx";
import { Promises } from "./Promises.tsx";
import { Prove } from "./Prove.tsx";
import { A, navigate, useLocation } from "./router.tsx";
import { ago, CardHead, Count, EASE, rise, Skeleton, usePoll, ViewHead } from "./ui.tsx";

interface Activity {
  kind: "certified" | "opened" | "paid" | string;
  source: "testnet" | "mainnet" | "checkout" | "tape" | "pledge";
  ledger: number;
  at: string;
  tx: string;
  id?: number;
  memo?: string;
  amount?: string;
  price?: string;
}

interface Day {
  day: string;
  certified: number;
  opened: number;
  paid: number;
}

interface ActivityReport {
  events: Activity[];
  days: Day[];
  settled: number;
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
  { path: "/app", label: "Overview", icon: LayoutDashboard, title: "Overview" },
  { path: "/app/prove", label: "Prove", icon: ShieldCheck, title: "Prove a transaction" },
  { path: "/app/fool", label: "Try to fool it", icon: VenetianMask, title: "Try to fool it" },
  { path: "/app/checkout", label: "Checkout", icon: Receipt, title: "Checkout" },
  { path: "/app/prices", label: "Prices", icon: CandlestickChart, title: "Prices" },
  { path: "/app/promises", label: "Promises", icon: Handshake, title: "Promises" },
  { path: "/app/history", label: "ZK history", icon: Layers, title: "ZK history" },
];

const CONTRACTS = [
  { label: "Mainnet registry", id: deployment.registries.mainnet },
  { label: "Testnet registry", id: deployment.registries.testnet },
  { label: "Checkout", id: deployment.checkout },
  { label: "Tape, prices", id: deployment.tape },
  { label: "Pledge, promises", id: deployment.pledge },
];

function Mark() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className="d-mark">
      <rect x="1.5" y="1.5" width="29" height="29" rx="4" />
      <circle cx="16" cy="16" r="8.5" />
      <path d="M12 16.3l2.9 2.9 5.4-6" />
    </svg>
  );
}

export function Dashboard({ path }: { path: string }) {
  const { search } = useLocation();
  const status = usePoll<Status>("/status", 8_000);
  const [palette, setPalette] = useState(false);
  const view = VIEWS.find((v) => v.path === path) ?? VIEWS[0]!;

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((p) => !p);
      } else if (e.key === "Escape") setPalette(false);
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);

  return (
    <div className="d">
      <Sidebar path={view.path} status={status} />
      <div className="d-main">
        <header className="d-top">
          <nav className="d-crumbs" aria-label="Breadcrumb">
            <A href="/">Hindsight</A>
            <span aria-hidden="true">/</span>
            <span aria-current="page">{view.title}</span>
          </nav>
          <button className="d-search" onClick={() => setPalette(true)}>
            <Search size={15} />
            <span>Search, or paste a transaction hash</span>
            <kbd><Command size={11} />K</kbd>
          </button>
          <A className="d-btn d-btn-primary" href="/app/prove">
            <ShieldCheck size={16} />
            Prove
          </A>
        </header>
        <AnimatePresence mode="wait" initial={false}>
          <motion.main
            key={path + search}
            className="d-view"
            initial={{ opacity: 0, y: 14, filter: "blur(4px)" }}
            animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
            exit={{ opacity: 0, y: -8, filter: "blur(4px)" }}
            transition={{ duration: 0.32, ease: EASE }}
          >
            <View path={path} status={status} />
          </motion.main>
        </AnimatePresence>
      </div>
      <AnimatePresence>{palette && <Palette onClose={() => setPalette(false)} />}</AnimatePresence>
    </div>
  );
}

function View({ path, status }: { path: string; status?: Status }) {
  if (path === "/app/prove") return <Prove />;
  if (path === "/app/fool") return <Fool />;
  if (path === "/app/checkout") return <Checkout />;
  if (path === "/app/prices") return <Prices />;
  if (path === "/app/promises") return <Promises />;
  if (path === "/app/history") return <History />;
  return <Overview status={status} />;
}

/* ------------------------------------------------------------ Sidebar --- */

function Sidebar({ path, status }: { path: string; status?: Status }) {
  const testnet = status?.networks.find((n) => n.network === "testnet");
  const mainnet = status?.networks.find((n) => n.network === "mainnet");
  return (
    <aside className="d-side">
      <A className="d-brand" href="/">
        <Mark />
        Hindsight
      </A>
      <nav className="d-nav" aria-label="App">
        {VIEWS.map((v) => {
          const on = v.path === path;
          return (
            <A key={v.path} href={v.path} aria-label={v.label} title={v.label} aria-current={on ? "page" : undefined}>
              {on && <motion.span layoutId="d-nav-ink" className="d-nav-ink" transition={{ type: "spring", stiffness: 420, damping: 36 }} />}
              <v.icon size={17} />
              <span>{v.label}</span>
            </A>
          );
        })}
      </nav>
      <div className="d-side-group">
        <p className="d-side-label">Contracts on testnet</p>
        {CONTRACTS.map((c) => (
          <a key={c.id} className="d-side-link" href={expert("testnet", "contract", c.id)} target="_blank" rel="noreferrer">
            <Blocks size={15} />
            <span>{c.label}</span>
            <ArrowUpRight size={13} className="d-side-out" />
          </a>
        ))}
      </div>
      <div className="d-live" aria-live="off">
        <p className="d-side-label">Latest ledgers</p>
        <p className="d-live-row">
          <span className={testnet ? "d-dot on" : "d-dot"} />
          Testnet
          <Count value={testnet?.latest} prefix="#" className="d-live-n" />
        </p>
        <p className="d-live-row">
          <span className={mainnet ? "d-dot on" : "d-dot"} />
          Mainnet
          <Count value={mainnet?.latest} prefix="#" className="d-live-n" />
        </p>
      </div>
      <A className="d-side-link d-back" href="/">
        <ArrowLeft size={15} />
        <span>Back to the site</span>
      </A>
    </aside>
  );
}

/* ------------------------------------------------------------ Palette --- */

function Palette({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const invoices = usePoll<{ invoices: InvoiceRow[] }>("/invoices", 60_000);
  useEffect(() => input.current?.focus(), []);

  const items = useMemo(() => {
    const text = q.trim().toLowerCase();
    if (/^[0-9a-f]{64}$/.test(text)) {
      return [
        { icon: ShieldCheck, label: `Prove ${short(text, 6)} on mainnet`, hint: "Mainnet", go: `/app/prove?network=mainnet&tx=${text}&run=1` },
        { icon: ShieldCheck, label: `Prove ${short(text, 6)} on testnet`, hint: "Testnet", go: `/app/prove?network=testnet&tx=${text}&run=1` },
      ];
    }
    const all = [
      { icon: LayoutDashboard, label: "Overview", go: "/app" },
      { icon: ShieldCheck, label: "Prove a transaction", go: "/app/prove" },
      { icon: Globe, label: "Prove the demo mainnet payment", hint: `${Number(demo.mainnet.payment.amount)} ${demo.mainnet.payment.asset}`, go: `/app/prove?network=mainnet&tx=${demo.mainnet.transaction}&run=1` },
      { icon: VenetianMask, label: "Try to fool the contract with a forged payment", go: "/app/fool" },
      { icon: FilePlus2, label: "Open an invoice", go: "/app/checkout" },
      { icon: CandlestickChart, label: "Prices from proven trades", go: "/app/prices" },
      { icon: Handshake, label: "Promise a payment with a bond", go: "/app/promises" },
      { icon: Layers, label: "ZK history: ledgers certified by proofs", go: "/app/history" },
      ...(invoices?.invoices ?? []).map((i) => ({ icon: FileText, label: `Invoice ${i.id}: ${i.title}`, hint: i.paid ? "Paid" : "Open", go: `/app/checkout?invoice=${i.id}` })),
      { icon: ArrowLeft, label: "Back to the site", go: "/" },
    ];
    const words = text.split(/\s+/).filter(Boolean);
    return all.filter((b) => words.every((w) => b.label.toLowerCase().includes(w)));
  }, [q, invoices]);

  useEffect(() => setSel(0), [q]);
  const choose = (i: number) => {
    const it = items[i];
    if (!it) return;
    onClose();
    navigate(it.go);
  };

  return (
    <motion.div className="d-pal-back" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }} onMouseDown={onClose}>
      <motion.div
        className="d-pal"
        role="dialog"
        aria-modal="true"
        aria-label="Search"
        initial={{ opacity: 0, y: -12, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: -8, scale: 0.98 }}
        transition={{ duration: 0.22, ease: EASE }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <label className="d-pal-in">
          <Search size={17} />
          <input
            ref={input}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search, or paste a transaction hash"
            spellCheck={false}
            role="combobox"
            aria-expanded="true"
            aria-controls="pal-list"
            aria-activedescendant={`pal-${sel}`}
            onKeyDown={(e) => {
              if (e.key === "Escape") onClose();
              else if (e.key === "ArrowDown") {
                e.preventDefault();
                setSel((s) => Math.min(items.length - 1, s + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setSel((s) => Math.max(0, s - 1));
              } else if (e.key === "Enter") choose(sel);
            }}
          />
          <kbd>Esc</kbd>
        </label>
        <ul className="d-pal-list" role="listbox" id="pal-list">
          {items.length === 0 && <li className="d-pal-empty">Nothing matches. A transaction hash is 64 hexadecimal characters.</li>}
          {items.map((it, i) => (
            <li key={it.go + it.label} id={`pal-${i}`} role="option" aria-selected={i === sel} onMouseEnter={() => setSel(i)} onClick={() => choose(i)}>
              <it.icon size={16} />
              <span>{it.label}</span>
              {"hint" in it && it.hint && <em>{it.hint}</em>}
              <ArrowRight size={14} className="d-pal-go" />
            </li>
          ))}
        </ul>
      </motion.div>
    </motion.div>
  );
}

/* ------------------------------------------------------------ Overview --- */

function Overview({ status }: { status?: Status }) {
  const activity = usePoll<ActivityReport>("/activity", 20_000);
  const invoices = usePoll<{ count: number; invoices: InvoiceRow[] }>("/invoices", 20_000);
  const net = (n: NetworkName) => status?.networks.find((s) => s.network === n);

  return (
    <>
      <ViewHead
        title="Overview"
        actions={
          <>
            <A className="d-btn d-btn-light" href="/app/checkout"><FilePlus2 size={16} />Open an invoice</A>
            <A className="d-btn d-btn-ink" href="/app/prove"><ShieldCheck size={16} />Prove a transaction</A>
          </>
        }
      >
        What the registries have certified and what Checkout has settled, read live from testnet.
      </ViewHead>

      <section className="d-kpis" aria-label="Totals">
        <Kpi i={0} icon={Globe} label="Mainnet certified" value={net("mainnet")?.newest} prefix="#" note="Newest mainnet ledger on the registry" href={expert("testnet", "contract", deployment.registries.mainnet)} />
        <Kpi i={1} icon={Network} label="Testnet certified" value={net("testnet")?.newest} prefix="#" note="Newest testnet ledger on the registry" href={expert("testnet", "contract", deployment.registries.testnet)} />
        <Kpi i={2} icon={Receipt} label="Invoices opened" value={status?.invoices} note="On the Checkout contract" href={expert("testnet", "contract", deployment.checkout)} />
        <Kpi i={3} icon={CircleCheck} label="Settled from proofs" value={activity?.settled} note="Invoices paid and proven" />
      </section>

      <div className="d-grid d-grid-chart">
        <motion.section className="d-card" {...rise(4)} aria-labelledby="chart-title">
          <CardHead icon={ActivityIcon} id="chart-title" title="Contract events" note="Since launch, from the contracts' own events" />
          <Chart days={activity?.days} />
        </motion.section>
        <motion.section className="d-card" {...rise(5)} aria-labelledby="archive-title">
          <CardHead icon={Timer} id="archive-title" title="History archive" note="A proof waits for its ledger's checkpoint" />
          <div className="d-gauges">
            <Gauge label="Mainnet" s={net("mainnet")} />
            <Gauge label="Testnet" s={net("testnet")} />
          </div>
        </motion.section>
      </div>

      <div className="d-grid d-grid-feed">
        <motion.section className="d-card" {...rise(6)} aria-labelledby="feed-title">
          <Feed events={activity?.events} invoices={invoices?.invoices} />
        </motion.section>
        <div className="d-stack">
          <motion.section className="d-card" {...rise(7)} aria-labelledby="inv-title">
            <CardHead icon={Receipt} id="inv-title" title="Invoices" note="Newest first" action={<A className="d-link" href="/app/checkout">Open one <ArrowRight size={13} /></A>} />
            <Invoices rows={invoices?.invoices} />
          </motion.section>
          <motion.section className="d-card" {...rise(8)} aria-labelledby="trust-title">
            <CardHead icon={ShieldCheck} id="trust-title" title="Mainnet trust set" note={`Validators that signed ledger ${(demo.mainnet.ledger + 1).toLocaleString("en-US")} in the demo proof`} />
            <Trust />
          </motion.section>
        </div>
      </div>
    </>
  );
}

function Kpi({ i, icon: Icon, label, value, prefix, note, href }: { i: number; icon: typeof Search; label: string; value?: number; prefix?: string; note: string; href?: string }) {
  const body = (
    <>
      <span className="d-kpi-top">
        <span className="d-ico"><Icon size={16} /></span>
        {label}
        {href && <ArrowUpRight size={14} className="d-kpi-out" />}
      </span>
      <Count value={value} prefix={prefix} className="d-kpi-n" />
      <span className="d-kpi-note">{note}</span>
    </>
  );
  return (
    <motion.div className="d-kpi" {...rise(i)}>
      {href ? <a href={href} target="_blank" rel="noreferrer">{body}</a> : <div>{body}</div>}
    </motion.div>
  );
}

const KINDS = [
  { kind: "certified", label: "Ledgers certified", cls: "k-cert" },
  { kind: "opened", label: "Invoices opened", cls: "k-open" },
  { kind: "paid", label: "Invoices settled", cls: "k-paid" },
] as const;

const DAY = 86_400_000;
const COLUMNS = { min: 7, max: 14 };
const dayName = (t: number, options: Intl.DateTimeFormatOptions) => new Date(t).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", ...options });

function columns(active: Day[] = []) {
  const today = Math.floor(Date.now() / DAY) * DAY;
  const first = active[0] ? Date.parse(active[0].day) : today;
  const span = Math.max(COLUMNS.min, (today - first) / DAY + 1);
  const width = Math.ceil(span / COLUMNS.max);
  const count = Math.ceil(span / width);
  const start = today - (count * width - 1) * DAY;
  return Array.from({ length: count }, (_, i) => {
    const from = start + i * width * DAY;
    const to = from + (width - 1) * DAY;
    const counts: Record<string, number> = { certified: 0, opened: 0, paid: 0 };
    for (const d of active) {
      const at = Date.parse(d.day);
      if (at < from || at > to) continue;
      for (const k of KINDS) counts[k.kind]! += d[k.kind];
    }
    const label = dayName(from, {});
    return { label, long: width === 1 ? dayName(from, { weekday: "long" }) : `${label} to ${dayName(to, {})}`, counts };
  });
}

function Chart({ days: active }: { days?: Day[] }) {
  const [hover, setHover] = useState<number>();
  const days = useMemo(() => columns(active), [active]);
  const sum = (d: (typeof days)[number]) => d.counts.certified! + d.counts.opened! + d.counts.paid!;
  const max = Math.max(4, ...days.map(sum));
  const total = days.reduce((n, d) => n + sum(d), 0);

  return (
    <div className="d-chart">
      <div className="d-chart-legend">
        {KINDS.map((k) => (
          <span key={k.kind}><i className={k.cls} />{k.label}</span>
        ))}
        <b>{active ? `${total} events` : "…"}</b>
      </div>
      <div className="d-chart-plot" onMouseLeave={() => setHover(undefined)}>
        {[0.5, 1].map((g) => (
          <span key={g} className="d-chart-grid" style={{ bottom: `calc(22px + (100% - 22px) * ${g})` }}><em>{Math.round(max * g)}</em></span>
        ))}
        {days.map((d, i) => (
          <div key={i} className={`d-chart-col ${hover === i ? "on" : ""}`} onMouseEnter={() => setHover(i)}>
            <div className="d-chart-bar">
              {KINDS.map((k, ki) => (
                <motion.i
                  key={k.kind}
                  className={k.cls}
                  initial={{ height: 0 }}
                  animate={{ height: `${(d.counts[k.kind]! / max) * 100}%` }}
                  transition={{ duration: 0.8, ease: EASE, delay: 0.2 + i * 0.05 + ki * 0.04 }}
                />
              ))}
            </div>
            <span className="d-chart-x">{days.length <= COLUMNS.min || (days.length - 1 - i) % 2 === 0 ? d.label : ""}</span>
            <AnimatePresence>
              {hover === i && (
                <motion.div className={`d-tip ${i > days.length / 2 ? "left" : ""}`} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 4 }} transition={{ duration: 0.15 }}>
                  <b>{d.long}</b>
                  {KINDS.map((k) => (
                    <span key={k.kind}><i className={k.cls} />{k.label}<em>{d.counts[k.kind]}</em></span>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Where the archive stands: a checkpoint every 64 ledgers, about every six minutes. */
function Gauge({ label, s }: { label: string; s?: Status["networks"][number] }) {
  const into = s ? (s.latest + 1) % 64 : 0;
  const left = 64 - into;
  const lag = s ? s.latest - s.archived : 0;
  const R = 42;
  const C = 2 * Math.PI * R;
  return (
    <div className="d-gauge">
      <div className="d-gauge-dial">
        <svg viewBox="0 0 110 110" aria-hidden="true">
          <circle cx="55" cy="55" r={R} className="d-gauge-bg" />
          <motion.circle
            cx="55"
            cy="55"
            r={R}
            className="d-gauge-fg"
            strokeDasharray={C}
            initial={{ strokeDashoffset: C }}
            animate={{ strokeDashoffset: C * (1 - into / 64) }}
            transition={{ duration: 1, ease: EASE }}
            transform="rotate(-90 55 55)"
          />
          {Array.from({ length: 16 }, (_, i) => (
            <line key={i} x1="55" y1="0.5" x2="55" y2={i % 4 ? 3 : 5} transform={`rotate(${i * 22.5} 55 55)`} className="d-gauge-tick" />
          ))}
        </svg>
        <div className="d-gauge-in">
          <b>{s ? into : "…"}<small>/64</small></b>
          <span>{label}</span>
        </div>
      </div>
      <p>
        {s ? (
          <>
            Next checkpoint in <b>{left}</b> ledgers, about {Math.max(1, Math.round((left * 5.6) / 60))} min.
            <br />
            Archive published to #{s.archived.toLocaleString("en-US")}, {lag} ledgers behind.
          </>
        ) : (
          "Reading the archive…"
        )}
      </p>
    </div>
  );
}

const FILTERS = [
  { key: "all", label: "All" },
  { key: "certified", label: "Certified" },
  { key: "invoices", label: "Invoices" },
] as const;

function Feed({ events, invoices }: { events?: Activity[]; invoices?: InvoiceRow[] }) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["key"]>("all");
  const shown = (events ?? []).filter((e) => filter === "all" || (filter === "certified" ? e.kind === "certified" : e.source === "checkout"));
  return (
    <>
      <CardHead
        icon={ActivityIcon}
        id="feed-title"
        title="Activity"
        note="Events from the contracts"
        action={
          <div className="d-seg" role="tablist" aria-label="Filter">
            {FILTERS.map((f) => (
              <button key={f.key} role="tab" aria-selected={filter === f.key} onClick={() => setFilter(f.key)}>
                {filter === f.key && <motion.span layoutId="feed-ink" className="d-seg-ink" transition={{ type: "spring", stiffness: 420, damping: 36 }} />}
                <span>{f.label}</span>
              </button>
            ))}
          </div>
        }
      />
      {!events ? (
        <Skeleton rows={6} />
      ) : shown.length === 0 ? (
        <p className="d-empty">Nothing here yet. <A href="/app/prove">Prove a transaction</A> to certify its ledger.</p>
      ) : (
        <ol className="d-feed">
          <AnimatePresence initial={false} mode="popLayout">
            {shown.map((e, i) => {
              const Icon = e.kind === "certified" ? ShieldCheck : e.kind === "opened" ? FilePlus2 : e.kind === "priced" ? CandlestickChart : e.source === "pledge" ? Handshake : Wallet;
              return (
                <motion.li
                  key={`${e.tx}-${e.kind}-${e.id ?? e.ledger}`}
                  layout
                  initial={{ opacity: 0, x: -10 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 10 }}
                  transition={{ duration: 0.3, ease: EASE, delay: Math.min(i, 10) * 0.02 }}
                  className={`f-${e.kind}`}
                >
                  <span className="d-feed-ico"><Icon size={15} /></span>
                  <span className="d-feed-what">
                    {describe(e, invoices)}
                    <small>{ago(e.at)}</small>
                  </span>
                  <a className="d-feed-tx" href={expert("testnet", "tx", e.tx)} target="_blank" rel="noreferrer">
                    {short(e.tx, 4)}
                    <ArrowUpRight size={12} />
                  </a>
                </motion.li>
              );
            })}
          </AnimatePresence>
        </ol>
      )}
    </>
  );
}

function Invoices({ rows }: { rows?: InvoiceRow[] }) {
  if (!rows) return <Skeleton rows={4} />;
  if (rows.length === 0) return <p className="d-empty">No invoices yet. <A href="/app/checkout">Open the first one.</A></p>;
  const open = (id: number) => navigate(`/app/checkout?invoice=${id}`);
  return (
    <table className="d-table">
      <thead>
        <tr>
          <th scope="col">No.</th>
          <th scope="col">For</th>
          <th scope="col" className="r">Amount</th>
          <th scope="col" className="d-hide-s">Memo</th>
          <th scope="col">State</th>
        </tr>
      </thead>
      <tbody>
        {rows.slice(0, 6).map((i) => (
          <tr key={i.id} onClick={() => open(i.id)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && open(i.id)} aria-label={`Invoice ${i.id}, ${i.title}`}>
            <td className="m">{i.id}</td>
            <td>{i.title}</td>
            <td className="r m">{i.amountText} {i.asset.code || "XLM"}</td>
            <td className="m d-hide-s">{i.memo}</td>
            <td>
              <span className={i.paid ? "d-pill ok" : "d-pill"}>
                {i.paid ? <CircleCheck size={12} /> : <Timer size={12} />}
                {i.paid ? "Paid" : "Open"}
              </span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Trust() {
  const signed = new Set(demo.mainnet.votes.map((v) => v.node));
  return (
    <ul className="d-trust">
      {mainnetTrust.orgs.map((o, i) => {
        const n = o.validators.filter((v) => signed.has(v)).length;
        return (
          <motion.li
            key={o.name}
            className={n >= o.threshold ? "ok" : ""}
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ delay: 0.4 + i * 0.04, duration: 0.3 }}
            title={`${o.name}: ${n} of ${o.validators.length} validators signed`}
          >
            <span className="d-trust-name">{o.name}</span>
            <span className="d-trust-dots" aria-label={`${n} of ${o.validators.length} signed`}>
              {o.validators.map((v) => <i key={v} className={signed.has(v) ? "on" : ""} />)}
            </span>
          </motion.li>
        );
      })}
    </ul>
  );
}

function describe(e: Activity, invoices?: InvoiceRow[]): string {
  const asset = invoices?.find((i) => i.id === e.id)?.asset.code || "XLM";
  if (e.kind === "certified") return `Certified ${e.source} ledger ${e.ledger.toLocaleString("en-US")}`;
  if (e.kind === "opened") return `Invoice ${e.id} opened with memo ${e.memo}`;
  if (e.kind === "paid") return `Invoice ${e.id} settled from the proof of a ${e.amount} ${asset} payment`;
  if (e.kind === "priced") return `Feed ${e.id} priced at ${(Number(e.price) / 1e14).toFixed(5)} from ledger ${e.ledger.toLocaleString("en-US")}`;
  if (e.kind === "promised") return `Promise ${e.id} made, bond locked`;
  if (e.kind === "kept") return `Promise ${e.id} kept, bond returned`;
  if (e.kind === "broken") return `Promise ${e.id} broken, bond paid out`;
  return `${e.kind} on ${e.source}`;
}
