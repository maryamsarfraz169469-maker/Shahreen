import { FACE_DATA } from './faceData';

// Drone-show engine: one canvas, thousands of "drones" morphing between formations,
// plus fireworks, balloons and confetti. No dependencies.

const TAU = Math.PI * 2;
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function hash2(x, y) {
  const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return s - Math.floor(s);
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = () => reject(new Error('Could not load image: ' + src));
    im.src = src;
  });
}

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  return c;
}

// Raster -> points (hex grid sampling, tuned to hit a target count)
function sampleGrid(data, w, h, dx, keep) {
  const dy = dx * 0.866;
  const pts = [];
  let row = 0;
  for (let y = dy / 2; y < h; y += dy, row++) {
    const off = row & 1 ? dx / 2 : 0;
    for (let x = dx / 2 + off; x < w; x += dx) {
      const i = ((y | 0) * w + (x | 0)) * 4;
      if (data[i + 3] < 128) continue;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      if (keep && !keep(x, y, r, g, b, w, h)) continue;
      pts.push([x, y, r, g, b]);
    }
  }
  return pts;
}

function tuneSample(data, w, h, target, keep) {
  let area = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] >= 128) area++;
  let dx = Math.sqrt(area / (Math.max(1, target) * 0.866)) || 4;
  let pts = sampleGrid(data, w, h, dx, keep);
  for (let k = 0; k < 7; k++) {
    const ratio = pts.length / target;
    if (Math.abs(ratio - 1) < 0.025) break;
    dx *= Math.sqrt(ratio);
    pts = sampleGrid(data, w, h, dx, keep);
  }
  return pts;
}

// Warm "drone light" colour from a photo pixel
function droneColor(r, g, b) {
  const mx = Math.max(r, g, b, 1);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  const k = 0.3 + 0.7 * Math.pow(lum, 0.8);
  return [
    ((r / mx) * 255 * 0.5 + 255 * 0.5) * k,
    ((g / mx) * 255 * 0.5 + 215 * 0.5) * k,
    ((b / mx) * 255 * 0.5 + 190 * 0.5) * k,
  ];
}

const vivid = (r, g, b) => [Math.min(255, r * 1.1), Math.min(255, g * 1.1), Math.min(255, b * 1.1)];

// Face contrast: auto-levels + local contrast (unsharp) so eyes, brows, lips and hair read clearly
function boxBlur(src, w, h, r) {
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    let acc = 0;
    for (let x = -r; x <= r; x++) acc += src[y * w + clamp(x, 0, w - 1)];
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = acc / (2 * r + 1);
      acc += src[y * w + clamp(x + r + 1, 0, w - 1)] - src[y * w + clamp(x - r, 0, w - 1)];
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[clamp(y, 0, h - 1) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc / (2 * r + 1);
      acc += tmp[clamp(y + r + 1, 0, h - 1) * w + x] - tmp[clamp(y - r, 0, h - 1) * w + x];
    }
  }
  return out;
}

function enhanceFace(data, w, h) {
  const n = w * h;
  const L = new Float32Array(n);
  for (let p = 0; p < n; p++) L[p] = (0.299 * data[p * 4] + 0.587 * data[p * 4 + 1] + 0.114 * data[p * 4 + 2]) / 255;
  const sorted = Float32Array.from(L).sort();
  const lo = sorted[(n * 0.02) | 0], hi = sorted[(n * 0.985) | 0];
  const span = Math.max(0.05, hi - lo);
  const blur = boxBlur(L, w, h, 9);
  for (let p = 0; p < n; p++) {
    let v = clamp((L[p] - lo) / span, 0, 1);
    const b = clamp((blur[p] - lo) / span, 0, 1);
    v = clamp(v + 1.9 * (v - b), 0, 1);          // local contrast: eyes, brows, lips, nose pop
    v = Math.pow(v, 0.78);                        // lift the shadows so nothing disappears on a phone
    v = 0.65 * v + 0.35 * (v * v * (3 - 2 * v));  // gentle S-curve
    const f = Math.min(5, v / Math.max(L[p], 0.03));
    for (let c = 0; c < 3; c++) data[p * 4 + c] = clamp(data[p * 4 + c] * f, 0, 255);
  }
}

// Background removal (flood fill from the border)
function median(arr) {
  arr.sort((a, b) => a - b);
  return arr[(arr.length / 2) | 0];
}

function computeBgMask(data, w, h, tol) {
  const R = [], G = [], B = [];
  const push = (x, y) => {
    const i = (y * w + x) * 4;
    R.push(data[i]); G.push(data[i + 1]); B.push(data[i + 2]);
  };
  for (let y = 0; y < 4; y++) for (let x = 0; x < w; x += 2) push(x, y);
  for (let y = 0; y < h * 0.35; y += 2) for (let x = 0; x < 3; x++) { push(x, y); push(w - 1 - x, y); }
  const bg = [median(R), median(G), median(B)];
  const tol2 = tol * tol;
  const dist2 = (p) => {
    const i = p * 4;
    const dr = data[i] - bg[0], dg = data[i + 1] - bg[1], db = data[i + 2] - bg[2];
    return dr * dr + dg * dg + db * db;
  };
  const removed = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  let sp = 0;
  const seed = (p) => {
    if (!removed[p] && dist2(p) < tol2) { removed[p] = 1; stack[sp++] = p; }
  };
  for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }
  while (sp > 0) {
    const p = stack[--sp];
    const x = p % w, y = (p / w) | 0;
    if (x > 0) seed(p - 1);
    if (x < w - 1) seed(p + 1);
    if (y > 0) seed(p - w);
    if (y < h - 1) seed(p + w);
  }
  const fringe2 = tol2 * 3.2;
  const extra = [];
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x;
      if (removed[p]) continue;
      if ((removed[p - 1] || removed[p + 1] || removed[p - w] || removed[p + w]) && dist2(p) < fringe2) extra.push(p);
    }
  }
  for (const p of extra) removed[p] = 1;
  let count = 0;
  for (let p = 0; p < removed.length; p++) count += removed[p];
  return { removed, frac: count / removed.length };
}

// Drawing helpers for shaped formations
function rr(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function drawTier(g, x, y, w, h, color, icing) {
  g.fillStyle = color;
  rr(g, x, y, w, h, 18);
  g.fill();
  g.fillStyle = icing;
  g.fillRect(x, y, w, 26);
  const n = Math.round(w / 46);
  const r = w / n / 2;
  for (let i = 0; i < n; i++) {
    g.beginPath();
    g.arc(x + r + i * 2 * r, y + 26, r * (0.85 + 0.35 * hash2(i, y)), 0, Math.PI);
    g.fill();
  }
  const cols = ['#ffd60a', '#4cc9f0', '#ffffff', '#b388ff', '#80ed99'];
  const cnt = Math.floor((w * h) / 1500);
  for (let i = 0; i < cnt; i++) {
    g.fillStyle = cols[i % cols.length];
    g.fillRect(x + 12 + hash2(i, 1) * (w - 36), y + 52 + hash2(i, 2) * (h - 80), 8, 4);
  }
}

function drawCakeCanvas() {
  const W = 600, H = 780;
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  g.fillStyle = '#d6d6f0';
  g.beginPath(); g.ellipse(300, 726, 270, 34, 0, 0, TAU); g.fill();
  drawTier(g, 50, 560, 500, 160, '#ff5c93', '#fff0f6');
  drawTier(g, 100, 420, 400, 150, '#ffa94d', '#fff7e6');
  drawTier(g, 160, 290, 280, 140, '#5ce1ff', '#e8fbff');
  const candleCols = ['#ff4d6d', '#ffd60a', '#b388ff'];
  [225, 300, 375].forEach((x, i) => {
    g.fillStyle = candleCols[i];
    g.fillRect(x - 11, 205, 22, 90);
    g.fillStyle = 'rgba(255,255,255,0.85)';
    for (let s = 0; s < 3; s++) g.fillRect(x - 11, 220 + s * 26, 22, 8);
    g.fillStyle = '#ff9f1c';
    g.beginPath(); g.ellipse(x, 172, 15, 32, 0, 0, TAU); g.fill();
    g.fillStyle = '#fff3b0';
    g.beginPath(); g.ellipse(x, 182, 7, 16, 0, 0, TAU); g.fill();
  });
  return c;
}

function drawHeartCanvas(name) {
  const W = 640, H = 600;
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  const s = 17, cy = 264;
  g.beginPath();
  for (let i = 0; i <= 120; i++) {
    const t = (i / 120) * TAU;
    const x = 16 * Math.pow(Math.sin(t), 3);
    const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
    const px = 320 + x * s, py = cy - y * s;
    if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
  }
  g.closePath();
  const grad = g.createLinearGradient(100, 60, 540, 560);
  grad.addColorStop(0, '#ff9ec0');
  grad.addColorStop(1, '#ff1f6b');
  g.fillStyle = grad;
  g.fill();
  g.fillStyle = '#ffffff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = '900 118px "Arial Black", Impact, Arial, sans-serif';
  const maxW = 380;
  const w = g.measureText(name).width;
  if (w > maxW) g.font = `900 ${Math.floor(118 * (maxW / w))}px "Arial Black", Impact, Arial, sans-serif`;
  g.fillText(name, 320, 280);
  return c;
}

function drawTextCanvas(lines, colors) {
  const F = 220;
  const font = `900 ${F}px "Arial Black", Impact, Arial, sans-serif`;
  const m = makeCanvas(10, 10).getContext('2d');
  m.font = font;
  let maxW = 0;
  lines.forEach((l) => (maxW = Math.max(maxW, m.measureText(l).width)));
  const lh = F * 1.18;
  const W = Math.ceil(maxW + 80), H = Math.ceil(lines.length * lh + 40);
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  g.font = font;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  lines.forEach((l, i) => {
    const lw = g.measureText(l).width;
    const grad = g.createLinearGradient(W / 2 - lw / 2, 0, W / 2 + lw / 2, 0);
    colors.forEach((col, k) => grad.addColorStop(k / (colors.length - 1), col));
    g.fillStyle = grad;
    g.fillText(l, W / 2, 20 + lh * (i + 0.5));
  });
  return c;
}

function drawNameCanvas(name) {
  const font = '800 150px "Arial Black", Impact, Arial, sans-serif';
  const m = makeCanvas(10, 10).getContext('2d');
  m.font = font;
  const tw = m.measureText(name).width;
  const W = Math.ceil(tw + 50), H = 200;
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  g.font = font;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = '#ffe7cf';
  g.fillText(name, W / 2, H / 2 + 6);
  return c;
}

// ---------------------------------------------------------------
// The show
// ---------------------------------------------------------------
export class DroneShow {
  constructor(canvas, cfg, hooks = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this._initGL();
    this.cfg = cfg;
    this.onStage = hooks.onStage || (() => {});
    this.isMuted = hooks.isMuted || (() => false);
    this.rings = []; this.pops = []; this.rippleT = 0;
    this.started = false;
    this.ready = false;
    this.destroyed = false;
    this.simT = 0;
    this.pulse = 0;
    this.fade = 0;
    this.analyser = null;
    this.fft = null;
    this.bassAvg = 0.3;
    this.lastBeat = 0;
    this.fakeBeat = 0;
    this.rockets = [];
    this.sparks = [];
    this.balloons = [];
    this.confetti = [];
    this.queue = [];
    this.fwTimer = Infinity;
    this.fwBase = Infinity;
    this.balloonTimer = 0;
    this.balloonsOn = false;
    this.confettiRain = false;
    this.rainTimer = 0;
    this.lowPower = window.innerWidth < 700;
    this.motion = 1;
    this.avgDt = 0.016;
    this.glowOff = false;
    this._onResize = () => {
      this._sizeCanvas();
      clearTimeout(this._rz);
      this._rz = setTimeout(() => this._relayout(), 220);
    };
    window.addEventListener('resize', this._onResize);
    this._onTap = (e) => this._tap(e);
    this._onUp = () => this._ensureAudio();
    window.addEventListener('pointerdown', this._onTap, { passive: true });
    window.addEventListener('pointerup', this._onUp, { passive: true });
    this._sizeCanvas();
    this._frame = this._frame.bind(this);
    this.last = 0;
    this.raf = requestAnimationFrame(this._frame);
  }

  // Drones are drawn by the GPU (WebGL points): thousands of dots at a full 60 fps (or 90/120 fps on fast
  // screens) even on a cheap phone. If WebGL is not available the old canvas drawing is used.
  _initGL() {
    this.gl = null;
    try {
      const gc = document.createElement('canvas');
      gc.style.cssText = 'position:fixed;inset:0;pointer-events:none;display:block';
      const gl = gc.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: 'high-performance' });
      if (!gl || !this.canvas.parentNode) return;
      const sh = (type, src) => { const o = gl.createShader(type); gl.shaderSource(o, src); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error('shader: ' + gl.getShaderInfoLog(o)); return o; };
      const pr = gl.createProgram();
      gl.attachShader(pr, sh(gl.VERTEX_SHADER, `
        attribute vec2 a_p; attribute vec4 a_c;
        uniform vec2 u_res; uniform float u_dpr; uniform float u_halo;
        varying vec3 v_c; varying float v_core; varying float v_halo;
        void main() {
          vec2 c = (a_p / u_res) * 2.0 - 1.0;
          gl_Position = vec4(c.x, -c.y, 0.0, 1.0);
          float s = a_c.a * 2.0 * u_dpr;
          float P = s * (1.0 + u_halo * 1.6) + 2.0;
          gl_PointSize = P;
          v_core = s / P;
          v_halo = u_halo;
          v_c = a_c.rgb;
        }`));
      gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, `
        precision mediump float;
        varying vec3 v_c; varying float v_core; varying float v_halo;
        void main() {
          float d = length(gl_PointCoord - 0.5) * 2.0;
          float core = 1.0 - smoothstep(v_core * 0.72, v_core, d);
          float halo = v_halo * 0.2 * pow(max(0.0, 1.0 - d), 2.0) * (1.0 - core);
          float a = clamp(core + halo, 0.0, 1.0);
          float mx = max(max(v_c.r, v_c.g), v_c.b);
          gl_FragColor = vec4(v_c * a, a * mx);
        }`));
      gl.linkProgram(pr);
      if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error('link');
      gl.useProgram(pr);
      this.glBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.glBuf);
      const ap = gl.getAttribLocation(pr, 'a_p'), ac = gl.getAttribLocation(pr, 'a_c');
      gl.enableVertexAttribArray(ap); gl.vertexAttribPointer(ap, 2, gl.FLOAT, false, 24, 0);
      gl.enableVertexAttribArray(ac); gl.vertexAttribPointer(ac, 4, gl.FLOAT, false, 24, 8);
      this.glU = { res: gl.getUniformLocation(pr, 'u_res'), dpr: gl.getUniformLocation(pr, 'u_dpr'), halo: gl.getUniformLocation(pr, 'u_halo') };
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.clearColor(0, 0, 0, 0);
      this.canvas.parentNode.insertBefore(gc, this.canvas.nextSibling);
      this.glc = gc;
      this._glLost = (e) => { e.preventDefault(); this.gl = null; };
      gc.addEventListener('webglcontextlost', this._glLost);
      this.gl = gl;
    } catch (err) { console.warn('WebGL off:', err && err.message); this.gl = null; }
  }

  _drawDronesGL() {
    const gl = this.gl;
    const { N, S, cx, cy, px, py, cr, cg, cb, ph, sz, ox, oy } = this;
    if (!this.glData || this.glData.length !== N * 6) {
      this.glData = new Float32Array(N * 6);
      gl.bufferData(gl.ARRAY_BUFFER, this.glData.byteLength, gl.DYNAMIC_DRAW);
    }
    const d = this.glData, t = this.simT, fade = this.fade / 255;
    const baseRad = Math.max(1.2, S * this.cfg.droneSize) * (1 + 0.28 * this.pulse);
    for (let i = 0, o = 0; i < N; i++, o += 6) {
      const m = (0.84 + 0.16 * Math.sin(t * 2.6 + ph[i])) * fade;
      d[o] = cx + (px[i] + ox[i]) * S; d[o + 1] = cy + (py[i] + oy[i]) * S;
      d[o + 2] = cr[i] * m; d[o + 3] = cg[i] * m; d[o + 4] = cb[i] * m;
      d[o + 5] = baseRad * sz[i];
    }
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(this.glU.res, this.vw, this.vh);
    gl.uniform1f(this.glU.dpr, this.dpr);
    gl.uniform1f(this.glU.halo, (!this.lowPower && !this.glowOff) ? 1 : 0);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, d);
    gl.drawArrays(gl.POINTS, 0, N);
  }

  _sizeCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, this.lowPower ? 2 : 2);
    this.dpr = dpr;
    this.vw = window.innerWidth;
    this.vh = window.innerHeight;
    this.canvas.width = Math.round(this.vw * dpr);
    this.canvas.height = Math.round(this.vh * dpr);
    this.canvas.style.width = this.vw + 'px';
    this.canvas.style.height = this.vh + 'px';
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (this.gl) {
      this.glc.width = this.canvas.width; this.glc.height = this.canvas.height;
      this.glc.style.width = this.vw + 'px'; this.glc.style.height = this.vh + 'px';
      this.gl.viewport(0, 0, this.glc.width, this.glc.height);
    }
    this.S = Math.min(this.vw * 1.05, this.vh * 0.62);
    this.cx = this.vw / 2;
    this.cy = this.vh * 0.47;
    this._buildBackground();
  }

  _buildBackground() {
    const { vw, vh, dpr } = this;
    const bg = makeCanvas(vw * dpr, vh * dpr);
    const g = bg.getContext('2d');
    g.scale(dpr, dpr);
    const sky = g.createLinearGradient(0, 0, 0, vh);
    sky.addColorStop(0, '#010208');
    sky.addColorStop(0.55, '#07061a');
    sky.addColorStop(0.82, '#1d0d33');
    sky.addColorStop(0.92, '#3a1650');
    sky.addColorStop(1, '#0a0614');
    g.fillStyle = sky;
    g.fillRect(0, 0, vw, vh);
    const glow = g.createRadialGradient(vw * 0.5, vh * 0.92, 0, vw * 0.5, vh * 0.92, vw * 0.7);
    glow.addColorStop(0, 'rgba(160,70,200,0.22)');
    glow.addColorStop(1, 'rgba(160,70,200,0)');
    g.fillStyle = glow;
    g.fillRect(0, 0, vw, vh);
    const baseY = vh * 0.945;
    let x = -10;
    let seed = 3;
    while (x < vw + 20) {
      seed++;
      const bw = (14 + hash2(seed, 1) * 34) * Math.max(0.8, vw / 900);
      const bh = vh * 0.018 + hash2(seed, 2) * vh * 0.075;
      g.fillStyle = '#05030c';
      g.fillRect(x, baseY - bh, bw, vh - (baseY - bh));
      const step = Math.max(6, bw / 3);
      for (let wy = baseY - bh + 6; wy < baseY - 4; wy += step) {
        for (let wx = x + 4; wx < x + bw - 4; wx += step) {
          if (hash2(wx, wy) > 0.72) {
            g.fillStyle = `rgba(255,${190 + ((hash2(wy, wx) * 50) | 0)},120,${0.35 + hash2(wx, 5) * 0.4})`;
            g.fillRect(wx, wy, 2, 2.5);
          }
        }
      }
      x += bw + 1 + hash2(seed, 3) * 4;
    }
    g.fillStyle = '#05030c';
    g.fillRect(0, baseY, vw, vh - baseY);
    this.bg = bg;
    const nStars = this.lowPower ? 90 : 170;
    this.stars = Array.from({ length: nStars }, (_, i) => ({
      x: hash2(i, 11) * vw,
      y: hash2(i, 12) * vh * 0.8,
      r: 0.4 + hash2(i, 13) * 1.1,
      ph: hash2(i, 14) * TAU,
    }));
  }

  async init() {
    const cfg = this.cfg;
    const mobile = this.lowPower;
    const faceTarget = mobile ? cfg.drones.mobile : cfg.drones.desktop;
    const nameTarget = mobile ? cfg.drones.nameMobile : cfg.drones.nameDesktop;
    let img;
    try { img = await loadImage(cfg.imageSrc); }
    catch { img = await loadImage(FACE_DATA); }   // file missing on the server -> use the built-in copy
    if (this.destroyed) return;
    const facePts = this._buildFacePoints(img, faceTarget);
    const namePts = this._buildNamePoints(nameTarget);
    this.facePts = facePts.concat(namePts);
    this.N = this.facePts.length;
    const N = this.N;

    this.px = new Float32Array(N); this.py = new Float32Array(N);
    this.vx = new Float32Array(N); this.vy = new Float32Array(N);
    this.cr = new Float32Array(N); this.cg = new Float32Array(N); this.cb = new Float32Array(N);
    this.kk = new Float32Array(N); this.cc = new Float32Array(N);
    this.ph = new Float32Array(N); this.swAt = new Float32Array(N);
    this.sz = new Float32Array(N).fill(1);
    this.sx = new Float32Array(N); this.sy = new Float32Array(N);
    this.t0 = new Float32Array(N); this.du = new Float32Array(N).fill(1);
    this.bw = new Float32Array(N);
    this.ox = new Float32Array(N); this.oy = new Float32Array(N); this.ovx = new Float32Array(N); this.ovy = new Float32Array(N);
    this.map = new Uint32Array(N); for (let i = 0; i < N; i++) this.map[i] = i;
    for (let i = 0; i < N; i++) this.bw[i] = (Math.random() < 0.5 ? -1 : 1) * rand(0.03, 0.1);
    this.applied = new Uint8Array(N);
    const halfW = this.vw / this.S / 2;
    const groundY = (this.vh * 0.93 - this.cy) / this.S;
    for (let i = 0; i < N; i++) {
      this.px[i] = rand(-halfW, halfW);
      this.py[i] = groundY + rand(0, 0.05);
      this.cr[i] = 255; this.cg[i] = 200; this.cb[i] = 150;
      const k = rand(26, 46);
      this.kk[i] = k;
      this.cc[i] = 2 * Math.sqrt(k) * 0.86;
      this.ph[i] = rand(0, TAU);
    }
    this._buildForms();
    this.cur = this.forms.swarm;
    this.prev = this.forms.swarm;
    this.pend = null;
    this.ready = true;
  }

  _buildFacePoints(img, target) {
    const cfg = this.cfg;
    const iw = img.naturalWidth, ih = img.naturalHeight;
    const cr = cfg.crop;
    const sx = cr.x0 * iw, sy = cr.y0 * ih;
    const sw = (cr.x1 - cr.x0) * iw, sh = (cr.y1 - cr.y0) * ih;
    const outW = 600;
    const outH = Math.round((outW * sh) / sw);
    const c = makeCanvas(outW, outH);
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);
    const id = g.getImageData(0, 0, outW, outH);
    const data = id.data;

    enhanceFace(data, outW, outH);

    let mode = cfg.faceMask;
    if (mode === 'auto' || mode === 'removeBg') {
      const { removed, frac } = computeBgMask(data, outW, outH, cfg.bgTolerance);
      if (mode === 'auto' && (frac < 0.08 || frac > 0.72)) {
        mode = 'oval';
      } else {
        for (let p = 0; p < removed.length; p++) if (removed[p]) data[p * 4 + 3] = 0;
      }
    }

    const keep = (x, y, r, g2, b, w, h) => {
      const lum = (0.299 * r + 0.587 * g2 + 0.114 * b) / 255;
      if (hash2(x * 0.37, y * 0.91) > clamp(0.5 + lum * 1.05, 0, 1)) return false;
      if (mode === 'oval') {
        const nx = (x / w - 0.5) * 2, ny = (y / h - 0.5) * 2;
        const d = nx * nx * 0.82 + ny * ny * 0.8;
        if (d > 1) return false;
        if (d > 0.78 && hash2(x, y) > (1 - d) / 0.22) return false;
      }
      return true;
    };

    const pts = tuneSample(data, outW, outH, target, keep);
    const yOff = -0.1;
    return pts.map(([x, y, r, g2, b]) => {
      const lum = (0.299 * r + 0.587 * g2 + 0.114 * b) / 255;
      const [dr, dg, db] = droneColor(r, g2, b);
      // bright areas = bigger dots, shadows = smaller dots (halftone look, much easier to read)
      return [(x - outW / 2) / outH, (y - outH / 2) / outH + yOff, dr, dg, db, 0, 0.6 + 0.85 * Math.pow(lum, 0.9)];
    });
  }

  _buildNamePoints(target) {
    const c = drawNameCanvas(this.cfg.name);
    const g = c.getContext('2d', { willReadFrequently: true });
    const data = g.getImageData(0, 0, c.width, c.height).data;
    const pts = tuneSample(data, c.width, c.height, target, null);
    const wUnits = Math.min(0.5, 0.11 * this.cfg.name.length + 0.1);
    const scale = wUnits / c.width;
    return pts.map(([x, y, r, g2, b]) => {
      const [vr, vg, vb] = vivid(r, g2, b);
      return [(x - c.width / 2) * scale, (y - c.height / 2) * scale + 0.58, vr, vg, vb, 0];
    });
  }

  _fit(pts) {
    const N = this.N;
    const f = {
      tx: new Float32Array(N), ty: new Float32Array(N),
      tr: new Float32Array(N), tg: new Float32Array(N), tb: new Float32Array(N),
      fl: new Uint8Array(N), sz: new Float32Array(N).fill(1),
    };
    const M = pts.length;
    const order = Array.from({ length: M }, (_, i) => i);
    const use = Math.min(M, N);
    for (let i = 0; i < use; i++) {
      const j = i + ((Math.random() * (M - i)) | 0);
      const t = order[i]; order[i] = order[j]; order[j] = t;
    }
    for (let i = 0; i < use; i++) {
      const p = pts[order[i]];
      f.tx[i] = p[0]; f.ty[i] = p[1];
      f.tr[i] = p[2]; f.tg[i] = p[3]; f.tb[i] = p[4];
      f.fl[i] = p[5] || 0;
      f.sz[i] = p[6] || 1;
    }
    const halfW = this.vw / this.S / 2;
    const top = -this.cy / this.S, bottom = (this.vh * 0.8 - this.cy) / this.S;
    for (let i = use; i < N; i++) {
      f.tx[i] = rand(-halfW, halfW) * 0.96;
      f.ty[i] = rand(top, bottom);
      f.tr[i] = 85; f.tg[i] = 100; f.tb[i] = 170;
      f.sz[i] = 0.8;
    }
    return f;
  }

  _rasterForm(canvas, wUnits, yOff, flagFn) {
    const g = canvas.getContext('2d', { willReadFrequently: true });
    const data = g.getImageData(0, 0, canvas.width, canvas.height).data;
    const pts = tuneSample(data, canvas.width, canvas.height, Math.round(this.N * 0.9), null);
    const scale = wUnits / canvas.width;
    return pts.map(([x, y, r, g2, b]) => {
      const [vr, vg, vb] = vivid(r, g2, b);
      const flag = flagFn ? flagFn(x, y, r, g2, b) : 0;
      return [(x - canvas.width / 2) * scale, (y - canvas.height / 2) * scale + yOff, vr, vg, vb, flag];
    });
  }

  _buildForms() {
    const N = this.N;
    const cfg = this.cfg;
    const forms = {};
    const aspect = this.vw / this.vh;
    const halfW = this.vw / this.S / 2;

    forms.face = this._fit(this.facePts);

    {
      const pts = [];
      for (let i = 0; i < N; i++) {
        const a = rand(0, TAU), r = Math.sqrt(Math.random());
        pts.push([Math.cos(a) * r * 0.62, Math.sin(a) * r * 0.42 - 0.1, 255, 190, 150, 0]);
      }
      forms.swarm = this._fit(pts);
    }
    {
      const pts = [];
      for (let i = 0; i < N; i++) {
        const a = rand(0, TAU);
        const wob = 1 + 0.16 * Math.sin(a * 3 + 1) + 0.08 * Math.sin(a * 5);
        const r = Math.pow(Math.random(), 0.7) * 0.44 * wob;
        pts.push([Math.cos(a) * r * 0.9, Math.sin(a) * r - 0.08, 255, 228, 208, 0]);
      }
      forms.cloud = this._fit(pts);
    }
    {
      const f = this._fit([]);
      const ux = new Float32Array(N), uy = new Float32Array(N), uz = new Float32Array(N);
      const ga = Math.PI * (3 - Math.sqrt(5));
      for (let i = 0; i < N; i++) {
        const y = 1 - (i / (N - 1)) * 2;
        const r = Math.sqrt(1 - y * y);
        const th = ga * i;
        ux[i] = Math.cos(th) * r; uy[i] = y; uz[i] = Math.sin(th) * r;
      }
      const R = 0.43, tilt = 0.38;
      const ct = Math.cos(tilt), st = Math.sin(tilt);
      f.update = (t) => {
        const a = t * 0.9;
        const ca = Math.cos(a), sa = Math.sin(a);
        for (let i = 0; i < N; i++) {
          const x1 = ux[i] * ca + uz[i] * sa;
          const z1 = -ux[i] * sa + uz[i] * ca;
          const y2 = uy[i] * ct - z1 * st;
          const z2 = uy[i] * st + z1 * ct;
          const p = 1 / (1 - z2 * 0.22);
          f.tx[i] = x1 * R * p;
          f.ty[i] = y2 * R * p - 0.06;
          const b = 0.42 + 0.58 * ((z2 + 1) / 2);
          f.tr[i] = 255 * b; f.tg[i] = 190 * b; f.tb[i] = 165 * b;
        }
      };
      f.update(0);
      forms.sphere = f;
    }
    {
      const lines = aspect < 0.85 ? cfg.textLinesTall : cfg.textLinesWide;
      const c = drawTextCanvas(lines, cfg.rainbow);
      const wU = Math.min((this.vw * 0.92) / this.S, (1.02 * c.width) / c.height);
      forms.text = this._fit(this._rasterForm(c, wU, -0.08, null));
    }
    {
      const c = drawCakeCanvas();
      const wU = Math.min(0.84, halfW * 1.9);
      forms.cake = this._fit(this._rasterForm(c, wU, -0.06, (x, y, r, g, b) => (y < 215 && r > 235 && g > 130 && b < 200 ? 1 : 0)));
    }
    {
      const c = drawHeartCanvas(cfg.name);
      const wU = Math.min(1.0, halfW * 1.9);
      forms.heart = this._fit(this._rasterForm(c, wU, -0.06, null));
    }
    this.forms = forms;
  }

  _relayout() {
    if (!this.ready || this.destroyed) return;
    const keepCur = this.curName;
    this._buildForms();
    this.cur = this.forms.swarm; this.prev = this.forms.swarm; this.pend = null;
    if (keepCur) this._goto(keepCur, 0.5, true);
  }

  // ----- timeline -----
  start() {
    if (this.started || !this.ready) return;
    this.started = true;
    this.simT = 0;
    const T = this.cfg.timeline;
    const a = this.cfg.introSpeed || 1;   // drones flying into the first face
    const b = this.cfg.showSpeed || 1;    // everything after the face
    // [stage, seconds on screen, motion speed]. The face HOLD stays at its normal length.
    this.seq = [
      ['swarm', T.swarm / a, a],
      ['sphere', T.sphere / a, a],
      ['cloud', T.cloud / a, a],
      ['face', T.face, a],
      ['text', T.text / Math.pow(b, 0.85), b],
      ['cake', T.cake / Math.pow(b, 0.85), b],
      ['heart', T.heart / Math.pow(b, 0.85), b],
      ['face', T.face, b],
    ];
    // Warm-up: run the heavy parts once, invisibly, so the very first move of the show is already smooth.
    try {
      for (const n of ['sphere', 'face', 'text', 'cake', 'heart', 'cloud']) if (this.forms[n]) this._goto(n, 0.3, false);
      this._drawDrones(); this._drawDrones();
    } catch { /* warm-up is optional */ }
    this.loopFrom = 4; // after the first face the show loops text -> cake -> heart -> face forever
    this.seqIdx = -1;
    this._next();
  }

  _next() {
    this.seqIdx++;
    if (this.seqIdx >= this.seq.length) this.seqIdx = this.loopFrom;
    const [name, dur, spd] = this.seq[this.seqIdx];
    this.motion = spd;
    // first-face flight glides 1.5x quicker than before (exponent .6); the rest keeps the smooth v6 timing (exponent .5)
    this.glide = Math.pow(spd, spd === this.cfg.introSpeed ? 0.6 : 0.5);
    this.stageDur = dur;
    this.stageT = 0;
    this._enter(name);
  }

  // Every drone glides from where it is now to its place in the next shape on a soft curved path
  // (smootherstep easing, tiny random delay) - no springs, so nothing overshoots or "crashes".
  _goto(name, spread, instant) {
    const form = this.forms[name];
    if (!form) return;
    this.prev = this.cur;
    this.cur = form;
    this.curName = name;
    this.pend = null;
    const base = instant ? 0.7 : ({ swarm: 1.5, sphere: 1.6, cloud: 1.4, face: 2.2, text: 1.9, cake: 1.9, heart: 1.9 }[name] || 1.8) / this.glide;
    const N = this.N, t = this.simT, map = this.map;
    for (let i = 0; i < N; i++) { this.sx[i] = this.px[i]; this.sy[i] = this.py[i]; }

    // Match each drone to a nearby spot in the new shape (same ring + same angle), so paths do not
    // cross and the whole swarm flows together instead of scrambling.
    const wave = new Float32Array(N);
    if (form.update) {
      for (let i = 0; i < N; i++) { map[i] = i; wave[i] = Math.random(); }
    } else {
      const B = 6, per = Math.ceil(N / B);
      if (!this._w) { this._w = new Float64Array(N); this._iD = new Uint32Array(N); this._iT = new Uint32Array(N); this._rT = new Float32Array(N); this._rD = new Float32Array(N); this._aN = new Float32Array(N); }
      const w = this._w;
      // typed-array sort (no garbage, ~1ms) -> no hitch when a new shape starts
      const order = (xs, ys, out, rad) => {
        for (let i = 0; i < N; i++) {
          const x = xs[i], y = ys[i] + 0.05;
          rad[i] = Math.sqrt(x * x + y * y);
          this._aN[i] = (Math.atan2(y, x) + Math.PI) / (2 * Math.PI);
          w[i] = Math.floor(rad[i] * 4000) * 16384 + i;
        }
        w.sort();
        for (let i = 0; i < N; i++) out[i] = w[i] % 16384;
        for (let k = 0; k < N; k += per) {
          const e = Math.min(N, k + per);
          for (let q = k; q < e; q++) { const id = out[q]; w[q] = Math.floor(this._aN[id] * 60000) * 16384 + id; }
          w.subarray(k, e).sort();
          for (let q = k; q < e; q++) out[q] = w[q] % 16384;
        }
      };
      order(this.sx, this.sy, this._iD, this._rD);
      order(form.tx, form.ty, this._iT, this._rT);
      let rmax = 1e-6;
      for (let i = 0; i < N; i++) rmax = Math.max(rmax, this._rT[i]);
      for (let k = 0; k < N; k++) {
        map[this._iD[k]] = this._iT[k];
        wave[this._iD[k]] = Math.min(1, this._rT[this._iT[k]] / rmax);
      }
    }
    for (let i = 0; i < N; i++) {
      this.t0[i] = t + (instant ? Math.random() * 0.2 : spread * (0.8 * wave[i] + 0.2 * Math.random()));
      this.du[i] = base * rand(0.92, 1.08);
    }
  }

  _enter(name) {
    const sp = { swarm: 0.5, sphere: 0.4, cloud: 0.3, face: 0.6, text: 0.5, cake: 0.5, heart: 0.5 }[name] || 1;
    this._goto(name, sp / this.glide, false);
    this.onStage(name);
    const fw = { swarm: Infinity, sphere: Infinity, cloud: 0.8, face: 0.9, text: 0.5, cake: 0.75, heart: 0.5 };
    this.fwBase = (fw[name] ?? 1) / this.motion;
    this.fwTimer = this.fwBase;
    if (name === 'face') {
      const first = this.firstFace === undefined;
      if (first) this.fwTimer += 1.2;          // no extra effects while the face is forming
      this.balloonsOn = true;
      this._salvo(first ? 3 : 2, first ? 1.1 : 0);
      this.firstFace = false;
    }
    if (name === 'text') {
      this._confettiBurst(this.lowPower ? 90 : 170);
      this._salvo(5);
      this.confettiRain = true;
    }
    if (name === 'cake') this._salvo(3);
    if (name === 'heart') {
      this._salvo(4);
      this._confettiBurst(this.lowPower ? 60 : 110);
    }
  }

  setAnalyser(an) {
    this.analyser = an;
    this.fft = new Uint8Array(an.frequencyBinCount);
  }

  _salvo(n, delay = 0) {
    for (let i = 0; i < n; i++) this.queue.push(this.simT + delay + 0.15 + i * 0.28);
  }

  // ----- frame -----
  _frame(ts) {
    if (this.destroyed) return;
    this.raf = requestAnimationFrame(this._frame);
    const now = ts / 1000;
    const raw = Math.min(0.1, this.last ? now - this.last : 0.016);
    this.dtS = this.dtS ? this.dtS * 0.75 + raw * 0.25 : raw;   // smoothed step: removes micro-stutter
    const dt = this.dtS;
    this.last = now;
    this.avgDt = this.avgDt * 0.97 + dt * 0.03;
    if (!this.glowOff && this.avgDt > 0.034 && this.started) this.glowOff = true; // slow device: drop the glow, keep the dots
    if (this.started && this.ready) this._update(dt);
    this._draw();
  }

  _beat() {
    this.pulse = 1;
    if (this.started && this.balloonsOn && Math.random() < 0.3) this._spawnRocket();
  }

  _pollBeat(dt) {
    let live = false;
    if (this.analyser) {
      this.analyser.getByteFrequencyData(this.fft);
      let s = 0;
      for (let i = 0; i < 8; i++) s += this.fft[i];
      const e = s / 8 / 255;
      this.bassAvg = this.bassAvg * 0.96 + e * 0.04;
      if (e > this.bassAvg * 1.16 && e > 0.3 && this.simT - this.lastBeat > 0.26) {
        this.lastBeat = this.simT;
        this._beat();
      }
      live = this.simT - this.lastBeat < 1.2;
    }
    if (!live) {
      this.fakeBeat -= dt;
      if (this.fakeBeat <= 0) {
        this.fakeBeat += 0.52;
        this.pulse = Math.max(this.pulse, 0.5);
      }
    }
  }

  _update(dt) {
    this.simT += dt;
    this.stageT += dt;
    this.fade = Math.min(1, this.fade + dt * 3);
    if (this.stageT >= this.stageDur) this._next();
    this.pulse *= Math.exp(-dt * 6);
    this._pollBeat(dt);

    const N = this.N, t = this.simT;
    const cur = this.cur;
    if (cur.update) cur.update(t);
    const px = this.px, py = this.py, vx = this.vx, vy = this.vy;
    const cr = this.cr, cg = this.cg, cb = this.cb;
    const sx = this.sx, sy = this.sy, t0 = this.t0, du = this.du, bw = this.bw;
    const m = this.motion, sz = this.sz, map = this.map;
    const cf = Math.min(1, dt * 4 * m);
    const inv = 1 / Math.max(dt, 0.004);
    for (let i = 0; i < N; i++) {
      const j = map[i];
      const tx = cur.tx[j] + Math.sin(t * 1.3 + this.ph[i]) * 0.0016;
      let ty = cur.ty[j] + Math.cos(t * 1.1 + this.ph[i] * 1.7) * 0.0016;
      if (cur.fl[j]) ty += Math.sin(t * 15 + this.ph[i] * 5) * 0.007;
      const e = (t - t0[i]) / du[i];
      let nx, ny;
      if (e >= 1) { nx = tx; ny = ty; }
      else if (e <= 0) { nx = sx[i]; ny = sy[i]; }
      else {
        const k = e * e * e * (e * (e * 6 - 15) + 10);          // smootherstep: gentle start AND gentle landing
        const dx = tx - sx[i], dy = ty - sy[i];
        const bow = Math.sin(Math.PI * k) * bw[i];               // slight arc, drones flow like a swarm
        nx = sx[i] + dx * k - dy * bow;
        ny = sy[i] + dy * k + dx * bow;
      }
      vx[i] += ((nx - px[i]) * inv - vx[i]) * 0.4;               // smoothed speed, only used for trails
      vy[i] += ((ny - py[i]) * inv - vy[i]) * 0.4;
      px[i] = nx; py[i] = ny;
      cr[i] += (cur.tr[j] - cr[i]) * cf;
      cg[i] += (cur.tg[j] - cg[i]) * cf;
      cb[i] += (cur.tb[j] - cb[i]) * cf;
      sz[i] += (cur.sz[j] - sz[i]) * cf;
    }

    this.fwTimer -= dt;
    if (this.fwTimer <= 0 && Number.isFinite(this.fwBase)) {
      this._spawnRocket();
      this.fwTimer = this.fwBase * rand(0.7, 1.5);
    }
    while (this.queue.length && this.queue[0] <= t) {
      this.queue.shift();
      this._spawnRocket();
    }
    this._updateFireworks(dt);
    this._updateFX(dt);

    if (this.balloonsOn) {
      this.balloonTimer -= dt;
      const max = this.lowPower ? 5 : 14;
      if (this.balloonTimer <= 0 && this.balloons.length < max) {
        this._spawnBalloon();
        this.balloonTimer = rand(0.5, 1.2);
      }
    }
    for (const b of this.balloons) {
      if (b.s < 1) b.s = Math.min(1, b.s + dt * 2.6);
      b.y -= b.vy * dt;
      b.ph += dt * b.sw;
      b.x = b.x0 + Math.sin(b.ph) * b.amp;
    }
    this.balloons = this.balloons.filter((b) => b.y > -b.r * 4);

    if (this.confettiRain) {
      this.rainTimer -= dt;
      if (this.rainTimer <= 0) {
        this.rainTimer = this.lowPower ? 0.22 : 0.12;
        this._confettiRain(this.lowPower ? 3 : 5);
      }
    }
    for (const c of this.confetti) {
      c.vy += 60 * dt;
      c.vx *= 1 - dt * 0.9;
      c.vy *= 1 - dt * 0.55;
      c.x += (c.vx + Math.sin(c.sw + c.age * 2) * 25) * dt;
      c.y += c.vy * dt;
      c.rot += c.vr * dt;
      c.age += dt;
    }
    this.confetti = this.confetti.filter((c) => c.y < this.vh + 30 && c.age < 12);
    if (this.confetti.length > 700) this.confetti.splice(0, this.confetti.length - 700);
  }

  // ----- fireworks -----
  _spawnRocket() {
    const { vw, vh } = this;
    this.rockets.push({
      x: rand(0.1, 0.9) * vw, y: vh * 0.94,
      vy: -rand(0.65, 0.95) * vh,
      ty: vh * rand(0.1, 0.42),
      hue: rand(0, 360),
    });
  }

  _explode(x, y, hue) {
    if (this.sparks.length > 1100) return;
    const n = this.lowPower ? 55 : 100;
    const sc = Math.max(0.55, this.vh / 900);
    const shape = Math.random();
    const hue2 = (hue + rand(40, 160)) % 360;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU;
      let vx, vy, sp = rand(90, 260) * sc;
      if (shape < 0.3) {
        sp = 210 * sc; vx = Math.cos(a) * sp; vy = Math.sin(a) * sp;
      } else if (shape < 0.45) {
        const hx = 16 * Math.pow(Math.sin(a), 3);
        const hy = -(13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a));
        vx = hx * 11 * sc; vy = hy * 11 * sc;
      } else {
        const r = Math.sqrt(Math.random());
        vx = Math.cos(a * 7.3) * sp * r; vy = Math.sin(a * 7.3) * sp * r;
      }
      const h = i % 3 === 0 ? hue2 : hue;
      this.sparks.push({
        x, y, vx, vy, life: 0, max: rand(1.1, 2.0), sz: rand(1.2, 2.6) * (this.lowPower ? 1 : 1.15),
        col: `hsl(${h | 0},100%,${62 + ((Math.random() * 14) | 0)}%)`,
      });
    }
  }

  _updateFireworks(dt) {
    for (const r of this.rockets) {
      r.y += r.vy * dt;
      r.vy *= 1 - dt * 0.6;
      if (this.sparks.length < 900 && Math.random() < 0.8) {
        this.sparks.push({ x: r.x + rand(-1, 1), y: r.y, vx: rand(-12, 12), vy: rand(10, 40), life: 0, max: 0.45, sz: 1.2, col: '#ffd9a0' });
      }
      if (r.y <= r.ty || r.vy > -60) { r.dead = true; this._explode(r.x, r.y, r.hue); }
    }
    this.rockets = this.rockets.filter((r) => !r.dead);
    const g = 110 * Math.max(0.55, this.vh / 900);
    const drag = Math.pow(0.4, dt);
    for (const s of this.sparks) {
      s.vx *= drag; s.vy = s.vy * drag + g * dt;
      s.x += s.vx * dt; s.y += s.vy * dt; s.life += dt;
    }
    this.sparks = this.sparks.filter((s) => s.life < s.max);
  }

  // ----- balloons -----
  _spawnBalloon() {
    const r = this.lowPower ? this.vw * rand(0.05, 0.075) : this.vh * rand(0.04, 0.06);
    const x0 = rand(0.05, 0.95) * this.vw;
    this.balloons.push({
      x0, x: x0, y: this.vh + r * 3,
      r, vy: rand(45, 95) * Math.max(0.6, this.vh / 900),
      s: 1, ph: rand(0, TAU), sw: rand(0.6, 1.3), amp: rand(10, 28),
      col: this.cfg.balloonColors[(Math.random() * this.cfg.balloonColors.length) | 0],
    });
  }

  // ===== touch / click interaction =====
  _tap(e) {
    if (!this.started || !this.ready || this.destroyed) return;
    if (e.target && e.target.closest && e.target.closest('button')) return;
    const x = e.clientX, y = e.clientY;
    // 1) popped a floating balloon?
    for (let i = this.balloons.length - 1; i >= 0; i--) {
      const b = this.balloons[i];
      const reach = b.r * (this.lowPower ? 1.6 : 1.35);
      if (Math.hypot(x - b.x, y - (b.y + b.r * 0.1)) < reach) {
        this.balloons.splice(i, 1);
        this._popBalloon(b.x, b.y, b.col);
        return;
      }
    }
    // 2) empty sky: a new balloon pops up + sparkle burst + the drones ripple away from your finger
    this._ensureAudio();
    const hue = rand(0, 360);
    this._ring(x, y, `hsl(${hue | 0},100%,70%)`);
    this._explode(x, y, hue);
    this._ripple(x, y, 1);
    this._chime();
    const cap = this.lowPower ? 9 : 22;
    if (this.balloons.length < cap) {
      const r = this.lowPower ? this.vw * rand(0.055, 0.08) : this.vh * rand(0.045, 0.065);
      this.balloons.push({
        x0: x, x, y: y + r * 0.6, r, vy: rand(55, 100) * Math.max(0.6, this.vh / 900),
        s: 0, ph: rand(0, TAU), sw: rand(0.6, 1.3), amp: rand(8, 20),
        col: this.cfg.balloonColors[(Math.random() * this.cfg.balloonColors.length) | 0],
      });
    }
    if (Math.random() < 0.35) this._popText(x, y - 30);
  }

  _popBalloon(x, y, col) {
    const sc = Math.max(0.6, this.vh / 900);
    const n = this.lowPower ? 34 : 56;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + rand(-0.1, 0.1);
      const sp = rand(110, 330) * sc;
      this.sparks.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0, max: rand(0.7, 1.4), sz: rand(1.6, 3.2), col: i % 4 === 0 ? '#ffffff' : col });
    }
    this._ring(x, y, col);
    this._confettiAt(x, y, this.lowPower ? 26 : 44);
    this._ripple(x, y, 1.4);
    this._popText(x, y - 20);
    this._popSound();
    try { navigator.vibrate && navigator.vibrate(14); } catch { /* ignore */ }
  }

  _confettiAt(x, y, n) {
    const cols = this.cfg.rainbow.concat(['#ffffff', '#80ed99']);
    const sc = Math.max(0.6, this.vh / 900);
    for (let i = 0; i < n; i++) {
      const a = rand(0, TAU), sp = rand(120, 420) * sc;
      this.confetti.push({
        x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 140 * sc,
        w: rand(5, 10), h: rand(3, 6), rot: rand(0, TAU), vr: rand(-9, 9), sw: rand(0, TAU), age: 0,
        col: cols[(Math.random() * cols.length) | 0],
      });
    }
  }

  _ring(x, y, col) { this.rings.push({ x, y, t: 0, max: 0.75, col }); if (this.rings.length > 14) this.rings.shift(); }

  _popText(x, y) {
    const words = ['Pop! 🎈', 'Yay! 🎉', 'Happy Birthday! 🎂', 'Hurray! 🥳', 'Make a wish ✨', 'Shahreen 💖', 'Best day! 🌟'];
    const cols = ['#ffd166', '#ff8fab', '#80ed99', '#4cc9f0', '#ffffff', '#c3a6ff'];
    this.pops.push({ x: Math.min(this.vw - 70, Math.max(70, x)), y, t: 0, txt: words[(Math.random() * words.length) | 0], col: cols[(Math.random() * cols.length) | 0] });
    if (this.pops.length > 6) this.pops.shift();
  }

  // push the face / shapes away from the touch point, they spring back by themselves
  _ripple(x, y, power) {
    const { N, S, cx, cy, px, py, ovx, ovy } = this;
    const R = S * 0.42, tx = (x - cx) / S, ty = (y - cy) / S, Ru = R / S;
    for (let i = 0; i < N; i++) {
      const dx = px[i] - tx, dy = py[i] - ty, d = Math.sqrt(dx * dx + dy * dy);
      if (d < Ru) {
        const f = Math.pow(1 - d / Ru, 1.6) * power * 0.9;
        const inv = d > 1e-4 ? 1 / d : 0;
        ovx[i] += dx * inv * f + rand(-0.03, 0.03);
        ovy[i] += dy * inv * f + rand(-0.03, 0.03);
      }
    }
    this.rippleT = 2.2;
  }

  _updateFX(dt) {
    if (this.rippleT > 0) {
      this.rippleT -= dt;
      const { N, ox, oy, ovx, ovy } = this;
      const k = 46, c = 7.5;
      for (let i = 0; i < N; i++) {
        ovx[i] += (-ox[i] * k - ovx[i] * c) * dt;
        ovy[i] += (-oy[i] * k - ovy[i] * c) * dt;
        ox[i] += ovx[i] * dt; oy[i] += ovy[i] * dt;
      }
      if (this.rippleT <= 0) { ox.fill(0); oy.fill(0); ovx.fill(0); ovy.fill(0); }
    }
    for (const r of this.rings) r.t += dt;
    this.rings = this.rings.filter((r) => r.t < r.max);
    for (const p of this.pops) p.t += dt;
    this.pops = this.pops.filter((p) => p.t < 1.3);
  }

  _drawFX() {
    const ctx = this.ctx;
    if (this.rings.length) {
      ctx.globalCompositeOperation = 'lighter';
      for (const r of this.rings) {
        const k = r.t / r.max, e = 1 - Math.pow(1 - k, 3);
        ctx.globalAlpha = (1 - k) * 0.9;
        ctx.strokeStyle = r.col;
        ctx.lineWidth = 1 + 4 * (1 - k);
        ctx.beginPath();
        ctx.arc(r.x, r.y, 8 + e * this.S * 0.3, 0, TAU);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    }
    if (this.pops.length) {
      ctx.textAlign = 'center';
      ctx.lineJoin = 'round';
      for (const p of this.pops) {
        const k = p.t / 1.3;
        const sc = k < 0.15 ? 0.4 + (k / 0.15) * 0.75 : 1.15 - Math.min(0.15, (k - 0.15) * 0.4);
        ctx.save();
        ctx.translate(p.x, p.y - k * 80);
        ctx.scale(sc, sc);
        ctx.globalAlpha = k > 0.7 ? 1 - (k - 0.7) / 0.3 : 1;
        ctx.font = `900 ${this.lowPower ? 22 : 28}px "Arial Black", system-ui, sans-serif`;
        ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(20,6,40,0.75)';
        ctx.strokeText(p.txt, 0, 0);
        ctx.fillStyle = p.col;
        ctx.fillText(p.txt, 0, 0);
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    }
  }

  // ----- tiny sound effects (WebAudio, no files) -----
  _ensureAudio() {
    try {
      if (!this.actx) { const AC = window.AudioContext || window.webkitAudioContext; if (AC) this.actx = new AC(); }
      if (this.actx && this.actx.state === 'suspended') this.actx.resume().catch(() => {});
    } catch { /* ignore */ }
  }
  _popSound() {
    try {
      if (this.isMuted()) return;
      this._ensureAudio();
      const c = this.actx;
      if (!c || c.state !== 'running') return;
      const n = (c.sampleRate * 0.16) | 0, buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 4);
      const src = c.createBufferSource(); src.buffer = buf;
      const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 700 + Math.random() * 500;
      const g = c.createGain(); g.gain.value = 0.7;
      src.connect(hp); hp.connect(g); g.connect(c.destination); src.start();
      const o = c.createOscillator(), og = c.createGain(), t = c.currentTime;
      o.frequency.setValueAtTime(520 + Math.random() * 160, t); o.frequency.exponentialRampToValueAtTime(140, t + 0.1);
      og.gain.setValueAtTime(0.28, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
      o.connect(og); og.connect(c.destination); o.start(t); o.stop(t + 0.13);
    } catch { /* ignore */ }
  }
  _chime() {
    try {
      if (this.isMuted()) return;
      const c = this.actx;
      if (!c || c.state !== 'running') return;
      const t = c.currentTime, base = [784, 988, 1175, 1319][(Math.random() * 4) | 0];
      for (let i = 0; i < 2; i++) {
        const o = c.createOscillator(), g = c.createGain();
        o.type = 'sine'; o.frequency.value = base * (i ? 1.5 : 1);
        g.gain.setValueAtTime(0.0001, t + i * 0.06); g.gain.exponentialRampToValueAtTime(0.12, t + i * 0.06 + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.06 + 0.4);
        o.connect(g); g.connect(c.destination); o.start(t + i * 0.06); o.stop(t + i * 0.06 + 0.42);
      }
    } catch { /* ignore */ }
  }

  // ----- confetti -----
  _confettiBurst(n) {
    const cols = this.cfg.rainbow.concat(['#ffffff', '#80ed99']);
    for (let i = 0; i < n; i++) {
      const left = i % 2 === 0;
      const a = (left ? -1 : 1) * rand(0.35, 1.2) - Math.PI / 2;
      const sp = rand(350, 900) * Math.max(0.6, this.vh / 900);
      this.confetti.push({
        x: left ? 0 : this.vw, y: this.vh * 0.72,
        vx: Math.cos(a) * sp * (left ? -1 : 1) * -1, vy: Math.sin(a) * sp,
        w: rand(5, 10), h: rand(3, 6), rot: rand(0, TAU), vr: rand(-8, 8), sw: rand(0, TAU), age: 0,
        col: cols[(Math.random() * cols.length) | 0],
      });
    }
  }

  _confettiRain(n) {
    const cols = this.cfg.rainbow.concat(['#ffffff', '#80ed99']);
    for (let i = 0; i < n; i++) {
      this.confetti.push({
        x: rand(0, this.vw), y: -10, vx: rand(-20, 20), vy: rand(40, 120),
        w: rand(5, 9), h: rand(3, 6), rot: rand(0, TAU), vr: rand(-6, 6), sw: rand(0, TAU), age: 0,
        col: cols[(Math.random() * cols.length) | 0],
      });
    }
  }

  // ----- draw -----
  _draw() {
    const ctx = this.ctx;
    const { vw, vh } = this;
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.drawImage(this.bg, 0, 0, vw, vh);
    const tt = this.simT || performance.now() / 1000;
    ctx.fillStyle = '#fff';
    for (const s of this.stars) {
      ctx.globalAlpha = 0.25 + 0.5 * (0.5 + 0.5 * Math.sin(tt * 1.4 + s.ph));
      ctx.fillRect(s.x, s.y, s.r, s.r);
    }
    ctx.globalAlpha = 1;
    if (!this.started || !this.ready) return;
    this._drawBalloons();
    this._drawFireworks();
    this._drawFX();
    if (this.gl) this._drawDronesGL(); else this._drawDrones();
    this._drawConfetti();
  }

  _drawDrones() {
    const ctx = this.ctx;
    const { N, S, cx, cy, px, py, vx, vy, cr, cg, cb, ph, sz } = this;
    const t = this.simT;
    const baseRad = Math.max(1.2, S * this.cfg.droneSize) * (1 + 0.28 * this.pulse);
    const glow = !this.lowPower && !this.glowOff;
    const fade = this.fade;
    const cols = this._cols || (this._cols = new Array(32768));
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (let i = 0; i < N; i++) {
      const x = cx + px[i] * S, y = cy + py[i] * S;
      const m = (0.84 + 0.16 * Math.sin(t * 2.6 + ph[i])) * fade;
      const r = (cr[i] * m) | 0, g = (cg[i] * m) | 0, b = (cb[i] * m) | 0;
      const rad = baseRad * sz[i];
      const spd = Math.abs(vx[i]) + Math.abs(vy[i]);
      if (spd * S > 230) {
        ctx.strokeStyle = `rgba(${r},${g},${b},0.32)`;
        ctx.lineWidth = rad * 1.3;
        ctx.beginPath();
        ctx.moveTo(x - vx[i] * S * 0.025, y - vy[i] * S * 0.025);
        ctx.lineTo(x, y);
        ctx.stroke();
      }
      const ci = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);   // 5-bit colour key -> reused strings (much faster on phones)
      ctx.fillStyle = cols[ci] || (cols[ci] = `rgb(${(r >> 3) << 3},${(g >> 3) << 3},${(b >> 3) << 3})`);
      ctx.beginPath();
      ctx.arc(x, y, rad, 0, TAU);
      ctx.fill();
      if (glow) {
        ctx.fillStyle = `rgba(${r},${g},${b},0.1)`;
        ctx.beginPath();
        ctx.arc(x, y, rad * 2.8, 0, TAU);
        ctx.fill();
      }
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  _drawFireworks() {
    const ctx = this.ctx;
    ctx.globalCompositeOperation = 'lighter';
    for (const r of this.rockets) {
      ctx.fillStyle = '#ffe9b8';
      ctx.beginPath(); ctx.arc(r.x, r.y, 2, 0, TAU); ctx.fill();
    }
    for (const s of this.sparks) {
      const a = 1 - s.life / s.max;
      ctx.globalAlpha = a * a;
      ctx.fillStyle = s.col;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.sz * (0.4 + a * 0.6), 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  _drawBalloons() {
    const ctx = this.ctx;
    for (const b of this.balloons) {
      const rx = b.r * 0.82, ry = b.r;
      ctx.save();
      ctx.translate(b.x, b.y);
      if (b.s < 1) { const k = b.s - 1; const e = 1 + 2.7 * k * k * k + 1.7 * k * k; ctx.scale(e, e); } // pop-in with a bounce
      ctx.rotate(Math.sin(b.ph) * 0.12);
      ctx.globalAlpha = 0.72;
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(0, ry + 6);
      ctx.bezierCurveTo(-10, ry + b.r * 0.9, 10, ry + b.r * 1.6, 0, ry + b.r * 2.4);
      ctx.stroke();
      const grad = ctx.createRadialGradient(-rx * 0.35, -ry * 0.4, rx * 0.1, 0, 0, ry * 1.05);
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.18, b.col);
      grad.addColorStop(1, b.col);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, TAU);
      ctx.fill();
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.beginPath();
      ctx.ellipse(rx * 0.25, ry * 0.25, rx * 0.75, ry * 0.8, 0, -0.4, 1.9);
      ctx.fill();
      ctx.fillStyle = b.col;
      ctx.beginPath();
      ctx.moveTo(0, ry - 1); ctx.lineTo(-6, ry + 8); ctx.lineTo(6, ry + 8); ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  _drawConfetti() {
    const ctx = this.ctx;
    for (const c of this.confetti) {
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.rotate(c.rot);
      ctx.scale(1, Math.cos(c.age * 6 + c.sw));
      ctx.fillStyle = c.col;
      ctx.fillRect(-c.w / 2, -c.h / 2, c.w, c.h);
      ctx.restore();
    }
  }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    clearTimeout(this._rz);
    window.removeEventListener('resize', this._onResize);
    window.removeEventListener('pointerdown', this._onTap);
    window.removeEventListener('pointerup', this._onUp);
    try { this.actx && this.actx.close(); } catch { /* ignore */ }
    if (this.glc) { this.glc.removeEventListener('webglcontextlost', this._glLost); this.glc.remove(); }
  }
}
