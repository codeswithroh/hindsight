import saved from "../../deployments/activity.json" with { type: "json" };
import { deployment, recentEvents, type ChainEvent } from "./chain.ts";
import { fromStroops } from "./checkout.ts";

export interface Happened {
  kind: string;
  id?: number;
  ledger?: number;
  memo?: string;
  amount?: string;
  payment?: string;
  price?: string;
}

export interface Activity extends Happened {
  source: string;
  at: string;
  tx: string;
}

export interface Day {
  day: string;
  certified: number;
  opened: number;
  paid: number;
}

const FIRST_LEDGER = 6_373_000;

const SOURCES: Record<string, string> = {
  [deployment.registries.testnet]: "testnet",
  [deployment.registries.mainnet]: "mainnet",
  [deployment.checkout]: "checkout",
  [deployment.tape]: "tape",
  [deployment.pledge]: "pledge",
};

type Json = Record<string, unknown>;

function describe(e: ChainEvent): Happened {
  const topics = e.topics as Json[];
  const kind = String(topics[0]?.symbol ?? "event");
  const subject = Number(topics[1]?.u32);
  const value = e.value as Json;
  const parts = (value.vec as Json[]) ?? [];
  switch (kind) {
    case "certified":
      return { kind, ledger: subject };
    case "opened":
      return { kind, id: subject, memo: String(value.u64 ?? "") };
    case "paid":
      return { kind, id: subject, payment: String(parts[0]?.bytes ?? ""), amount: fromStroops(BigInt(String(parts[2]?.i64 ?? 0))) };
    case "priced":
      return { kind, id: subject, ledger: Number(parts[0]?.u32), price: String(parts[1]?.i128 ?? "0") };
    case "promised":
    case "kept":
    case "broken":
      return { kind, id: subject };
    default:
      return { kind };
  }
}

const identity = (a: Activity) => [a.tx, a.kind, a.id, a.ledger].join(" ");

export async function allActivity(): Promise<Activity[]> {
  const live = (await recentEvents(Object.keys(SOURCES), FIRST_LEDGER).catch(() => [])).map((e) => ({ source: SOURCES[e.contract]!, at: e.at, tx: e.tx, ...describe(e) }));
  const merged = new Map([...(saved as Activity[]), ...live].map((a) => [identity(a), a]));
  return [...merged.values()].sort((a, b) => a.at.localeCompare(b.at));
}

export function byDay(activity: Activity[]): Day[] {
  const days = new Map<string, Day>();
  for (const { at, kind } of activity) {
    if (kind !== "certified" && kind !== "opened" && kind !== "paid") continue;
    const day = at.slice(0, 10);
    const row = days.get(day) ?? { day, certified: 0, opened: 0, paid: 0 };
    row[kind]++;
    days.set(day, row);
  }
  return [...days.values()];
}
