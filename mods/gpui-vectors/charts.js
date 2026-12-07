// Charts: data drawn as native paths, with hover read from the pointer.
import { div, Background } from "gpui-kit";
import {
  W, H, alpha, mix, grad, palette, paint, paintPath, canvas, fill, stroke, lineThrough, polyline, polygon,
  smooth, polar, arc, circle, sector, roundRect, capsuleArc, label, seeded, clamp,
} from "./draw.js";

const tip = (t, x, y, lines, w = 120) =>
  div().absolute().left(clamp(x, 4, W - w - 4)).top(clamp(y, 4, H - 14 - lines.length * 14)).w(w)
    .px(8).py(5).rounded(6).bg(alpha(t.popover ?? t.surface, 0.96)).border_1().border_color(t.border).shadow_md()
    .flex().flex_col().gap(1).text_size(10.5)
    .children(lines.map((l, i) => div().text_color(i ? t.muted : t.foreground).when(i === 0, (e) => e.font_semibold()).child(l)));

function walk(seed, n, start, vol) {
  const r = seeded(seed); let v = start;
  return Array.from({ length: n }, () => (v = Math.max(5, v + (r() - 0.45) * vol)));
}

// ---- area chart with crosshair -------------------------------------------------

const AREA = walk(7, 30, 40, 14);

function areaChart(v, t) {
  const L = 34, R = 12, T = 14, B = 26, max = 100;
  const x = (i) => L + i * (W - L - R) / (AREA.length - 1);
  const y = (val) => T + (1 - val / max) * (H - T - B);
  const pts = AREA.map((val, i) => [x(i), y(val)]);
  const area = smooth(fill(), pts).line_to(x(AREA.length - 1), H - B).line_to(L, H - B).close();
  const h = v.s.area;
  const c = canvas().id("area-chart")
    .on_mouse_move((e, cx) => {
      const [px] = v.pt(e);
      v.set("area", clamp(Math.round((px - L) / ((W - L - R) / (AREA.length - 1))), 0, AREA.length - 1), cx);
    })
    .on_hover((on, cx) => { if (!on) v.set("area", null, cx); })
    .children([0, 25, 50, 75, 100].map((g) => polyline([[L, y(g)], [W - R, y(g)]], alpha(t.foreground, g ? 0.07 : 0.18), 1, g ? [3, 4] : null)))
    .children([0, 25, 50, 75, 100].map((g) => label(L - 6, y(g), String(g), t.dim, { align: "right", w: 30, size: 9 })))
    .children([0, 7, 14, 21, 29].map((i) => label(x(i), H - 10, `Nov ${i + 1}`, t.dim, { align: "center", w: 50, size: 9 })))
    .child(paint(area, grad(alpha(t.accent, 0.45), alpha(t.accent, 0), 180)))
    .child(paint(smooth(stroke(2), pts), t.accent));
  if (h == null) return c;
  const [hx, hy] = pts[h];
  return c
    .child(polyline([[hx, T], [hx, H - B]], alpha(t.foreground, 0.35), 1, [3, 3]))
    .child(paint(circle(fill(), hx, hy, 6), alpha(t.accent, 0.25)))
    .child(paint(circle(fill(), hx, hy, 3.5), t.background))
    .child(paint(circle(stroke(2), hx, hy, 3.5), t.accent))
    .child(tip(t, hx + 10, hy - 40, [`${AREA[h].toFixed(1)} req/s`, `Nov ${h + 1} · ${h ? (AREA[h] >= AREA[h - 1] ? "▲ " : "▼ ") + Math.abs(AREA[h] - AREA[h - 1]).toFixed(1) : "first day"}`], 96));
}

// ---- candlesticks + volume ------------------------------------------------------

const CANDLES = (() => {
  const r = seeded(42); let c = 120;
  return Array.from({ length: 34 }, () => {
    const o = c; c = o + (r() - 0.47) * 9;
    return { o, c, h: Math.max(o, c) + r() * 5, l: Math.min(o, c) - r() * 5, vol: 20 + r() * 80 };
  });
})();

const CG = (() => {
  const L = 8, R = 40, T = 10, PB = 140, VB = H - 8;
  const lo = Math.min(...CANDLES.map((k) => k.l)), hi = Math.max(...CANDLES.map((k) => k.h));
  const step = (W - L - R) / CANDLES.length, bw = step * 0.6;
  return { L, R, T, PB, VB, lo, hi, step, bw, x: (i) => L + step * (i + 0.5), y: (p) => T + (1 - (p - lo) / (hi - lo)) * (PB - T) };
})();

// One path per color (34 candles are six draw calls, not 136 elements). The data never
// changes, so they're built once when the module loads, outside any render's time budget.
const CANDLE_PATHS = (() => {
  const { PB, VB, bw, x, y } = CG;
  const bodies = { up: fill(), down: fill() }, wicks = { up: stroke(1), down: stroke(1) }, vols = { up: fill(), down: fill() };
  CANDLES.forEach((k, i) => {
    const d = k.c >= k.o ? "up" : "down", top = y(Math.max(k.o, k.c)), bot = y(Math.min(k.o, k.c));
    wicks[d].move_to(x(i), y(k.h)).line_to(x(i), y(k.l));
    bodies[d].add_polygon([[x(i) - bw / 2, top], [x(i) + bw / 2, top], [x(i) + bw / 2, Math.max(bot, top + 1)], [x(i) - bw / 2, Math.max(bot, top + 1)]], true);
    const vh = k.vol / 100 * (VB - PB - 10);
    vols[d].add_polygon([[x(i) - bw / 2, VB - vh], [x(i) + bw / 2, VB - vh], [x(i) + bw / 2, VB], [x(i) - bw / 2, VB]], true);
  });
  const ma = CANDLES.map((_, i) => { const s = CANDLES.slice(Math.max(0, i - 4), i + 1); return [x(i), y(s.reduce((a, k) => a + k.c, 0) / s.length)]; });
  const built = (o) => ({ up: o.up.build(), down: o.down.build() });
  return { bodies: built(bodies), wicks: built(wicks), vols: built(vols), ma: smooth(stroke(1.5), ma).build() };
})();

function candles(v, t) {
  const { L, R, T, PB, VB, lo, hi, step, x, y } = CG;
  const up = t.ansi10 ?? t.ansi2, down = t.ansi9 ?? t.ansi1;
  const { bodies, wicks, vols, ma } = CANDLE_PATHS;
  const h = v.s.candle, last = CANDLES.at(-1);
  let c = canvas().id("candles")
    .on_mouse_move((e, cx) => v.set("candle", clamp(Math.floor((v.pt(e)[0] - L) / step), 0, CANDLES.length - 1), cx))
    .on_hover((on, cx) => { if (!on) v.set("candle", null, cx); })
    .children([0.25, 0.5, 0.75].map((k) => polyline([[L, T + k * (PB - T)], [W - R, T + k * (PB - T)]], alpha(t.foreground, 0.06), 1)))
    .children([0.25, 0.5, 0.75].map((k) => label(W - R + 4, T + k * (PB - T), (hi - k * (hi - lo)).toFixed(0), t.dim, { size: 9, w: 34 })));
  if (h != null) c = c.child(polygon([[x(h) - step / 2, T], [x(h) + step / 2, T], [x(h) + step / 2, VB], [x(h) - step / 2, VB]], alpha(t.foreground, 0.06)));
  c = c.child(paintPath(vols.up, alpha(up, 0.3))).child(paintPath(vols.down, alpha(down, 0.3)))
    .child(paintPath(wicks.up, up)).child(paintPath(wicks.down, down))
    .child(paintPath(bodies.up, up)).child(paintPath(bodies.down, down))
    .child(paintPath(ma, alpha(t.ansi11 ?? t.accent, 0.9)))
    // Last-price marker: a dashed line and a pointed tag (a path, not a rounded div).
    .child(polyline([[L, y(last.c)], [W - R, y(last.c)]], alpha(last.c >= last.o ? up : down, 0.6), 1, [2, 3]))
    .child(polygon([[W - R, y(last.c)], [W - R + 6, y(last.c) - 7], [W - 2, y(last.c) - 7], [W - 2, y(last.c) + 7], [W - R + 6, y(last.c) + 7]], last.c >= last.o ? up : down))
    .child(label(W - R + 7, y(last.c), last.c.toFixed(1), t.background, { size: 9, weight: "bold", w: 32 }));
  const k = CANDLES[h ?? CANDLES.length - 1];
  return c.child(div().absolute().left(L + 2).top(2).flex().gap(8).text_size(9.5).font_family("monospace").text_color(t.muted)
    .children([["O", k.o], ["H", k.h], ["L", k.l], ["C", k.c]].map(([n, p]) => div().flex().gap(2).child(div().text_color(t.dim).child(n)).child(div().text_color(k.c >= k.o ? up : down).child(p.toFixed(1)))))
    .child(div().text_color(alpha(t.ansi11 ?? t.accent, 0.9)).child("MA5")));
}

// ---- donut with exploding hover ----------------------------------------------

const SPEND = [["Claude", 42], ["Copilot", 27], ["Codex", 16], ["Gemini", 9], ["Local", 6]];

function donut(v, t) {
  const cx0 = 100, cy0 = 100, r0 = 48, r1 = 78, total = SPEND.reduce((a, [, n]) => a + n, 0), col = palette(t);
  const h = v.s.donut;
  let a = -90;
  const segs = SPEND.map(([name, n], i) => { const from = a, to = a + n / total * 360; a = to; return { name, n, i, from, to, color: col[i] }; });
  let c = canvas().id("donut")
    .on_mouse_move((e, cx) => {
      const [px, py] = v.pt(e), dx = px - cx0, dy = py - cy0, r = Math.hypot(dx, dy);
      let ang = Math.atan2(dy, dx) * 180 / Math.PI; if (ang < -90) ang += 360;
      const s = r >= r0 - 4 && r <= r1 + 10 ? segs.find((g) => ang >= g.from && ang < g.to) : null;
      if (px < 200) v.set("donut", s ? s.i : null, cx);
    })
    .on_hover((on, cx) => { if (!on) v.set("donut", null, cx); });
  for (const g of segs) {
    const hot = h === g.i, mid = (g.from + g.to) / 2, [ox, oy] = hot ? polar(0, 0, 6, mid) : [0, 0];
    c = c.child(paint(sector(fill(), cx0 + ox, cy0 + oy, hot ? r0 - 2 : r0, hot ? r1 + 4 : r1, g.from + 0.8, g.to - 0.8),
      h == null || hot ? grad(g.color, mix(g.color, t.background, 0.25), 135) : alpha(g.color, 0.35)));
  }
  const sel = h == null ? null : segs[h];
  c = c.child(label(cx0, cy0 - 8, sel ? `${Math.round(sel.n / total * 100)}%` : `$${total * 3}`, t.foreground, { align: "center", size: 20, weight: "bold", w: 90 }))
    .child(label(cx0, cy0 + 14, sel ? sel.name : "this month", t.muted, { align: "center", size: 10, w: 90 }));
  return c.children(segs.map((g) => div().id(`donut-leg-${g.i}`).absolute().left(214).top(36 + g.i * 26).w(130).h(20).px(6).rounded(5)
    .flex().items_center().gap(8).text_size(11).cursor_pointer()
    .when(h === g.i, (e) => e.bg(alpha(g.color, 0.15)))
    .on_hover((on, cx) => v.set("donut", on ? g.i : (v.s.donut === g.i ? null : v.s.donut), cx))
    .child(div().size(9).rounded(3).bg(g.color))
    .child(div().flex_1().text_color(h == null || h === g.i ? t.foreground : t.dim).child(g.name))
    .child(div().text_color(t.dim).font_family("monospace").child(`$${g.n * 3}`))));
}

// ---- radar ----------------------------------------------------------------------

const AXES = ["Speed", "Accuracy", "Context", "Tools", "Cost", "Style"];
const SERIES = [[0.85, 0.7, 0.9, 0.65, 0.5, 0.75], [0.6, 0.88, 0.55, 0.8, 0.85, 0.6]];

function radar(v, t) {
  const cx0 = 180, cy0 = 106, R = 74, n = AXES.length, col = [t.accent, t.ansi13 ?? t.ansi5];
  const pt = (i, k) => polar(cx0, cy0, R * k, -90 + i * 360 / n);
  let c = canvas();
  for (const k of [0.25, 0.5, 0.75, 1]) c = c.child(paint(lineThrough(stroke(1), [...AXES.map((_, i) => pt(i, k)), pt(0, k)]), alpha(t.foreground, k === 1 ? 0.2 : 0.08)));
  const spokes = stroke(1); AXES.forEach((_, i) => spokes.move_to(cx0, cy0).line_to(...pt(i, 1)));
  c = c.child(paint(spokes, alpha(t.foreground, 0.08)));
  const h = v.s.radar;
  SERIES.forEach((s, j) => {
    const pts = s.map((k, i) => pt(i, k)), dim = h != null && h !== j;
    c = c.child(polygon(pts, alpha(col[j], dim ? 0.05 : 0.22)))
      .child(paint(lineThrough(stroke(2), [...pts, pts[0]]), alpha(col[j], dim ? 0.3 : 1)));
    const dots = fill(); pts.forEach(([x, y]) => circle(dots, x, y, 3)); c = c.child(paint(dots, alpha(col[j], dim ? 0.3 : 1)));
  });
  c = c.children(AXES.map((a, i) => { const [x, y] = pt(i, 1.2); return label(x, y, a, t.muted, { align: "center", w: 70, size: 10 }); }));
  return c.children(["Agent A", "Agent B"].map((name, j) => div().id(`radar-${j}`).absolute().left(10).top(10 + j * 20).flex().items_center().gap(6)
    .px(5).py(1).rounded(4).text_size(10.5).cursor_pointer().when(h === j, (e) => e.bg(alpha(col[j], 0.15)))
    .on_hover((on, cx) => v.set("radar", on ? j : null, cx))
    .child(div().w(12).h(3).rounded(2).bg(col[j])).child(div().text_color(t.foreground).child(name))));
}

// ---- sankey ---------------------------------------------------------------------

const SRC = [["Prompts", 50], ["Tool calls", 30], ["Reviews", 20]];
const DST = [["Accepted", 45], ["Edited", 30], ["Retried", 15], ["Dropped", 10]];
const FLOW = [[28, 12, 6, 4], [10, 12, 5, 3], [7, 6, 4, 3]];

function sankey(v, t) {
  const X0 = 76, X1 = 276, NW = 8, T = 12, GAP = 8, col = palette(t);
  const scale = (H - 2 * T - GAP * 3) / 100;
  const stack = (list) => { let y = T; return list.map(([name, n]) => { const r = { name, n, y, h: n * scale }; y += r.h + GAP; return r; }); };
  const src = stack(SRC), dst = stack(DST);
  const so = src.map((s) => s.y), to = dst.map((d) => d.y);
  const h = v.s.sankey, mid = (X0 + NW + X1) / 2;
  let c = canvas().id("sankey")
    .on_mouse_move((e, cx) => {
      const [px, py] = v.pt(e), side = px < mid ? src : dst, i = side.findIndex((n) => py >= n.y - 3 && py <= n.y + n.h + 3);
      v.set("sankey", i < 0 ? null : `${px < mid ? "s" : "d"}${i}`, cx);
    })
    .on_hover((on, cx) => { if (!on) v.set("sankey", null, cx); });
  FLOW.forEach((row, i) => row.forEach((n, j) => {
    const hh = n * scale, a = so[i], b = to[j]; so[i] += hh; to[j] += hh;
    const on = h == null || h === `s${i}` || h === `d${j}`;
    const band = fill().move_to(X0 + NW, a).cubic_bezier_to(X1, b, mid, a, mid, b).line_to(X1, b + hh)
      .cubic_bezier_to(X0 + NW, a + hh, mid, b + hh, mid, a + hh).close();
    c = c.child(paint(band, grad(alpha(col[i], on ? 0.5 : 0.1), alpha(col[(j + 3) % col.length], on ? 0.5 : 0.1), 90)));
  }));
  src.forEach((s, i) => { c = c.child(paint(roundRect(fill(), X0, s.y, NW, s.h, 2), col[i])).child(label(X0 - 6, s.y + s.h / 2, `${s.name} ${s.n}`, t.foreground, { align: "right", w: 70 })); });
  dst.forEach((d, j) => { c = c.child(paint(roundRect(fill(), X1, d.y, NW, d.h, 2), col[(j + 3) % col.length])).child(label(X1 + NW + 6, d.y + d.h / 2, `${d.name} ${d.n}`, t.foreground, { w: 70 })); });
  return c;
}

// ---- streamgraph ----------------------------------------------------------------

function stream(v, t) {
  const n = 24, layers = 4, col = palette(t), names = ["Rust", "TS", "Go", "Docs"];
  const vals = Array.from({ length: layers }, (_, l) => Array.from({ length: n }, (_, i) =>
    6 + 5 * Math.sin(i / 3.2 + l * 1.7) + 4 * Math.sin(i / 1.7 + l) + 3 * Math.cos(i / 5 + l * 2.3) + 4));
  const x = (i) => 6 + i * (W - 12) / (n - 1), k = 2.6;
  const totals = Array.from({ length: n }, (_, i) => vals.reduce((a, s) => a + s[i], 0));
  let lower = totals.map((tot) => H / 2 - 8 - tot * k / 2);
  let c = canvas();
  vals.forEach((s, l) => {
    const upper = lower.map((y0, i) => y0 + s[i] * k);
    const top = lower.map((y0, i) => [x(i), y0]), bot = upper.map((y1, i) => [x(i), y1]).reverse();
    const b = smooth(fill(), top); smooth(b, bot, true); b.close();
    c = c.child(paint(b, grad(alpha(col[l], 0.9), alpha(mix(col[l], t.background, 0.4), 0.9), 90)));
    lower = upper;
  });
  return c.child(div().absolute().left(8).bottom(4).flex().gap(10).text_size(10).text_color(t.muted)
    .children(names.map((nm, l) => div().flex().items_center().gap(4).child(div().size(7).rounded_full().bg(col[l])).child(nm))));
}

// ---- live stream with clipped threshold --------------------------------------

function live(v, t) {
  const L = 8, R = 46, T = 10, B = 12, LIMIT = 80;
  const data = v.live, n = data.length;
  const x = (i) => L + i * (W - L - R) / (n - 1), y = (val) => T + (1 - val / 100) * (H - T - B);
  const pts = data.map((val, i) => [x(i), y(val)]);
  const hot = t.blocked ?? t.ansi1, cool = t.working ?? t.accent, last = data.at(-1), [lx, ly] = pts.at(-1);
  const line = () => paint(smooth(stroke(2), pts), cool);
  return canvas()
    // The zone above the limit: a slash pattern, no image needed.
    .child(polygon([[L, T], [W - R, T], [W - R, y(LIMIT)], [L, y(LIMIT)]], Background.pattern_slash(alpha(hot, 0.16), 1, 6)))
    .child(polyline([[L, y(LIMIT)], [W - R, y(LIMIT)]], alpha(hot, 0.7), 1, [4, 3]))
    .child(label(W - R + 4, y(LIMIT), "limit", hot, { size: 9, w: 40 }))
    .child(paint(smooth(fill(), pts).line_to(lx, H - B).line_to(L, H - B).close(), grad(alpha(cool, 0.3), alpha(cool, 0), 180)))
    .child(line())
    // The same line again, in red, inside a div clipped to the zone: overflow_hidden is a clip mask.
    .child(div().absolute().left(0).top(0).w(W).h(y(LIMIT)).overflow_hidden().child(paint(smooth(stroke(2), pts), hot)))
    // The pulse is native (loop), the data is not.
    .child(div().absolute().left(lx - 9).top(ly - 9).size(18).rounded_full().bg(alpha(last > LIMIT ? hot : cool, 0.35)).loop("opacity", { from: 0.1, to: 1, period: 1400 }))
    .child(paint(circle(fill(), lx, ly, 3.5), last > LIMIT ? hot : cool))
    .child(div().absolute().left(W - R + 4).top(ly - 9).px(5).h(18).rounded(9).flex().items_center()
      .bg(last > LIMIT ? hot : cool).text_size(10).font_bold().text_color(t.background).child(`${last.toFixed(0)}%`));
}

// ---- activity rings ---------------------------------------------------------------

const RINGS = [["Tokens", 0.82, "1.6M / 2M"], ["Tasks done", 0.64, "16 / 25"], ["Uptime", 0.93, "22h 18m"]];

function rings(v, t) {
  const cx0 = 96, cy0 = 100, w = 15, col = [t.ansi9 ?? t.ansi1, t.ansi10 ?? t.ansi2, t.ansi14 ?? t.ansi6], h = v.s.rings;
  let c = canvas();
  RINGS.forEach(([, p], i) => {
    const r = 78 - i * (w + 4), dim = h != null && h !== i;
    c = c.child(paint(circle(stroke(w), cx0, cy0, r), alpha(col[i], 0.14)))
      .child(paint(capsuleArc(fill(), cx0, cy0, r, w, -90, -90 + 360 * p), dim ? alpha(col[i], 0.3) : grad(col[i], mix(col[i], "#ffffff", 0.35), 45)));
  });
  return c.children(RINGS.map(([name, p, detail], i) => div().id(`ring-${i}`).absolute().left(196).top(32 + i * 48).w(150).px(8).py(4).rounded(6)
    .when(h === i, (e) => e.bg(alpha(col[i], 0.12))).on_hover((on, cx) => v.set("rings", on ? i : null, cx))
    .flex().flex_col()
    .child(div().text_size(10).text_color(t.muted).child(name))
    .child(div().flex().items_end().gap(6)
      .child(div().text_size(18).font_bold().text_color(col[i]).child(`${Math.round(p * 100)}%`))
      .child(div().pb(3).text_size(10).text_color(t.dim).child(detail)))));
}

// ---- contribution calendar --------------------------------------------------------

const DAYS = (() => { const r = seeded(9); return Array.from({ length: 24 * 7 }, (_, i) => { const d = i % 7; const busy = d > 0 && d < 6 ? 1 : 0.35; const x = r() * busy; return x < 0.25 ? 0 : Math.round(x * 14); }); })();

const CAL = { L: 30, T: 30, S: 13, C: 10 };
// Five paths, one per shade: 168 rounded squares in five draw calls, built at load.
const CAL_PATHS = [0, 1, 2, 3, 4].map((l) => {
  const { L, T, S, C } = CAL, b = fill();
  const level = (n) => n === 0 ? 0 : n < 4 ? 1 : n < 7 ? 2 : n < 10 ? 3 : 4;
  DAYS.forEach((n, i) => { if (level(n) === l) roundRect(b, L + Math.floor(i / 7) * S, T + (i % 7) * S, C, C, 2.5); });
  return b.build();
});

function calendar(v, t) {
  const { L, T, S, C } = CAL, base = t.ansi10 ?? t.done ?? t.accent, paths = CAL_PATHS;
  const h = v.s.cal;
  let c = canvas().id("calendar")
    .on_mouse_move((e, cx) => {
      const [px, py] = v.pt(e), wk = Math.floor((px - L) / S), d = Math.floor((py - T) / S);
      v.set("cal", wk >= 0 && wk < 24 && d >= 0 && d < 7 ? wk * 7 + d : null, cx);
    })
    .on_hover((on, cx) => { if (!on) v.set("cal", null, cx); })
    .children(paths.map((p, l) => paintPath(p, l === 0 ? alpha(t.foreground, 0.07) : alpha(base, 0.15 + l * 0.21))))
    .children(["Jun", "Jul", "Aug", "Sep", "Oct", "Nov"].map((m, i) => label(L + i * 4.3 * S, T - 10, m, t.dim, { size: 9, w: 40 })))
    .children([[1, "Mon"], [3, "Wed"], [5, "Fri"]].map(([d, n]) => label(2, T + d * S + 5, n, t.dim, { size: 9, w: 26 })))
    .child(div().absolute().right(14).bottom(8).flex().items_center().gap(3).text_size(9).text_color(t.dim)
      .child("Less").children([0, 1, 2, 3, 4].map((l) => div().size(9).rounded(2).bg(l ? alpha(base, 0.15 + l * 0.21) : alpha(t.foreground, 0.07)))).child("More"));
  if (h == null) return c;
  const hx = L + Math.floor(h / 7) * S, hy = T + (h % 7) * S;
  return c.child(paint(roundRect(stroke(1.5), hx - 1, hy - 1, C + 2, C + 2, 3), t.foreground))
    .child(tip(t, hx - 50, hy + 16, [`${DAYS[h]} commits`, `week ${Math.floor(h / 7) + 1}, ${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][h % 7]}`], 100));
}

// ---- scatter + regression band ---------------------------------------------------

const POINTS = (() => {
  const r = seeded(5), g = () => (r() + r() + r() - 1.5);
  return Array.from({ length: 70 }, (_, i) => { const xx = r() * 100; return { x: xx, y: 18 + xx * 0.62 + g() * 16, k: i % 3 === 0 ? 1 : 0 }; });
})();

const SC = { L: 28, R: 10, T: 10, B: 22 };
const scx = (val) => SC.L + val / 100 * (W - SC.L - SC.R), scy = (val) => SC.T + (1 - val / 100) * (H - SC.T - SC.B);
const SCATTER_DOTS = [0, 1].map((k) => { const b = fill(); POINTS.forEach((p) => { if (p.k === k) circle(b, scx(p.x), scy(p.y), 3.2); }); return b.build(); });

function scatter(v, t) {
  const { L, R, T, B } = SC, x = scx, y = scy;
  const n = POINTS.length, mx = POINTS.reduce((a, p) => a + p.x, 0) / n, my = POINTS.reduce((a, p) => a + p.y, 0) / n;
  const sxx = POINTS.reduce((a, p) => a + (p.x - mx) ** 2, 0), slope = POINTS.reduce((a, p) => a + (p.x - mx) * (p.y - my), 0) / sxx;
  const fit = (xx) => my + slope * (xx - mx);
  const se = Math.sqrt(POINTS.reduce((a, p) => a + (p.y - fit(p.x)) ** 2, 0) / (n - 2));
  const band = (xx) => 2 * se * Math.sqrt(1 / n + (xx - mx) ** 2 / sxx);
  const xs = Array.from({ length: 21 }, (_, i) => i * 5);
  const col = [t.accent, t.ansi11 ?? t.ansi3];
  const dots = SCATTER_DOTS;
  const h = v.s.scatter;
  let c = canvas().id("scatter")
    .on_mouse_move((e, cx) => {
      const [px, py] = v.pt(e); let best = null, bd = 14;
      POINTS.forEach((p, i) => { const d = Math.hypot(x(p.x) - px, y(p.y) - py); if (d < bd) { bd = d; best = i; } });
      v.set("scatter", best, cx);
    })
    .on_hover((on, cx) => { if (!on) v.set("scatter", null, cx); })
    .child(polyline([[L, T], [L, H - B], [W - R, H - B]], alpha(t.foreground, 0.25), 1))
    .children([0, 25, 50, 75, 100].map((g) => label(x(g), H - 9, `${g}k`, t.dim, { align: "center", w: 30, size: 9 })))
    .child(polygon([...xs.map((xx) => [x(xx), y(fit(xx) + band(xx))]), ...xs.slice().reverse().map((xx) => [x(xx), y(fit(xx) - band(xx))])], alpha(t.foreground, 0.08)))
    .child(paintPath(dots[0], alpha(col[0], 0.75))).child(paintPath(dots[1], alpha(col[1], 0.85)))
    .child(polyline([[x(0), y(fit(0))], [x(100), y(fit(100))]], t.foreground, 1.5, [6, 4]))
    .child(label(L + 8, T + 4, `y = ${slope.toFixed(2)}x + ${(my - slope * mx).toFixed(1)}`, t.muted, { mono: true, size: 9.5, w: 160 }));
  if (h == null) return c;
  const p = POINTS[h];
  return c.child(paint(circle(stroke(2), x(p.x), y(p.y), 6), col[p.k]))
    .child(tip(t, x(p.x) + 10, y(p.y) - 36, [`${p.x.toFixed(0)}k tokens`, `${p.y.toFixed(0)} s · ${p.k ? "cached" : "cold"}`], 96));
}

export const CHARTS = [
  { id: "area", title: "Area chart with crosshair", sub: "smooth Catmull-Rom curve, gradient fill, hover readout", tags: ["cubic", "gradient", "hover"], draw: areaChart },
  { id: "candles", title: "Candlesticks + volume", sub: "34 candles batched into six paths, price tag shape", tags: ["batched", "polygon"], draw: candles },
  { id: "donut", title: "Exploding donut", sub: "ring sectors from arcs, hover pushes a slice out", tags: ["arc", "hit-test"], draw: donut },
  { id: "radar", title: "Radar comparison", sub: "polygons on a polar grid; hover a legend entry", tags: ["polar", "fill + stroke"], draw: radar },
  { id: "sankey", title: "Sankey flow", sub: "bands are two Béziers; gradient goes source → target", tags: ["cubic", "gradient"], draw: sankey },
  { id: "stream", title: "Streamgraph", sub: "stacked smooth layers around a floating baseline", tags: ["layers"], draw: stream },
  { id: "live", title: "Live metric", sub: "updates every 500 ms; over-limit part clipped red", tags: ["clip", "pattern", "loop"], draw: live },
  { id: "rings", title: "Activity rings", sub: "round-capped arcs built from arc_to", tags: ["capsule arc", "gradient"], draw: rings },
  { id: "calendar", title: "Contribution calendar", sub: "168 rounded squares in five paths", tags: ["batched", "hover"], draw: calendar },
  { id: "scatter", title: "Scatter + regression", sub: "least squares fit with a 95% band", tags: ["many dots", "nearest hit"], draw: scatter },
];
