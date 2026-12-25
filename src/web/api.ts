// The browser side of server/api.ts.

import { useCallback, useRef, useState } from "react";
import type { Step } from "../core/hindsight.ts";

export type { Step };

export interface Status {
  networks: { network: "testnet" | "mainnet"; registry: string; latest: number; archived: number; newest: number; orgs: number; threshold: number }[];
  checkout: string;
  invoices: number;
}
export type NetworkName = "testnet" | "mainnet";

export async function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const method = init?.method ?? (init?.body ? "POST" : "GET");
  const ask = (ms?: number) =>
    fetch(`/api${path}`, {
      method,
      headers: init?.body ? { "content-type": "application/json" } : undefined,
      body: init?.body ? JSON.stringify(init.body) : undefined,
      signal: ms ? AbortSignal.timeout(ms) : undefined,
    });
  const res = method === "GET" ? await ask(12_000).catch(() => ask(20_000)) : await ask();
  const json = await res.json().catch(() => ({ error: `the server answered ${res.status}` }));
  if (!res.ok) throw new Error(json.error ?? `the server answered ${res.status}`);
  return json as T;
}

export interface RunState<T> {
  steps: Step[];
  result?: T;
  error?: string;
  running: boolean;
}

/**
 * Starts long server work and follows its steps as they stream back, one
 * JSON line each. When the server answers "again" (the history archive isn't
 * out yet), it asks again after a pause and keeps the steps so far.
 */
export function useRun<T>(): RunState<T> & { start: (path: string, body: unknown) => void } {
  const [state, setState] = useState<RunState<T>>({ steps: [], running: false });
  const current = useRef<AbortController | undefined>(undefined);

  const start = useCallback((path: string, body: unknown) => {
    current.current?.abort();
    const ctl = new AbortController();
    current.current = ctl;
    setState({ steps: [], running: true });
    const finish = (patch: Partial<RunState<T>>) => setState((s) => ({ ...s, ...patch, running: false }));
    // A dropped connection is retried a few times: the server's work is safe to repeat.
    let drops = 0;

    const attempt = async (): Promise<void> => {
      // The server sends a line at least every 8 s. Silence for 30 s means the
      // connection is dead without having closed: drop it and ask again.
      const local = new AbortController();
      const stop = () => local.abort();
      ctl.signal.addEventListener("abort", stop);
      let watchdog = setTimeout(stop, 30_000);
      const alive = () => {
        clearTimeout(watchdog);
        watchdog = setTimeout(stop, 30_000);
      };
      try {
        return await stream(local.signal, alive);
      } finally {
        clearTimeout(watchdog);
        ctl.signal.removeEventListener("abort", stop);
      }
    };

    const stream = async (signal: AbortSignal, alive: () => void): Promise<void> => {
      const res = await fetch(`/api${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal,
      });
      if (!res.ok || !res.body) {
        const json = await res.json().catch(() => ({}));
        return finish({ error: json.error ?? `The server answered ${res.status}.` });
      }
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        alive();
        drops = 0;
        buffer += value;
        let nl: number;
        while ((nl = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (!line) continue;
          const { event, data } = JSON.parse(line);
          if (event === "step") setState((s) => ({ ...s, steps: [...s.steps, data] }));
          else if (event === "result") return finish({ result: data });
          else if (event === "error") return finish({ error: data.message });
          else if (event === "again") {
            await new Promise((r) => setTimeout(r, data.after * 1000));
            if (!ctl.signal.aborted) return attempt();
            return;
          }
        }
      }
      throw new Error("the stream closed early");
    };
    const go = (): void => {
      attempt().catch((e: Error) => {
        if (ctl.signal.aborted) return;
        if (++drops <= 5) setTimeout(go, 5000);
        else finish({ error: `Lost the connection to the server: ${e.message}` });
      });
    };
    go();
  }, []);

  return { ...state, start };
}

export const expert = (net: NetworkName | "testnet", kind: "tx" | "contract" | "account" | "ledger", id: string | number) =>
  `https://stellar.expert/explorer/${net === "mainnet" ? "public" : "testnet"}/${kind}/${id}`;

export const short = (s: string, n = 6) => (s.length > n * 2 + 1 ? `${s.slice(0, n)}…${s.slice(-n)}` : s);
