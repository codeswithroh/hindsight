// A strict XDR reader, the TypeScript twin of contracts/hindsight/src/xdr.rs.
// The proof builder uses it to cut exact byte spans out of archive files,
// so what it sends is byte for byte what the network committed to.

export class XdrError extends Error {}

export class R {
  p = 0;
  private view: DataView;
  constructor(readonly b: Uint8Array, p = 0) {
    this.view = new DataView(b.buffer, b.byteOffset, b.byteLength);
    this.p = p;
  }
  get done() { return this.p === this.b.length; }
  take(n: number): Uint8Array {
    if (this.p + n > this.b.length) throw new XdrError("short");
    const s = this.b.subarray(this.p, this.p + n);
    this.p += n;
    return s;
  }
  skip(n: number) { this.take(n); }
  u32(): number { const v = this.view.getUint32(this.p); this.take(4); return v; }
  i32(): number { const v = this.view.getInt32(this.p); this.take(4); return v; }
  u64(): bigint { const v = this.view.getBigUint64(this.p); this.take(8); return v; }
  i64(): bigint { const v = this.view.getBigInt64(this.p); this.take(8); return v; }
  bool(): boolean {
    const v = this.u32();
    if (v > 1) throw new XdrError("bool");
    return v === 1;
  }
  enumeration(allowed: number[]): number {
    const v = this.i32();
    if (!allowed.includes(v)) throw new XdrError("discriminant");
    return v;
  }
  fixed(n: number): Uint8Array {
    const s = this.take(n);
    const pad = this.take((4 - (n % 4)) % 4);
    if (pad.some((b) => b !== 0)) throw new XdrError("padding");
    return s;
  }
  var(max: number): Uint8Array {
    const n = this.u32();
    if (n > max) throw new XdrError("too long");
    return this.fixed(n);
  }
  count(max: number): number {
    const n = this.u32();
    if (n > max) throw new XdrError("too long");
    if (n > this.b.length - this.p) throw new XdrError("short");
    return n;
  }
  /** Runs `f` and returns the bytes it read. */
  span(f: (r: R) => void): Uint8Array {
    const start = this.p;
    f(this);
    return this.b.subarray(start, this.p);
  }
}
