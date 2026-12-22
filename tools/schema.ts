// A parser for the XDR language (RFC 4506) as used in stellar/stellar-xdr.
// It turns the .x files into a schema that Lockstep uses to generate,
// encode and decode values independently of any Stellar SDK.

export type TypeRef =
  | { k: "int" } | { k: "uint" } | { k: "hyper" } | { k: "uhyper" } | { k: "bool" }
  | { k: "opaque"; fixed: number } | { k: "varopaque"; max: number }
  | { k: "string"; max: number }
  | { k: "array"; of: TypeRef; fixed: number } | { k: "vararray"; of: TypeRef; max: number }
  | { k: "optional"; of: TypeRef }
  | { k: "ref"; name: string }
  | { k: "void" }
  | { k: "inlineStruct"; fields: Field[] }
  | { k: "inlineUnion"; u: UnionDef };

export interface Field { name: string; type: TypeRef }
export interface Arm { cases: (string | number)[]; isDefault: boolean; field: Field | null }
export interface UnionDef { discName: string; discType: TypeRef; arms: Arm[] }

export type Def =
  | { kind: "enum"; name: string; members: { name: string; value: number }[] }
  | { kind: "struct"; name: string; fields: Field[] }
  | { kind: "union"; name: string; u: UnionDef }
  | { kind: "typedef"; name: string; type: TypeRef };

export interface Schema {
  defs: Map<string, Def>;
  consts: Map<string, number>;
  enumValues: Map<string, number>; // every enum member name -> value
  order: string[]; // definition order, for stable iteration
}

const UNBOUNDED = 0xffffffff;

function tokenize(src: string): string[] {
  src = src.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ").replace(/^%.*$/gm, " ");
  const out: string[] = [];
  const re = /\s*([A-Za-z_][A-Za-z0-9_]*|0x[0-9a-fA-F]+|-?\d+|[{}()\[\]<>;:,=*])/y;
  let i = 0;
  while (i < src.length) {
    re.lastIndex = i;
    const m = re.exec(src);
    if (!m) {
      if (/^\s*$/.test(src.slice(i))) break;
      throw new Error(`xdr: cannot tokenize near: ${src.slice(i, i + 40)}`);
    }
    out.push(m[1]);
    i = re.lastIndex;
  }
  return out;
}

class Parser {
  i = 0;
  constructor(private t: string[], private s: Schema) {}
  peek(o = 0) { return this.t[this.i + o]; }
  next() { const v = this.t[this.i++]; if (v === undefined) throw new Error("xdr: unexpected end"); return v; }
  eat(v: string) { const g = this.next(); if (g !== v) throw new Error(`xdr: expected ${v}, got ${g} at token ${this.i}`); }
  maybe(v: string) { if (this.peek() === v) { this.i++; return true; } return false; }

  value(tok: string): number {
    if (/^-?\d+$/.test(tok)) return parseInt(tok, 10);
    if (/^0x/i.test(tok)) return parseInt(tok, 16);
    const c = this.s.consts.get(tok) ?? this.s.enumValues.get(tok);
    if (c === undefined) throw new Error(`xdr: unknown constant ${tok}`);
    return c;
  }

  file() {
    while (this.i < this.t.length) {
      if (this.peek() === "namespace") { this.next(); this.next(); this.eat("{"); continue; }
      if (this.peek() === "}") { this.next(); this.maybe(";"); continue; }
      this.definition();
    }
  }

  add(d: Def) {
    if (this.s.defs.has(d.name)) throw new Error(`xdr: duplicate ${d.name}`);
    this.s.defs.set(d.name, d);
    this.s.order.push(d.name);
  }

  definition() {
    const kw = this.next();
    if (kw === "const") {
      const name = this.next(); this.eat("="); const v = this.value(this.next()); this.eat(";");
      this.s.consts.set(name, v); return;
    }
    if (kw === "enum") { const name = this.next(); const members = this.enumBody(); this.eat(";"); this.add({ kind: "enum", name, members }); return; }
    if (kw === "struct") { const name = this.next(); const fields = this.structBody(); this.eat(";"); this.add({ kind: "struct", name, fields }); return; }
    if (kw === "union") { const name = this.next(); const u = this.unionBody(); this.eat(";"); this.add({ kind: "union", name, u }); return; }
    if (kw === "typedef") {
      const f = this.decl(); this.eat(";");
      if (!f.field) throw new Error("xdr: typedef void");
      this.add({ kind: "typedef", name: f.field.name, type: f.field.type }); return;
    }
    throw new Error(`xdr: unexpected ${kw} at token ${this.i}`);
  }

  enumBody() {
    this.eat("{");
    const members: { name: string; value: number }[] = [];
    let last = -1;
    while (!this.maybe("}")) {
      const name = this.next();
      const value = this.maybe("=") ? this.value(this.next()) : last + 1;
      last = value;
      members.push({ name, value });
      this.s.enumValues.set(name, value);
      this.maybe(",");
    }
    return members;
  }

  structBody(): Field[] {
    this.eat("{");
    const fields: Field[] = [];
    while (!this.maybe("}")) {
      const d = this.decl(); this.eat(";");
      if (d.field) fields.push(d.field);
    }
    return fields;
  }

  unionBody(): UnionDef {
    this.eat("switch"); this.eat("(");
    const discType = this.typeSpec();
    const discName = this.next();
    this.eat(")"); this.eat("{");
    const arms: Arm[] = [];
    while (!this.maybe("}")) {
      const cases: (string | number)[] = [];
      let isDefault = false;
      for (;;) {
        if (this.maybe("case")) {
          const tok = this.next();
          cases.push(/^-?\d+$|^0x/i.test(tok) ? this.value(tok) : tok);
          this.eat(":");
        } else if (this.maybe("default")) { isDefault = true; this.eat(":"); }
        else break;
      }
      const d = this.decl(); this.eat(";");
      arms.push({ cases, isDefault, field: d.field });
    }
    return { discName, discType, arms };
  }

  typeSpec(): TypeRef {
    const tok = this.next();
    switch (tok) {
      case "int": return { k: "int" };
      case "hyper": return { k: "hyper" };
      case "bool": return { k: "bool" };
      case "unsigned": {
        const n = this.next();
        if (n === "int") return { k: "uint" };
        if (n === "hyper") return { k: "uhyper" };
        throw new Error(`xdr: unsigned ${n}`);
      }
      case "struct": return { k: "inlineStruct", fields: this.structBody() };
      case "union": return { k: "inlineUnion", u: this.unionBody() };
      case "enum": throw new Error("xdr: inline enum not supported");
      default: return { k: "ref", name: tok };
    }
  }

  bound(open: string, close: string): number {
    if (this.maybe(close)) return UNBOUNDED;
    const v = this.value(this.next()); this.eat(close); return v;
  }

  decl(): { field: Field | null } {
    if (this.maybe("void")) return { field: null };
    if (this.peek() === "opaque" || this.peek() === "string") {
      const kw = this.next(); const name = this.next();
      if (this.maybe("[")) { const n = this.bound("[", "]"); return { field: { name, type: { k: "opaque", fixed: n } } }; }
      this.eat("<"); const max = this.bound("<", ">");
      return { field: { name, type: kw === "opaque" ? { k: "varopaque", max } : { k: "string", max } } };
    }
    const base = this.typeSpec();
    if (this.maybe("*")) { const name = this.next(); return { field: { name, type: { k: "optional", of: base } } }; }
    const name = this.next();
    if (this.maybe("[")) { const n = this.bound("[", "]"); return { field: { name, type: { k: "array", of: base, fixed: n } } }; }
    if (this.maybe("<")) { const max = this.bound("<", ">"); return { field: { name, type: { k: "vararray", of: base, max } } }; }
    return { field: { name, type: base } };
  }
}

export function parseXdr(sources: string[]): Schema {
  const s: Schema = { defs: new Map(), consts: new Map(), enumValues: new Map(), order: [] };
  // Constants and enums can be used before they are defined in another file,
  // so parse in two passes: first collect enums/consts, then everything.
  for (const src of sources) {
    const scratch: Schema = { defs: new Map(), consts: s.consts, enumValues: s.enumValues, order: [] };
    try { new Parser(tokenize(src), scratch).file(); } catch { /* second pass reports errors */ }
  }
  for (const src of sources) new Parser(tokenize(src), s).file();
  return s;
}

/** Follow typedefs and refs to the definition or primitive a type finally is. */
export function resolve(s: Schema, t: TypeRef): TypeRef | Def {
  let cur: TypeRef | Def = t;
  for (let guard = 0; guard < 64; guard++) {
    if ("k" in cur && cur.k === "ref") {
      const d = s.defs.get(cur.name);
      if (!d) throw new Error(`xdr: unknown type ${cur.name}`);
      cur = d;
      continue;
    }
    if ("kind" in cur && cur.kind === "typedef") { cur = (cur as unknown as { type: typeof cur }).type; continue; }
    return cur;
  }
  throw new Error("xdr: typedef loop");
}
