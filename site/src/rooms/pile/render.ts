import type { Pen } from "./letters.ts";

const HEAD = `#version 300 es
precision highp float;
`;
const FULL = `${HEAD}in vec2 a; uniform vec2 uView; out vec2 vP;
void main(){ vP=(a*.5+.5)*uView; vP.y=uView.y-vP.y; gl_Position=vec4(a,0.,1.); }`;
const BOX = `${HEAD}in vec2 a; uniform vec2 uView,uC,uTurn,uReach; out vec2 vP,vQ;
void main(){ vQ=a*uReach; vP=uC+vec2(uTurn.x*vQ.x-uTurn.y*vQ.y,uTurn.y*vQ.x+uTurn.x*vQ.y);
 gl_Position=vec4(vP.x/uView.x*2.-1.,1.-vP.y/uView.y*2.,0.,1.); }`;

const ROOM = `${HEAD}in vec2 vP; out vec4 o; uniform sampler2D uNight,uDay; uniform vec4 uAtNight,uAtDay; uniform vec2 uView; uniform float uMix,uFloor,uLod,uTop;
vec3 pic(sampler2D s, vec4 at){ vec2 uv=(vP-at.xy)/at.zw; return textureLod(s,clamp(uv,.002,.998),uLod).rgb; }
float hash(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
void main(){
 vec3 n=pic(uNight,uAtNight); vec3 d=pic(uDay,uAtDay)*1.08;
 vec3 c=mix(n,d,uMix);
 vec2 u=vP/uView; float v=smoothstep(1.05,.25,length((u-vec2(.5,.36))*vec2(1.0,1.1)));
 c*=mix(.32,1.02,v);
 c=mix(c,vec3(.030,.027,.024),smoothstep(uFloor-uView.y*.22,uFloor+10.,vP.y));
 c+=(hash(floor(vP*1.5))-.5)*.035;
 c*=1.-mix(.22,.6,uMix)*smoothstep(uTop-30.,uTop+90.,vP.y);
 o=vec4(c,1.); }`;

const FLAT_V = `${HEAD}in vec3 a; uniform vec2 uView,uShift; out float vV; out vec2 vP;
void main(){ vV=a.z; vP=a.xy+uShift; gl_Position=vec4(vP.x/uView.x*2.-1.,1.-vP.y/uView.y*2.,0.,1.); }`;
const FLAT = `${HEAD}in float vV; in vec2 vP; out vec4 o; uniform vec3 uTop,uFoot;
void main(){ o=vec4(mix(uFoot,uTop,smoothstep(-.1,1.,vV)),1.); }`;

const SDF = `
float box(vec2 q, vec2 h, float r){ vec2 d=abs(q)-h+r; return length(max(d,0.))+min(max(d.x,d.y),0.)-r; }`;

const SHADE = `${HEAD}in vec2 vQ; out vec4 o; uniform vec2 uHalf; uniform float uR,uSoft,uDeep; uniform vec3 uTint;${SDF}
void main(){
 float d=box(vQ,uHalf,uR);
 float dark=1.-smoothstep(-uR*.7,uSoft,d); dark*=dark;
 float heart=1.-smoothstep(-uR*.95,uR*.15,d);
 vec3 c=mix(vec3(1.),vec3(.12,.10,.10),dark*uDeep);
 c=mix(c,uTint*.95+.05,heart*.72*step(.001,uTint.r+uTint.g+uTint.b));
 o=vec4(c,1.); }`;

const SOLID = `${HEAD}in vec2 vQ; out vec4 o; uniform vec2 uHalf; uniform float uR,uPx; uniform vec3 uTop,uFoot;${SDF}
void main(){ float d=box(vQ,uHalf,uR); float a=clamp(.5-d*uPx,0.,1.); o=vec4(mix(uTop,uFoot,vQ.y/uHalf.y*.5+.5)*a,a); }`;

const CUT = `${HEAD}in vec2 vQ; out vec4 o; uniform sampler2D uPic,uGlowPic; uniform vec2 uReach; uniform float uGlow,uSeen;
void main(){ vec2 uv=vQ/uReach*.5+.5; vec4 c=texture(uPic,uv,-.35); c.rgb*=c.a;
 if(uGlow>.001) c.rgb+=texture(uGlowPic,uv,-.35).rgb*uGlow*c.a;
 o=c*uSeen; }`;

const GLASS = `${HEAD}in vec2 vQ,vP; out vec4 o;
uniform sampler2D uScene,uWords; uniform vec2 uView,uTurn,uHalf,uWordAt; uniform vec4 uWord; uniform float uR,uPx,uMilk,uSeen,uFlip,uLit; uniform vec3 uTint,uInk;${SDF}
vec3 look(vec2 p, float lod){ vec2 u=p/uView; u.y=1.-u.y; return textureLod(uScene,clamp(u,.001,.999),lod).rgb; }
float band(float x, float a, float b, float s){ return smoothstep(a-s,a+s,x)*smoothstep(b+s,b-s,x); }
/** What stands on our side and is mirrored: a window with blinds at the left, a lamp at the right, the pale letters
 below. Where the mirrored ray meets it depends on the place, so no two pills carry the same light. */
vec3 room(vec2 p, vec3 r){
 float front=smoothstep(.06,.30,r.z); if(front<=0.) return vec3(0.);
 vec2 h=p+r.xy/max(r.z,.03)*uView.y*.4; vec2 f=fwidth(h)*.8;
 vec2 w=(h-vec2(uView.x*.20,-uView.y*.34))/vec2(uView.x*.19,uView.y*.40); vec2 fw=f/vec2(uView.x*.19,uView.y*.40);
 float frame=band(w.x,-1.,1.,.02+fw.x)*band(w.y,-1.,1.,.02+fw.y)*(1.-.9*band(w.x,-.05,.05,.01+fw.x));
 float slat=mix(smoothstep(-.35-fw.y*9.,.10+fw.y*9.,sin(w.y*11.+w.x*.35)),.62,smoothstep(.10,.5,fw.y));
 float d=length((h-vec2(uView.x*.80,-uView.y*.42))/vec2(uView.x*.10,uView.y*.15)); float fd=length(f/vec2(uView.x*.10,uView.y*.15));
 float lamp=smoothstep(1.+fd,1.-fd-.12,d);
 float sky=smoothstep(.1,.95,-r.y)*.13, foot=smoothstep(.5,.96,r.y)*.20;
 return (vec3(.72,.86,1.)*frame*slat*.95+vec3(1.,.86,.62)*(lamp*1.7+.16/(.35+d*d)*step(h.y,0.))+vec3(1.,.9,.76)*sky+vec3(.95,.86,.72)*foot)*front; }
void main(){
 vec2 q=vQ; float sd=box(q,uHalf,uR); float cover=clamp(.5-sd*uPx,0.,1.);
 if(cover<=0.) discard;
 float e=max(0.,-sd);
 vec2 d=abs(q)-(uHalf-uR); vec2 g=(d.x>0.||d.y>0.)?normalize(max(d,vec2(1e-4)))*sign(q):(d.x>d.y?vec2(sign(q.x),0.):vec2(0.,sign(q.y)));
 float t=clamp(e/(uR*.98),0.,1.); float m=1.-t;
 float bend=pow(m,mix(1.25,2.2,uMilk));
 vec3 n=vec3(g*bend,sqrt(max(0.,1.-bend*bend)));
 mat2 turn=mat2(uTurn.x,uTurn.y,-uTurn.y,uTurn.x);
 vec3 N=vec3(turn*n.xy,n.z); vec2 G=turn*g;
 // Solid glass turns what is behind it round at the rim.
 float pull=uR*(1.55*pow(m,2.4)+.10*m);
 float lod=log2(max(1.,uPx))+mix(.55,2.2,uMilk)+1.2*m*m;
 vec3 seen=vec3(look(vP-G*pull*.93,lod).r,look(vP-G*pull,lod).g,look(vP-G*pull*1.08,lod).b);
 // Heavy glass: colour by thickness, and light that gathers at the far side.
 float thick=.55+.75*n.z;
 vec3 through=pow(uTint,vec3(thick*1.05));
 vec2 L=normalize(vec2(.30,-.95));
 float far=pow(max(0.,dot(-N.xy,L)),1.6)*smoothstep(0.,.16,t);
 float body=.5+.5*dot(q/uHalf.yy,vec2(-L.x*uTurn.x,-L.y))*.5;
 vec3 glow=uTint*(.085+.12*body)+(uTint*.85+.15*uTint.rrr*uTint)*far*.95;
 vec3 heavy=seen*through*1.55+glow;
 // Light glass: pale, nearly nothing.
 vec3 pale=mix(seen,vec3(.965,.955,.93),.80+.06*n.z)+far*.10;
 vec3 c=mix(heavy,pale,uMilk);
 vec3 r=reflect(vec3(0.,0.,-1.),N);
 float f=.045+.955*pow(1.-N.z,4.);
 vec3 mir=room(vP,r);
 c=mix(c,mir+seen*.25,f*mix(.55,.25,uMilk));
 c+=mir*mix(.62,.30,uMilk);
 // The rim: a dark line outside, a bright one within.
 c*=mix(mix(.42,.86,uMilk),1.,smoothstep(0.,mix(3.2,1.6,uMilk),e));
 float line=smoothstep(1.2,2.4,e)*smoothstep(5.4,2.8,e);
 c+=line*(.10+.34*max(0.,dot(N.xy,L))+.16*max(0.,dot(-N.xy,L)))*mix(uTint*.5+.5,vec3(1.),uMilk);
 c+=uTint*uLit*(.10+.25*m);
 // The words lie inside the glass, with a shadow under them.
 vec2 w=q*uFlip; vec2 uv=uWord.xy+(w/uWordAt*.5+.5)*uWord.zw;
 if(uWord.z>0.&&abs(w.x)<uWordAt.x&&abs(w.y)<uWordAt.y){
  vec2 one=uWord.zw/(2.*uWordAt); vec2 edge=uWordAt-abs(w); float inside=smoothstep(0.,1.5,min(edge.x,edge.y));
  float under=textureLod(uWords,uv-one*vec2(0.,1.8)*uFlip,1.2).a*(1.-uMilk)*inside;
  c*=1.-.72*under;
  float ink=texture(uWords,uv,-.6).a*inside;
  c=mix(c,uInk,ink*.98);
 }
 cover*=uSeen; o=vec4(c*cover,cover); }`;

const COPY = `${HEAD}in vec2 vP; out vec4 o; uniform sampler2D uScene; uniform vec2 uView;
void main(){ vec2 u=vP/uView; u.y=1.-u.y; o=textureLod(uScene,u,0.); }`;

export type Pic = "night" | "gone" | "close" | "day" | "body" | "hand" | "lamp" | "jaw";
const CUTS: readonly Pic[] = ["body", "hand", "lamp", "jaw"];
type Program = { of: WebGLProgram; at: Record<string, WebGLUniformLocation | null> };
export type Rgb = readonly [number, number, number];
export type Word = { u: number; v: number; w: number; h: number; hx: number; hy: number };
export type Glass = {
  x: number; y: number; a: number; hx: number; hy: number; r: number;
  tint: Rgb; milk: number; seen: number; flip: number; lit: number; word: Word | null; ink: Rgb;
};
export type Shade = { x: number; y: number; a: number; hx: number; hy: number; r: number; soft: number; deep: number; tint: Rgb };
export type Slab = { x: number; y: number; hx: number; hy: number; r: number; top: Rgb; foot: Rgb };
export type Scene = {
  wall: Pic; night: readonly [number, number, number, number]; day: readonly [number, number, number, number];
  mix: number; floor: number; top: number; blur: number;
  letters: Pen; dot: { from: number; count: number }; shades: Shade[]; slabs: Slab[];
  phone: { x: number; y: number; a: number; sx: number; sy: number; hop: number; tilt: number; lamp: number; hx: number; hy: number };
  jaw: { x: number; y: number; a: number; hx: number; hy: number; seen: number; front: boolean } | null;
  heavy: Glass[]; light: Glass[];
};

export class Renderer {
  private gl: WebGL2RenderingContext;
  private p: Record<string, Program> = {};
  private tri: WebGLVertexArrayObject; private quad: WebGLVertexArrayObject; private mesh: WebGLVertexArrayObject; private meshAt: WebGLBuffer;
  private soft: WebGLFramebuffer; private softAt: WebGLRenderbuffer;
  private one: WebGLFramebuffer; private oneAt: WebGLTexture | null = null;
  private two: WebGLFramebuffer; private twoAt: WebGLTexture | null = null;
  private pics = {} as Record<Pic, WebGLTexture>;
  private have = new Set<Pic>();
  private words: WebGLTexture;
  private samples: number;
  w = 1; h = 1; px = 1;

  constructor(readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: "high-performance" });
    if (!gl) throw new Error("no WebGL2");
    this.gl = gl;
    this.samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES) as number);
    const make = (name: string, vs: string, fs: string) => {
      const of = gl.createProgram();
      for (const [type, text] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
        const s = gl.createShader(type)!;
        gl.shaderSource(s, text); gl.compileShader(s); gl.attachShader(of, s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`${name}: ${gl.getShaderInfoLog(s) ?? ""}`);
      }
      gl.bindAttribLocation(of, 0, "a"); gl.linkProgram(of);
      if (!gl.getProgramParameter(of, gl.LINK_STATUS)) throw new Error(`${name}: ${gl.getProgramInfoLog(of) ?? ""}`);
      const at: Program["at"] = {};
      const n = gl.getProgramParameter(of, gl.ACTIVE_UNIFORMS) as number;
      for (let i = 0; i < n; i++) { const u = gl.getActiveUniform(of, i)!; at[u.name] = gl.getUniformLocation(of, u.name); }
      this.p[name] = { of, at };
    };
    make("room", FULL, ROOM); make("flat", FLAT_V, FLAT); make("shade", BOX, SHADE); make("solid", BOX, SOLID);
    make("cut", BOX, CUT); make("glass", BOX, GLASS); make("copy", FULL, COPY);
    const shape = (data: number[]) => {
      const v = gl.createVertexArray(); gl.bindVertexArray(v);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      return v;
    };
    this.tri = shape([-1, -1, 3, -1, -1, 3]); this.quad = shape([-1, -1, 1, -1, -1, 1, 1, 1]);
    this.mesh = gl.createVertexArray(); gl.bindVertexArray(this.mesh);
    this.meshAt = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.meshAt);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    this.soft = gl.createFramebuffer(); this.softAt = gl.createRenderbuffer();
    this.one = gl.createFramebuffer(); this.two = gl.createFramebuffer();
    this.words = gl.createTexture();
    const dark = new Uint8Array([14, 13, 12, 255]);
    for (const name of ["night", "gone", "close", "day", ...CUTS] as const) {
      this.pics[name] = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.pics[name]);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, CUTS.includes(name) ? new Uint8Array(4) : dark);
    }
  }

  async load(name: Pic, src: string) {
    const img = new Image(); img.src = src; await img.decode();
    if (this.gl.isContextLost()) return;
    this.picture(this.pics[name], img); this.have.add(name);
  }
  has(name: Pic) { return this.have.has(name); }
  private picture(at: WebGLTexture, from: TexImageSource) {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, at);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, from);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  setWords(from: HTMLCanvasElement) { this.picture(this.words, from); }

  size(w: number, h: number, px: number) {
    const { gl, canvas } = this;
    const W = Math.round(w * px), H = Math.round(h * px);
    if (canvas.width === W && canvas.height === H && this.oneAt) return;
    canvas.width = W; canvas.height = H; this.w = w; this.h = h; this.px = px;
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.softAt);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, this.samples, gl.RGBA8, W, H);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.soft); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, this.softAt);
    const target = (fb: WebGLFramebuffer, old: WebGLTexture | null) => {
      if (old) gl.deleteTexture(old);
      const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texStorage2D(gl.TEXTURE_2D, Math.min(6, Math.floor(Math.log2(Math.max(W, H))) + 1), gl.RGBA8, W, H);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      return t;
    };
    this.oneAt = target(this.one, this.oneAt); this.twoAt = target(this.two, this.twoAt);
  }

  private use(name: string) {
    const p = this.p[name]; this.gl.useProgram(p.of); this.gl.uniform2f(p.at.uView, this.w, this.h); return p.at;
  }
  private bind(unit: number, at: WebGLUniformLocation | null, t: WebGLTexture) {
    const { gl } = this; gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(at, unit);
  }
  private box(at: Program["at"], x: number, y: number, a: number, rx: number, ry: number) {
    const { gl } = this; gl.uniform2f(at.uC, x, y); gl.uniform2f(at.uTurn, Math.cos(a), Math.sin(a)); gl.uniform2f(at.uReach, rx, ry);
  }

  draw(s: Scene) {
    const { gl } = this;
    if (!this.oneAt || !this.twoAt) return;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.soft);
    gl.disable(gl.BLEND);
    let at = this.use("room");
    this.bind(0, at.uNight, this.pics[s.wall]); this.bind(1, at.uDay, this.pics.day);
    gl.uniform4f(at.uAtNight, ...s.night); gl.uniform4f(at.uAtDay, ...s.day);
    gl.uniform1f(at.uMix, s.mix); gl.uniform1f(at.uFloor, s.floor); gl.uniform1f(at.uLod, s.blur); gl.uniform1f(at.uTop, s.top);
    gl.bindVertexArray(this.tri); gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.enable(gl.BLEND);
    at = this.use("flat");
    gl.bindVertexArray(this.mesh); gl.bindBuffer(gl.ARRAY_BUFFER, this.meshAt);
    gl.bufferData(gl.ARRAY_BUFFER, s.letters.data.subarray(0, s.letters.at), gl.DYNAMIC_DRAW);
    gl.blendFunc(gl.ONE, gl.ZERO);
    const all = s.letters.at / 3;
    gl.uniform2f(at.uShift, 0, 0);
    gl.uniform3f(at.uTop, 0.957, 0.914, 0.827); gl.uniform3f(at.uFoot, 0.86, 0.80, 0.70);
    gl.drawArrays(gl.TRIANGLES, 0, all);
    if (s.dot.count) {
      gl.uniform3f(at.uTop, 0.16, 0.46, 0.95); gl.uniform3f(at.uFoot, 0.03, 0.22, 0.66);
      gl.drawArrays(gl.TRIANGLES, s.dot.from, s.dot.count);
    }
    gl.bindVertexArray(this.quad);
    if (s.slabs.length) {
      at = this.use("solid"); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.uniform1f(at.uPx, this.px);
      for (const b of s.slabs) {
        this.box(at, b.x, b.y, 0, b.hx + 2, b.hy + 2);
        gl.uniform2f(at.uHalf, b.hx, b.hy); gl.uniform1f(at.uR, b.r); gl.uniform3f(at.uTop, ...b.top); gl.uniform3f(at.uFoot, ...b.foot);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
    }
    at = this.use("shade"); gl.blendFunc(gl.DST_COLOR, gl.ZERO);
    for (const b of s.shades) {
      this.box(at, b.x, b.y, b.a, b.hx + b.soft + 2, b.hy + b.soft + 2);
      gl.uniform2f(at.uHalf, b.hx, b.hy); gl.uniform1f(at.uR, b.r); gl.uniform1f(at.uSoft, b.soft); gl.uniform1f(at.uDeep, b.deep); gl.uniform3f(at.uTint, ...b.tint);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    at = this.use("cut"); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.bind(1, at.uGlowPic, this.pics.lamp);
    const cut = (pic: Pic, x: number, y: number, a: number, hx: number, hy: number, glow: number, seen: number) => {
      this.bind(0, at.uPic, this.pics[pic]); gl.uniform1f(at.uGlow, glow); gl.uniform1f(at.uSeen, seen);
      this.box(at, x, y, a, hx, hy); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
    const { phone: f } = s; const sa = Math.sin(f.a), ca = Math.cos(f.a);
    cut("hand", f.x + sa * f.hop, f.y - ca * f.hop, f.a + f.tilt, f.hx * f.sx, f.hy * f.sy, f.lamp, 1);
    cut("body", f.x, f.y, f.a, f.hx * f.sx, f.hy * f.sy, f.lamp, 1);
    const { jaw } = s;
    if (jaw && !jaw.front) cut("jaw", jaw.x, jaw.y, jaw.a, jaw.hx, jaw.hy, 0, jaw.seen);

    const W = this.canvas.width, H = this.canvas.height;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.soft); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.one);
    gl.blitFramebuffer(0, 0, W, H, 0, 0, W, H, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.oneAt); gl.generateMipmap(gl.TEXTURE_2D);

    const over = s.light.length > 0;
    this.pass(this.oneAt, over ? this.two : null, s.heavy);
    if (jaw?.front) { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); at = this.use("cut"); gl.bindVertexArray(this.quad); cut("jaw", jaw.x, jaw.y, jaw.a, jaw.hx, jaw.hy, 0, jaw.seen); }
    if (over) {
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.twoAt); gl.generateMipmap(gl.TEXTURE_2D);
      this.pass(this.twoAt, null, s.light);
    }
  }

  private pass(from: WebGLTexture, to: WebGLFramebuffer | null, glass: readonly Glass[]) {
    const { gl } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, to); gl.disable(gl.BLEND);
    let at = this.use("copy"); this.bind(0, at.uScene, from);
    gl.bindVertexArray(this.tri); gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (!glass.length) return;
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    at = this.use("glass"); this.bind(0, at.uScene, from); this.bind(1, at.uWords, this.words);
    gl.uniform1f(at.uPx, this.px); gl.bindVertexArray(this.quad);
    for (const g of glass) {
      this.box(at, g.x, g.y, g.a, g.hx + 1.5, g.hy + 1.5);
      gl.uniform2f(at.uHalf, g.hx, g.hy); gl.uniform1f(at.uR, g.r); gl.uniform1f(at.uMilk, g.milk); gl.uniform1f(at.uSeen, g.seen);
      gl.uniform1f(at.uFlip, g.flip); gl.uniform1f(at.uLit, g.lit);
      gl.uniform3f(at.uTint, ...g.tint); gl.uniform3f(at.uInk, ...g.ink);
      if (g.word) { gl.uniform4f(at.uWord, g.word.u, g.word.v, g.word.w, g.word.h); gl.uniform2f(at.uWordAt, g.word.hx, g.word.hy); }
      else { gl.uniform4f(at.uWord, 0, 0, 0, 0); gl.uniform2f(at.uWordAt, 1, 1); }
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
  }

  get lost() { return this.gl.isContextLost(); }
  destroy() { this.gl.getExtension("WEBGL_lose_context")?.loseContext(); }
}
