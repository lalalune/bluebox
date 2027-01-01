import { blank, bounce, build, calmDown, makePictures, texture, type Entry } from "./canvas.ts";

export type Rgb = readonly [number, number, number];

export interface Look {
  readonly deep: Rgb;
  readonly mid: Rgb;
  readonly shine: Rgb;
  readonly swell: number;
  readonly gloss: number;
}

export interface Place {
  readonly frame: readonly [number, number, number, number];
  readonly hole: readonly [number, number];
  readonly note: readonly [number, number, number, number];
}

export interface Film {
  readonly src: string;
  readonly cols: number;
  readonly rows: number;
  readonly count: number;
  readonly after: number;
}

export type What = "night" | "sink" | "duo" | "jaw" | "eyes" | "tape" | "shred" | "tip";
export interface Move {
  readonly what: What;
  readonly from?: number;
  readonly to: number;
  readonly in: number;
  readonly after?: number;
  readonly how?: "drop" | "chew";
}
export type Box = readonly [number, number, number, number];

export interface Pool {
  resize(width: number, height: number): void;
  drop(x: number, y: number, radius: number, force: number): void;
  hum(slot: number, x: number, y: number, amount: number, rate: number): void;
  show(next: { look: Look; words: HTMLCanvasElement; picture: string | null; film?: Film; place: Place; from: readonly [number, number]; seconds: number; bend: number }): void;
  reprint(words: HTMLCanvasElement, place: Place): void;
  move(move: Move): void;
  tippy(x: number, y: number, half: number, slide: number): void;
  gaze(x: number, y: number): void;
  gate(x: number, y: number, radius: number): void;
  warm(pictures: readonly string[]): void;
  readonly scale: number;
  destroy(): void;
}

const VERTEX = `#version 300 es
in vec2 a; out vec2 v;
void main(){ v = a*.5+.5; gl_Position = vec4(a,0.,1.); }`;

const SIM = `#version 300 es
precision highp float;
in vec2 v; out vec4 o;
uniform sampler2D uSim; uniform vec2 uPx; uniform vec4 uDrop[6]; uniform vec2 uCells;
void main(){
  vec2 s = texture(uSim, v).xy;
  float n = texture(uSim, v+vec2(0.,uPx.y)).x, q = texture(uSim, v-vec2(0.,uPx.y)).x;
  float e = texture(uSim, v+vec2(uPx.x,0.)).x, w = texture(uSim, v-vec2(uPx.x,0.)).x;
  float a = texture(uSim, v+uPx).x, b = texture(uSim, v-uPx).x;
  float c = texture(uSim, v+vec2(uPx.x,-uPx.y)).x, d = texture(uSim, v+vec2(-uPx.x,uPx.y)).x;
  float lap = (4.*(n+q+e+w) + a+b+c+d - 20.*s.x)/6.;
  float vel = (s.y + lap*.42)*.9925;
  vec2 cell = v*uCells;
  for(int i=0;i<6;i++){
    vec4 k = uDrop[i];
    if(k.w!=0.){ vec2 r=(cell-k.xy)/k.z; float g=dot(r,r); vel += k.w*(1.-g)*exp(-g); }
  }
  // The walls swallow the waves instead of throwing them back.
  vec2 m = min(v, 1.-v)*uCells; float wall = smoothstep(0.,14.,min(m.x,m.y));
  vel *= mix(.86,1.,wall);
  // Thick liquid: what is finer than a cell or two is smoothed away.
  float h = clamp((s.x+vel+lap*.10)*.9988, -3., 3.);
  o = vec4(h, vel, lap, 1.);
}`;

const DRAW = `#version 300 es
precision highp float;
in vec2 v; out vec4 o;
uniform vec2 uSize, uPx; uniform float uT, uSwell, uGloss, uPhoto, uStill;
uniform sampler2D uSim, uWas, uWords, uPic;
uniform vec3 uDeep, uMid, uShine;
uniform vec4 uRing;   // x, y, radius, bend
uniform vec4 uFrame;  // where the picture lies, CSS px
uniform vec2 uHole;   // from where to where it fades out to the sides, CSS px from the middle
uniform vec3 uGate;   // the edge of the pool itself: x, y, radius. A radius below zero: no edge
uniform vec4 uNote;   // small print lies here: x, y of the middle and half its size. No picture under it.
uniform vec4 uCell;   // a sheet of small pictures: columns, rows, and which one
uniform float uLod, uNight, uSink, uDuo, uJaw, uEyes, uTape, uShred;
uniform vec2 uGaze;
uniform vec4 uTip;    // the letter that falls: middle, half its square, angle
uniform float uSlide; // and how far to the right it ends up
float swell(vec2 p){
  vec2 q = p/430.;
  q += .42*vec2(sin(q.y*1.7+uT*.23), sin(q.x*1.35-uT*.19));
  q += .20*vec2(sin(q.y*3.9-uT*.31), sin(q.x*3.3+uT*.27));
  return sin(q.x*1.9+q.y*1.15+uT*.33)*.52 + sin(-q.x*1.25+q.y*2.3-uT*.27)*.36 + sin(q.x*3.3-q.y*2.1+uT*.41+1.4*sin(q.y*1.3+uT*.11))*.15;
}
// The height, read through a smooth curve: the cells of the map never show.
float tall(vec2 p){
  vec2 c = vec2(p.x, uSize.y-p.y)/uSize/uPx - .5, f = fract(c); c -= f;
  vec2 f2 = f*f, f3 = f2*f, w0 = (1.-f)*(1.-f)*(1.-f)/6., w1 = (4.-6.*f2+3.*f3)/6., w3 = f3/6., w2 = 1.-w0-w1-w3;
  vec2 g0 = w0+w1, g1 = w2+w3, h0 = (c-.5+w1/g0)*uPx, h1 = (c+1.5+w3/g1)*uPx;
  return g0.y*(g0.x*texture(uSim,h0).x + g1.x*texture(uSim,vec2(h1.x,h0.y)).x) + g1.y*(g0.x*texture(uSim,vec2(h0.x,h1.y)).x + g1.x*texture(uSim,h1).x);
}
float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)))*43758.5453); }
vec3 film(vec2 f, float soft){
  vec2 n = max(uCell.xy, 1.), c = vec2(mod(uCell.z, n.x), floor(uCell.z/n.x));
  return textureLod(uPic, (c+clamp(f,.004,.996))/n, uLod+soft).rgb;
}
// Dave, close (960 by 720): what is below the line between his teeth hangs lower, and it is dark in there.
vec3 dave(vec2 f, float soft){
  vec2 q = f*vec2(960.,720.); float hole = 0.;
  if(uJaw>0.){
    float line = 465.-.0041*(q.x-410.)*(q.x-410.);
    float drop = uJaw*62.*smoothstep(268.,392.,q.x)*(1.-smoothstep(442.,487.,q.x));
    float d = q.y-line, chin = 566.-.0022*(q.x-395.)*(q.x-395.)-line;
    if(d>0.){
      hole = smoothstep(0.,2.,d)*(1.-smoothstep(drop-2.5,drop+.5,d))*step(1.,drop);
      q.y -= drop*(1.-smoothstep(chin+drop*.7,chin+drop+70.,d));
    }
  }
  vec3 c = film(q/vec2(960.,720.), soft);
  // The roof of the mouth: a little light just under the upper teeth, then nothing.
  c = mix(c, vec3(.035,.018,.012), hole);
  if(uEyes>0.){
    vec2 a = q-vec2(381.,286.)-uGaze*vec2(15.,11.), b = q-vec2(511.,314.)-uGaze*vec2(13.,10.);
    float n = min(dot(a,a),dot(b,b));
    c += uEyes*(vec3(.9,.97,1.)*exp(-n/9.)*1.6 + vec3(.18,.42,1.)*exp(-n/210.)*.75);
  }
  return c;
}
void main(){
  vec2 p = vec2(v.x, 1.-v.y)*uSize;
  float line = floor(p.y/3.);
  if(uTape>0.){
    // An old recording: every line begins a little too early or too late, and a fold runs down the picture.
    float tick = floor(uT*24.);
    float fold = fract(uT*.21)*1.5-.25, near = exp(-pow((v.y-1.+fold)*9.,2.));
    p.x += min(1.,uSize.x/1100.)*uTape*((hash(vec2(line,tick))-.5)*2.4 + near*near*(hash(vec2(line,tick+7.))-.2)*46.*uTape + sin(p.y*.021+uT*9.)*uTape*uTape*5.);
    float foot = smoothstep(uSize.y-16., uSize.y-10., p.y); p.x += foot*uTape*(36.+hash(vec2(line,tick))*60.);
  }
  float e = 5.;
  float s0 = swell(p);
  vec2 gs = vec2(swell(p+vec2(e,0.))-s0, swell(p+vec2(0.,e))-s0)/e*uSwell;
  float r0 = tall(p+vec2(e,0.)), l0 = tall(p-vec2(e,0.)), u0 = tall(p-vec2(0.,e)), d0 = tall(p+vec2(0.,e));
  vec2 gw = vec2(r0-l0, d0-u0)/(2.*e);
  float lap = (r0+l0+u0+d0-4.*tall(p));
  // Slopes: the slow swell is broad and shallow, the waves are short and steep.
  vec2 g = gs*74. + gw*17.;
  vec3 N = normalize(vec3(-g, 1.));

  // The wave that brings the next page in: a ring of thick glass.
  vec2 away = p-uRing.xy; float far = length(away); vec2 dir = away/max(far,1.);
  float wob = 9.*sin(atan(away.y,away.x)*5.+uT*2.)+6.*sin(atan(away.y,away.x)*9.-uT*3.);
  float edge = far-uRing.z+wob*min(1., uRing.z/200.);
  float now = smoothstep(1.2,-1.2,edge);
  float lens = exp(-edge*edge/1500.)*uRing.w;
  vec2 bent = gw*150. + gs*170. + dir*lens*(edge>0.?-46.:46.)*(1.-exp(-abs(edge)/9.));

  // The edge of the pool: thick, round, and it casts a shadow on the page below.
  vec2 out2 = p-uGate.xy; float off = length(out2); vec2 way = out2/max(off,1.);
  float lip = -1e4;
  if(uGate.z>=0.){
    float turn = atan(out2.y,out2.x);
    lip = off-uGate.z+(12.*sin(turn*4.+uT*2.6)+7.*sin(turn*7.-uT*3.7))*min(1.,uGate.z/260.);
    if(lip>90.){ o = vec4(0.); return; }
    bent += way*(-44.)*exp(lip/30.)*step(lip,0.);
  }

  // The floor of the pool.
  vec2 at = p+bent;
  float lit = s0*.5*uSwell+.5;
  vec3 base = mix(uDeep, uMid, clamp(lit*.72 + dot(N.xy, vec2(-.55,-.83))*.55 + .06, 0., 1.));
  // Caustics: the waves gather the light.
  base += uShine*clamp(-lap*1.5,-.12,.7)*uGloss;
  base *= 1.-.90*uNight;

  if(uPhoto>0. && uSink<1.){
    vec2 f = (at-uFrame.xy)/uFrame.zw;
    // Going under: smaller, softer, and the water plays with it.
    f = .45+(f-.45)*(1.+uSink*.5) + uSink*.012*vec2(sin(p.y/70.+uT*1.4),cos(p.x/90.+uT*1.1));
    float soft = uSink*5.5;
    vec3 pic = uCell.x<0. ? dave(f, soft) : film(f, soft);
    if(uTape>0.) pic = vec3(film(f+vec2(.0045*uTape,0.),soft).r, pic.g, film(f-vec2(.006*uTape,0.),soft).b);
    if(uDuo>0.){
      // Under water there is one light, and it is on him.
      float lu = dot(pic, vec3(.3,.59,.11)), lamp1 = 1.-smoothstep(.17,.46,length((f-vec2(.44,.47))*vec2(1.25,1.)));
      lu = lu*(.09+.97*lamp1)+.03*lamp1;
      vec3 ink = mix(vec3(0.,.003,.022), vec3(.015,.15,.95), smoothstep(.03,.36,lu));
      pic = mix(pic, mix(ink, vec3(.84,.92,1.), pow(smoothstep(.20,.96,lu),1.35)), uDuo);
    }
    vec2 c = abs(f-.5)*2.;
    float hole = (1.-smoothstep(uHole.x,uHole.y,abs(at.x-uSize.x*.5)))*(1.-smoothstep(.88,1.,c.y))*(1.-smoothstep(.74,1.,c.x));
    vec2 n = max(abs(p-uNote.xy)-uNote.zw, 0.);
    hole *= mix(.12, 1., smoothstep(0.,1.,length(n)/70.));
    base = mix(base, pic*(.92+.5*dot(N.xy,vec2(-.5,-.8))), hole*uPhoto*(1.-smoothstep(.1,1.,uSink)));
  }

  // The words, their colours parted a little where the water is steep.
  vec2 w0t = at; float there = 1.;
  if(uTip.w!=0.){
    vec2 k = w0t-uTip.xy-vec2(uSlide*sin(uTip.w),0.);
    if(max(abs(k.x),abs(k.y))<uTip.z){
      float ca = cos(uTip.w), sa = sin(uTip.w); k = vec2(ca*k.x+sa*k.y, -sa*k.x+ca*k.y);
      there = step(max(abs(k.x),abs(k.y)), uTip.z); w0t = uTip.xy+k;
    } else if(max(abs(w0t.x-uTip.x),abs(w0t.y-uTip.y))<uTip.z) there = 0.;
  }
  if(uShred>0.){
    // Strips, as wide as a finger is thin. Each falls when its time has come.
    float strip = floor(p.x/11.), h = hash(vec2(strip,3.)), go = max(0., uShred*1.75-.75*h-.12*sin(strip*.4)-.1);
    w0t.y -= go*go*uSize.y*1.05; w0t.x += sin(go*7.+h*6.)*go*9.;
    there *= mix(1., smoothstep(.06,.12,fract(p.x/11.)), min(1.,uShred*9.));
  }
  vec2 t = w0t/uSize, part = (bent*.055+vec2(uTape*2.6,0.))/uSize;
  vec4 w1 = texture(uWords, t+part), w2 = texture(uWords, t), w3 = texture(uWords, t-part);
  vec3 cover = vec3(w1.a, w2.a, w3.a)*there;
  base = base*(1.-cover) + vec3(w1.r, w2.g, w3.b)*there;

  // The light on the surface: a studio window with hard edges, seen in the liquid as in wet lacquer.
  vec3 R = reflect(vec3(0.,0.,-1.), N);
  float a1 = dot(R.xy, vec2(.552,.834)), a2 = dot(R.xy, vec2(-.834,.552));
  float w0 = fwidth(a1)*1.5+.006;
  // Each pane has one hard edge and dies away from it.
  float pane = smoothstep(-w0,w0,a1+.62)*pow(clamp((-.38-a1)/.24,0.,1.),2.6);
  float slit = smoothstep(-w0,w0,a1+.375)*smoothstep(w0,-w0,a1+.350);
  float back = smoothstep(w0,-w0,a1-.60)*pow(clamp((a1-.34)/.26,0.,1.),2.2);
  float lamp = pane*smoothstep(.75,.1,abs(a2-.05))*1.25 + slit*.55*smoothstep(.55,.1,abs(a2+.1)) + back*.6*smoothstep(.8,.2,abs(a2));
  float glint = pow(max(0., dot(R, normalize(vec3(-.35,-.55,.76)))), 120.);
  vec3 page = base + uShine*(lamp*.40+glint*.5)*uGloss*(1.-.86*cover.g)*(1.-.45*uPhoto*(1.-uSink))*(1.-.7*uNight);
  if(uTape>0.){
    page *= 1.-uTape*.13*step(.5,fract(line*.5));
    page = mix(page, vec3(dot(page,vec3(.3,.59,.11))), uTape*.12);
    page += uTape*uTape*.5*step(.996-.012*uTape, hash(vec2(floor(p.x/26.),line+floor(uT*24.)*3.)));
  }

  // The page before, still lying outside the ring.
  if(uStill>=0.) page = mix(texture(uWas, v).rgb, page, uStill);
  else if(now<1.){
    vec2 q = (p+dir*lens*(edge>0.?-46.:46.)*(1.-exp(-abs(edge)/9.)) + gw*60.)/uSize;
    page = mix(texture(uWas, vec2(q.x, 1.-q.y)).rgb, page, now);
  }
  float rim = exp(-edge*edge/14.)*uRing.w, glow = exp(-edge*edge/520.)*uRing.w;
  page += (rim*(.55+.45*dot(dir,vec2(-.6,-.8))) + glow*.13)*mix(vec3(1.),uShine,.35);
  page += (hash(p+fract(uT)*61.)-.5)/160.;
  float in2 = smoothstep(1.1,-1.1,lip);
  float lit2 = exp(-lip*lip/30.), glow2 = exp(-lip*lip/900.);
  page += in2*(lit2*(.5+.5*dot(way,vec2(-.5,-.85))) + glow2*.16)*mix(vec3(1.),uShine,.4);
  float under = (1.-in2)*.5*exp(-max(lip,0.)/26.);
  o = vec4(page*in2, in2+under);
}`;

const CELL = 5;
const MOVED = [["uNight", "night"], ["uSink", "sink"], ["uDuo", "duo"], ["uJaw", "jaw"], ["uEyes", "eyes"], ["uTape", "tape"], ["uShred", "shred"]] as const;
export const DAVE = "/house/dave.webp";

export function makePool(canvas: HTMLCanvasElement, still: boolean, best: number, painted: () => void): Pool | null {
  const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true, powerPreference: "high-performance" });
  if (!gl) return null;
  if (!gl.getExtension("EXT_color_buffer_float") && !gl.getExtension("EXT_color_buffer_half_float")) return null;

  const sim = build(gl, VERTEX, SIM);
  const draw = build(gl, VERTEX, DRAW);
  if (!sim || !draw) return null;

  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);

  const was = blank(gl);
  const words = blank(gl);
  const water = [0, 1].map(() => ({ picture: texture(gl), target: gl.createFramebuffer() }));
  const picture = makePictures(gl, () => gone, () => {
    stale = true;
  });

  let width = 0;
  let height = 0;
  let cols = 1;
  let rows = 1;
  let scale = best;
  let turn = 0;
  let clock = 40;
  let look: Look = { deep: [0, 0, 0], mid: [0, 0, 0], shine: [0, 0, 0], swell: 1, gloss: 1 };
  let shown: Entry | null = null;
  let source: string | null = null;
  let film: { entry: Entry; film: Film; at: number } | null = null;
  let photo = 0;
  let place: Place = { frame: [0, 0, 1, 1], hole: [0, 1], note: [0, 0, 0, 0] };
  const now: Record<What, number> = { night: 0, sink: 0, duo: 0, jaw: 0, eyes: 0, tape: 0, shred: 0, tip: 0 };
  let moves: { move: Move; from: number | null; at: number }[] = [];
  let tippy: readonly [number, number, number, number] = [0, 0, 0, 0];
  const gaze = { x: 0, y: 0, toX: 0, toY: 0 };
  let ring = { x: 0, y: 0, at: 1, seconds: 1, bend: 0, reach: 1 };
  const drops: [number, number, number, number][] = [];
  const hums = new Map<number, { x: number; y: number; amount: number; rate: number }>();
  let frame = 0;
  let last = 0;
  let slow = 0;
  let gone = false;
  let stale = true;
  let gate = { x: 0, y: 0, radius: 0 };

  const fit = () => {
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
  };
  const stepWater = () => {
    const from = water[turn];
    const to = water[1 - turn];
    gl.bindFramebuffer(gl.FRAMEBUFFER, to.target);
    gl.viewport(0, 0, cols, rows);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, from.picture);
    gl.useProgram(sim.program);
    gl.uniform1i(sim.at("uSim"), 0);
    gl.uniform2f(sim.at("uPx"), 1 / cols, 1 / rows);
    gl.uniform2f(sim.at("uCells"), cols, rows);
    const fell = drops.splice(0, 6);
    for (const { x, y, amount, rate } of hums.values()) if (amount && fell.length < 6) fell.push([x, y, 26, Math.sin(clock * rate) * amount]);
    const flat = new Float32Array(24);
    fell.forEach(([x, y, r, f], i) => flat.set([x / CELL, rows - y / CELL, r / CELL, f], i * 4));
    gl.uniform4fv(sim.at("uDrop"), flat);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    turn = 1 - turn;
  };
  const advance = (dt: number) => {
    moves = moves.filter((each) => {
      const { move } = each;
      each.at += dt;
      const t = still ? 1 : Math.min(1, Math.max(0, (each.at - (move.after ?? 0)) / move.in));
      if (t <= 0) return true;
      each.from ??= now[move.what];
      if (move.how === "chew" && !still) {
        now[move.what] = move.to * Math.max(0, Math.sin(each.at * 17)) * (0.6 + 0.4 * Math.sin(each.at * 5.3));
        if (t >= 1) now[move.what] = 0;
      } else now[move.what] = each.from + (move.to - each.from) * (move.how === "drop" ? bounce(t) : t * t * (3 - 2 * t));
      return t < 1;
    });
    if (film && (film.at += dt) > film.film.after + (film.film.count + 2) / 30) film = null;
    gaze.x += (gaze.toX - gaze.x) * Math.min(1, dt * 7);
    gaze.y += (gaze.toY - gaze.y) * Math.min(1, dt * 7);
  };
  const paint = (dt: number, real: number) => {
    clock += still ? 0 : dt;
    advance(real);
    ring.at = Math.min(1, ring.at + real / ring.seconds);
    if (!still) for (let i = 0; i < 3; i++) stepWater();
    photo += ((shown?.ready ? 1 : 0) - photo) * Math.min(1, dt * 9);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(draw.program);
    const running = film && film.entry.ready ? film : null;
    const top = running ? running.entry : shown;
    const layers = [water[turn].picture, was, words, top?.made ?? was];
    layers.forEach((each, i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, each);
    });
    ["uSim", "uWas", "uWords", "uPic"].forEach((name, i) => gl.uniform1i(draw.at(name), i));
    gl.uniform2f(draw.at("uSize"), width, height);
    gl.uniform2f(draw.at("uPx"), 1 / cols, 1 / rows);
    gl.uniform1f(draw.at("uT"), clock);
    gl.uniform1f(draw.at("uSwell"), look.swell);
    gl.uniform1f(draw.at("uGloss"), look.gloss);
    gl.uniform1f(draw.at("uPhoto"), top ? photo : 0);
    const close = !running && source === DAVE;
    const cell = running ? Math.min(running.film.count - 1, Math.max(0, Math.floor((running.at - running.film.after) * 30))) : 0;
    gl.uniform4f(draw.at("uCell"), close ? -1 : running ? running.film.cols : 1, close ? -1 : running ? running.film.rows : 1, cell, 0);
    gl.uniform1f(draw.at("uLod"), top ? Math.max(0, Math.log2(top.wide / (running ? running.film.cols : 1) / (place.frame[2] * scale))) : 0);
    for (const [name, what] of MOVED) gl.uniform1f(draw.at(name), now[what]);
    gl.uniform2f(draw.at("uGaze"), gaze.x, gaze.y);
    gl.uniform4f(draw.at("uTip"), tippy[0], tippy[1], tippy[2], (now.tip * Math.PI) / 2);
    gl.uniform1f(draw.at("uSlide"), tippy[3]);
    gl.uniform1f(draw.at("uStill"), still ? ring.at : -1);
    gl.uniform3fv(draw.at("uDeep"), look.deep as unknown as number[]);
    gl.uniform3fv(draw.at("uMid"), look.mid as unknown as number[]);
    gl.uniform3fv(draw.at("uShine"), look.shine as unknown as number[]);
    const t = ring.at;
    const out = still ? 1 : 1 - (1 - t) ** 2.4;
    gl.uniform4f(draw.at("uRing"), ring.x, ring.y, t >= 1 ? 1e5 : out * ring.reach, t >= 1 || still ? 0 : ring.bend * Math.min(1, t * 9) * (1 - t * t * 0.6));
    gl.uniform2f(draw.at("uHole"), place.hole[0], place.hole[1]);
    gl.uniform4f(draw.at("uNote"), ...place.note);
    gl.uniform3f(draw.at("uGate"), gate.x, gate.y, gate.radius === Infinity ? -1 : gate.radius);
    gl.uniform4f(draw.at("uFrame"), ...place.frame);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  const tick = (time: number) => {
    if (gone) return;
    frame = requestAnimationFrame(tick);
    if (!width || !height || gate.radius <= 0) {
      last = 0;
      return;
    }
    const passed = last ? time - last : 16;
    last = time;
    if (still && ring.at >= 1 && !stale && !moves.length && Math.abs((shown?.ready ? 1 : 0) - photo) < 0.004) return;
    stale = false;
    paint(Math.min(0.05, passed / 1000), Math.min(0.4, passed / 1000));
    if (still) painted();
    slow = passed > 21 && passed < 200 ? slow + 1 : Math.max(0, slow - 0.5);
    if (slow > 24 && scale > 1) {
      slow = 0;
      scale = Math.max(1, scale - 0.25);
      fit();
    }
  };

  const lost = (event: Event) => event.preventDefault();
  canvas.addEventListener("webglcontextlost", lost);

  return {
    get scale() {
      return scale;
    },
    resize(w, h) {
      width = w;
      height = h;
      stale = true;
      fit();
      cols = Math.max(8, Math.round(w / CELL));
      rows = Math.max(8, Math.round(h / CELL));
      calmDown(gl, water, cols, rows);
    },
    gate(x, y, radius) {
      const was = gate.radius;
      gate = { x, y, radius };
      stale = true;
      if (radius <= 0) {
        if (was > 0) {
          cancelAnimationFrame(frame);
          frame = 0;
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          gl.clearColor(0, 0, 0, 0);
          gl.clear(gl.COLOR_BUFFER_BIT);
        }
      } else if (!frame) {
        last = 0;
        frame = requestAnimationFrame(tick);
      }
    },
    warm(sources) {
      const [first, ...rest] = sources;
      if (!first || gone) return;
      const entry = picture(first);
      const next = () => setTimeout(() => this.warm(rest), 90);
      if (entry.ready) next();
      else entry.then.push(next);
    },
    drop(x, y, radius, force) {
      if (!still) drops.push([x, y, radius, force]);
    },
    hum(slot, x, y, amount, rate) {
      if (amount && !still) hums.set(slot, { x, y, amount, rate });
      else hums.delete(slot);
    },
    show(next) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.bindTexture(gl.TEXTURE_2D, was);
      gl.copyTexImage2D(gl.TEXTURE_2D, 0, gl.RGB, 0, 0, canvas.width, canvas.height, 0);
      gl.bindTexture(gl.TEXTURE_2D, words);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, next.words);
      look = next.look;
      place = next.place;
      if (next.picture !== source) {
        source = next.picture;
        shown = source ? picture(source) : null;
        photo = shown?.ready ? 1 : 0;
        for (const what of ["sink", "duo", "jaw", "eyes"] as const) now[what] = 0;
      } else for (const { move } of moves) now[move.what] = move.how === "chew" ? 0 : move.to;
      now.night = now.tape = now.shred = now.tip = 0;
      moves = [];
      film = next.film && !still ? { entry: picture(next.film.src), film: next.film, at: 0 } : null;
      const [x, y] = next.from;
      ring = { x, y, at: 0, seconds: still ? 0.35 : next.seconds, bend: next.bend, reach: Math.hypot(Math.max(x, width - x), Math.max(y, height - y)) + 90 };
    },
    move(move) {
      if (move.from !== undefined) now[move.what] = move.from;
      moves = moves.filter((each) => each.move.what !== move.what || (move.after ?? 0) > 0);
      moves.push({ move, from: null, at: 0 });
    },
    tippy(x, y, half, slide) {
      tippy = [x, y, half, slide];
    },
    gaze(x, y) {
      const [left, top, wide, tall] = place.frame;
      const [dx, dy] = [x - (left + wide * 0.46), y - (top + tall * 0.42)];
      const far = Math.hypot(dx, dy) || 1;
      const much = Math.min(1, far / 260);
      gaze.toX = (dx / far) * much;
      gaze.toY = (dy / far) * much;
    },
    reprint(next, where) {
      place = where;
      stale = true;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, words);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, next);
    },
    destroy() {
      gone = true;
      cancelAnimationFrame(frame);
      canvas.removeEventListener("webglcontextlost", lost);
    },
  };
}
