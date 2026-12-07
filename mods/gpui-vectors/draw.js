// Small helpers over PathBuilder + window.paint_path. Every example draws into a
// fixed W×H canvas: a relative div whose paths are absolute layers filling it.
import { div, PathBuilder, Background } from "gpui-kit";

export const W = 360, H = 200;
export const TAU = Math.PI * 2;

// ---- color -------------------------------------------------------------------

export function rgb(color) {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(color ?? "");
  if (!m) return [128, 128, 128];
  const raw = m[1].length === 3 ? [...m[1]].map((x) => x + x).join("") : m[1];
  return [0, 2, 4].map((i) => parseInt(raw.slice(i, i + 2), 16));
}
const hex2 = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
export const alpha = (c, a) => "#" + rgb(c).map(hex2).join("") + hex2(a * 255);
export const mix = (a, b, k) => { const x = rgb(a), y = rgb(b); return "#" + x.map((n, i) => hex2(n + (y[i] - n) * k)).join(""); };
export const luma = (c) => { const [r, g, b] = rgb(c); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; };

// Linear gradient. Angle as in CSS: 0 = bottom→top, 90 = left→right, 180 = top→bottom.
export const grad = (from, to, angle = 90, space = "oklab") =>
  Background.linear_gradient(angle, Background.stop(from, 0), Background.stop(to, 1)).color_space(space);

// A handful of distinct theme colors for series.
export function palette(t) {
  return [t.accent, t.ansi13 ?? t.ansi5, t.ansi14 ?? t.ansi6, t.ansi11 ?? t.ansi3, t.ansi9 ?? t.ansi1, t.ansi10 ?? t.ansi2].map((c) => c ?? t.accent);
}

// ---- painting ----------------------------------------------------------------

export const paint = (builder, bg) => window.paint_path(builder.build(), bg).absolute().inset_0().size_full();
// Building is plain JS (~10 µs a command, and a render must finish in ~40 ms), so geometry
// that never changes is built once at module load: a built Path is immutable and paints again free.
export const paintPath = (path, bg) => window.paint_path(path, bg).absolute().inset_0().size_full();

export function canvas(w = W, h = H) {
  return div().relative().w(w).h(h).flex_none().overflow_hidden();
}

export const fill = () => PathBuilder.fill();
export const stroke = (w = 1.5) => PathBuilder.stroke(w);

export const lineThrough = (b, pts) => b.add_polygon(pts, false);
export const polyline = (pts, color, w = 1.5, dash) => paint(lineThrough(dash ? stroke(w).dash_array(dash) : stroke(w), pts), color);
export const polygon = (pts, color) => paint(fill().add_polygon(pts, true), color);

// Catmull-Rom through pts as cubic Béziers. `cont`: the pen is already at pts[0].
export function smooth(b, pts, cont = false, tension = 1) {
  if (!cont) b.move_to(...pts[0]);
  else b.line_to(...pts[0]);
  const k = tension / 6;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] ?? p2;
    b.cubic_bezier_to(p2[0], p2[1],
      p1[0] + (p2[0] - p0[0]) * k, p1[1] + (p2[1] - p0[1]) * k,
      p2[0] - (p3[0] - p1[0]) * k, p2[1] - (p3[1] - p1[1]) * k);
  }
  return b;
}

// Closed smooth curve through pts (for blobs).
export function smoothClosed(b, pts) {
  const n = pts.length, at = (i) => pts[(i + n) % n];
  b.move_to(...pts[0]);
  for (let i = 0; i < n; i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
    b.cubic_bezier_to(p2[0], p2[1],
      p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6,
      p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6);
  }
  return b.close();
}

// ---- circles and arcs (angles in degrees, 0 = right, clockwise on screen) ------

export const polar = (cx, cy, r, deg) => [cx + r * Math.cos(deg * Math.PI / 180), cy + r * Math.sin(deg * Math.PI / 180)];

// Continues the current path along a circle from `from` to `to` (either direction).
// Arcs as cubic Béziers in ≤90° pieces. GPUI's arc_to derives the centre from the endpoints,
// so a 180° arc (a circle's half) turns into a pointed lens when coordinates get snapped.
export function arcTo(b, cx, cy, r, from, to) {
  const n = Math.max(1, Math.ceil(Math.abs(to - from) / 90 - 1e-6)), step = (to - from) / n;
  const k = (4 / 3) * Math.tan((step * Math.PI / 180) / 4) * r;
  for (let i = 0; i < n; i++) {
    const a0 = (from + i * step) * Math.PI / 180, a1 = (from + (i + 1) * step) * Math.PI / 180;
    const [x0, y0] = [cx + r * Math.cos(a0), cy + r * Math.sin(a0)], [x1, y1] = [cx + r * Math.cos(a1), cy + r * Math.sin(a1)];
    b.cubic_bezier_to(x1, y1, x0 - k * Math.sin(a0), y0 + k * Math.cos(a0), x1 + k * Math.sin(a1), y1 - k * Math.cos(a1));
  }
  return b;
}
export const arc = (b, cx, cy, r, from, to) => arcTo(b.move_to(...polar(cx, cy, r, from)), cx, cy, r, from, to);

export function circle(b, cx, cy, r) {
  return arcTo(b.move_to(cx + r, cy), cx, cy, r, 0, 360).close();
}

// A ring slice (donut segment) between radii r0 < r1.
export function sector(b, cx, cy, r0, r1, from, to) {
  b.move_to(...polar(cx, cy, r1, from));
  arcTo(b, cx, cy, r1, from, to);
  if (r0 > 0) {
    b.line_to(...polar(cx, cy, r0, to));
    arcTo(b, cx, cy, r0, to, from);
  } else b.line_to(cx, cy);
  return b.close();
}

export function roundRect(b, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  if (r < 1.5) return b.add_polygon([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], true);
  b.move_to(x + r, y).line_to(x + w - r, y).arc_to(r, r, 0, false, true, x + w, y + r)
    .line_to(x + w, y + h - r).arc_to(r, r, 0, false, true, x + w - r, y + h)
    .line_to(x + r, y + h).arc_to(r, r, 0, false, true, x, y + h - r)
    .line_to(x, y + r).arc_to(r, r, 0, false, true, x + r, y);
  return b.close();
}

// A round-capped arc: a filled ring slice with half-disc ends.
export function capsuleArc(b, cx, cy, r, w, from, to) {
  if (to - from < 0.5) return circle(b, ...polar(cx, cy, r, from), w / 2);
  const ro = r + w / 2, ri = r - w / 2, cap = w / 2;
  b.move_to(...polar(cx, cy, ro, from));
  arcTo(b, cx, cy, ro, from, to);
  arcTo(b, ...polar(cx, cy, r, to), cap, to, to + 180);
  arcTo(b, cx, cy, ri, to, from);
  arcTo(b, ...polar(cx, cy, r, from), cap, from + 180, from + 360);
  return b.close();
}

// ---- text and misc -------------------------------------------------------------

// A label placed in canvas coordinates. align: "left" | "center" | "right" around x.
export function label(x, y, text, color, opts = {}) {
  const { size = 10, align = "left", weight, mono, w = 120 } = opts;
  const left = align === "center" ? x - w / 2 : align === "right" ? x - w : x;
  let el = div().absolute().left(left).top(y - size * 0.75).w(w).text_size(size).text_color(color).whitespace_nowrap();
  if (align === "center") el = el.text_center();
  if (align === "right") el = el.flex().justify_end();
  if (weight === "bold") el = el.font_bold();
  if (weight === "semibold") el = el.font_semibold();
  if (mono) el = el.font_family("monospace");
  return el.child(text);
}

// Deterministic pseudo-random numbers, so examples look the same every render.
export function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let x = Math.imul(s ^ (s >>> 15), 1 | s);
    x ^= x + Math.imul(x ^ (x >>> 7), 61 | x);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const lerp = (a, b, k) => a + (b - a) * k;
