// Fun: animation driven by one clock (v.time, seconds). Each frame rebuilds a few paths.
import { div, Background } from "gpui-kit";
import {
  W, H, TAU, alpha, mix, grad, palette, paint, canvas, fill, stroke, lineThrough, polyline, polygon,
  smooth, smoothClosed, polar, arc, arcTo, circle, sector, roundRect, label, seeded, clamp, lerp,
} from "./draw.js";

const rad = (d) => d * Math.PI / 180;

// ---- analog clock ----------------------------------------------------------------

function clock(v, t) {
  const now = new Date(), CX = 100, CY = 100, R = 82;
  const ms = now.getMilliseconds(), s = now.getSeconds() + ms / 1000, m = now.getMinutes() + s / 60, h = (now.getHours() % 12) + m / 60;
  const ticks = stroke(1.2), major = stroke(3);
  for (let i = 0; i < 60; i++) {
    const a = i * 6 - 90, b = i % 5 ? ticks : major;
    b.move_to(...polar(CX, CY, R - (i % 5 ? 6 : 12), a)).line_to(...polar(CX, CY, R - 2, a));
  }
  const hand = (deg, len, w, back = 10) => stroke(w).move_to(...polar(CX, CY, back, deg + 180)).line_to(...polar(CX, CY, len, deg));
  let el = canvas().id("clock")
    .child(paint(circle(fill(), CX, CY, R + 6), grad(mix(t.surface ?? t.background, "#ffffff", 0.06), t.background, 160)))
    .child(paint(circle(stroke(2), CX, CY, R + 6), alpha(t.foreground, 0.15)))
    // The seconds sweep: a sector from 12 o'clock to the second hand.
    .child(paint(sector(fill(), CX, CY, 0, R - 14, -90, -90 + Math.max(0.5, s * 6)), alpha(t.accent, 0.1)))
    .child(paint(ticks, alpha(t.foreground, 0.35))).child(paint(major, t.foreground))
    .child(paint(hand(h * 30 - 90, R * 0.5, 5), t.foreground))
    .child(paint(hand(m * 6 - 90, R * 0.75, 3.5), t.foreground))
    .child(paint(hand(s * 6 - 90, R - 8, 1.5, 18), t.blocked ?? t.ansi1))
    .child(paint(circle(fill(), CX, CY, 4), t.blocked ?? t.ansi1));
  [12, 3, 6, 9].forEach((n, i) => { const [x, y] = polar(CX, CY, R - 24, i * 90 - 90); el = el.child(label(x, y, String(n), t.muted, { align: "center", size: 11, w: 20 })); });
  const pad = (n) => String(n).padStart(2, "0");
  return el.child(label(270, 86, `${pad(now.getHours())}:${pad(now.getMinutes())}`, t.foreground, { align: "center", size: 30, weight: "bold", w: 150, mono: true }))
    .child(label(270, 116, `${pad(now.getSeconds())}.${Math.floor(ms / 100)} s`, t.muted, { align: "center", size: 12, w: 150, mono: true }))
    .child(label(270, 138, now.toDateString(), t.dim, { align: "center", size: 10, w: 150 }));
}

// ---- harmonograph ------------------------------------------------------------------

function harmonograph(v, t) {
  const T = v.time, pts = [], N = 540;
  const f1 = 2.01, f2 = 3, p = T * 0.35;
  for (let i = 0; i < N; i++) {
    const s = i / 18, d = Math.exp(-s * 0.035);
    pts.push([W / 2 + 150 * d * Math.sin(f1 * s + p), H / 2 + 85 * d * Math.sin(f2 * s)]);
  }
  // Split into three paths so the color fades from the outside in.
  const col = palette(t), third = N / 3;
  return canvas().id("harmono")
    .child(paint(lineThrough(stroke(1), pts.slice(0, third + 1)), alpha(col[0], 0.9)))
    .child(paint(lineThrough(stroke(1), pts.slice(third, 2 * third + 1)), alpha(col[1], 0.7)))
    .child(paint(lineThrough(stroke(1), pts.slice(2 * third)), alpha(col[2], 0.5)))
    .child(label(8, H - 10, `x: sin(${f1}·s + φ) · y: sin(${f2}·s) · decay`, t.dim, { size: 9, mono: true, w: 300 }));
}

// ---- swaying fractal tree ------------------------------------------------------------

function tree(v, t) {
  const T = v.time, DEPTH = 8, levels = Array.from({ length: DEPTH }, (_, d) => stroke(Math.max(0.8, 7 - d * 0.8))), leaves = fill();
  const grow = (x, y, ang, len, d) => {
    const sway = Math.sin(T * 1.3 + d * 0.6) * (d * 1.6);
    const a = ang + sway, x2 = x + Math.cos(rad(a)) * len, y2 = y + Math.sin(rad(a)) * len;
    levels[d].move_to(x, y).line_to(x2, y2);
    if (d === DEPTH - 1) { circle(leaves, x2, y2, 2.2); return; }
    grow(x2, y2, a - 24, len * 0.74, d + 1);
    grow(x2, y2, a + 19, len * 0.76, d + 1);
  };
  grow(W / 2, H - 6, -90, 48, 0);
  // Strokes can't taper, so each depth gets its own path, width and color.
  const bark = t.ansi3 ?? "#8b6b4a", leaf = t.ansi10 ?? t.ansi2 ?? t.accent;
  let el = canvas().id("tree").child(paint(roundRect(fill(), 0, H - 6, W, 6, 0), alpha(t.foreground, 0.08)));
  levels.forEach((b, d) => { el = el.child(paint(b, mix(bark, leaf, d / (DEPTH - 1)))); });
  return el.child(paint(leaves, grad(alpha(leaf, 0.9), alpha(t.ansi11 ?? leaf, 0.7), 180)));
}

// ---- blob that watches the pointer -----------------------------------------------

function blob(v, t) {
  const T = v.time, CX = W / 2, CY = 104, R = 62, n = 10, pts = [];
  for (let i = 0; i < n; i++) {
    const a = i / n * 360, wob = Math.sin(T * 2 + i * 1.7) * 5 + Math.sin(T * 3.1 + i * 0.9) * 3;
    pts.push(polar(CX, CY, R + wob, a));
  }
  const [mx, my] = v.s.eye ?? [CX + Math.cos(T) * 80, CY + 40];
  const blink = (T % 4) < 0.12;
  const col = t.ansi13 ?? t.accent;
  let el = canvas().id("blob")
    .on_mouse_move((e, cx) => { v.s.eye = v.pt(e); cx.notify(); })
    .on_hover((on, cx) => { if (!on) { v.s.eye = null; cx.notify(); } })
    .child(paint(smoothClosed(fill(), pts.map(([x, y]) => [x, y + 6])), alpha("#000000", 0.18)))
    .child(paint(smoothClosed(fill(), pts), grad(mix(col, "#ffffff", 0.25), mix(col, "#000000", 0.25), 160)));
  for (const ex of [CX - 22, CX + 22]) {
    const ey = CY - 12, a = Math.atan2(my - ey, mx - ex), d = Math.min(7, Math.hypot(mx - ex, my - ey) / 12);
    if (blink) el = el.child(paint(stroke(3).move_to(ex - 12, ey).line_to(ex + 12, ey), "#1a1a1a"));
    else el = el.child(paint(circle(fill(), ex, ey, 14), "#ffffff"))
      .child(paint(circle(fill(), ex + Math.cos(a) * d, ey + Math.sin(a) * d, 6.5), "#1a1a1a"))
      .child(paint(circle(fill(), ex + Math.cos(a) * d + 2, ey + Math.sin(a) * d - 2, 2), "#ffffff"));
  }
  const mouth = stroke(3).move_to(CX - 16, CY + 18).curve_to(CX + 16, CY + 18, CX, CY + 30 + Math.sin(T * 2) * 4);
  return el.child(paint(mouth, "#1a1a1a")).child(label(8, H - 10, "move the pointer here", t.dim, { size: 9, w: 150 }));
}

// ---- spirograph --------------------------------------------------------------------

function spirograph(v, t) {
  const T = v.time, R = 80, r = 29, d = 46, CX = W / 2, CY = H / 2;
  const total = TAU * 29, drawn = (T * 3) % (total + 8), end = Math.min(drawn, total), pts = [];
  for (let a = 0; a <= end; a += 0.06) pts.push([CX + (R - r) * Math.cos(a) + d * Math.cos((R - r) / r * a), CY + (R - r) * Math.sin(a) - d * Math.sin((R - r) / r * a)]);
  const a = end, gx = CX + (R - r) * Math.cos(a), gy = CY + (R - r) * Math.sin(a);
  const pen = [gx + d * Math.cos((R - r) / r * a), gy - d * Math.sin((R - r) / r * a)];
  const col = palette(t);
  let el = canvas().id("spiro").child(paint(circle(stroke(1), CX, CY, R), alpha(t.foreground, 0.12)));
  if (pts.length > 1) el = el.child(paint(lineThrough(stroke(1.2), pts), grad(col[0], col[1], 45)));
  if (drawn <= total) el = el.child(paint(circle(stroke(1), gx, gy, r), alpha(t.foreground, 0.3)))
    .child(polyline([[gx, gy], pen], alpha(t.foreground, 0.3), 1))
    .child(paint(circle(fill(), ...pen, 3.5), col[1]));
  return el.child(label(8, H - 10, `R=${R} r=${r} d=${d}`, t.dim, { size: 9, mono: true }));
}

// ---- Pac-Man chase -----------------------------------------------------------------

function pacman(v, t) {
  const T = v.time, Y = 100, SPAN = W + 140, x = ((T * 90) % SPAN) - 40, mouth = 4 + Math.abs(Math.sin(T * 12)) * 34;
  const pellets = fill();
  for (let px = 20; px < W; px += 28) if (px > x + 10 || px < x - SPAN + 200) circle(pellets, px, Y, px % 140 === 104 ? 6 : 3);
  const gx = x - 70, wav = T * 14, body = fill().move_to(gx - 20, Y + 18).line_to(gx - 20, Y - 2);
  arcTo(body, gx, Y - 2, 20, 180, 360).line_to(gx + 20, Y + 18);
  for (let k = 0; k < 4; k++) { // wavy skirt
    const x1 = gx + 20 - (k + 1) * 10, dip = (k + Math.floor(wav)) % 2 ? 6 : -1;
    body.curve_to(x1, Y + 18, x1 + 5, Y + 18 + dip);
  }
  body.close();
  const ghost = t.ansi9 ?? "#ff5f7a", look = 3;
  return canvas().id("pac").bg("#05061a")
    .child(paint(roundRect(stroke(2), 6, 60, W - 12, 80, 12), "#2b3bff"))
    .child(paint(roundRect(stroke(2), 12, 66, W - 24, 68, 8), alpha("#2b3bff", 0.5)))
    .child(paint(pellets, "#ffd9b0"))
    .child(paint(sector(fill(), x, Y, 0, 22, mouth / 2, 360 - mouth / 2), "#ffd400"))
    .child(paint(body, ghost))
    .child(paint(circle(fill(), gx - 7, Y - 4, 6), "#ffffff")).child(paint(circle(fill(), gx + 7, Y - 4, 6), "#ffffff"))
    .child(paint(circle(fill(), gx - 7 + look, Y - 4, 3), "#1f3bff")).child(paint(circle(fill(), gx + 7 + look, Y - 4, 3), "#1f3bff"))
    .child(label(W / 2, 30, `SCORE ${String(Math.floor(T * 10) * 10).padStart(6, "0")}`, "#ffffff", { align: "center", size: 11, mono: true, weight: "bold", w: 200 }));
}

// ---- radar sweep -------------------------------------------------------------------

const BLIPS = (() => { const r = seeded(11); return Array.from({ length: 9 }, () => [r() * 360, 20 + r() * 60]); })();

function radar(v, t) {
  const T = v.time, CX = 100, CY = 100, R = 86, sweep = (T * 90) % 360, g = t.ansi10 ?? "#3ddc84";
  const rings = stroke(1);
  for (const r of [R / 3, 2 * R / 3, R]) circle(rings, CX, CY, r);
  rings.move_to(CX - R, CY).line_to(CX + R, CY).move_to(CX, CY - R).line_to(CX, CY + R);
  let el = canvas().id("radar")
    .child(paint(circle(fill(), CX, CY, R), "#04140b"))
    .child(paint(rings, alpha(g, 0.25)));
  // Trailing glow: stacked sectors with falling opacity.
  for (let k = 0; k < 8; k++) el = el.child(paint(sector(fill(), CX, CY, 0, R, sweep - (k + 1) * 6, sweep - k * 6), alpha(g, 0.32 - k * 0.04)));
  el = el.child(polyline([[CX, CY], polar(CX, CY, R, sweep)], g, 2));
  let found = 0;
  BLIPS.forEach(([a, r]) => {
    const age = ((sweep - a) % 360 + 360) % 360, fade = 1 - age / 360;
    if (fade > 0.55) found++;
    el = el.child(paint(circle(fill(), ...polar(CX, CY, r, a), 2 + fade * 2.5), alpha(g, fade)));
  });
  return el.child(label(214, 60, "CONTACTS", alpha(g, 0.7), { size: 10, mono: true }))
    .child(label(214, 84, String(found).padStart(2, "0"), g, { size: 26, mono: true, weight: "bold" }))
    .child(label(214, 116, `BRG ${String(Math.floor(sweep)).padStart(3, "0")}°`, alpha(g, 0.7), { size: 10, mono: true }))
    .child(label(214, 132, "RNG 40 NM", alpha(g, 0.7), { size: 10, mono: true }));
}

// ---- equalizer ---------------------------------------------------------------------

function equalizer(v, t) {
  const T = v.time, N = 24, BASE = 128, bw = (W - 20) / N, bars = fill(), refl = fill(), caps = fill();
  if (!v.peaks) v.peaks = new Array(N).fill(0);
  for (let i = 0; i < N; i++) {
    const f = i / N, h = clamp((Math.sin(T * (3 + f * 5) + i) * 0.5 + 0.5) * (Math.sin(T * 1.7 + f * 9) * 0.3 + 0.7) * (1 - f * 0.4), 0.04, 1) * 100;
    v.peaks[i] = Math.max(h, v.peaks[i] - 1.2);
    const x = 10 + i * bw;
    roundRect(bars, x, BASE - h, bw - 3, h, 2);
    roundRect(refl, x, BASE + 3, bw - 3, h * 0.4, 0);
    roundRect(caps, x, BASE - v.peaks[i] - 5, bw - 3, 2.5, 0);
  }
  const col = palette(t);
  return canvas().id("eq")
    .child(paint(bars, grad(col[4], col[0], 0)))
    .child(paint(refl, grad(alpha(col[0], 0), alpha(col[0], 0.25), 0)))
    .child(paint(caps, t.foreground));
}

// ---- starfield warp ------------------------------------------------------------------

const STARS = (() => { const r = seeded(7); return Array.from({ length: 140 }, () => [r() * 2 - 1, r() * 2 - 1, r()]); })();

function starfield(v, t) {
  const CX = W / 2, CY = H / 2, speed = v.s.warp ? 0.9 : 0.25;
  const near = stroke(2), far = stroke(1);
  for (const [sx, sy, z0] of STARS) {
    const z = 1 - ((z0 + (v.warpZ ?? 0)) % 1), z2 = Math.min(1, z + speed * 0.12);
    const x = CX + sx / z * 60, y = CY + sy / z * 60, x2 = CX + sx / z2 * 60, y2 = CY + sy / z2 * 60;
    if (x < -20 || x > W + 20 || y < -20 || y > H + 20) continue;
    (z < 0.35 ? near : far).move_to(x2, y2).line_to(x + 0.5, y + 0.5);
  }
  return canvas().id("stars").bg("#02030a")
    .on_mouse_down("left", (_e, cx) => v.set("warp", true, cx))
    .on_window_mouse_up("left", (_e, cx) => v.set("warp", false, cx))
    .child(paint(far, alpha("#cfd8ff", 0.6)))
    .child(paint(near, "#ffffff"))
    .child(label(8, H - 10, v.s.warp ? "WARP" : "hold the mouse button to warp", alpha("#ffffff", 0.5), { size: 9, w: 200 }));
}

export const FUN = [
  { id: "clock", title: "Analog clock", sub: "60 ticks in two paths, a sweeping sector", tags: ["polar", "live"], draw: clock },
  { id: "harmono", title: "Harmonograph", sub: "540 points of a decaying pendulum, slowly turning", tags: ["polyline", "math"], draw: harmonograph },
  { id: "tree", title: "Swaying tree", sub: "a recursive fractal: 255 branches in 8 paths", tags: ["recursion", "wind"], draw: tree },
  { id: "blob", title: "Blob", sub: "a wobbling closed curve whose eyes follow you", tags: ["smooth", "pointer"], draw: blob },
  { id: "spiro", title: "Spirograph", sub: "a hypotrochoid drawn as the gear rolls", tags: ["progressive", "gradient"], draw: spirograph },
  { id: "pac", title: "Chase", sub: "sector mouth, a ghost with a wavy skirt", tags: ["sector", "quadratic"], draw: pacman },
  { id: "radar", title: "Radar sweep", sub: "stacked sectors fade into a trail; blips decay", tags: ["sector", "alpha"], draw: radar },
  { id: "eq", title: "Equalizer", sub: "bars, falling peak caps, a faded reflection", tags: ["batched", "gradient"], draw: equalizer },
  { id: "stars", title: "Starfield", sub: "140 streaks in two paths; hold to warp", tags: ["perspective", "click"], draw: starfield },
];
