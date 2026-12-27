// WebGL2 renderer for the unbounded board. Rows run downward, as in every Life file format.
//
// Cells are instanced quads shaped in the fragment shader. Two looks share them: a green phosphor
// tube with bloom, for films and by default for the board, and plain drafting paper for the board.
// Everything in a film is sized relative to the frame height, so a small preview is the export,
// only smaller.

export interface View {
  /** board coordinate at the centre of the frame */
  cx: number;
  cy: number;
  /** pixels per cell */
  scale: number;
}

export interface CellLayer {
  /** packed cell keys, see core/life.ts */
  keys: Float64Array;
  /** live cells, the fading trace of dead ones, a stamp about to be placed, or cells to point out */
  kind: 'live' | 'glow' | 'ghost' | 'mark';
  /** per cell: brightness on the tube, age 0..1 for live cells drawn by age; 1 when omitted */
  values?: Float32Array;
}

export interface BoardOptions {
  /** draw on the phosphor tube instead of paper */
  neon: boolean;
  grid: boolean;
  /** tint live cells by their value, newborn to old */
  byAge: boolean;
  selection: { x0: number; y0: number; x1: number; y1: number } | null;
  hover: [number, number] | null;
}

const OFF = 1 << 24, SPAN = 1 << 25;

const VERT_FULL = `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;

/** Below this many pixels a cell has no shape of its own and the board is drawn as density. */
const DENSITY_BELOW = 1.5;

const TINT = `
uniform int uLook;        // 0 paper, 1 paper by age, 2 tube, 3 tube by age
uniform int uKind;        // 0 live, 1 glow, 2 ghost, 3 mark
vec4 tint(float value, float heart, float a) {
  vec3 col = vec3(0.87, 0.88, 0.83);
  if (uLook >= 2 && uKind == 2) {
    col = vec3(0.80, 1.0, 0.88);
    a *= 0.5;
  } else if (uLook == 3 && uKind == 0) {
    vec3 fresh = vec3(0.86, 1.0, 0.42), young = vec3(0.25, 0.94, 0.50), old = vec3(0.04, 0.44, 0.42);
    float t = sqrt(clamp(value, 0.0, 1.0));
    col = t < 0.4 ? mix(fresh, young, t / 0.4) : mix(young, old, (t - 0.4) / 0.6);
  } else if (uLook >= 2) {
    // a struck phosphor is pale at its heart; what lingers afterwards is deep green
    col = uKind == 1 ? vec3(0.07, 0.46, 0.24) : mix(vec3(0.40, 0.93, 0.60), vec3(0.74, 1.0, 0.84), heart);
    a *= value;
  } else if (uKind >= 2) {
    col = vec3(0.88, 0.67, 0.35);
    a *= uKind == 2 ? 0.6 : 1.0;
  } else if (uLook == 1) {
    vec3 fresh = vec3(0.98, 0.70, 0.30), young = vec3(0.86, 0.87, 0.66), old = vec3(0.33, 0.56, 0.60);
    float t = sqrt(clamp(value, 0.0, 1.0));
    col = t < 0.4 ? mix(fresh, young, t / 0.4) : mix(young, old, (t - 0.4) / 0.6);
  }
  return vec4(col * a, a);
}`;

const VERT_CELL = `#version 300 es
precision highp float;
in vec2 aPos;             // unit quad corner
in vec3 iCell;            // x, y relative to the origin, value
uniform vec2 uCenter;
uniform vec2 uRes;
uniform float uScale;
out vec2 vPx;             // pixels from the cell centre
out float vValue;
void main() {
  vec2 px = (iCell.xy + aPos - uCenter) * uScale + uRes * 0.5;
  if (uScale < 3.0) px = floor(px + 0.5);
  gl_Position = vec4(px.x / uRes.x * 2.0 - 1.0, 1.0 - px.y / uRes.y * 2.0, 0.0, 1.0);
  vPx = (aPos - 0.5) * uScale;
  vValue = iCell.z;
}`;

const FRAG_CELL = `#version 300 es
precision highp float;
in vec2 vPx;
in float vValue;
uniform float uScale;
out vec4 o;
${TINT}
void main() {
  float a = 1.0, heart = 0.0;
  if (uScale >= 3.0) {
    float gap = uLook >= 2 ? min(uScale * 0.05, 2.0) : clamp(uScale * 0.06, 0.3, 2.0);
    float half_ = uScale * 0.5 - gap;
    float r = uScale * (uLook >= 2 ? 0.14 : 0.08);
    vec2 q = abs(vPx) - half_ + r;
    float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
    a = clamp(0.5 - d, 0.0, 1.0);
    heart = smoothstep(0.0, half_, -d);
  }
  o = tint(vValue, heart, a);
}`;

const FRAG_DENSITY = `#version 300 es
precision highp float;
uniform sampler2D uTex;   // r: brightness, g: mean value
uniform vec2 uRes;
out vec4 o;
${TINT}
void main() {
  vec2 d = texelFetch(uTex, ivec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y), 0).rg;
  o = tint(d.g, 0.0, d.r);
}`;

const FRAG_BACK = `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform vec2 uCenter;     // relative to an origin on the coarsest line that matters
uniform float uScale;
uniform int uGround;      // 0 paper, 1 film, 2 board on the tube
uniform float uGrid;
uniform vec4 uSel;        // x0, y0, x1, y1; empty when x1 < x0
uniform vec2 uHover;
out vec4 o;

// one-pixel lines every 'every' cells, fading in as they get far enough apart to be useful
float lines(vec2 world, float every, float near, float far) {
  vec2 d = abs(fract(world / every + 0.5) - 0.5) * every * uScale;
  return clamp(1.0 - min(d.x, d.y), 0.0, 1.0) * smoothstep(near, far, every * uScale);
}
float outline(vec2 world, vec2 lo, vec2 hi) {
  vec2 d = abs(world - (lo + hi) * 0.5) - (hi - lo) * 0.5;
  return clamp(1.25 - abs(max(d.x, d.y)) * uScale, 0.0, 1.0);
}

void main() {
  vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec2 world = uCenter + (px - uRes * 0.5) / uScale;
  if (uGround == 1) {
    // without a grid a ship followed by the camera would seem to stand still
    float cell = uScale * 1080.0 / min(uRes.x, uRes.y);
    vec2 d = abs(fract(world + 0.5) - 0.5) * uScale;
    float w = max(1.0, uRes.y / 1080.0);
    float line = clamp(1.0 - min(d.x, d.y) / w, 0.0, 1.0) * smoothstep(9.0, 30.0, cell);
    o = vec4(vec3(0.05, 0.16, 0.10) * line * 0.55, 1.0);
    return;
  }
  vec3 paper = vec3(0.067, 0.070, 0.065), ink = vec3(0.80, 0.82, 0.76), signal = vec3(0.88, 0.67, 0.35);
  if (uGround == 2) { paper = vec3(0.008, 0.016, 0.012); ink = vec3(0.30, 0.95, 0.58); signal = vec3(0.27, 0.94, 0.56); }
  float g = lines(world, 1.0, 8.0, 30.0) * 0.045;
  for (float every = 10.0; every < 2e6; every *= 10.0) if (every * uScale > 20.0) { g = max(g, lines(world, every, 20.0, 90.0) * 0.10); if (every * uScale > 900.0) break; }
  vec3 col = mix(paper, ink, g * uGrid);
  if (uSel.z >= uSel.x) {
    bool inside = all(greaterThan(world, uSel.xy)) && all(lessThan(world, uSel.zw));
    col = mix(col, signal, inside ? 0.08 : 0.0);
    col = mix(col, signal, outline(world, uSel.xy, uSel.zw) * 0.9);
  }
  if (uScale > 4.0) col = mix(col, signal, outline(world, uHover, uHover + 1.0) * 0.55);
  o = vec4(col, 1.0);
}`;

// Nine-tap Gaussian. The first pass also shrinks the image, so it reads a box around each tap.
const FRAG_BLUR = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec2 uRes;        // of the target
uniform vec2 uStep;       // blur direction in target pixels
out vec4 o;
void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec3 sum = vec3(0.0);
  float w[5] = float[](0.2270, 0.1946, 0.1216, 0.0541, 0.0162);
  for (int i = -4; i <= 4; i++) {
    vec2 at = uv + uStep * float(i) / uRes;
    vec2 e = 0.25 / uRes;
    vec3 c = 0.25 * (texture(uTex, at + e).rgb + texture(uTex, at - e).rgb + texture(uTex, at + vec2(e.x, -e.y)).rgb + texture(uTex, at + vec2(-e.x, e.y)).rgb);
    sum += c * w[abs(i)];
  }
  o = vec4(sum, 1.0);
}`;

const FRAG_TUBE = `#version 300 es
precision highp float;
uniform int uOut;         // 0 film, 1 light alone, over nothing, 2 board
uniform sampler2D uTex;
uniform sampler2D uNear;
uniform sampler2D uFar;
uniform vec2 uRes;
out vec4 o;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec3 c = texture(uTex, uv).rgb;
  c += texture(uNear, uv).rgb * vec3(0.30, 0.62, 0.42) + texture(uFar, uv).rgb * vec3(0.16, 0.60, 0.36);
  if (uOut == 1) {
    // as opaque as it is bright: over black this gives back the same light
    c = min(c, 1.0);
    o = vec4(c, max(c.r, max(c.g, c.b)));
    return;
  }
  c += vec3(0.010, 0.020, 0.015);
  if (uOut == 0) {
    // 360 scanlines whatever the size, left out when the frame is too small to hold them
    float line = 0.5 + 0.5 * cos(uv.y * 360.0 * 6.28318);
    c *= 1.0 - 0.10 * line * smoothstep(700.0, 1000.0, uRes.y);
    vec2 q = uv * 2.0 - 1.0;
    c *= mix(0.72, 1.0, 1.0 - smoothstep(0.55, 1.45, length(q)));
  }
  // just enough noise to stop the dark gradient from banding
  c += (hash(gl_FragCoord.xy) - 0.5) / 255.0;
  o = vec4(c, 1.0);
}`;

interface Program { id: WebGLProgram; at: Record<string, WebGLUniformLocation | null> }
interface Target { tex: WebGLTexture; fbo: WebGLFramebuffer; w: number; h: number }

export class FieldRenderer {
  readonly canvas: HTMLCanvasElement;
  private readonly gl: WebGL2RenderingContext;
  private readonly back: Program;
  private readonly cell: Program;
  private readonly blur: Program;
  private readonly tube: Program;
  private readonly dots: Program;
  private readonly full: WebGLVertexArrayObject;
  private readonly quads: WebGLVertexArrayObject;
  private readonly instances: WebGLBuffer;
  private data = new Float32Array(3 * 1024);
  private capacity = 0;
  private readonly density: WebGLTexture;
  private count = new Float32Array();
  private total = new Float32Array();
  private texels = new Uint8Array();
  private tubeTargets: { scene: Target; near: [Target, Target]; far: [Target, Target] } | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', { antialias: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL2 is not available in this browser');
    this.gl = gl;
    this.back = this.program(VERT_FULL, FRAG_BACK, ['uRes', 'uCenter', 'uScale', 'uGround', 'uGrid', 'uSel', 'uHover']);
    this.cell = this.program(VERT_CELL, FRAG_CELL, ['uCenter', 'uRes', 'uScale', 'uLook', 'uKind']);
    this.blur = this.program(VERT_FULL, FRAG_BLUR, ['uTex', 'uRes', 'uStep']);
    this.tube = this.program(VERT_FULL, FRAG_TUBE, ['uTex', 'uNear', 'uFar', 'uRes', 'uOut']);
    this.dots = this.program(VERT_FULL, FRAG_DENSITY, ['uTex', 'uRes', 'uLook', 'uKind']);
    this.density = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.density);
    for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.NEAREST);
    this.instances = gl.createBuffer();
    this.full = this.quad([-1, -1, 1, -1, -1, 1, 1, 1]);
    this.quads = this.quad([0, 0, 1, 0, 0, 1, 1, 1]);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instances);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.bindVertexArray(null);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  /** Free the GPU context now: browsers allow only a handful at once. */
  dispose(): void { this.gl.getExtension('WEBGL_lose_context')?.loseContext(); }

  private program(vert: string, frag: string, uniforms: string[]): Program {
    const { gl } = this;
    const id = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vert], [gl.FRAGMENT_SHADER, frag]] as const) {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(`Shader: ${gl.getShaderInfoLog(sh)}`);
      gl.attachShader(id, sh);
    }
    gl.bindAttribLocation(id, 0, 'aPos');
    gl.bindAttribLocation(id, 1, 'iCell');
    gl.linkProgram(id);
    return { id, at: Object.fromEntries(uniforms.map((u) => [u, gl.getUniformLocation(id, u)])) };
  }

  private quad(corners: number[]): WebGLVertexArrayObject {
    const { gl } = this;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(corners), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    return vao;
  }

  private target(w: number, h: number): Target {
    const { gl } = this;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.LINEAR);
    for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { tex, fbo, w, h };
  }

  private targets() {
    const { gl } = this;
    const { width: w, height: h } = this.canvas;
    const old = this.tubeTargets;
    if (old && old.scene.w === w && old.scene.h === h) return old;
    if (old) for (const t of [old.scene, ...old.near, ...old.far]) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fbo); }
    // blur buffers have a fixed size on the shorter side, which fixes the bloom radius relative to the frame
    const k = 270 / Math.min(w, h);
    const [nw, nh] = [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
    const [fw, fh] = [Math.max(1, Math.round(nw / 4)), Math.max(1, Math.round(nh / 4))];
    this.tubeTargets = { scene: this.target(w, h), near: [this.target(nw, nh), this.target(nw, nh)], far: [this.target(fw, fh), this.target(fw, fh)] };
    return this.tubeTargets;
  }

  resize(width: number, height: number): void {
    const w = Math.max(1, Math.round(width)), h = Math.max(1, Math.round(height));
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
  }

  drawBoard(view: View, layers: CellLayer[], options: BoardOptions): void {
    const { gl, canvas: { width, height } } = this;
    const { neon, byAge } = options;
    gl.bindFramebuffer(gl.FRAMEBUFFER, neon ? this.targets().scene.fbo : null);
    gl.viewport(0, 0, width, height);
    this.background(view, neon ? 2 : 0, options);
    for (const layer of layers) this.cells(view, layer, (neon ? 2 : 0) + (byAge && layer.kind === 'live' ? 1 : 0));
    if (neon) this.glow(2);
  }

  /** `clear` leaves out everything but the light of the cells, on a transparent ground. */
  drawFilm(view: View, layers: CellLayer[], clear = false): void {
    const { gl, canvas: { width, height } } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.targets().scene.fbo);
    gl.viewport(0, 0, width, height);
    if (clear) { gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); } else this.background(view, 1, null);
    for (const layer of layers) this.cells(view, layer, 2);
    this.glow(clear ? 1 : 0);
  }

  /** Bloom what was drawn into the scene target and put it on the canvas; `out` is uOut of the tube shader. */
  private glow(out: number): void {
    const { gl, canvas: { width, height } } = this;
    const { scene, near, far } = this.targets();
    gl.bindVertexArray(this.full);
    this.blurInto(near[0], scene.tex, 1, 0);
    this.blurInto(near[1], near[0].tex, 0, 1);
    this.blurInto(far[0], near[1].tex, 1.4, 0);
    this.blurInto(far[1], far[0].tex, 0, 1.4);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.useProgram(this.tube.id);
    [scene, near[1], far[1]].forEach((t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t.tex); });
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(this.tube.at.uTex, 0);
    gl.uniform1i(this.tube.at.uNear, 1);
    gl.uniform1i(this.tube.at.uFar, 2);
    gl.uniform2f(this.tube.at.uRes, width, height);
    gl.uniform1i(this.tube.at.uOut, out);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  private blurInto(to: Target, from: WebGLTexture, dx: number, dy: number): void {
    const { gl, blur } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, to.fbo);
    gl.viewport(0, 0, to.w, to.h);
    gl.useProgram(blur.id);
    gl.bindTexture(gl.TEXTURE_2D, from);
    gl.uniform1i(blur.at.uTex, 0);
    gl.uniform2f(blur.at.uRes, to.w, to.h);
    gl.uniform2f(blur.at.uStep, dx, dy);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  private background(view: View, ground: number, o: BoardOptions | null): void {
    const { gl, back } = this;
    // shaders have 24-bit floats: measure from a nearby round coordinate instead of from zero
    const unit = view.scale < 0.5 ? 1e6 : 1000;
    const ox = Math.round(view.cx / unit) * unit, oy = Math.round(view.cy / unit) * unit;
    gl.disable(gl.BLEND);
    gl.useProgram(back.id);
    gl.uniform2f(back.at.uRes, this.canvas.width, this.canvas.height);
    gl.uniform2f(back.at.uCenter, view.cx - ox, view.cy - oy);
    gl.uniform1f(back.at.uScale, view.scale);
    gl.uniform1i(back.at.uGround, ground);
    gl.uniform1f(back.at.uGrid, o?.grid ? 1 : 0);
    const s = o?.selection;
    if (s) gl.uniform4f(back.at.uSel, s.x0 - ox, s.y0 - oy, s.x1 - ox, s.y1 - oy); else gl.uniform4f(back.at.uSel, 0, 0, -1, -1);
    if (o?.hover) gl.uniform2f(back.at.uHover, o.hover[0] - ox, o.hover[1] - oy); else gl.uniform2f(back.at.uHover, -1e6, -1e6);
    gl.bindVertexArray(this.full);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /**
   * Many cells per pixel: add them up here and draw one picture. A quarter of a million cells cost
   * a couple of milliseconds this way, and crowded regions come out brighter than sparse ones.
   */
  private crowd(view: View, layer: CellLayer, look: number): void {
    const { gl, dots, canvas: { width, height } } = this;
    const { keys, values } = layer;
    const size = width * height;
    if (this.count.length !== size) {
      this.count = new Float32Array(size);
      this.total = new Float32Array(size);
      this.texels = new Uint8Array(size * 2);
    }
    const { count, total, texels } = this;
    count.fill(0);
    total.fill(0);
    const { scale } = view;
    const x0 = width / 2 - view.cx * scale, y0 = height / 2 - view.cy * scale;
    for (let i = 0; i < keys.length; i++) {
      const col = Math.floor(keys[i] / SPAN);
      const x = Math.floor((col - OFF) * scale + x0), y = Math.floor((keys[i] - col * SPAN - OFF) * scale + y0);
      if (x < 0 || y < 0 || x >= width - 1 || y >= height - 1) continue;
      const v = values ? values[i] : 1;
      // two pixels square, so that a lone glider does not vanish on a sharp screen
      const at = y * width + x;
      count[at]++; count[at + 1]++; count[at + width]++; count[at + width + 1]++;
      total[at] += v; total[at + 1] += v; total[at + width] += v; total[at + width + 1] += v;
    }
    // light by the share of the four pixels that is really covered, but never let a cell go dark;
    // built machines fill roughly a tenth of their area, so that already counts as bright
    const cover = (scale * scale) / 4 / 0.12;
    for (let i = 0; i < size; i++) {
      const n = count[i];
      texels[i * 2] = n ? 255 * Math.min(1, 0.3 + 0.7 * Math.sqrt(Math.min(1, n * cover))) : 0;
      texels[i * 2 + 1] = n ? 255 * (total[i] / n) : 0;
    }
    gl.useProgram(dots.id);
    gl.bindTexture(gl.TEXTURE_2D, this.density);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, width, height, 0, gl.RG, gl.UNSIGNED_BYTE, texels);
    gl.uniform1i(dots.at.uTex, 0);
    gl.uniform2f(dots.at.uRes, width, height);
    this.look(dots, layer, look);
    gl.enable(gl.BLEND);
    gl.bindVertexArray(this.full);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.disable(gl.BLEND);
  }

  private look(program: Program, layer: CellLayer, look: number): void {
    this.gl.uniform1i(program.at.uLook, look);
    this.gl.uniform1i(program.at.uKind, ['live', 'glow', 'ghost', 'mark'].indexOf(layer.kind));
  }

  private cells(view: View, layer: CellLayer, look: number): void {
    if (!layer.keys.length) return;
    if (view.scale < DENSITY_BELOW) { this.crowd(view, layer, look); return; }
    const { gl, cell, canvas: { width, height } } = this;
    const { keys, values } = layer;
    if (this.data.length < keys.length * 3) this.data = new Float32Array(Math.ceil(keys.length * 1.5) * 3);
    const { data } = this;
    const ox = Math.round(view.cx), oy = Math.round(view.cy);
    const rx = width / view.scale / 2 + 2, ry = height / view.scale / 2 + 2;
    let n = 0;
    for (let i = 0; i < keys.length; i++) {
      const col = Math.floor(keys[i] / SPAN);
      const x = col - OFF - ox, y = keys[i] - col * SPAN - OFF - oy;
      if (x < -rx || x > rx || y < -ry || y > ry) continue;
      data[n] = x; data[n + 1] = y; data[n + 2] = values ? values[i] : 1;
      n += 3;
    }
    if (!n) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instances);
    if (this.capacity < data.length) { gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW); this.capacity = data.length; }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, n);
    gl.enable(gl.BLEND);
    gl.useProgram(cell.id);
    gl.uniform2f(cell.at.uCenter, view.cx - ox, view.cy - oy);
    gl.uniform2f(cell.at.uRes, width, height);
    gl.uniform1f(cell.at.uScale, view.scale);
    this.look(cell, layer, look);
    gl.bindVertexArray(this.quads);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n / 3);
    gl.disable(gl.BLEND);
  }
}
