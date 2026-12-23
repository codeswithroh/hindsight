import { expect, test } from "vitest";
import { retry } from "../src/core/chain.ts";

const failing = (times: number, error: unknown) => {
  let calls = 0;
  return { work: async () => (++calls <= times ? Promise.reject(error) : "ok"), calls: () => calls };
};

test("a busy RPC server is asked again", async () => {
  // The RPC client rejects with a plain object, not an Error.
  for (const error of [new Error("preflight queue full; retry later"), { code: -32603, message: "preflight queue full; retry later" }]) {
    const f = failing(1, error);
    expect(await retry(f.work)).toBe("ok");
    expect(f.calls()).toBe(2);
  }
});

test("a contract's refusal is not repeated", async () => {
  const f = failing(1, new Error("Error(Contract, #4) TooThin"));
  await expect(retry(f.work)).rejects.toThrow("TooThin");
  expect(f.calls()).toBe(1);
});
