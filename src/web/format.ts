// Small display helpers, kept out of the bundle's way of the full SDK.

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function crc16(bytes: Uint8Array): number {
  let crc = 0;
  for (const b of bytes) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

function base32(bytes: Uint8Array): string {
  let bits = 0, value = 0, out = "";
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

const fromHex = (h: string) => new Uint8Array(h.match(/../g)!.map((x) => parseInt(x, 16)));

/** A 32-byte ed25519 key, in hex, as its G… account address. */
export function gAddress(hex: string): string {
  const body = new Uint8Array(33);
  body[0] = 6 << 3;
  body.set(fromHex(hex), 1);
  const c = crc16(body);
  const full = new Uint8Array(35);
  full.set(body);
  full[33] = c & 0xff;
  full[34] = c >> 8;
  return base32(full);
}

export function hexText(hex: string): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(fromHex(hex));
  } catch {
    return hex;
  }
}

/** Stroops (as a decimal string) to a readable amount. */
export function amount(stroops: string | number | bigint): string {
  const s = BigInt(stroops);
  const whole = s / 10_000_000n;
  const frac = (s % 10_000_000n).toString().padStart(7, "0").replace(/0+$/, "");
  return `${whole.toLocaleString("en-US")}${frac ? `.${frac}` : ""}`;
}

export function when(unix: number | string): string {
  return new Date(Number(unix) * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" });
}

export interface RawMemo {
  tag: "None" | "Text" | "Id" | "Hash" | "Return";
  values?: string[];
}

export function memoText(m: RawMemo | undefined): string {
  if (!m || m.tag === "None") return "none";
  const v = m.values?.[0] ?? "";
  if (m.tag === "Text") return `text “${hexText(v)}”`;
  if (m.tag === "Id") return `ID ${v}`;
  return `${m.tag.toLowerCase()} ${v.slice(0, 16)}…`;
}
