// Opening, once per session: the O is read in halftone dots, resolves into the mark,
// the odd quarter steps out onto its larger ring, and the lockup flies into the header.
// Any click, key or scroll skips it. Off for reduced motion (see the guard in index.html).
(() => {
  const root = document.getElementById("intro");
  if (!root || document.documentElement.classList.contains("no-intro")) return root?.remove();
  try { sessionStorage.setItem("oddity:intro", "1"); } catch {}

  const NS = "http://www.w3.org/2000/svg";
  const CX = 12, CY = 13;
  const pt = (deg, r) => [CX + r * Math.cos((deg * Math.PI) / 180), CY + r * Math.sin((deg * Math.PI) / 180)];
  const f = (n) => n.toFixed(3);
  // One quarter of a ring, clockwise from a0 (screen degrees: 0 = east, 90 = south).
  const quarter = (a0, ri, ro) => {
    const [x0, y0] = pt(a0, ro), [x1, y1] = pt(a0 + 90, ro), [x2, y2] = pt(a0 + 90, ri), [x3, y3] = pt(a0, ri);
    return `M${f(x0)} ${f(y0)}A${ro} ${ro} 0 0 1 ${f(x1)} ${f(y1)}L${f(x2)} ${f(y2)}A${ri} ${ri} 0 0 0 ${f(x3)} ${f(y3)}Z`;
  };

  const svg = root.querySelector(".intro-mark");
  const dots = document.createElementNS(NS, "g");
  const solid = document.createElementNS(NS, "g");
  solid.setAttribute("fill", "currentColor");
  svg.append(dots, solid);

  // The full O as a dot matrix on the mark's inner ring; delay follows the angle from 12 o'clock.
  const S = 0.92, list = [];
  for (let y = 1; y < 24; y += S) for (let x = 1; x < 24; x += S * 0.92) {
    const r = Math.hypot(x - CX, y - CY);
    if (r < 4.5 || r > 7.3) continue;
    const ang = ((Math.atan2(y - CY, x - CX) * 180) / Math.PI + 90 + 360) % 360;
    const c = document.createElementNS(NS, "circle");
    c.setAttribute("cx", f(x)); c.setAttribute("cy", f(y)); c.setAttribute("r", "0");
    dots.append(c); list.push({ c, d: ang / 360 });
  }
  const quarters = [0, 90, 180].map((a0) => {
    const p = document.createElementNS(NS, "path");
    p.setAttribute("d", quarter(a0, 4.4, 7.4)); p.style.opacity = "0"; solid.append(p); return p;
  });
  const odd = document.createElementNS(NS, "path");
  odd.setAttribute("d", quarter(270, 4.4, 7.4)); odd.style.opacity = "0"; solid.append(odd);

  const ease = (x) => 1 - Math.pow(1 - x, 4);
  const inOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
  const k = (t, a, b, e = ease) => e(Math.min(1, Math.max(0, (t - a) / (b - a))));

  // The one real number: how many live markets the engine is reading right now.
  const status = root.querySelector(".intro-status");
  let markets = 0;
  fetch("/api/summary").then((r) => r.json()).then((s) => { markets = s.markets || 0; }).catch(() => {});

  const T_EXIT = 2.8, T_END = 3.7;
  let t0 = null, leaving = false, done = false;
  // The header is parsed after this script runs, so look it up when it's needed.
  const brandEl = () => document.querySelector(".top .brand");
  const hideBrand = () => { const b = brandEl(); if (b) b.style.opacity = "0"; };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", hideBrand, { once: true }); else hideBrand();

  function finish() {
    if (done) return; done = true;
    const brand = brandEl(); if (brand) brand.style.opacity = "";
    root.remove();
    removeEventListener("keydown", skip); removeEventListener("wheel", skip); removeEventListener("touchmove", skip);
  }
  // Fly the lockup onto the header brand: same proportions, so one uniform scale lands it exactly.
  function leave() {
    if (leaving) return; leaving = true;
    const lock = root.querySelector(".intro-lock");
    const brand = brandEl();
    const from = lock.getBoundingClientRect(), to = brand?.getBoundingClientRect();
    const dur = 760;
    if (to && to.width) {
      const s = to.height / from.height;
      lock.animate([{ transform: "none" }, { transform: `translate(${to.left - from.left}px, ${to.top - from.top}px) scale(${s})` }], { duration: dur, easing: "cubic-bezier(0.65, 0, 0.35, 1)", fill: "forwards" });
    } else {
      lock.animate([{ opacity: 1 }, { opacity: 0 }], { duration: dur * 0.6, fill: "forwards" });
    }
    status.animate([{ opacity: getComputedStyle(status).opacity }, { opacity: 0 }], { duration: 240, fill: "forwards" });
    root.animate([{ backgroundColor: "rgba(255,255,255,1)" }, { backgroundColor: "rgba(255,255,255,0)" }], { duration: dur * 0.62, delay: dur * 0.38, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "forwards" });
    setTimeout(finish, dur + 40);
  }
  function skip() { if (t0 == null || leaving) return; leave(); }
  root.addEventListener("click", skip);
  addEventListener("keydown", skip, { once: true });
  addEventListener("wheel", skip, { passive: true, once: true });
  addEventListener("touchmove", skip, { passive: true, once: true });

  const letters = [...root.querySelectorAll(".intro-word i")];
  // The mark plays alone first, large and centred on screen, then settles into the lockup.
  const lockEl = root.querySelector(".intro-lock");
  const BIG = innerWidth < 600 ? 2.1 : 2.7;
  const centreX = lockEl.getBoundingClientRect().width / 2 - 32;
  function frame(now) {
    if (done) return;
    if (t0 == null) t0 = now;
    const t = (now - t0) / 1000;
    // 0 · the mark, alone and large, then into its place beside the name
    const settle = k(t, 1.5, 2.08, inOut);
    svg.style.transform = `translateX(${(centreX * (1 - settle)).toFixed(2)}px) scale(${(BIG + (1 - BIG) * settle).toFixed(4)})`;
    // 1 · dots sweep in clockwise, like a needle reading the dial
    for (const { c, d } of list) {
      const on = k(t, 0.05 + d * 0.55, 0.3 + d * 0.55);
      const off = k(t, 0.8 + d * 0.16, 1.06 + d * 0.16);
      c.setAttribute("r", f(0.34 * on * (1 - off) + 0.0001));
    }
    // 2 · the halftone resolves into the solid mark, quarter by quarter
    quarters.forEach((p, i) => { p.style.opacity = String(k(t, 0.72 + i * 0.08, 1.05 + i * 0.08)); });
    odd.style.opacity = String(k(t, 0.96, 1.2));
    // 3 · the odd quarter steps out onto its larger ring
    const out = k(t, 1.18, 1.72, inOut);
    odd.setAttribute("d", quarter(270, 4.4 + 3.2 * out, 7.4 + 3.2 * out));
    // 4 · the name rises, letter by letter; then the live count
    letters.forEach((l, i) => { const p = k(t, 1.98 + i * 0.045, 2.46 + i * 0.045); l.style.transform = `translateY(${(1 - p) * 105}%)`; });
    const sp = k(t, 2.2, 2.5);
    status.style.opacity = String(sp);
    status.textContent = markets ? `Reading ${Math.round(markets * k(t, 2.2, 2.65)).toLocaleString("en-US")} live markets` : "Reading live markets";
    if (t >= T_EXIT) return leave();
    if (t < T_END) requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  setTimeout(() => !done && finish(), 6000); // never stand between a visitor and the page
})();
