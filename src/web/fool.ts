import { useRef, useState } from "react";
import demo from "../../deployments/demo.json";
import type { Cheat } from "../core/forge.ts";
import type { Verdict as CoreVerdict } from "../core/fool.ts";
import { api } from "./api.ts";

export const REAL = {
  hash: demo.mainnet.transaction,
  ledger: demo.mainnet.ledger,
  amount: String(Number(demo.mainnet.payment.amount)),
  asset: demo.mainnet.payment.asset,
  to: demo.mainnet.payment.to,
};

export const BIG_LIE = "28589000";

export type Verdict = Omit<CoreVerdict, "accepted"> & { accepted?: { success: boolean } };

export interface CheatCopy {
  cheat: Cheat;
  action: string;
  did: string;
  field: string;
}

export const CHEAT_COPY: CheatCopy[] = [
  { cheat: "payment", action: "Send the forged payment", did: "You rewrote the payment", field: "Payment" },
  { cheat: "results", action: "Forge the ledger's results", did: "You swapped your transaction into the ledger's results", field: "Transaction hash" },
  { cheat: "header", action: "Forge the ledger header", did: "You made the ledger header point at your results", field: "Results hash" },
  { cheat: "set", action: "Get your header certified", did: "You wrote a transaction set that names your header, and attached the validators' real votes", field: "Header hash" },
  { cheat: "votes", action: "Edit the validators' votes", did: "You edited all the votes to name your transaction set", field: "Set hash in each vote" },
  { cheat: "keys", action: "Sign the votes yourself", did: "You signed every vote again, with keys you just made", field: "Validator key" },
];

const REASONS: Record<string, string> = {
  NotInLedger: "Changing the payment changed its hash, and no transaction with that hash is in the ledger.",
  ResultsMismatch: "The ledger header holds the hash of the real results. Yours hash to something else.",
  NotCertified: "The registry already knows this ledger's hash from the validators. Your header has another one.",
  TxSetMismatch: "The validators voted for a different transaction set. Their votes don't cover yours.",
  BadSignature: "Each signature covers every byte of its vote. Change one and it stops verifying.",
  Untrusted: "The signatures are valid now, but your keys belong to none of the validators this registry trusts.",
};

export const reason = (name: string) => REASONS[name] ?? "The contract would not accept it.";
export const refusalLabel = (v: Verdict) => (v.refused?.name === "BadSignature" ? "Signature check failed" : v.refused?.name);

export interface Attempt {
  copy: CheatCopy;
  verdict: Verdict;
  ms: number;
}

interface Lie {
  amount: string;
  to: string;
}

const PAUSE_BETWEEN_CHEATS = 650;

const submit = (body: Partial<Lie> & { cheat?: Cheat }) => api<Verdict>("/fool", { body });

export function useFool() {
  const [attempts, setAttempts] = useState<Attempt[]>([]);
  const [truth, setTruth] = useState<Verdict>();
  const [busy, setBusy] = useState<Cheat | "truth">();
  const [error, setError] = useState<string>();
  const session = useRef(0);

  const guarded = async (work: (current: () => boolean) => Promise<void>) => {
    const mine = session.current;
    const current = () => mine === session.current;
    setError(undefined);
    try {
      await work(current);
    } catch (e) {
      if (current()) setError((e as Error).message);
    } finally {
      if (current()) setBusy(undefined);
    }
  };

  const cheatOnce = async (lie: Lie, copy: CheatCopy, current: () => boolean) => {
    setBusy(copy.cheat);
    const started = performance.now();
    const verdict = await submit({ ...lie, cheat: copy.cheat });
    if (current()) setAttempts((all) => [...all, { copy, verdict, ms: performance.now() - started }]);
  };

  const next = CHEAT_COPY[attempts.length];

  return {
    attempts,
    truth,
    busy,
    error,
    next,
    beaten: attempts.length === CHEAT_COPY.length,
    cheat: (lie: Lie) => next && guarded((current) => cheatOnce(lie, next, current)),
    cheatAll: (lie: Lie) =>
      guarded(async (current) => {
        for (const copy of CHEAT_COPY.slice(attempts.length)) {
          if (!current()) return;
          await cheatOnce(lie, copy, current);
          await new Promise((r) => setTimeout(r, PAUSE_BETWEEN_CHEATS));
        }
      }),
    tellTruth: () =>
      guarded(async (current) => {
        setBusy("truth");
        const verdict = await submit({});
        if (current()) setTruth(verdict);
      }),
    reset: () => {
      session.current++;
      setAttempts([]);
      setTruth(undefined);
      setBusy(undefined);
      setError(undefined);
    },
  };
}
