import Lenis from "lenis";
import { AnimatePresence, motion, useInView, useMotionValueEvent, useScroll, useTransform, type Variants } from "motion/react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import apps from "../../deployments/apps.json";
import demo from "../../deployments/demo.json";
import deployment from "../../deployments/testnet.json";
import mainnetTrust from "../core/trust-mainnet.json";
import { BIG_LIE, REAL, reason, refusalLabel, useFool } from "./fool.ts";
import { api, expert, short, type Status } from "./api.ts";
import { Halftone, stills, type View } from "./halftone.ts";
import { A } from "./router.tsx";
import "./landing.css";

const SOURCE = "https://github.com/codeswithroh/hindsight";
const ORGS = mainnetTrust.orgs.map((o) => o.name);
const SIGNED = [...new Set(demo.mainnet.votes.map((v) => v.org))];
const AMOUNT = Number(demo.mainnet.payment.amount).toLocaleString("en-US", { maximumFractionDigits: 2 });
const PAID = `${AMOUNT} ${demo.mainnet.payment.asset}`;
const HEADER_HASH = demo.mainnet.headerHash;
const EASE = [0.22, 1, 0.36, 1] as const;
// Stand-in hashes for the other rows of the results diagram.
const FILLER = ["9a41c07be2d35f8811ac", "3e0fd96a21b7c4e0d5f2", "c58b1e7740a9d2f31b6e", "71d2a8f0c3e94b56a0d7", "", "e6b4093fd1a87c25e94b", "28fa7d6c1b03e9f4a5c1"];

let lenis: Lenis | undefined;
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Scrolls smoothly to a section of the page. */
function go(id: string) {
  const el = document.getElementById(id);
  if (!el) return;
  if (lenis) lenis.scrollTo(el, { offset: -72, duration: 1.4 });
  else el.scrollIntoView({ behavior: reduced() ? "auto" : "smooth" });
}

function Jump({ to, children, className }: { to: string; children: ReactNode; className?: string }) {
  return (
    <a
      href={`#${to}`}
      className={className}
      onClick={(e) => {
        e.preventDefault();
        go(to);
      }}
    >
      {children}
    </a>
  );
}

const rise: Variants = {
  hidden: { opacity: 0, y: 28 },
  shown: (i: number = 0) => ({ opacity: 1, y: 0, transition: { duration: 0.9, ease: EASE, delay: i * 0.08 } }),
};

function Rise({ children, i = 0, className, as = "div" }: { children: ReactNode; i?: number; className?: string; as?: "div" | "li" | "header" }) {
  const C = motion[as];
  return (
    <C className={className} variants={rise} custom={i} initial="hidden" whileInView="shown" viewport={{ once: true, margin: "-12% 0px" }}>
      {children}
    </C>
  );
}

export function Landing() {
  const [ready, setReady] = useState(() => reduced() || sessionStorage.getItem("hs-intro") === "1");
  useEffect(() => {
    if (reduced()) return;
    lenis = new Lenis({ lerp: 0.09, smoothWheel: true });
    if (!ready) lenis.stop();
    let raf = 0;
    const loop = (t: number) => {
      lenis?.raf(t);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    if (location.hash) setTimeout(() => go(location.hash.slice(1)), 300);
    return () => {
      cancelAnimationFrame(raf);
      lenis?.destroy();
      lenis = undefined;
    };
  }, []);
  useEffect(() => {
    if (ready) lenis?.start();
  }, [ready]);

  return (
    <div className="lp">
      <AnimatePresence>{!ready && <Preloader onDone={() => setReady(true)} />}</AnimatePresence>
      <Nav />
      <section className="lp-top">
        <Strip />
        <Flight ready={ready} />
      </section>
      <main className="lp-frame">
        <Intro />
        <Dare />
        <Bento />
        <Story />
        <CheckoutBand />
        <Fixes />
      </main>
      <Cloud />
      <main className="lp-frame">
        <Evidence />
        <Developers />
        <Contracts />
      </main>
      <Closing />
      <Footer />
      <Dock />
    </div>
  );
}

/* ---------------------------------------------------------- Preloader --- */

function Preloader({ onDone }: { onDone: () => void }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    const t0 = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const k = Math.min(1, (now - t0) / 1500);
      setN(Math.round(100 * (1 - Math.pow(1 - k, 3))));
      if (k < 1) raf = requestAnimationFrame(tick);
      else
        setTimeout(() => {
          sessionStorage.setItem("hs-intro", "1");
          onDone();
        }, 220);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [onDone]);
  const org = ORGS[Math.min(ORGS.length - 1, Math.floor((n / 100) * ORGS.length))];
  return (
    <motion.div className="pre" exit={{ clipPath: "inset(0 0 100% 0)" }} transition={{ duration: 0.9, ease: [0.76, 0, 0.24, 1] }} aria-hidden="true">
      <div className="pre-ring" style={{ "--n": n } as React.CSSProperties} />
      <p className="pre-what">Checking signatures<br /><b>{org}</b></p>
      <p className="pre-n px">{n}%</p>
    </motion.div>
  );
}

/* --------------------------------------------------------------- Text --- */

/** A line whose letters assemble as it scrolls into view (or as `p` runs). */
function Chars({ text, scrub = true }: { text: string; scrub?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start 0.95", "start 0.5"] });
  useMotionValueEvent(scrollYProgress, "change", (v) => {
    if (scrub) ref.current?.style.setProperty("--p", String(v));
  });
  useEffect(() => {
    ref.current?.style.setProperty("--p", reduced() ? "1" : String(scrub ? scrollYProgress.get() : 0));
  }, []);
  const words = text.split(" ");
  const n = text.replace(/ /g, "").length;
  let i = 0;
  return (
    <span ref={ref} className="chars" aria-label={text}>
      {words.map((w, wi) => (
        <span key={wi} className="w" aria-hidden="true">
          {[...w].map((c) => (
            <span key={i} className="c" style={{ "--d": ((i++ / n) * 0.6).toFixed(3) } as React.CSSProperties}>{c}</span>
          ))}
          {wi < words.length - 1 ? " " : ""}
        </span>
      ))}
    </span>
  );
}

/* ---------------------------------------------------------------- Nav --- */

function Mark() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className="lp-mark">
      <rect x="1.5" y="1.5" width="29" height="29" rx="4" />
      <circle cx="16" cy="16" r="8.5" />
      <path d="M12 16.3l2.9 2.9 5.4-6" />
    </svg>
  );
}

function Nav() {
  const [solid, setSolid] = useState(false);
  useEffect(() => {
    const on = () => setSolid(scrollY > 40);
    on();
    addEventListener("scroll", on, { passive: true });
    return () => removeEventListener("scroll", on);
  }, []);
  return (
    <header className={`lp-nav ${solid ? "is-solid" : ""}`}>
      <div className="lp-nav-in">
        <a className="lp-brand" href="/" onClick={(e) => { e.preventDefault(); lenis ? lenis.scrollTo(0, { duration: 1.2 }) : scrollTo({ top: 0, behavior: "smooth" }); }}>
          <Mark />
          Hindsight
        </a>
        <nav aria-label="Sections">
          <Jump to="how">How it works</Jump>
          <Jump to="fool">Try to fool it</Jump>
          <Jump to="checkout">Checkout</Jump>
          <Jump to="fixes">What it fixes</Jump>
          <Jump to="developers">Developers</Jump>
          <Jump to="evidence">Evidence</Jump>
          <a href={SOURCE}>Source</a>
        </nav>
        <div className="lp-nav-cta">
          <A className="btn btn-light" href="/app">Open the app</A>
          <A className="btn btn-dark" href="/app/prove">Prove a transaction</A>
        </div>
      </div>
    </header>
  );
}

function Strip() {
  const initials = (n: string) => n.split(/\s+/).map((w) => w[0]).join("").slice(0, 2);
  return (
    <div className="lp-strip">
      <div className="lp-strip-in">
        <p className="lp-strip-cell">
          <span className="pill">Live</span>
          Proofs of Stellar history, checked on-chain
        </p>
        <p className="lp-strip-cell">
          <span className="faces" aria-hidden="true">
            {ORGS.slice(0, 4).map((o) => <i key={o}>{initials(o)}</i>)}
          </span>
          Signed by Stellar's tier-1 validators
        </p>
        <div className="lp-marquee" aria-label={`The mainnet trust set: ${ORGS.join(", ")}`}>
          <div className="lp-marquee-track" aria-hidden="true">
            {[...ORGS, ...ORGS].map((o, i) => <span key={i}>{o}</span>)}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------- Flight --- */

const HEADLINE = ["Contracts can't", "see payments.", "Now they can", "check them."];
const GLYPHS = "░▒▓█#@%&*+=<>/\\";

/** Lines that resolve out of noise, one after another. */
function Scramble({ lines, delay = 0.1 }: { lines: string[]; delay?: number }) {
  const [shown, setShown] = useState(() => (reduced() ? lines : lines.map((l) => l.replace(/\S/g, " "))));
  useEffect(() => {
    if (reduced()) return;
    const start = performance.now() + delay * 1000;
    const total = lines.join("").length;
    let raf = 0;
    const tick = (now: number) => {
      const k = Math.max(0, (now - start) / 1400);
      let offset = 0;
      setShown(
        lines.map((line) => {
          const out = [...line].map((ch, i) => {
            const at = (offset + i) / total;
            if (ch === " ") return " ";
            if (k > at + 0.12) return ch;
            if (k > at) return GLYPHS[Math.floor(Math.random() * GLYPHS.length)]!;
            return " ";
          });
          offset += line.length;
          return out.join("");
        }),
      );
      if (k < 1.15) raf = requestAnimationFrame(tick);
      else setShown(lines);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [lines, delay]);
  return (
    <>
      {shown.map((l, i) => (
        <span key={i} className="line">{l}</span>
      ))}
    </>
  );
}

function useLive() {
  const [status, setStatus] = useState<Status>();
  useEffect(() => {
    let live = true;
    const tick = () => api<Status>("/status").then((s) => live && setStatus(s)).catch(() => {});
    tick();
    const t = setInterval(tick, 12_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);
  return status;
}

/** Camera stops along the flight; scroll moves between them. */
const KEYS = [
  { p: 0, y: 1.05, ty: 0.82, ahead: 6, x: 0, sx: -0.46, sy: 0.24, ss: 0.3, fov: 1.25 },
  { p: 0.3, y: 2.6, ty: 3.4, ahead: 6, x: 0, sx: 0.02, sy: 0.4, ss: 0.5, fov: 1.2 },
  { p: 0.58, y: 0.5, ty: 0.55, ahead: 6, x: 0.2, sx: 0.5, sy: 0.45, ss: 0.3, fov: 0.95 },
  { p: 0.84, y: 8.5, ty: 0, ahead: 3.4, x: -0.6, sx: 0, sy: 1, ss: 0.2, fov: 1.15 },
  { p: 1, y: 8.5, ty: 0, ahead: 3.4, x: -0.6, sx: 0, sy: 1, ss: 0.2, fov: 1.15 },
];
const S_CELL = 1.15;
const FLY = 24;

function at(p: number) {
  let i = 0;
  while (i < KEYS.length - 2 && p > KEYS[i + 1]!.p) i++;
  const a = KEYS[i]!, b = KEYS[i + 1]!;
  const k0 = Math.min(1, Math.max(0, (p - a.p) / (b.p - a.p)));
  const k = k0 * k0 * (3 - 2 * k0);
  const mix = (u: number, v: number) => u + (v - u) * k;
  return { y: mix(a.y, b.y), ty: mix(a.ty, b.ty), ahead: mix(a.ahead, b.ahead), x: mix(a.x, b.x), sx: mix(a.sx, b.sx), sy: mix(a.sy, b.sy), ss: mix(a.ss, b.ss), fov: mix(a.fov, b.fov) };
}

const CHAPTERS = [
  { a: 0.16, b: 0.4, rail: "Signed", title: "Every ledger is signed by the validators that closed it.", body: "Stellar's tier-1 organizations sign each ledger as it closes. Hindsight checks those signatures inside a Soroban contract: 7 of 10 organizations, 2 of 3 validators each." },
  { a: 0.44, b: 0.68, rail: "Chained", title: "Every transaction hangs from that signature.", body: "A chain of hashes the network already commits to runs from the signed value to the transaction set, the ledger header, its results, and the transaction itself." },
  { a: 0.74, b: 2, rail: "Proven", title: "So a contract can check yours.", body: "prove_tx hands your contract who paid whom, how much, with which memo, and whether it succeeded." },
];

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

function Flight({ ready }: { ready: boolean }) {
  const section = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const intro = useRef<HTMLDivElement>(null);
  const chapters = useRef<(HTMLDivElement | null)[]>([]);
  const rail = useRef<HTMLDivElement>(null);
  const readyRef = useRef(ready);
  readyRef.current = ready;
  const [failed, setFailed] = useState(false);
  const status = useLive();
  const testnet = status?.networks.find((n) => n.network === "testnet");
  const mainnet = status?.networks.find((n) => n.network === "mainnet");

  useEffect(() => {
    const cv = canvas.current!;
    let ht: Halftone;
    try {
      ht = new Halftone(cv);
    } catch (e) {
      console.error("Halftone:", e);
      setFailed(true);
      return;
    }
    ht.cell = innerWidth < 700 ? 4 : 5;
    const still = reduced();
    const pointer = { x: -1, y: -1, tx: 0, ty: 0, sx: 0, sy: 0, inside: false };
    let visible = true;
    let raf = 0;
    let last = performance.now();
    let shown = 0; // seconds since the page was ready
    let zBase = 0;
    let sp = 0; // smoothed scroll progress

    const progress = () => {
      const r = section.current!.getBoundingClientRect();
      return clamp01(-r.top / Math.max(1, r.height - innerHeight));
    };

    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (readyRef.current) shown += dt;
      const target = progress();
      sp = still ? target : sp + (target - sp) * 0.14;
      const c = at(sp);
      const markOn = clamp01((sp - 0.74) / 0.1);
      zBase += still ? 0 : dt * 0.55 * (1 - 0.9 * markOn);
      pointer.sx += (pointer.tx - pointer.sx) * 0.05;
      pointer.sy += (pointer.ty - pointer.sy) * 0.05;
      const z = zBase + sp * FLY;
      const sway = pointer.sx * 0.5 * (1 - markOn * 0.7);
      const mz = (Math.floor((zBase + FLY + KEYS[3]!.ahead) / S_CELL) + 0.5) * S_CELL;
      const view: View = {
        cam: [c.x + sway, c.y, z],
        target: [c.x + sway + pointer.sx * 0.9, c.ty - pointer.sy * 0.25, z + c.ahead],
        seal: [c.sx, c.sy, 1],
        sealSize: c.ss,
        fov: c.fov,
        reveal: still ? 1 : Math.min(1, shown / 1.4),
        signed: still ? SIGNED.length : Math.min(SIGNED.length, Math.max(0, (shown - 0.6) * 3)),
        exposure: 1,
        mark: [-1.5 * S_CELL, mz],
        markOn,
      };
      ht.resize();
      const dpr = cv.width / cv.clientWidth;
      ht.render(view, still ? 7 : now / 1000, pointer.inside ? { x: pointer.x * dpr, y: pointer.y * dpr } : undefined);

      // Text and rail follow the same progress.
      const out = clamp01((sp - 0.06) / 0.08);
      if (intro.current) {
        intro.current.style.opacity = String(1 - out);
        intro.current.style.transform = `translateY(${-out * 60}px)`;
        intro.current.style.visibility = out >= 1 ? "hidden" : "visible";
      }
      CHAPTERS.forEach((ch, i) => {
        const el = chapters.current[i];
        if (!el) return;
        const pin = clamp01((sp - ch.a) / 0.09);
        const pout = clamp01((sp - (ch.b - 0.05)) / 0.05);
        el.style.setProperty("--p", String(pin));
        el.style.opacity = String(Math.min(clamp01(pin * 3), 1 - pout));
        el.style.transform = `translateY(${-pout * 50}px)`;
        el.style.visibility = pin <= 0 || pout >= 1 ? "hidden" : "visible";
      });
      rail.current?.style.setProperty("--p", sp.toFixed(4));
      if (!still && visible) raf = requestAnimationFrame(frame);
    };
    const kick = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(frame);
    };
    const move = (e: PointerEvent) => {
      const r = cv.getBoundingClientRect();
      pointer.x = e.clientX - r.left;
      pointer.y = e.clientY - r.top;
      pointer.inside = pointer.y >= 0 && pointer.y <= r.height;
      pointer.tx = (pointer.x / r.width - 0.5) * 2;
      pointer.ty = (pointer.y / r.height - 0.5) * 2;
    };
    const leave = () => (pointer.inside = false);
    const io = new IntersectionObserver(([e]) => {
      visible = !!e?.isIntersecting;
      if (visible) kick();
    });
    io.observe(section.current!);
    addEventListener("pointermove", move, { passive: true });
    document.addEventListener("pointerleave", leave);
    const onStill = () => still && kick();
    addEventListener("resize", onStill);
    addEventListener("scroll", onStill, { passive: true });
    kick();
    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
      removeEventListener("pointermove", move);
      document.removeEventListener("pointerleave", leave);
      removeEventListener("resize", onStill);
      removeEventListener("scroll", onStill);
    };
  }, []);

  return (
    <section ref={section} className="flight" aria-label="Introduction">
      <div className="flight-stick">
        {failed ? <div className="lp-hero-fallback" /> : <canvas ref={canvas} className="lp-hero-canvas" aria-hidden="true" />}
        <div className="flight-in">
          <div ref={intro} className="lp-hero-copy">
            <h1 aria-label={HEADLINE.join(" ")}>
              <span aria-hidden="true">{ready ? <Scramble lines={HEADLINE} /> : HEADLINE.map((l) => <span key={l} className="line"> </span>)}</span>
            </h1>
            <motion.p className="lp-lede" initial={{ opacity: 0, y: 14 }} animate={ready ? { opacity: 1, y: 0 } : {}} transition={{ delay: 1.1, duration: 0.9, ease: EASE }}>
              Hindsight proves any Stellar transaction inside a Soroban contract, from the validators' own signatures. No
              oracle, no indexer, no server to trust.
            </motion.p>
            <motion.div className="lp-actions" initial={{ opacity: 0, y: 14 }} animate={ready ? { opacity: 1, y: 0 } : {}} transition={{ delay: 1.3, duration: 0.9, ease: EASE }}>
              <A className="btn btn-light btn-lg" href="/app/prove?fresh=1" title="Picks a mainnet payment from minutes ago and proves it now">Prove a live payment</A>
              <Jump className="btn btn-dark btn-lg" to="fool">Try to fool it</Jump>
            </motion.div>
          </div>
          {CHAPTERS.map((ch, i) => (
            <div key={ch.rail} ref={(el) => { chapters.current[i] = el; }} className={`chapter chapter-${i}`} style={{ visibility: "hidden" }}>
              <h2 className="px">
                {ch.title.split(" ").map((w, wi, all) => (
                  <span key={wi} className="w">
                    {[...w].map((c, ci) => (
                      <span key={ci} className="c" style={{ "--d": (((wi * 6 + ci) / (all.length * 6)) * 0.6).toFixed(3) } as React.CSSProperties}>{c}</span>
                    ))}
                    {wi < all.length - 1 ? " " : ""}
                  </span>
                ))}
              </h2>
              <p>{ch.body}</p>
              {i === 2 && (
                <div className="lp-actions">
                  <A className="btn btn-light btn-lg" href="/app/prove?fresh=1" title="Picks a mainnet payment from minutes ago and proves it now">Prove a live payment</A>
                  <Jump className="btn btn-dark btn-lg" to="intro">See how it works</Jump>
                </div>
              )}
            </div>
          ))}
        </div>
        <div ref={rail} className="rail" aria-hidden="true">
          <i className="rail-fill" />
          {["Start", ...CHAPTERS.map((c) => c.rail)].map((r, i) => (
            <span key={r} style={{ "--at": [0, ...CHAPTERS.map((c) => c.a)][i] } as React.CSSProperties}>{r}</span>
          ))}
        </div>
        <motion.aside className="lp-hud" initial={{ opacity: 0, x: 20 }} animate={ready ? { opacity: 1, x: 0 } : {}} transition={{ delay: 1.6, duration: 0.9, ease: EASE }} aria-label="Live status">
          <p><span className={testnet ? "dot on" : "dot"} />Testnet ledger <b>{testnet ? testnet.latest.toLocaleString("en-US") : "…"}</b></p>
          <p>Mainnet certified <b>#{(mainnet?.newest ?? demo.mainnet.ledger).toLocaleString("en-US")}</b></p>
          <p>Trust set <b>7 of 10 tier-1</b></p>
        </motion.aside>
        <p className="flight-cue" aria-hidden="true">Scroll to fly through a proof</p>
      </div>
    </section>
  );
}

/* --------------------------------------------------------------- Dock --- */

function Dock() {
  const [on, setOn] = useState(false);
  const status = useLive();
  const testnet = status?.networks.find((n) => n.network === "testnet");
  useEffect(() => {
    const check = () => {
      const foot = document.querySelector(".lp-foot")?.getBoundingClientRect();
      const flight = document.querySelector(".flight")?.getBoundingClientRect();
      setOn(!!flight && flight.bottom < innerHeight * 0.6 && !(foot && foot.top < innerHeight - 40));
    };
    check();
    addEventListener("scroll", check, { passive: true });
    return () => removeEventListener("scroll", check);
  }, []);
  return (
    <AnimatePresence>
      {on && (
        <motion.div className="dock" initial={{ y: 90, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 90, opacity: 0 }} transition={{ type: "spring", stiffness: 260, damping: 28 }}>
          <span className="dock-live"><span className={testnet ? "dot on" : "dot"} />Ledger {testnet ? testnet.latest.toLocaleString("en-US") : "…"}</span>
          <A className="btn btn-blue" href="/app/prove">Prove a transaction</A>
          <A className="dock-app" href="/app">Dashboard</A>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/* -------------------------------------------------------------- Cloud --- */

function Cloud() {
  const ref = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start start", "end end"] });
  useMotionValueEvent(scrollYProgress, "change", (v) => stage.current?.style.setProperty("--p", v.toFixed(4)));
  useEffect(() => {
    stage.current?.style.setProperty("--p", reduced() ? "0.62" : String(scrollYProgress.get()));
  }, []);
  const cards = [
    { k: "Mainnet payment", v: PAID, s: short(demo.mainnet.transaction, 6), href: expert("mainnet", "tx", demo.mainnet.transaction) },
    { k: "Signatures checked", v: String(demo.mainnet.votes.length), s: `${SIGNED.length} of 10 organizations` },
    ...demo.mainnet.certifyTransactions.map((tx, i, all) => ({ k: i < all.length - 1 ? `Stage, part ${i + 1}` : "Certify ledger", v: i < all.length - 1 ? "set hashed" : `#${demo.mainnet.ledger.toLocaleString("en-US")}`, s: short(tx, 6), href: expert("testnet", "tx", tx) })),
    { k: "Transaction set", v: `${(demo.mainnet.txSetBytes / 1000).toFixed(1)} kB`, s: "hashed on-chain" },
    { k: "Proved on testnet", v: "Succeeded", s: short(demo.mainnet.prove, 6), href: expert("testnet", "tx", demo.mainnet.prove) },
    { k: `Invoice ${demo.checkout.invoice}`, v: `${demo.checkout.amountXlm} XLM`, s: `memo ${demo.checkout.memo}`, href: expert("testnet", "tx", demo.checkout.payment) },
    { k: "Settled", v: "Paid once", s: short(demo.checkout.settle, 6), href: expert("testnet", "tx", demo.checkout.settle) },
    { k: "Mainnet registry", v: short(deployment.registries.mainnet, 4), s: "on testnet", href: expert("testnet", "contract", deployment.registries.mainnet) },
    { k: "Checkout", v: short(deployment.checkout, 4), s: "on testnet", href: expert("testnet", "contract", deployment.checkout) },
  ];
  // Spread around the centre, near and far, never over the title.
  const spots = [[-34, -22], [30, -26], [-40, 18], [36, 20], [-12, -34], [16, 32], [-30, -4], [40, -6], [-20, 30], [24, -14], [8, 36], [-42, -30]];
  return (
    <section ref={ref} className="cloud" aria-label="The record">
      <div ref={stage} className="cloud-stage">
        <div className="cloud-title">
          <p className="cloud-kicker">Every number on this page is on-chain</p>
          <h2 className="px">Don't take our word for it.</h2>
        </div>
        {cards.map((c, i) => {
          const [x, y] = spots[i % spots.length]!;
          const z0 = -300 - i * (2500 / cards.length);
          const Tag = c.href ? "a" : "div";
          return (
            <Tag key={i} className="ccard" href={c.href} style={{ "--x": x, "--y": y, "--z0": z0 } as React.CSSProperties}>
              <small>{c.k}</small>
              <b>{c.v}</b>
              <code>{c.s}</code>
            </Tag>
          );
        })}
      </div>
    </section>
  );
}

/* -------------------------------------------------------- Intro/Bento --- */

function Intro() {
  return (
    <section className="lp-intro" id="intro">
      <Rise as="header" className="lp-intro-in">
        <h2 className="px"><Chars text="The proof layer for Stellar's history" /></h2>
        <p>
          A Soroban contract can't read a payment an exchange sent, or check what happened on another network. Hindsight
          gives it a registry that certifies ledgers from validator signatures, then proves any transaction in them: who
          paid whom, how much, with which memo, and whether it succeeded.
        </p>
      </Rise>
    </section>
  );
}

function Dare() {
  const [amount, setAmount] = useState(BIG_LIE);
  const fool = useFool();
  const [caught] = fool.attempts;
  const honest = Number(amount) === Number(REAL.amount);
  return (
    <section className="dare" id="fool">
      <Rise className="dare-in">
        <header>
          <h2 className="px"><Chars text="Go on, lie to it." /></h2>
          <p>
            Somebody was paid {REAL.amount} {REAL.asset} on Stellar mainnet. Tell the contract it was more. The real one answers, from testnet, and you don't need a wallet.
          </p>
        </header>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            fool.cheat({ amount, to: REAL.to });
          }}
        >
          <label className="dare-amount">
            <small>They were paid</small>
            <span>
              <input
                value={amount}
                size={Math.max(3, amount.length)}
                inputMode="decimal"
                autoComplete="off"
                aria-label={`Amount in ${REAL.asset}`}
                onChange={(e) => {
                  setAmount(e.target.value.replace(/[^\d.]/g, ""));
                  fool.reset();
                }}
              />
              {REAL.asset}
            </span>
          </label>
          {caught ? (
            <A className="btn btn-light btn-lg" href={`/app/fool?amount=${amount}&run=1`}>Forge the rest of the ledger too</A>
          ) : (
            <button className="btn btn-light btn-lg" disabled={!!fool.busy || honest} title={honest ? "That's the real amount. Change it first." : undefined}>
              {fool.busy ? "Asking the contract…" : "Send the lie"}
            </button>
          )}
        </form>
        <div className="dare-answer" role="status">
          <AnimatePresence mode="wait">
            {fool.error && <motion.p key="error" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>{fool.error}</motion.p>}
            {caught?.verdict.refused && (
              <motion.p key="caught" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.5, ease: EASE }}>
                <motion.b initial={{ scale: 1.8, rotate: -9, opacity: 0 }} animate={{ scale: 1, rotate: -2, opacity: 1 }} transition={{ type: "spring", stiffness: 380, damping: 18 }}>
                  {refusalLabel(caught.verdict)}
                </motion.b>
                {reason(caught.verdict.refused.name)}
              </motion.p>
            )}
          </AnimatePresence>
        </div>
      </Rise>
    </section>
  );
}

/** Still halftone views for the cards, rendered once after load. */
const CARD_VIEWS: View[] = [
  { cam: [2.2, 3.4, 0], target: [3.0, 0, 5], seal: [0.2, 0.5, 1], sealSize: 0.25, fov: 1.1, reveal: 1, signed: 7, exposure: 1.05 },
  { cam: [0, 0.6, 0], target: [0, 1.6, 6], seal: [0, 0.32, 1], sealSize: 0.42, fov: 1.0, reveal: 1, signed: 10, exposure: 1 },
  { cam: [-3, 0.5, 2], target: [-1, 0.8, 8], seal: [-0.3, 0.2, 1], sealSize: 0.2, fov: 1.3, reveal: 1, signed: 7, exposure: 1.1 },
  { cam: [1.0, 7, 0], target: [1.2, 0, 3], seal: [0, 1, 0.2], sealSize: 0.2, fov: 1.0, reveal: 1, signed: 7, exposure: 1.1 },
  { cam: [0.4, 0.35, 0], target: [1.2, 0.5, 5], seal: [0.5, 0.15, 1], sealSize: 0.18, fov: 1.4, reveal: 1, signed: 4, exposure: 1.15 },
  { cam: [0, 2.2, 0], target: [0, 1.8, 6], seal: [-0.05, 0.3, 1], sealSize: 0.36, fov: 1.2, reveal: 1, signed: 7, exposure: 1 },
];

function useStills(views: View[], size: { width: number; height: number }) {
  const [urls, setUrls] = useState<string[]>([]);
  useEffect(() => {
    let made: string[] = [];
    const run = () =>
      stills(views.map((view, i) => ({ view, ...size, cell: 3.5, time: 5 + i * 2.3 })))
        .then((u) => {
          made = u;
          setUrls(u);
        })
        .catch(() => {});
    const id = "requestIdleCallback" in window ? requestIdleCallback(run, { timeout: 1500 }) : setTimeout(run, 400);
    return () => {
      if ("cancelIdleCallback" in window) cancelIdleCallback(id as number);
      made.forEach((u) => URL.revokeObjectURL(u));
    };
  }, []);
  return urls;
}

function Card({ bg, title, body, children, i, wide }: { bg?: string; title: string; body: string; children: ReactNode; i: number; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [tilt, setTilt] = useState({ x: 0, y: 0 });
  return (
    <Rise i={i % 3} className={`card ${wide ? "card-wide" : ""}`}>
      <div
        ref={ref}
        className="card-in"
        style={{ "--rx": `${tilt.y * -3}deg`, "--ry": `${tilt.x * 4}deg`, backgroundImage: bg ? `url(${bg})` : undefined } as React.CSSProperties}
        onPointerMove={(e) => {
          const r = ref.current!.getBoundingClientRect();
          setTilt({ x: (e.clientX - r.left) / r.width - 0.5, y: (e.clientY - r.top) / r.height - 0.5 });
        }}
        onPointerLeave={() => setTilt({ x: 0, y: 0 })}
      >
        <div className="card-ui">{children}</div>
        <div className="card-text">
          <h3>{title}</h3>
          <p>{body}</p>
        </div>
      </div>
    </Rise>
  );
}

/** Restarts a looping demo each time its card scrolls into view. */
function useLoop(steps: number, ms: number) {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { margin: "-10% 0px" });
  const [k, setK] = useState(0);
  useEffect(() => {
    if (!inView) return;
    setK(0);
    if (reduced()) return setK(steps - 1);
    const t = setInterval(() => setK((x) => (x + 1) % (steps + 3)), ms);
    return () => clearInterval(t);
  }, [inView, steps, ms]);
  return [ref, Math.min(k, steps - 1)] as const;
}

function Quorum() {
  const [ref, k] = useLoop(ORGS.length + 1, 380);
  const signed = ORGS.filter((o, i) => SIGNED.includes(o) && i < k);
  return (
    <div ref={ref} className="ui ui-list">
      <header><span>EXTERNALIZE, ledger {(demo.mainnet.ledger + 1).toLocaleString("en-US")}</span><b>{signed.length}/7</b></header>
      <ul>
        {ORGS.map((o, i) => {
          const on = SIGNED.includes(o) && i < k;
          return (
            <li key={o} className={on ? "on" : ""}>
              <i>{on ? "✓" : ""}</i>{o}<small>{on ? "2 sigs" : SIGNED.includes(o) ? "…" : "not needed"}</small>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** The parts the recorded transaction set was hashed in, 100,000 bytes each. */
const PARTS = Array.from({ length: Math.ceil(demo.mainnet.txSetBytes / 100_000) }, (_, i) => ({
  bytes: Math.min(100_000, demo.mainnet.txSetBytes - i * 100_000),
  at: (i * 100_000) / demo.mainnet.txSetBytes,
}));

function Chunks() {
  const [ref, k] = useLoop(41, 70);
  const bytes = Math.round((demo.mainnet.txSetBytes * k) / 40);
  return (
    <div ref={ref} className="ui ui-chunks">
      <header><span>Transaction set</span><b>{bytes.toLocaleString("en-US")} B</b></header>
      <div className="bar"><i style={{ width: `${(k / 40) * 100}%` }} />{PARTS.slice(1).map((c) => <em key={c.at} style={{ left: `${c.at * 100}%` }} />)}</div>
      <ol>
        {PARTS.map((c, i) => <li key={c.at} className={k > c.at * 40 ? "on" : ""}>stage, part {i + 1}: {c.bytes.toLocaleString("en-US")} bytes</li>)}
        <li className={k >= 40 ? "on" : ""}>certify: sha256 matches the signed value</li>
      </ol>
    </div>
  );
}

function Facts() {
  const [ref, k] = useLoop(4, 700);
  return (
    <div ref={ref} className="ui ui-facts">
      <header><span>prove_tx</span><b className={k >= 3 ? "ok" : ""}>{k >= 3 ? "Succeeded" : "Decoding…"}</b></header>
      <dl>
        <dt>Network</dt><dd>mainnet, ledger {demo.mainnet.ledger.toLocaleString("en-US")}</dd>
        <dt>Paid</dt><dd className={k >= 1 ? "in" : ""}>{PAID}</dd>
        <dt>To</dt><dd className={k >= 2 ? "in" : ""}>{short(demo.mainnet.payment.to, 6)}</dd>
        <dt>Hash</dt><dd className={k >= 3 ? "in" : ""}>{short(demo.mainnet.transaction, 8)}</dd>
      </dl>
    </div>
  );
}

function Slip() {
  const [ref, k] = useLoop(3, 1300);
  return (
    <div ref={ref} className="ui ui-slip">
      <header><span>Invoice {demo.checkout.invoice}</span><b className={k >= 2 ? "ok" : ""}>{["Waiting", "Payment seen", "Paid"][k]}</b></header>
      <p className="amt">{demo.checkout.amountXlm} <small>XLM</small></p>
      <p className="memo">memo {demo.checkout.memo}</p>
      <div className="qr" aria-hidden="true">{Array.from({ length: 49 }, (_, i) => <i key={i} className={(i * 7 + (i % 5)) % 3 ? "" : "on"} />)}</div>
      <AnimatePresence>{k >= 2 && <motion.span className="stamp" initial={{ scale: 1.6, opacity: 0, rotate: -12 }} animate={{ scale: 1, opacity: 1, rotate: -6 }} exit={{ opacity: 0 }} transition={{ type: "spring", stiffness: 380, damping: 18 }}>Settled</motion.span>}</AnimatePresence>
    </div>
  );
}

const SNIPPET = `let tx = registry.prove_tx(&proof);
assert!(tx.success);
let paid = tx.payments.iter().any(|p|
    p.to == treasury && p.amount >= PRICE);`;

function Typing() {
  const [ref, k] = useLoop(SNIPPET.length + 1, 28);
  return (
    <div ref={ref} className="ui ui-code">
      <header><span>your_contract.rs</span><b>Rust</b></header>
      <pre><code>{SNIPPET.slice(0, k)}<span className="caret" /></code></pre>
    </div>
  );
}

function Bridge() {
  return (
    <div className="ui ui-bridge">
      <div className="node"><b>Mainnet</b><small>ledger {demo.mainnet.ledger.toLocaleString("en-US")}</small></div>
      <div className="beam"><i /><i /><i /></div>
      <div className="node"><b>Testnet</b><small>registry {short(deployment.registries.mainnet, 4)}</small></div>
    </div>
  );
}

function Bento() {
  const urls = useStills(CARD_VIEWS, { width: 560, height: 560 });
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start end", "start 0.2"] });
  const scale = useTransform(scrollYProgress, [0, 1], [0.84, 1]);
  const rotateX = useTransform(scrollYProgress, [0, 1], [16, 0]);
  const y = useTransform(scrollYProgress, [0, 1], [90, 0]);
  return (
    <motion.section ref={ref} className="lp-bento" aria-label="What Hindsight does" style={reduced() ? undefined : { scale, rotateX, y, transformPerspective: 1400 }}>
      <Card i={0} bg={urls[0]} title="Signatures, checked in Soroban" body="Every ed25519 signature from the trust set: 7 of mainnet's 10 tier-1 organizations, 2 of 3 validators each."><Quorum /></Card>
      <Card i={1} bg={urls[1]} title="Sets too big for a transaction" body="Mainnet sets pass half a megabyte, so the registry hashes them across transactions and keeps the SHA-256 state."><Chunks /></Card>
      <Card i={2} bg={urls[2]} title="Typed facts, not raw bytes" body="prove_tx hands back who paid whom, how much, which asset and memo, and whether it succeeded."><Facts /></Card>
      <Card i={3} bg={urls[3]} title="Invoices paid from anywhere" body="An exchange can't call a contract. It can send a payment with a memo, and that's enough to settle."><Slip /></Card>
      <Card i={4} bg={urls[4]} title="One call from any contract" body="Proving changes nothing, so any contract can call it, and nobody can forge the answer."><Typing /></Card>
      <Card i={5} bg={urls[5]} title="Mainnet facts on testnet" body="The trust set is just data: a registry on testnet certifies mainnet, with no bridge operator in between."><Bridge /></Card>
    </motion.section>
  );
}

/* ------------------------------------------------------------- Story --- */

const STEPS = [
  { title: "Validators sign the next ledger", body: "To close ledger N+1, validators sign an SCP EXTERNALIZE statement naming its value. The registry's trust set is fixed at deployment; it checks every signature and counts organizations." },
  { title: "The value names a transaction set", body: "The signed value starts with the hash of N+1's transaction set. Large sets are hashed in parts, across transactions, with the SHA-256 state kept on-chain in between." },
  { title: "The set names ledger N", body: "The set's first field is the hash of ledger N's header. The registry stores it: ledger N is certified, and older ledgers follow back through each header's link to its predecessor." },
  { title: "The header names its results", body: "Ledger N's header holds the hash of its transaction results. Each result carries its transaction's hash and outcome; for a contract call, the hash of its return value and events." },
  { title: "The transaction proves itself", body: "A transaction's hash covers the network and everything it signed. The registry decodes the envelope, finds its hash among the results, and returns what happened." },
];

function StoryVisual({ step }: { step: number }) {
  const panes = [
    <div key="0" className="sv sv-ring">
      <svg viewBox="-110 -110 220 220">
        {ORGS.map((o, i) => {
          const a0 = (i / 10) * Math.PI * 2 - Math.PI / 2 + 0.05;
          const a1 = ((i + 1) / 10) * Math.PI * 2 - Math.PI / 2 - 0.05;
          const p = (a: number) => `${(92 * Math.cos(a)).toFixed(1)},${(92 * Math.sin(a)).toFixed(1)}`;
          return <motion.path key={o} d={`M${p(a0)}A92,92 0 0 1 ${p(a1)}`} className={SIGNED.includes(o) ? "on" : ""} initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ delay: i * 0.07, duration: 0.5 }} />;
        })}
        <text y="-4">{SIGNED.length} of 10</text>
        <text y="16" className="sub">organizations signed</text>
      </svg>
    </div>,
    <div key="1" className="sv sv-set">
      <p className="sv-label">sha256(transaction set)</p>
      <div className="sv-blocks">{Array.from({ length: 24 }, (_, i) => <motion.i key={i} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.03 }} className={i < 14 ? "a" : "b"} />)}</div>
      <p className="sv-meta">{demo.mainnet.txSetBytes.toLocaleString("en-US")} bytes, {demo.mainnet.certifyTransactions.length - 1} parts</p>
    </div>,
    <div key="2" className="sv sv-chain">
      {["ledger N-1", "ledger N", "ledger N+1"].map((l, i) => (
        <motion.div key={l} className={`blk ${i === 1 ? "hot" : ""}`} initial={{ opacity: 0, x: -20 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.12 }}>
          <b>{l}</b>
          <code>{i === 1 ? `${HEADER_HASH.slice(0, 16)}…` : "previous ↩"}</code>
        </motion.div>
      ))}
    </div>,
    <div key="3" className="sv sv-results">
      {Array.from({ length: 7 }, (_, i) => (
        <motion.p key={i} className={i === 4 ? "hit" : ""} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: i * 0.06 }}>
          <code>{i === 4 ? demo.mainnet.transaction.slice(0, 20) : FILLER[i]}</code>
          <span>{i === 4 ? "success" : i % 3 ? "success" : "failed"}</span>
        </motion.p>
      ))}
    </div>,
    <div key="4" className="sv sv-tx">
      <p className="ok">Succeeded on mainnet</p>
      <p className="big">{AMOUNT} <small>{demo.mainnet.payment.asset}</small></p>
      <p>to {short(demo.mainnet.payment.to, 6)}, in ledger {demo.mainnet.ledger.toLocaleString("en-US")}</p>
      <a href={expert("testnet", "tx", demo.mainnet.prove)}>Proven on testnet: {short(demo.mainnet.prove, 6)}</a>
    </div>,
  ];
  return (
    <div className="story-visual">
      <AnimatePresence mode="wait">
        <motion.div key={step} className="sv-frame" initial={{ opacity: 0, y: 24, filter: "blur(6px)" }} animate={{ opacity: 1, y: 0, filter: "blur(0px)" }} exit={{ opacity: 0, y: -24, filter: "blur(6px)" }} transition={{ duration: 0.5, ease: EASE }}>
          <span className="sv-step">{String(step + 1).padStart(2, "0")} / 05</span>
          {panes[step]}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

function StoryStep({ i, onActive }: { i: number; onActive: (i: number) => void }) {
  const ref = useRef<HTMLLIElement>(null);
  const inView = useInView(ref, { margin: "-45% 0px -45% 0px" });
  useEffect(() => {
    if (inView) onActive(i);
  }, [inView, i, onActive]);
  return (
    <li ref={ref} className={inView ? "is-active" : ""}>
      <span className="num">{String(i + 1).padStart(2, "0")}</span>
      <h3>{STEPS[i]!.title}</h3>
      <p>{STEPS[i]!.body}</p>
    </li>
  );
}

function Story() {
  const [step, setStep] = useState(0);
  const onActive = useMemo(() => (i: number) => setStep(i), []);
  return (
    <section className="lp-story" id="how">
      <Rise as="header" className="lp-head">
        <h2 className="px"><Chars text="A chain of hashes, anchored by signatures" /></h2>
        <p>Every link is a hash the network already commits to. The server that builds a proof could change any byte; the registry would only refuse it.</p>
      </Rise>
      <div className="story">
        <div className="story-stick"><StoryVisual step={step} /></div>
        <ol className="story-steps">
          {STEPS.map((_, i) => <StoryStep key={i} i={i} onActive={onActive} />)}
        </ol>
      </div>
    </section>
  );
}

/* --------------------------------------------------------- Checkout --- */

function CheckoutBand() {
  return (
    <section className="lp-checkout" id="checkout">
      <Rise as="header" className="lp-head">
        <h2 className="px"><Chars text="Get paid from any wallet or exchange. Settle on-chain." /></h2>
        <p>Checkout opens an invoice with a memo, watches for the payment, and settles from its proof. Nobody in between is trusted, including our server: it only pays the fees.</p>
      </Rise>
      <ol className="flow">
        {[
          { h: "Open an invoice", p: "The contract gives it a 9-digit memo and a payment code any Stellar wallet can scan.", tx: demo.checkout.open, l: `Invoice ${demo.checkout.invoice}, memo ${demo.checkout.memo}` },
          { h: "Anyone pays it", p: "An exchange, a phone wallet or a script sends an ordinary payment with the memo, on testnet or mainnet.", tx: demo.checkout.payment, l: `${demo.checkout.amountXlm} XLM paid` },
          { h: "It settles from the proof", p: "The registry certifies the payment's ledger; Checkout checks the payment and marks the invoice paid, once.", tx: demo.checkout.settle, l: "Settled on testnet" },
        ].map((s, i) => (
          <Rise as="li" i={i} key={s.h}>
            <span className="num">{String(i + 1).padStart(2, "0")}</span>
            <h3>{s.h}</h3>
            <p>{s.p}</p>
            <a href={expert("testnet", "tx", s.tx)}>{s.l} ↗</a>
          </Rise>
        ))}
      </ol>
      <Rise className="lp-actions dark">
        <A className="btn btn-blue btn-lg" href="/app/checkout">Open an invoice</A>
        <span className="hint">A test wallet on the page can pay it for you. It settles in about two minutes.</span>
      </Rise>
    </section>
  );
}

/* ------------------------------------------------------------ Fixes --- */

function Fixes() {
  return (
    <section className="lp-checkout" id="fixes">
      <Rise as="header" className="lp-head">
        <h2 className="px"><Chars text="Three old problems, fixed with proof" /></h2>
        <p>Each one costs people real money, and each comes down to a contract that couldn't see what happened. These run on testnet today.</p>
      </Rise>
      <ol className="flow">
        <Rise as="li" i={0}>
          <h3>A five-cent trade set the price</h3>
          <p>
            In February 2026 one trade at {Number(apps.exploit.attackPrice).toFixed(0)} dollars, a hundred times the real price, let someone borrow{" "}
            about $10 million from YieldBlox. We proved that same ledger and asked our price contract. It refused.
          </p>
          <A href="/app/prices">Replay it</A>
        </Rise>
        <Rise as="li" i={1}>
          <h3>A forgotten memo lost the money</h3>
          <p>Send a payment without its memo and it sits there, unclaimed, until support answers. With Checkout the sender signs once, the proof shows it was their payment, and the invoice is paid.</p>
          <a href={expert("testnet", "tx", apps.payments.rescue.rescue)}>See a rescue ↗</a>
        </Rise>
        <Rise as="li" i={2}>
          <h3>A promised refund never came</h3>
          <p>Lock a bond behind the promise. Prove the payment on time and the bond comes back. Miss the deadline and the other side gets it, with nobody to argue with.</p>
          <A href="/app/promises">Make a promise</A>
        </Rise>
      </ol>
    </section>
  );
}

/* --------------------------------------------------------- Evidence --- */

function Count({ to, suffix = "" }: { to: number; suffix?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true });
  const [v, setV] = useState(reduced() ? to : 0);
  useEffect(() => {
    if (!inView || reduced()) return;
    const t0 = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const k = Math.min(1, (now - t0) / 1400);
      setV(Math.round(to * (1 - Math.pow(1 - k, 4))));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [inView, to]);
  return <span ref={ref}>{v.toLocaleString("en-US")}{suffix}</span>;
}

function Evidence() {
  const rows = [
    { what: "Mainnet USDC payment", net: "mainnet" as const, tx: demo.mainnet.transaction },
    ...demo.mainnet.certifyTransactions.map((tx, i, all) => ({ what: i < all.length - 1 ? `Stage part ${i + 1} of the set` : `Certify mainnet ledger ${demo.mainnet.ledger.toLocaleString("en-US")}`, net: "testnet" as const, tx })),
    { what: "Prove the payment on testnet", net: "testnet" as const, tx: demo.mainnet.prove },
    { what: `Settle invoice ${demo.checkout.invoice}`, net: "testnet" as const, tx: demo.checkout.settle },
  ];
  return (
    <section className="lp-evidence" id="evidence">
      <Rise as="header" className="lp-head">
        <h2 className="px"><Chars text="Check every record yourself" /></h2>
        <p>Follow the links, or clone the repository and run <code>npm run verify</code> to recheck them all.</p>
      </Rise>
      <div className="figures">
        <Rise i={0}><b><Count to={demo.mainnet.votes.length} /></b><span>tier-1 signatures checked for one mainnet ledger</span></Rise>
        <Rise i={1}><b><Count to={demo.mainnet.txSetBytes} /></b><span>bytes of transaction set, hashed on-chain</span></Rise>
        <Rise i={2}><b><Count to={10} suffix=" s" /></b><span>to prove a transaction once its ledger is certified</span></Rise>
      </div>
      <Rise className="ledger">
        {rows.map((r) => (
          <a key={r.tx} href={expert(r.net, "tx", r.tx)} className="ledger-row">
            <span>{r.what}</span>
            <code>{short(r.tx, 10)}</code>
            <em>{r.net}</em>
          </a>
        ))}
      </Rise>
    </section>
  );
}

/* ------------------------------------------------------- Developers --- */

const CODE: Record<string, string> = {
  "Your contract": `#[contractclient(name = "RegistryClient")]
pub trait Registry {
    fn prove_tx(env: Env, proof: TxProof) -> ProvenTx;
}

pub fn unlock(env: Env, proof: TxProof) {
    let tx = RegistryClient::new(&env, &registry(&env)).prove_tx(&proof);
    assert!(tx.success);
    let paid = tx.payments.iter().any(|p| {
        p.to == treasury(&env) && p.code == usdc() && p.amount >= PRICE
    });
    assert!(paid && tx.close_time >= opened_at(&env));
    // grant access, release escrow, mint a receipt
}`,
  "AI agents": `claude mcp add --transport http hindsight https://hindsight-tawny.vercel.app/api/mcp

# then just ask:
#   "Did mainnet transaction ${demo.mainnet.transaction.slice(0, 12)}… really pay who it says?"
#   "Bill G… 5 XLM for this report, and tell me when it settles."
#   "What does a contract think XLM is worth right now?"`,
  TypeScript: `import { proveTransaction, testWallet, transactionFacts } from "hindsight-stellar";

const signer = await testWallet("relayer"); // or your own testnet Keypair
const { proven } = await proveTransaction("mainnet", hash, signer);

const { success, payments, memo } = transactionFacts(proven);
// what the contract said, not what an API said`,
  "Command line": `git clone ${SOURCE}
cd hindsight && npm install

# prove a mainnet transaction on testnet
npm run prove -- ${demo.mainnet.transaction.slice(0, 16)}… --mainnet --submit

# recheck every recorded proof, sending nothing
npm run verify`,
  "Run it yourself": `npm install && npm run dev
# http://localhost:5173, no keys or environment variables

cargo test        # every contract, on real mainnet archive data`,
};

function Developers() {
  const tabs = Object.keys(CODE);
  const [tab, setTab] = useState(tabs[0]!);
  const [copied, setCopied] = useState(false);
  return (
    <section className="lp-dev" id="developers">
      <Rise as="header" className="lp-head">
        <h2 className="px"><Chars text="Call it from your contract" /></h2>
        <p><code>prove_tx</code> returns a typed transaction; <code>prove_call</code> adds a contract call's return value and events.</p>
      </Rise>
      <Rise className="term">
        <div className="term-bar" role="tablist" aria-label="Examples">
          {tabs.map((t) => (
            <button key={t} role="tab" aria-selected={t === tab} onClick={() => setTab(t)}>
              {t}
              {t === tab && <motion.span layoutId="tab-ink" className="ink" transition={{ type: "spring", stiffness: 420, damping: 34 }} />}
            </button>
          ))}
          <button
            className="copy"
            onClick={() => {
              navigator.clipboard?.writeText(CODE[tab]!);
              setCopied(true);
              setTimeout(() => setCopied(false), 1400);
            }}
          >
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
        <AnimatePresence mode="wait">
          <motion.pre key={tab} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.25 }}>
            <code>{CODE[tab]}</code>
          </motion.pre>
        </AnimatePresence>
      </Rise>
    </section>
  );
}

/* -------------------------------------------------------- Contracts --- */

function Contracts() {
  const status = useLive();
  const rows = [
    { name: "Registry for mainnet ledgers", id: deployment.registries.mainnet, net: "mainnet" as const },
    { name: "Registry for testnet ledgers", id: deployment.registries.testnet, net: "testnet" as const },
    { name: "Checkout", id: deployment.checkout },
    { name: "Tape, prices from proven trades", id: deployment.tape, text: "Refuses thin markets" },
    { name: "Pledge, promises with a bond", id: deployment.pledge, text: "Kept or paid out" },
  ];
  return (
    <section className="lp-contracts" id="contracts">
      <Rise as="header" className="lp-head">
        <h2 className="px"><Chars text="On testnet now" /></h2>
        <p>Read live from the contracts.</p>
      </Rise>
      <Rise className="ctable">
        {rows.map((c) => {
          const s = c.net && status?.networks.find((n) => n.network === c.net);
          return (
            <a key={c.id} className="crow" href={expert("testnet", "contract", c.id)}>
              <span className="cname">{c.name}</span>
              <code>{short(c.id, 6)}</code>
              <span className="cval">{s ? (s.newest ? `Newest certified #${s.newest.toLocaleString("en-US")}` : "None yet") : c.text ? c.text : c.net ? "…" : status ? `${status.invoices} invoices` : "…"}</span>
              <span className="arrow">↗</span>
            </a>
          );
        })}
      </Rise>
    </section>
  );
}

/* ---------------------------------------------------------- Closing --- */

function Closing() {
  const urls = useStills([{ cam: [0, 0.9, 0], target: [0, 1.5, 6], seal: [0, 0.28, 1], sealSize: 0.5, fov: 1.2, reveal: 1, signed: 7, exposure: 1 }], { width: 1400, height: 640 });
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start end", "end start"] });
  const scale = useTransform(scrollYProgress, [0, 1], [1.12, 1]);
  return (
    <section ref={ref} className="lp-closing">
      <motion.div className="lp-closing-bg" style={{ backgroundImage: urls[0] ? `url(${urls[0]})` : undefined, scale }} />
      <Rise className="lp-closing-in">
        <h2 className="px"><Chars text="Paste a transaction. Watch a contract check it." /></h2>
        <p>Any hash from mainnet or testnet. About a minute once its ledger is in the history archive.</p>
        <div className="lp-actions center">
          <A className="btn btn-light btn-lg" href="/app/prove?fresh=1" title="Picks a mainnet payment from minutes ago and proves it now">Prove a live payment</A>
          <A className="btn btn-dark btn-lg" href="/app">Open the dashboard</A>
        </div>
      </Rise>
    </section>
  );
}

function Footer() {
  return (
    <footer className="lp-foot">
      <div className="lp-foot-in">
        <div>
          <a className="lp-brand dark" href="/"><Mark />Hindsight</a>
          <p>On-chain proofs of Stellar history. Built for Stellar Hacks: Full Orbit.</p>
        </div>
        <nav aria-label="Product">
          <h4>Product</h4>
          <A href="/app">Dashboard</A>
          <A href="/app/prove">Prove a transaction</A>
          <A href="/app/checkout">Checkout</A>
          <A href="/app/prices">Prices</A>
          <A href="/app/promises">Promises</A>
        </nav>
        <nav aria-label="Resources">
          <h4>Resources</h4>
          <a href={SOURCE}>Source on GitHub</a>
          <a href={`${SOURCE}#readme`}>Design and limits</a>
          <a href={expert("testnet", "contract", deployment.registries.mainnet)}>Mainnet registry</a>
        </nav>
        <nav aria-label="Credits">
          <h4>Credits</h4>
          <a href="https://github.com/Externalize-Labs/externalize">Externalize (Apache-2.0)</a>
          <a href="https://vercel.com/font">Geist fonts (OFL)</a>
          <span>Everything runs on testnet with throwaway keys.</span>
        </nav>
      </div>
    </footer>
  );
}
