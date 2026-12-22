// Small pieces the dashboard views share.

import { Check, Copy, type LucideIcon } from "lucide-react";
import { animate, motion, useInView } from "motion/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "./api.ts";
import { stills, type View } from "./halftone.ts";

export const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Polls an API path while the page is open. */
export function usePoll<T>(path: string, ms: number): T | undefined {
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

/** A number that rolls to its new value. */
export function Count({ value, prefix = "", className }: { value?: number; prefix?: string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef<number | undefined>(undefined);
  const inView = useInView(ref, { once: true });
  useEffect(() => {
    const el = ref.current;
    if (!el || value === undefined || !inView) return;
    const from = shown.current ?? (reduced() ? value : Math.max(0, value - Math.min(value, 400)));
    shown.current = value;
    if (from === value) {
      el.textContent = prefix + value.toLocaleString("en-US");
      return;
    }
    const a = animate(from, value, {
      duration: 1.1,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (v) => (el.textContent = prefix + Math.round(v).toLocaleString("en-US")),
    });
    return () => a.stop();
  }, [value, inView, prefix]);
  return <span ref={ref} className={className}>{value === undefined ? "…" : ""}</span>;
}

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="d-copy"
      aria-label={done ? "Copied" : `${label}: ${text}`}
      title={done ? "Copied" : label}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        navigator.clipboard?.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1300);
      }}
    >
      {done ? <Check size={14} /> : <Copy size={14} />}
    </button>
  );
}

export function ago(iso: string | number): string {
  const t = typeof iso === "number" ? iso : Date.parse(iso);
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 90) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86_400 * 2) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86_400)} days ago`;
}

const BANNER: View = { cam: [0, 1.6, 0], target: [0, 1.35, 6], seal: [-0.34, 0.12, 1], sealSize: 0.22, fov: 1.5, reveal: 1, signed: 7, exposure: 1.05 };
let banner: Promise<string> | undefined;

/** The halftone strip behind each view's title, drawn once per visit. */
export function useBanner(): string | undefined {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    banner ??= stills([{ view: BANNER, width: 1600, height: 300, cell: 3.5, time: 9 }]).then((u) => u[0] ?? "").catch(() => "");
    let live = true;
    banner.then((u) => live && setUrl(u));
    return () => {
      live = false;
    };
  }, []);
  return url;
}

export const EASE = [0.22, 1, 0.36, 1] as const;

export function ViewHead({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  const bg = useBanner();
  return (
    <header className="d-banner">
      <motion.div className="d-banner-bg" style={bg ? { backgroundImage: `url(${bg})` } : undefined} initial={{ scale: 1.06, opacity: 0.6 }} animate={{ scale: 1, opacity: 1 }} transition={{ duration: 1.2, ease: EASE }} />
      <div className="d-banner-in">
        <h1 className="d-title">{title}</h1>
        <p>{children}</p>
      </div>
      {actions && <div className="d-banner-actions">{actions}</div>}
    </header>
  );
}

export const rise = (i: number) => ({
  initial: { opacity: 0, y: 16 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.5, ease: EASE, delay: 0.05 + i * 0.06 },
});

export function CardHead({ icon: Icon, id, title, note, action }: { icon: LucideIcon; id?: string; title: string; note?: string; action?: ReactNode }) {
  return (
    <header className="d-card-head">
      <span className="d-ico"><Icon size={16} /></span>
      <div>
        <h2 id={id}>{title}</h2>
        {note && <p>{note}</p>}
      </div>
      {action}
    </header>
  );
}

export function Skeleton({ rows }: { rows: number }) {
  return (
    <div className="d-skel" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => <i key={i} style={{ animationDelay: `${i * 0.08}s` }} />)}
    </div>
  );
}

