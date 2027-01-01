type GL = WebGL2RenderingContext;

export interface Program {
  readonly program: WebGLProgram;
  readonly at: (name: string) => WebGLUniformLocation | null;
}
export interface Entry {
  made: WebGLTexture | null;
  ready: boolean;
  wide: number;
  readonly then: (() => void)[];
}
export interface Water {
  readonly picture: WebGLTexture;
  readonly target: WebGLFramebuffer;
}

const SHEET = 2400;
const SLICE = 240;

export function build(gl: GL, vertex: string, fragment: string): Program | null {
  const program = gl.createProgram();
  for (const [kind, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(kind);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
  }
  gl.bindAttribLocation(program, 0, "a");
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  const places = new Map<string, WebGLUniformLocation | null>();
  const at = (name: string) => {
    if (!places.has(name)) places.set(name, gl.getUniformLocation(program, name));
    return places.get(name) ?? null;
  };
  return { program, at };
}

export function texture(gl: GL, filter: number = gl.LINEAR) {
  const made = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, made);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return made;
}
export function blank(gl: GL) {
  const made = texture(gl);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  return made;
}

export function calmDown(gl: GL, water: readonly Water[], cols: number, rows: number) {
  for (const { picture, target } of water) {
    gl.bindTexture(gl.TEXTURE_2D, picture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, cols, rows, 0, gl.RGBA, gl.HALF_FLOAT, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, picture, 0);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
}

async function cut(image: ImageBitmap) {
  const { width, height } = image;
  const slices: [number, ImageBitmap][] = [];
  for (let y = 0; y < height; y += SLICE) slices.push([y, await createImageBitmap(image, 0, y, width, Math.min(SLICE, height - y))]);
  image.close();
  return slices;
}

async function bring(gl: GL, src: string, entry: Entry, isGone: () => boolean) {
  const answer = await fetch(src);
  const image = await createImageBitmap(await answer.blob(), { premultiplyAlpha: "premultiply" });
  const { width, height } = image;
  const isSheet = width > SHEET;
  const slices = isSheet ? await cut(image) : [[0, image] as const];
  if (isGone()) return;
  gl.activeTexture(gl.TEXTURE0);
  const made = texture(gl, isSheet ? gl.LINEAR : gl.LINEAR_MIPMAP_LINEAR);
  gl.texStorage2D(gl.TEXTURE_2D, isSheet ? 1 : Math.floor(Math.log2(Math.max(width, height))) + 1, gl.RGBA8, width, height);
  for (const [y, slice] of slices) {
    if (y) await new Promise((done) => requestAnimationFrame(done));
    if (isGone()) return;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, made);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, gl.RGBA, gl.UNSIGNED_BYTE, slice);
    slice.close();
  }
  if (!isSheet) gl.generateMipmap(gl.TEXTURE_2D);
  Object.assign(entry, { made, wide: width, ready: true });
}

export function makePictures(gl: GL, isGone: () => boolean, arrived: () => void) {
  const known = new Map<string, Entry>();
  return (src: string): Entry => {
    const before = known.get(src);
    if (before) return before;
    const entry: Entry = { made: null, ready: false, wide: 1, then: [] };
    known.set(src, entry);
    void bring(gl, src, entry, isGone)
      .then(arrived, () => undefined)
      .finally(() => entry.then.splice(0).forEach((each) => each()));
    return entry;
  };
}

export function bounce(t: number) {
  const [n, d] = [7.5625, 2.75];
  if (t < 1 / d) return n * t * t;
  if (t < 2 / d) return n * (t - 1.5 / d) ** 2 + 0.75;
  if (t < 2.5 / d) return n * (t - 2.25 / d) ** 2 + 0.9375;
  return n * (t - 2.625 / d) ** 2 + 0.984375;
}
