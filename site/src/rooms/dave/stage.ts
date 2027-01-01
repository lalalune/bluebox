const VERTEX = `#version 300 es
in vec2 a; out vec2 v; void main(){ v = vec2(a.x, 1. - a.y); gl_Position = vec4(a * 2. - 1., 0., 1.); }`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uA, uB, uD, uT, uN;
uniform vec2 uCenter, uSize, uCenter0, uSize0, uShift, uTexel, uLamp;
uniform float uPush, uFocus, uMix, uLight, uTitle, uTitleAt, uTime, uGrain, uBlue, uHaze, uSharp, uLod, uOver;
uniform vec4 uCone;
uniform vec3 uInkOff, uInkOn, uHazeCol;
in vec2 v; out vec4 o;

vec2 at(vec2 p, float d) { return p + (d - uFocus) * (uShift - uPush * (p - uCenter)); }
vec3 film(vec2 q, float lod) { return mix(textureLod(uA, q, lod).rgb, textureLod(uB, q, lod).rgb, uMix); }
float lum(vec3 c) { return dot(c, vec3(.3, .59, .11)); }

void main() {
  vec2 p = uCenter + (v - .5) * uSize;
  // Walk from the lens into the room until something is there.
  float d = 1., was = 1.; vec2 q = p; const float STEP = 1. / 18.;
  for (int i = 0; i < 18; i++) { d = 1. - float(i) * STEP; q = at(p, d); if (textureLod(uD, q, 0.).r >= d) break; was = d; }
  for (int i = 0; i < 4; i++) { float m = (d + was) * .5; vec2 r = at(p, m); if (textureLod(uD, r, 0.).r >= m) { d = m; q = r; } else was = m; }
  float here = textureLod(uD, q, 0.).r;

  vec3 c = film(q, uLod);
  c = max(c + (c - film(q, uLod + 1.4)) * uSharp, 0.);

  if (uTitle > .001) {
    vec2 s = (at(p, uTitleAt) - uCenter0) / uSize0 + .5;
    float behind = max(uOver, 1. - smoothstep(uTitleAt - .012, uTitleAt + .012, here));
    vec2 in01 = step(vec2(0.), s) * step(s, vec2(1.));
    float inside = in01.x * in01.y;
    float shade = textureLod(uT, s - uLamp * vec2(.011, .017), 4.2).a * inside;
    c *= 1. - .62 * shade * behind * uTitle * (.35 + .65 * uMix);
    float ink = texture(uT, s).a * inside * behind * uTitle;
    float e = 2.2;
    vec2 g = vec2(textureLod(uT, s + vec2(uTexel.x * e, 0.), 1.4).a - textureLod(uT, s - vec2(uTexel.x * e, 0.), 1.4).a,
                  textureLod(uT, s + vec2(0., uTexel.y * e), 1.4).a - textureLod(uT, s - vec2(0., uTexel.y * e), 1.4).a);
    float room = lum(film(q, 6.));
    float wear = texture(uN, s * vec2(2.6, 1.7)).r * .6 + texture(uN, s * vec2(9., 6.)).r * .4;
    vec3 paint = mix(uInkOff, uInkOn * (.80 + .85 * room), uMix) * (.93 + .14 * wear);
    paint += -dot(g, uLamp) * mix(.05, .30, uMix);
    c = mix(c, paint, ink);
  }

  // Smoke in the lamp light, so that a still picture breathes.
  float n = texture(uN, p * vec2(.9, .6) + vec2(uTime * .006, uTime * .011)).r * texture(uN, p * vec2(1.9, 1.3) - vec2(uTime * .009, -uTime * .007)).r;
  vec2 ax = normalize(uCone.zw - uCone.xy), w = p - uCone.xy; float t = dot(w, ax), off = length(w - ax * t);
  float beam = smoothstep(0., .1, t) * exp(-t * 1.5) * exp(-pow(off / (.05 + t * .42), 2.) * 2.);
  c += uHazeCol * beam * (n * 2.2 + .12) * uHaze * uMix;

  // Bright things bleed a little red, as they do on film.
  vec3 glow = film(q, 5.); c += vec3(1., .40, .17) * pow(max(lum(glow) - .30, 0.), 1.25) * .30 * (1. - uBlue) + glow * vec3(.10, .22, .55) * uBlue * .55;

  float edge = dot((v - .5) * vec2(1.05, 1.), (v - .5) * vec2(1.05, 1.));
  c *= 1. - .95 * smoothstep(.12, .62, edge);
  c *= uLight;
  float grain = texture(uN, v * vec2(5.1, 3.7) + vec2(fract(uGrain * .731), fract(uGrain * .379))).g - .5;
  c += grain * (.05 + .05 * (1. - lum(c))) * step(.001, uLight);
  o = vec4(c, 1.);
}`;

export const NEAREST = 1.5;
export type Side = "L" | "P";
export interface Shot {
  readonly off: string;
  readonly on: string;
  readonly depth: string;
  readonly keep: Readonly<Record<Side, readonly [number, number]>>;
  readonly focus: number;
  readonly travel: readonly [number, number, number];
  readonly lamp: readonly [number, number];
  readonly cone: readonly [number, number, number, number];
  readonly haze: number;
  readonly warm: boolean;
  readonly close?: Readonly<Record<Side, readonly [number, number]>>;
  readonly title?: Title;
  readonly ink?: readonly [number, number, number];
}
export interface Title {
  readonly at: number;
  readonly over?: boolean;
  readonly draw: (g: CanvasRenderingContext2D, w: number, h: number, side: Side) => void;
}
export interface Look {
  readonly shot: Shot;
  readonly mix: number;
  readonly light: number;
  readonly title: number;
  readonly x: number;
  readonly y: number;
  readonly push: number;
  readonly time: number;
  readonly blue: number;
  readonly near: number;
  readonly jolt: readonly [number, number];
  readonly frame?: string | undefined;
}

interface Picture { tex: WebGLTexture; ready: boolean; w: number; h: number }
const picture = async (url: string) => {
  const r = await fetch(url);
  if (!r.ok || !(r.headers.get("content-type") ?? "").startsWith("image/")) throw new Error(`no picture at ${url}`);
  return r.blob();
};

export class Stage {
  private readonly gl: WebGL2RenderingContext;
  private readonly at = new Map<string, WebGLUniformLocation | null>();
  private readonly pictures = new Map<string, Picture>();
  private readonly arrived: (() => void)[] = [];
  private readonly program: WebGLProgram;
  private readonly noise: WebGLTexture;
  private readonly title: WebGLTexture;
  private titleKey = "";
  private readonly blank: WebGLTexture;
  scale = Math.min(Math.max(window.devicePixelRatio || 1, 1.25), 1.6);
  width = 0;
  height = 0;
  side: Side = "L";

  static on(canvas: HTMLCanvasElement): Stage | null {
    const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true, powerPreference: "high-performance" });
    if (!gl) return null;
    try { return new Stage(canvas, gl); } catch { return null; }
  }

  private constructor(private readonly canvas: HTMLCanvasElement, gl: WebGL2RenderingContext) {
    this.gl = gl;
    const make = (kind: number, text: string) => {
      const s = gl.createShader(kind)!; gl.shaderSource(s, text); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "shader");
      return s;
    };
    const p = (this.program = gl.createProgram());
    gl.attachShader(p, make(gl.VERTEX_SHADER, VERTEX)); gl.attachShader(p, make(gl.FRAGMENT_SHADER, FRAGMENT)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? "link");
    gl.useProgram(p);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 2, 0, 0, 2]), gl.STATIC_DRAW);
    const a = gl.getAttribLocation(p, "a"); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    ["uA", "uB", "uD", "uT", "uN"].forEach((name, i) => gl.uniform1i(gl.getUniformLocation(p, name), i));
    this.blank = this.texture(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
    this.title = this.texture(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
    this.noise = this.texture(true); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 256, 0, gl.RGBA, gl.UNSIGNED_BYTE, clouds()); gl.generateMipmap(gl.TEXTURE_2D);
  }

  private u(name: string) { let l = this.at.get(name); if (l === undefined) this.at.set(name, (l = this.gl.getUniformLocation(this.program, name))); return l; }

  private texture(repeat = false) {
    const gl = this.gl, t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    const wrap = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, repeat ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    return t;
  }

  want(url: string): boolean {
    const known = this.pictures.get(url);
    if (known) return known.ready;
    const gl = this.gl, mine: Picture = { tex: this.texture(), ready: false, w: 1, h: 1 };
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
    this.pictures.set(url, mine);
    void picture(url).catch(() => picture(`/public${url}`)).then((b) => createImageBitmap(b, { colorSpaceConversion: "none", premultiplyAlpha: "none" })).then((image) => { this.arrived.push(() => {
      if (this.pictures.get(url) !== mine) { gl.deleteTexture(mine.tex); image.close(); return; }
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, mine.tex);
      if (url.includes("-depth")) { gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, image); }
      else { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image); gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); }
      mine.w = image.width; mine.h = image.height; mine.ready = true; image.close();
    }); }).catch(() => setTimeout(() => { if (this.pictures.get(url) === mine) this.pictures.delete(url); }, 3000));
    return false;
  }

  has(url: string) { return this.pictures.get(url)?.ready ?? false; }
  settle(all: boolean) { do this.arrived.shift()?.(); while (all && this.arrived.length); }

  drop(gone: (url: string) => boolean) { for (const [url, p] of this.pictures) if (gone(url)) { if (p.ready) this.gl.deleteTexture(p.tex); this.pictures.delete(url); } }

  resize(width: number, height: number) {
    this.width = width; this.height = height; this.side = width / height < 0.9 ? "P" : "L"; this.titleKey = "";
    this.canvas.width = Math.round(width * this.scale); this.canvas.height = Math.round(height * this.scale);
    this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
  }

  retitle() { this.titleKey = ""; }

  private letters(title: Title) {
    const gl = this.gl, key = `${title.at}|${this.width}|${this.height}|${this.scale}`;
    if (key === this.titleKey) return;
    this.titleKey = key;
    const c = document.createElement("canvas"); c.width = this.canvas.width; c.height = this.canvas.height;
    const g = c.getContext("2d")!; g.scale(this.scale, this.scale); g.fillStyle = "#fff"; title.draw(g, this.width, this.height, this.side);
    gl.bindTexture(gl.TEXTURE_2D, this.title); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
    gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  }

  url(pattern: string) { return pattern.replace("*", this.side); }

  draw(look: Look): boolean {
    const { shot } = look, gl = this.gl, get = (url: string) => { this.want(url); return this.pictures.get(url); };
    const a = get(look.frame ?? this.url(shot.off)), b = get(look.frame ?? this.url(shot.on)), d = get(this.url(shot.depth));
    if (!a?.ready || !b?.ready || !d?.ready) return false;
    if (shot.title) this.letters(shot.title);
    [a.tex, b.tex, d.tex, shot.title ? this.title : this.blank, this.noise].forEach((t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); });
    const screen = this.width / this.height, picture = a.w / a.h, spare = 0.93;
    const w0 = (screen > picture ? 1 : screen / picture) * spare, h0 = (screen > picture ? picture / screen : 1) * spare;
    const [kx, ky] = shot.keep[this.side], rim = (1 - spare) / 2;
    const cx0 = Math.min(1 - rim - w0 / 2, Math.max(rim + w0 / 2, kx)), cy0 = Math.min(1 - rim - h0 / 2, Math.max(rim + h0 / 2, ky));
    const zoom = (1 + look.push * 0.045) * (1 + look.near * 1.25), [tx, ty, tz] = shot.travel, [nx, ny] = shot.close?.[this.side] ?? [cx0, cy0];
    gl.uniform2f(this.u("uCenter"), cx0 + (nx - cx0) * look.near + look.jolt[0], cy0 + (ny - cy0) * look.near + look.jolt[1]); gl.uniform2f(this.u("uSize"), w0 / zoom, h0 / zoom);
    const far = shot.title ? (1 + NEAREST * 0.045) / (1 + (shot.focus - shot.title.at) * NEAREST * tz) : 1;
    gl.uniform2f(this.u("uCenter0"), cx0, cy0); gl.uniform2f(this.u("uSize0"), w0 / far, h0 / far);
    gl.uniform2f(this.u("uShift"), look.x * tx, (look.y * ty) * picture / 1.6);
    gl.uniform2f(this.u("uTexel"), 1 / this.canvas.width, 1 / this.canvas.height);
    gl.uniform2f(this.u("uLamp"), shot.lamp[0], shot.lamp[1]);
    gl.uniform4f(this.u("uCone"), ...shot.cone);
    gl.uniform3f(this.u("uInkOff"), ...(shot.ink ?? [0.075, 0.13, 0.25])); gl.uniform3f(this.u("uInkOn"), 0.98, 0.905, 0.765);
    if (shot.warm) gl.uniform3f(this.u("uHazeCol"), 1, 0.74, 0.42); else gl.uniform3f(this.u("uHazeCol"), 0.2, 0.45, 1);
    const f: Record<string, number> = { uPush: look.push * tz, uFocus: shot.focus, uMix: look.mix, uLight: look.light, uTitle: shot.title ? look.title : 0, uTitleAt: shot.title?.at ?? 0, uTime: look.time, uGrain: Math.floor(look.time * 24) % 997, uBlue: look.blue, uHaze: shot.haze, uSharp: 0.35, uOver: shot.title?.over ? 1 : 0, uLod: Math.max(0, Math.log2((a.w * w0) / zoom / this.canvas.width)) };
    for (const [name, value] of Object.entries(f)) gl.uniform1f(this.u(name), value);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return true;
  }
}

function clouds(): Uint8Array {
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const size = 256, sum = new Float32Array(size * size); let most = 0;
  for (const [cells, much] of [[4, 1], [8, 0.55], [16, 0.3], [32, 0.16], [64, 0.09]] as const) {
    const grid = Float32Array.from({ length: cells * cells }, rnd), ease = (t: number) => t * t * (3 - 2 * t);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const u = (x / size) * cells, v = (y / size) * cells, i = Math.floor(u), j = Math.floor(v), s = ease(u - i), t = ease(v - j);
      const g = (a: number, b: number) => grid[(b % cells) * cells + (a % cells)];
      sum[y * size + x] += much * ((g(i, j) * (1 - s) + g(i + 1, j) * s) * (1 - t) + (g(i, j + 1) * (1 - s) + g(i + 1, j + 1) * s) * t);
    }
    most += much;
  }
  const out = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) { out[i * 4] = Math.min(255, Math.max(0, ((sum[i] / most - 0.25) / 0.5) * 255)); out[i * 4 + 1] = ((rnd() + rnd() + rnd()) / 3) * 255; out[i * 4 + 3] = 255; }
  return out;
}
