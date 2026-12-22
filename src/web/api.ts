// The browser side of server/api.ts.

import { useEffect, useRef, useState } from "react";
import type { Step } from "../core/hindsight.ts";

export type { Step };
export type NetworkName = "testnet" | "mainnet";

export async function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: init?.method ?? (init?.body ? "POST" : "GET"),
    headers: init?.body ? { "content-type": "application/json" } : undefined,
    body: init?.body ? JSON.stringify(init.body) : undefined,
  });
  const json = await res.json().catch(() => ({ error: `the server answered ${res.status}` }));
  if (!res.ok) throw new Error(json.error ?? `the server answered ${res.status}`);
  return json as T;
}

export interface JobState<T> {
  steps: Step[];
  result?: T;
  error?: string;
  running: boolean;
}

/** Follows a server job's steps as they happen. */
export function useJob<T>(id: string | undefined): JobState<T> {
  const [state, setState] = useState<JobState<T>>({ steps: [], running: false });
  const source = useRef<EventSource | undefined>(undefined);
  useEffect(() => {
    if (!id) return;
    setState({ steps: [], running: true });
    const es = new EventSource(`/api/jobs/${id}`);
    source.current = es;
    es.addEventListener("step", (e) => setState((s) => ({ ...s, steps: [...s.steps, JSON.parse((e as MessageEvent).data)] })));
    es.addEventListener("result", (e) => {
      setState((s) => ({ ...s, result: JSON.parse((e as MessageEvent).data), running: false }));
      es.close();
    });
    es.addEventListener("error", (e) => {
      const data = (e as MessageEvent).data;
      setState((s) => ({ ...s, error: data ? JSON.parse(data).message : "Lost the connection to the local server.", running: false }));
      es.close();
    });
    return () => es.close();
  }, [id]);
  return state;
}

export const expert = (net: NetworkName | "testnet", kind: "tx" | "contract" | "account" | "ledger", id: string | number) =>
  `https://stellar.expert/explorer/${net === "mainnet" ? "public" : "testnet"}/${kind}/${id}`;

export const short = (s: string, n = 6) => (s.length > n * 2 + 1 ? `${s.slice(0, n)}…${s.slice(-n)}` : s);
