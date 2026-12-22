// The seal: one ring segment per organization in the trust set. A segment
// inks in when that organization's validators have signed; the engraved
// rosette in the middle draws once the registry accepts the ledger.

import { useMemo } from "react";

export type SealState = "idle" | "working" | "certified" | "refused";

/** A hypotrochoid, the curve banknote engravers use for guilloché. */
function rosette(R: number, r: number, d: number, turns: number, scale: number): string {
  const pts: string[] = [];
  const steps = 1400;
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI * 2 * turns;
    const x = (R - r) * Math.cos(t) + d * Math.cos(((R - r) / r) * t);
    const y = (R - r) * Math.sin(t) - d * Math.sin(((R - r) / r) * t);
    pts.push(`${(x * scale).toFixed(2)},${(y * scale).toFixed(2)}`);
  }
  return `M${pts.join("L")}Z`;
}

function arc(r: number, a0: number, a1: number): string {
  const p = (a: number) => `${(r * Math.cos(a)).toFixed(2)},${(r * Math.sin(a)).toFixed(2)}`;
  return `M${p(a0)}A${r},${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${p(a1)}`;
}

export function Seal(props: { orgs: string[]; signed: string[]; threshold: number; state: SealState; label: string; sub?: string; caption?: string }) {
  const { orgs, signed, threshold, state, label, sub, caption } = props;
  const engraving = useMemo(() => [rosette(10, 3.7, 6.1, 37, 5.6), rosette(10, 6.3, 4.4, 63, 4.4), rosette(10, 2.9, 2.2, 29, 6.9)], []);
  const gap = orgs.length > 1 ? 0.05 : 0;
  const per = (Math.PI * 2) / orgs.length;
  const done = state === "certified";
  return (
    <figure className={`seal seal-${state}`} aria-label={`${signed.length} of ${orgs.length} organizations signed; ${threshold} needed`}>
      <svg viewBox="-120 -120 240 240" role="img">
        <defs>
          <path id="microtext" d={arc(112, -Math.PI / 2, Math.PI * 1.5 - 0.0001)} />
        </defs>
        <text className="seal-micro">
          <textPath href="#microtext" textLength={Math.round(2 * Math.PI * 112) - 4} lengthAdjust="spacing">
            {Array.from({ length: 4 }, () => "EXTERNALIZE · SIGNED BY A QUORUM OF THE TRUST SET · ").join("")}
          </textPath>
        </text>
        {orgs.map((o, i) => {
          const a0 = -Math.PI / 2 + i * per + gap;
          const a1 = -Math.PI / 2 + (i + 1) * per - gap;
          const on = signed.includes(o);
          return (
            <g key={o} className={on ? "org org-on" : "org"}>
              <path d={arc(98, a0, a1)} />
              <title>{`${o}${on ? ": signed" : ""}`}</title>
            </g>
          );
        })}
        <g className={`engraving ${done ? "engraving-done" : ""}`}>
          {engraving.map((d, i) => (
            <path key={i} d={d} pathLength={1} style={{ transitionDelay: `${i * 0.35}s` }} />
          ))}
        </g>
        <circle className="seal-core" r={34} />
        <text className="seal-label" y={sub ? -2 : 5}>
          {label}
        </text>
        {sub && (
          <text className="seal-sub" y={14}>
            {sub}
          </text>
        )}
      </svg>
      <figcaption>
        {caption ??
          `${signed.length > 0 ? `${signed.length} of ${orgs.length} organizations signed` : `${orgs.length} organizations in the trust set`}; ${threshold} needed`}
      </figcaption>
    </figure>
  );
}
