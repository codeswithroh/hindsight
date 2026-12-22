// The Vercel function: every /api request lands here (see scripts/build-vercel.mjs).

import type { IncomingMessage, ServerResponse } from "node:http";
import { handle } from "./api.ts";

export default function (req: IncomingMessage, res: ServerResponse) {
  // The route rewrite passes the original path as __p; put it back.
  const url = new URL(req.url ?? "/", "http://host");
  const p = url.searchParams.get("__p");
  if (p !== null) {
    url.searchParams.delete("__p");
    req.url = `/api/${p}${url.search}`;
  }
  return handle(req, res);
}
