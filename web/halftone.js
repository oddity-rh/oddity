// Procedural halftone field for the landing hero.
// A grid of dots (rows tighter than columns, like a dot-matrix print) whose size and
// tone follow a scalar density field. Four fields cross-fade on a 12 s loop:
//   A twin sculptural forms reaching toward the centre
//   B left side settles into terraces, right side breaks into dust
//   C a horizontal noise drift across the full width
//   D a symmetric topographic field of contour bands
// The area behind the headline is kept clear by an elliptical mask.

const LOOP = 12; // seconds per full cycle

/* ---------- noise ---------- */
const PERM = new Uint8Array(512);
{
  let s = 1337;
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    s = (s * 16807) % 2147483647;
    const j = s % (i + 1);
    [p[i], p[j]] = [p[j], p[i]];
  }
  for (let i = 0; i < 512; i++) PERM[i] = p[i & 255];
}
const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
const lerp = (a, b, t) => a + (b - a) * t;
const hash = (x, y) => PERM[(PERM[x & 255] + y) & 511] / 255;
function vnoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = fade(xf), v = fade(yf);
  return lerp(lerp(hash(xi, yi), hash(xi + 1, yi), u), lerp(hash(xi, yi + 1), hash(xi + 1, yi + 1), u), v);
}
function fbm(x, y) {
  return vnoise(x, y) * 0.55 + vnoise(x * 2.03 + 17.1, y * 2.03 + 3.7) * 0.3 + vnoise(x * 4.1 + 41.3, y * 4.1 + 9.2) * 0.15;
}
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

/* ---------- shape helpers (aspect-corrected space: X = u * aspect, Y = v) ---------- */
function sdEllipse(X, Y, cx, cy, rx, ry) {
  const dx = (X - cx) / rx, dy = (Y - cy) / ry;
  return (Math.sqrt(dx * dx + dy * dy) - 1) * Math.min(rx, ry);
}
function sdSegment(X, Y, ax, ay, bx, by, r) {
  const px = X - ax, py = Y - ay, vx = bx - ax, vy = by - ay;
  const h = clamp01((px * vx + py * vy) / (vx * vx + vy * vy));
  const dx = px - vx * h, dy = py - vy * h;
  return Math.sqrt(dx * dx + dy * dy) - r;
}
function smin(a, b, k) {
  const h = clamp01(0.5 + (0.5 * (b - a)) / k);
  return lerp(b, a, h) - k * h * (1 - h);
}

/* ---------- the four fields: (u, v, row, col, t, A) -> density 0..1 ---------- */
function fieldA(u, v, row, col, t, A) {
  const X = u * A, Y = v;
  const sway = Math.sin(t * 0.9) * 0.012;
  // left form: shoulder mass, an arm arching up and over, a hand hanging toward the centre
  let L = sdEllipse(X, Y, -0.05 * A, 0.54, 0.2 * A, 0.19);
  L = smin(L, sdSegment(X, Y, 0.02 * A, 0.4, 0.17 * A, 0.31 + sway, 0.075), 0.06);
  L = smin(L, sdSegment(X, Y, 0.17 * A, 0.31 + sway, 0.3 * A, 0.4 + sway, 0.06), 0.05);
  L = smin(L, sdEllipse(X, Y, 0.325 * A, 0.5 + sway, 0.045 * A, 0.085), 0.04);
  L = Math.max(L, -sdEllipse(X, Y, 0.165 * A, 0.6, 0.075 * A, 0.15)); // hollow under the arch
  // right form: mass from the edge, forearm reaching left, hanging fingers
  let R = sdEllipse(X, Y, 1.06 * A, 0.47, 0.22 * A, 0.12);
  R = smin(R, sdSegment(X, Y, 0.9 * A, 0.43, 0.69 * A, 0.47 - sway, 0.055), 0.06);
  const fingers = sdEllipse(X, Y, 0.665 * A, 0.6 - sway, 0.038 * A, 0.09);
  const gaps = Math.sin((u - 0.64) * 260) > 0.35 && v > 0.56 ? 0.02 : 0; // finger gaps
  R = smin(R, fingers + gaps, 0.035);
  const d = Math.min(L, R);
  const body = smooth(0.012, -0.02, d);
  // dotted drapes trailing below the forms
  const under = d > 0 && d < 0.09 && (row % 2 === 0) ? 0.26 * (1 - d / 0.09) * (vnoise(col * 0.35, row * 0.9) > 0.42 ? 1 : 0.35) : 0;
  const tex = 0.5 + 0.5 * vnoise(col * 0.045 + t * 0.35, row * 0.85);
  return Math.max(body * tex, under);
}

function fieldB(u, v, row, col, t) {
  // terraces on the left: stepped top edge, alternating heavy and light rows
  const step = Math.floor(u * 9) / 9;
  const top = 0.3 + step * 0.32 + 0.02 * Math.sin(t * 0.7);
  const inside = u < 0.44 ? smooth(top - 0.01, top + 0.03, v) * (1 - smooth(0.66, 0.74, v)) * (1 - smooth(0.36, 0.46, u)) : 0;
  const stripe = row % 3 === 0 ? 1 : row % 3 === 1 ? 0.55 : 0.22;
  const left = inside * stripe * (0.75 + 0.25 * vnoise(col * 0.3, row * 0.7 + t * 0.4));
  // dust on the right
  const dustZone = smooth(0.56, 0.7, u) * smooth(0.3, 0.42, v) * (1 - smooth(0.68, 0.78, v));
  const dust = dustZone * (hash(col * 7 + Math.floor(t * 1.5), row * 13) > 0.86 ? 0.32 : 0);
  return Math.max(left, dust);
}

function fieldC(u, v, row, col, t) {
  const n = fbm(u * 5.2 - t * 0.32, v * 3.4 + 0.35 * Math.sin(u * 5 + t * 0.5));
  const sides = 0.35 + 0.65 * smooth(0.12, 0.42, Math.abs(u - 0.5));
  const band = smooth(0.28, 0.4, v) * (1 - smooth(0.7, 0.8, v));
  const flow = smooth(0.4, 0.62, n) * sides * band;
  const trail = row % 2 === 1 ? 0.6 : 1;
  return flow * trail;
}

function fieldD(u, v, row, col, t) {
  const h = 0.2 * Math.exp(-(((u - 0.22) / 0.13) ** 2)) + 0.2 * Math.exp(-(((u - 0.78) / 0.13) ** 2)) + 0.05 * fbm(u * 6, t * 0.2);
  const surface = 0.64 - h - 0.02 * Math.sin(t * 0.8);
  if (v < surface || v > 0.76) return 0;
  const depth = (v - surface) * 13;
  const contour = depth - Math.floor(depth);
  const line = contour < 0.42 ? 0.6 + 0.4 * vnoise(col * 0.06, row * 0.9 + t * 0.3) : 0.14;
  const edge = 1 - smooth(0.7, 0.76, v);
  return line * edge * (0.72 + 0.28 * Math.min(1, h * 5));
}

const FIELDS = [fieldA, fieldB, fieldC, fieldD];

/* ---------- renderer ---------- */
const TONES = ["#e4e4e7", "#c9c9cf", "#a1a1aa", "#71717a", "#3f3f46", "#18181b"];

export function mountHalftone(canvas, { clearEl } = {}) {
  const ctx = canvas.getContext("2d");
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let W = 0, H = 0, dpr = 1, cols = 0, rows = 0, px = 9, py = 14;
  let cur = new Float32Array(0);
  let raf = 0, running = false, visible = true;
  const start = performance.now();
  const mouse = { x: -9999, y: -9999, tx: -9999, ty: -9999, s: 0, ts: 0 };
  let clear = { cx: 0.5, cy: 0.45, rx: 0.22, ry: 0.24 };

  function measureClear() {
    if (!clearEl) return;
    const c = canvas.getBoundingClientRect();
    if (!c.width) return;
    // union of the visible text blocks, not the padded container
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
    for (const el of clearEl.children) {
      const q = el.getBoundingClientRect();
      if (!q.width) continue;
      l = Math.min(l, q.left), t = Math.min(t, q.top), r = Math.max(r, q.right), b = Math.max(b, q.bottom);
    }
    if (!(r > l)) return;
    clear = {
      cx: ((l + r) / 2 - c.left) / c.width,
      cy: ((t + b) / 2 - c.top) / c.height,
      // on narrow screens the copy spans the width, so clear the whole band and let the field sit above and below it
      rx: c.width < 700 ? 0.9 : ((r - l) / 2 / c.width) * 1.08 + 0.012,
      ry: ((b - t) / 2 / c.height) * (c.width < 700 ? 1.25 : 1.12) + 0.02,
    };
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    W = rect.width;
    H = rect.height;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    px = Math.max(6.5, Math.min(10, W / 160));
    py = px * 1.6;
    cols = Math.ceil(W / px);
    rows = Math.ceil(H / py);
    cur = new Float32Array(cols * rows);
    measureClear();
    if (!running) frame(performance.now(), true);
  }

  const freeze = Number(new URLSearchParams(location.search).get("ht")); // preview a moment of the loop: ?ht=seconds
  function frame(now, once = false) {
    // The first animation frame can carry a timestamp slightly before start; never let time run negative.
    const t = Number.isFinite(freeze) && new URLSearchParams(location.search).has("ht") ? Math.max(0, freeze) : Math.max(0, (now - start) / 1000);
    const phase = ((t % LOOP) / LOOP) * 4;
    const seg = Math.floor(phase);
    const mix = smooth(0.45, 1, phase - seg);
    const fa = FIELDS[((seg % 4) + 4) % 4], fb = FIELDS[(((seg + 1) % 4) + 4) % 4];
    const A = W / H;
    mouse.x += (mouse.tx - mouse.x) * 0.12;
    mouse.y += (mouse.ty - mouse.y) * 0.12;
    mouse.s += (mouse.ts - mouse.s) * 0.08;
    const R = 120;
    const k = once ? 1 : 0.16;
    const rMax = px * 0.36;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const paths = TONES.map(() => new Path2D());

    for (let j = 0; j < rows; j++) {
      const y = j * py + py / 2;
      const v = y / H;
      const vfade = smooth(0.15, 0.26, v) * (1 - smooth(0.8, 0.87, v));
      for (let i = 0; i < cols; i++) {
        const idx = j * cols + i;
        let target = 0;
        if (vfade > 0) {
          const x = i * px + px / 2;
          const u = x / W;
          let d = mix < 0.001 ? fa(u, v, j, i, t, A) : mix > 0.999 ? fb(u, v, j, i, t, A) : lerp(fa(u, v, j, i, t, A), fb(u, v, j, i, t, A), mix);
          // keep the headline clear
          const ex = (u - clear.cx) / clear.rx, ey = (v - clear.cy) / clear.ry;
          d *= smooth(0.8, 1.06, Math.sqrt(ex * ex + ey * ey));
          // cursor parts the dots
          if (mouse.s > 0.01) {
            const mx = x - mouse.x, my = y - mouse.y;
            const q = (mx * mx + my * my) / (R * R);
            if (q < 4) d *= 1 - 0.85 * mouse.s * Math.exp(-q * 1.6);
          }
          target = d * vfade;
        }
        const c = (cur[idx] += (target - cur[idx]) * k);
        if (c < 0.07) continue;
        const r = Math.max(0.5, rMax * Math.pow(c, 0.6));
        const tone = Math.min(TONES.length - 1, Math.floor(Math.pow(c, 0.62) * TONES.length));
        paths[tone].moveTo(i * px + px / 2 + r, y);
        paths[tone].arc(i * px + px / 2, y, r, 0, Math.PI * 2);
      }
    }
    for (let n = 0; n < TONES.length; n++) {
      ctx.fillStyle = TONES[n];
      ctx.fill(paths[n]);
    }
  }

  function loop(now) {
    if (!running) return;
    frame(now);
    raf = requestAnimationFrame(loop);
  }
  function play() {
    if (reduce || running || !visible || document.hidden) return;
    running = true;
    raf = requestAnimationFrame(loop);
  }
  function pause() {
    running = false;
    cancelAnimationFrame(raf);
  }

  const onMove = (e) => {
    const r = canvas.getBoundingClientRect();
    mouse.tx = e.clientX - r.left;
    mouse.ty = e.clientY - r.top;
    if (mouse.x < -999) (mouse.x = mouse.tx), (mouse.y = mouse.ty);
    mouse.ts = 1;
  };
  const onLeave = () => (mouse.ts = 0);
  const onVis = () => (document.hidden ? pause() : play());
  let rt = 0;
  const onResize = () => {
    clearTimeout(rt);
    rt = setTimeout(resize, 120);
  };
  const io = new IntersectionObserver(([e]) => {
    visible = e.isIntersecting;
    visible ? play() : pause();
  });

  const host = canvas.parentElement;
  host.addEventListener("pointermove", onMove);
  host.addEventListener("pointerleave", onLeave);
  document.addEventListener("visibilitychange", onVis);
  window.addEventListener("resize", onResize);
  io.observe(canvas);
  resize();
  play();
  document.fonts?.ready.then(measureClear);

  return () => {
    pause();
    io.disconnect();
    host.removeEventListener("pointermove", onMove);
    host.removeEventListener("pointerleave", onLeave);
    document.removeEventListener("visibilitychange", onVis);
    window.removeEventListener("resize", onResize);
  };
}
