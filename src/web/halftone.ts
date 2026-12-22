// A WebGL2 scene drawn as two-tone halftone: a plain of ledger tablets
// running to the horizon, with Hindsight's seal rising over it. A wave of
// "certified" tablets rolls through the field; the pointer lights the
// tablets under it. Pass 1 renders luminance at one texel per halftone
// cell; pass 2 draws the dots.

export interface View {
  cam: [number, number, number];
  target: [number, number, number];
  /** Direction to the seal in the sky, and its angular size. */
  seal: [number, number, number];
  sealSize: number;
  fov: number;
  /** 0..1: how far the dots have dithered in. */
  reveal: number;
  /** How many seal segments (organizations) have signed, 0..10. */
  signed: number;
  exposure: number;
  /** A tablet to single out (world xz), and how strongly. */
  mark?: [number, number];
  markOn?: number;
}

export interface Palette {
  bg: [number, number, number];
  light: [number, number, number];
  dark: [number, number, number];
}

export const COBALT: Palette = {
  bg: [0.118, 0.161, 0.949],
  light: [0.93, 0.95, 1.0],
  dark: [0.035, 0.055, 0.42],
};

const VERT = `#version 300 es
in vec2 p;
void main() { gl_Position = vec4(p, 0.0, 1.0); }`;

const SCENE = `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform float uTime;
uniform vec3 uCam, uTarget, uSeal;
uniform float uSealSize, uFov, uSigned, uExposure;
uniform vec2 uLens;      // pointer on the ground plane (world xz)
uniform float uLensOn;
uniform vec2 uMark;
uniform float uMarkOn;
out vec4 o;

const float S = 1.15;    // tablet spacing

float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }

float tabletH(vec2 id) { float h = hash(id); return 0.18 + 1.05 * h * h; }

float sdBox(vec3 p, vec3 b) { vec3 q = abs(p) - b; return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0); }

// True distance to the ground and this cell's tablet.
float dist(vec3 p, out vec2 cid, out float safe) {
  vec2 id = floor(p.xz / S);
  vec2 c = (id + 0.5) * S;
  // A gap down the middle: the road the camera travels.
  float road = step(abs(c.x), 0.9);
  float h = tabletH(id);
  float d = road > 0.5 ? 1e5 : sdBox(p - vec3(c.x, h * 0.5, c.y), vec3(0.30, h * 0.5, 0.07)) - 0.015;
  cid = id;
  vec2 r = vec2(S) * 0.5 - abs(p.xz - c);
  safe = max(min(r.x, r.y), 0.0) + 0.04;
  return min(d, p.y);
}

// For marching: never step past the cell, so neighbours aren't skipped.
float map(vec3 p, out vec2 cid) {
  float safe;
  float d = dist(p, cid, safe);
  return min(d, max(safe, 0.04));
}

float sceneD(vec3 p) { vec2 c; float s; return dist(p, c, s); }

vec3 normal(vec3 p) {
  vec2 e = vec2(0.002, 0.0);
  return normalize(vec3(sceneD(p + e.xyy) - sceneD(p - e.xyy), sceneD(p + e.yxy) - sceneD(p - e.yxy), sceneD(p + e.yyx) - sceneD(p - e.yyx)));
}

float line(float x, float w) { return smoothstep(w, 0.0, abs(x)); }

// The seal, drawn on the sky around direction uSeal.
float seal(vec3 rd) {
  vec3 sd = normalize(uSeal);
  vec3 rt = normalize(cross(sd, vec3(0.0, 1.0, 0.0)));
  vec3 up = cross(rt, sd);
  float facing = dot(rd, sd);
  if (facing < 0.0) return 0.0;
  vec2 q = vec2(dot(rd, rt), dot(rd, up)) / (facing * uSealSize);
  float r = length(q);
  float a = atan(q.y, q.x);
  float v = 0.0;
  // Ten organizations: segments of the outer ring.
  float seg = fract(a / 6.2831853 * 10.0 + 0.25);
  float idx = floor(fract(a / 6.2831853 + 0.25) * 10.0);
  float band = smoothstep(0.86, 0.87, r) * smoothstep(1.0, 0.99, r) * step(0.06, seg) * step(seg, 0.94);
  v += band * (idx < uSigned ? 1.0 : 0.32);
  // Guilloché: three families of hypotrochoid-like lines.
  for (int k = 0; k < 3; k++) {
    float fk = float(k);
    float n = 7.0 + fk * 4.0;
    float base = 0.30 + fk * 0.15;
    float amp = 0.07 - fk * 0.012;
    for (int j = 0; j < 4; j++) {
      float ph = float(j) * 0.785 + uTime * (0.05 + fk * 0.02) * (mod(fk, 2.0) * 2.0 - 1.0);
      v += 0.55 * line(r - (base + amp * sin(n * a + ph)), 0.006);
    }
  }
  v += smoothstep(0.205, 0.195, r) * 0.9;            // core
  v -= smoothstep(0.17, 0.16, r) * 0.55;             // core face
  v += line(r - 0.2, 0.008) + line(r - 0.8, 0.005) + line(r - 1.06, 0.004);
  v += 0.35 * exp(-r * 1.6);                          // glow
  return clamp(v, 0.0, 1.4) * smoothstep(1.4, 1.0, r) + 0.12 * exp(-r * 0.6);
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
  vec3 fw = normalize(uTarget - uCam);
  vec3 rt = normalize(cross(fw, vec3(0.0, 1.0, 0.0)));
  vec3 up = cross(rt, fw);
  vec3 rd = normalize(fw * uFov + uv.x * rt + uv.y * up);
  vec3 ro = uCam;

  // Sky: brighter toward the horizon, faint stars, the seal.
  float hz = 1.0 - clamp(rd.y * 3.0, 0.0, 1.0);
  float sky = 0.10 + 0.34 * pow(hz, 3.0);
  vec2 sg = floor(rd.xy / max(rd.z, 0.2) * 260.0);
  sky += step(0.996, hash(sg)) * 0.55 * clamp(rd.y * 4.0, 0.0, 1.0);
  sky += seal(rd);

  float t = 0.05, lum = sky;
  vec2 cid;
  bool hit = false;
  for (int i = 0; i < 110; i++) {
    vec3 p = ro + rd * t;
    float safe;
    float dt = dist(p, cid, safe);
    if (dt < 0.002) { hit = true; break; }
    t += min(dt, max(safe, 0.04));
    if (t > 70.0) break;
  }
  if (hit) {
    vec3 p = ro + rd * t;
    vec3 n = normal(p);
    vec3 L = normalize(vec3(-0.45, 0.75, -0.35));
    float dif = max(dot(n, L), 0.0);
    float rim = pow(1.0 - max(dot(n, -rd), 0.0), 3.0);
    bool ground = p.y < 0.01;
    float base;
    if (ground) {
      // Ground: soft shadow strips near tablets, a lit road.
      vec2 id = floor(p.xz / S);
      vec2 f = fract(p.xz / S) - 0.5;
      float road = step(abs((id.x + 0.5) * S), 0.9);
      float sh = smoothstep(0.0, 0.45, length(vec2(f.x * 0.6, f.y - 0.18)));
      base = mix(0.16 + 0.22 * sh, 0.48, road);
      base *= 0.8 + 0.2 * hash(floor(p.xz * 6.0));
    } else {
      float h = tabletH(cid);
      float top = smoothstep(h - 0.04, h, p.y);
      base = 0.22 + 0.68 * dif + 0.35 * rim + 0.25 * top;
      // Lines carved into the face: a ledger's rows.
      base *= 0.82 + 0.18 * step(0.5, fract(p.y * 9.0));
      // The certification wave rolling away from the viewer.
      float w = mod(p.z * 0.45 - uTime * 1.3 + hash(cid) * 0.6, 14.0);
      base += 0.75 * smoothstep(1.6, 0.0, w) * step(0.0, w);
      // Tablets under the pointer light up.
      base += uLensOn * 0.9 * smoothstep(3.2, 0.0, length(p.xz - uLens));
      // The singled-out tablet: yours.
      float mk = uMarkOn * step(length((cid + 0.5) * S - uMark), 0.2);
      base = mix(base, 1.2 + 0.2 * sin(uTime * 4.0), mk);
    }
    // Rings spreading out from the marked tablet.
    float rr = mod(uTime * 1.6, 4.0);
    base += uMarkOn * 0.7 * (1.0 - rr / 4.0) * smoothstep(0.18, 0.0, abs(length(p.xz - uMark) - rr));
    float fog = exp(-t * 0.055);
    lum = mix(0.10 + 0.34 * pow(hz, 3.0), base, fog);
  }
  lum *= uExposure;
  o = vec4(clamp(lum, 0.0, 1.0), 0.0, 0.0, 1.0);
}`;

const DOTS = `#version 300 es
precision highp float;
uniform sampler2D uScene;
uniform float uCell, uReveal;
uniform vec2 uMouse;     // px, -1 when away
uniform vec3 uBg, uLight, uDark;
out vec4 o;
float hash(vec2 p) { p = fract(p * vec2(443.897, 441.423)); p += dot(p, p + 19.19); return fract(p.x * p.y); }
void main() {
  vec2 cell = floor(gl_FragCoord.xy / uCell);
  vec2 c = (cell + 0.5) * uCell;
  float L = texelFetch(uScene, ivec2(cell), 0).r;
  // A soft lens: dots swell a little near the pointer.
  float md = uMouse.x < 0.0 ? 1e4 : length(c - uMouse);
  float lens = smoothstep(uCell * 14.0, 0.0, md);
  // Dither in: each cell appears at its own moment.
  float gate = step(hash(cell), uReveal * 1.08 - 0.04);
  float d = length(gl_FragCoord.xy - c);
  float aa = 0.9;
  vec3 col = uBg;
  if (L > 0.5) {
    float r = sqrt((L - 0.5) * 2.0) * uCell * (0.62 + 0.18 * lens);
    col = mix(col, uLight, smoothstep(r + aa, r - aa, d) * gate);
  } else {
    float r = sqrt((0.5 - L) * 2.0) * uCell * (0.6 + 0.1 * lens);
    col = mix(col, uDark, smoothstep(r + aa, r - aa, d) * gate);
  }
  o = vec4(col, 1.0);
}`;

function compile(gl: WebGL2RenderingContext, vs: string, fs: string) {
  const prog = gl.createProgram()!;
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
    const sh = gl.createShader(type)!;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) ?? "shader");
    gl.attachShader(prog, sh);
  }
  gl.bindAttribLocation(prog, 0, "p");
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? "link");
  const loc = new Map<string, WebGLUniformLocation | null>();
  return { prog, u: (n: string) => (loc.has(n) ? loc.get(n)! : (loc.set(n, gl.getUniformLocation(prog, n)), loc.get(n)!)) };
}

export class Halftone {
  readonly gl: WebGL2RenderingContext;
  private scene: ReturnType<typeof compile>;
  private dots: ReturnType<typeof compile>;
  private tex: WebGLTexture;
  private fbo: WebGLFramebuffer;
  private low = [0, 0];
  cell = 5;
  palette = COBALT;

  constructor(readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true, powerPreference: "high-performance" });
    if (!gl) throw new Error("WebGL2 is not available");
    this.gl = gl;
    this.scene = compile(gl, VERT, SCENE);
    this.dots = compile(gl, VERT, DOTS);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.tex = gl.createTexture()!;
    this.fbo = gl.createFramebuffer()!;
  }

  /** Sizes the canvas to its box. Returns true if it changed. */
  resize(dpr = Math.min(devicePixelRatio || 1, 2)): boolean {
    const { canvas, gl } = this;
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    const cellPx = Math.max(3, Math.round(this.cell * dpr));
    const lw = Math.ceil(w / cellPx), lh = Math.ceil(h / cellPx);
    if (canvas.width === w && canvas.height === h && this.low[0] === lw && this.low[1] === lh) return false;
    canvas.width = w;
    canvas.height = h;
    this.low = [lw, lh];
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, lw, lh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tex, 0);
    return true;
  }

  /** Where a pointer (canvas px, top-left origin) meets the ground, in world xz. */
  ground(view: View, x: number, y: number): [number, number] | undefined {
    const { width: w, height: h } = this.canvas;
    const u = (x - 0.5 * w) / h, v = (0.5 * h - y) / h;
    const fw = norm(sub(view.target, view.cam));
    const rt = norm(cross(fw, [0, 1, 0]));
    const up = cross(rt, fw);
    const rd = norm(add(add(scale(fw, view.fov), scale(rt, u)), scale(up, v)));
    if (rd[1] >= -0.01) return undefined;
    const t = -view.cam[1] / rd[1];
    return [view.cam[0] + rd[0] * t, view.cam[2] + rd[2] * t];
  }

  render(view: View, time: number, pointer?: { x: number; y: number }) {
    const { gl, canvas } = this;
    const [lw, lh] = this.low;
    const lens = pointer ? this.ground(view, pointer.x, pointer.y) : undefined;

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, lw, lh);
    gl.useProgram(this.scene.prog);
    const s = this.scene.u;
    gl.uniform2f(s("uRes"), lw, lh);
    gl.uniform1f(s("uTime"), time);
    gl.uniform3fv(s("uCam"), view.cam);
    gl.uniform3fv(s("uTarget"), view.target);
    gl.uniform3fv(s("uSeal"), view.seal);
    gl.uniform1f(s("uSealSize"), view.sealSize);
    gl.uniform1f(s("uFov"), view.fov);
    gl.uniform1f(s("uSigned"), view.signed);
    gl.uniform1f(s("uExposure"), view.exposure);
    gl.uniform2f(s("uLens"), lens?.[0] ?? 0, lens?.[1] ?? 0);
    gl.uniform1f(s("uLensOn"), lens ? 1 : 0);
    gl.uniform2f(s("uMark"), view.mark?.[0] ?? 0, view.mark?.[1] ?? 0);
    gl.uniform1f(s("uMarkOn"), view.markOn ?? 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(this.dots.prog);
    const d = this.dots.u;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.uniform1i(d("uScene"), 0);
    gl.uniform1f(d("uCell"), canvas.width / lw);
    gl.uniform1f(d("uReveal"), view.reveal);
    gl.uniform2f(d("uMouse"), pointer ? pointer.x : -1, pointer ? canvas.height - pointer.y : -1);
    gl.uniform3fv(d("uBg"), this.palette.bg);
    gl.uniform3fv(d("uLight"), this.palette.light);
    gl.uniform3fv(d("uDark"), this.palette.dark);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}

type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => scale(a, 1 / Math.hypot(...a));

/**
 * Renders still views once, offscreen, into image URLs, so the many small
 * halftone panels on the page cost one WebGL context between them.
 */
export async function stills(views: { view: View; width: number; height: number; cell?: number; time?: number }[]): Promise<string[]> {
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "position:fixed;left:-9999px;top:0;";
  document.body.appendChild(canvas);
  try {
    const ht = new Halftone(canvas);
    const out: string[] = [];
    for (const v of views) {
      canvas.style.width = `${v.width}px`;
      canvas.style.height = `${v.height}px`;
      ht.cell = v.cell ?? 4;
      ht.resize(Math.min(devicePixelRatio || 1, 2));
      ht.render(v.view, v.time ?? 7);
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
      out.push(blob ? URL.createObjectURL(blob) : "");
    }
    ht.gl.getExtension("WEBGL_lose_context")?.loseContext();
    return out;
  } finally {
    canvas.remove();
  }
}
