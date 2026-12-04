// GPUI showcase: what the Herdr app can draw that a terminal can't. Live charts of the
// space's machine, repository and CI, drawn with vector paths and gradients, and moved by
// native motion (transitions, springs, loops, frames), which run without render. Opened as a
// tab from the palette ("GPUI showcase").
//
// Reads come from data.js once a second while the tab is drawn; it stops when the window
// is hidden or nothing was drawn since the last tick (another tab or space).

import { View, div, svg, PathBuilder, Background } from "gpui-kit";
import { theme, spaces, focused, panes, agents, settings, window as shown } from "herdr";
import { System, Activity, Runs, HISTORY, WEEKS, gridStart, fit, quantile } from "./data.js";

const TICK = 1000;
// How long a new start state is drawn before the end state, so transitions have a "from".
const ARM = 34;
const AVERAGE = 8;
const CHART_H = 180, SCATTER_H = 190, WEEK_H = 120;
const CELL = 12, GAP = 3;
const SPINNER = "mods/workspace-chrome/spinner.svg";

// ---- colors

function rgb(c) {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(c ?? "");
  if (!m) return [128, 128, 128];
  const h = m[1].length === 3 ? [...m[1]].map((x) => x + x).join("") : m[1];
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}
const hex = (v) => "#" + v.map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, "0")).join("");
const mix = (a, b, f) => { const x = rgb(a), y = rgb(b); return hex(x.map((v, i) => v + (y[i] - v) * f)); };
const alpha = (c, a) => hex(rgb(c)) + Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, "0");
const light = (c) => { const [r, g, b] = rgb(c); return 0.299 * r + 0.587 * g + 0.114 * b > 150; };

// ---- drawing

const RECT = () => PathBuilder.fill().move_to("0%", "0%").line_to("100%", "0%").line_to("100%", "100%").line_to("0%", "100%").close().build();
const layer = (path, paint) => window.paint_path(path, paint).absolute().top(0).left(0).size_full();
const fade = (color, from, to, angle = 180) => Background.linear_gradient(angle, Background.stop(alpha(color, from), 0), Background.stop(alpha(color, to), 1));

// A smooth curve through the points (Catmull-Rom as cubic Béziers), controls kept in [lo, hi].
function smooth(b, pts, lo = -Infinity, hi = Infinity) {
  const y = (v) => Math.max(lo, Math.min(hi, v));
  b.move_to(pts[0][0], pts[0][1]);
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] ?? p2;
    b.cubic_bezier_to(p2[0], p2[1], p1[0] + (p2[0] - p0[0]) / 6, y(p1[1] + (p2[1] - p0[1]) / 6), p2[0] - (p3[0] - p1[0]) / 6, y(p2[1] - (p3[1] - p1[1]) / 6));
  }
  return b;
}
function area(pts, base, lo, hi) {
  const b = smooth(PathBuilder.fill(), pts, lo, hi);
  return b.line_to(pts.at(-1)[0], base).line_to(pts[0][0], base).close().build();
}
// An arc of a circle, clockwise on screen from a0 to a1 (degrees, 0 = right), in ≤179° pieces.
function arc(b, cx, cy, r, a0, a1) {
  const at = (a) => [cx + r * Math.cos((a * Math.PI) / 180), cy + r * Math.sin((a * Math.PI) / 180)];
  b.move_to(...at(a0));
  for (let a = a0; a1 - a > 0.01;) { a = Math.min(a1, a + 179); b.arc_to(r, r, 0, false, true, ...at(a)); }
  return b.build();
}
const avg = (v, n) => v.map((_x, i) => { const s = v.slice(Math.max(0, i - n + 1), i + 1); return s.reduce((a, b) => a + b, 0) / s.length; });

function sparkline(values, w, h, color, id) {
  if (values.length < 2) return div().w(w).h(h);
  const top = Math.max(...values, 1e-9), lo = Math.min(...values, 0);
  const pts = values.map((v, i) => [(i / (values.length - 1)) * w, h - 2 - ((v - lo) / (top - lo || 1)) * (h - 4)]);
  return div().id(id).relative().w(w).h(h).flex_none()
    .child(layer(area(pts, h, 0, h), fade(color, 0.4, 0)))
    .child(layer(smooth(PathBuilder.stroke(1.5), pts, 0, h).build(), color));
}

// The space's folder and machine: the focused terminal's folder, else the space's first terminal's.
function location() {
  const space = spaces().find((s) => s.active), f = focused();
  const tabs = new Set((space?.tabs ?? []).map((t) => t.id));
  const term = panes().find((p) => p.terminal && p.cwd && tabs.has(p.tab));
  return { cwd: f?.cwd || term?.cwd || space?.folder || null, on: space?.machine ?? null };
}

// Sizes and pointer positions come in window px; paths and layout are in the px written.
const zoom = () => Number(settings()?.zoom) || 1;

const pct = (v) => `${Math.round(v * 100)}%`;
const gb = (b) => `${(b / 2 ** 30).toFixed(1)} GB`;
const signed = (v, digits = 1) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(digits)}`;
const DAY = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export default class Showcase extends View {
  init() {
    this.sys = new System();
    this.act = new Activity();
    this.ci = new Runs();
    this.width = {};
    this.seq = 0;
    this.slide = { id: 0, moved: true };
    // Per data set: { id, on } to replay its entrance, and what was last shown, to replay only on change.
    this.reveal = {};
    this.seen = {};
    this.cpuX = null;
    this.run = null;
    this.lift = null;
    this.toggle = true;
    this.segment = 1;
    this.progress = { id: 0, on: false, done: false };
  }

  // ---- ticking

  go(cx) {
    if (this.ticking) return;
    this.ticking = true;
    this.tick(cx);
  }

  tick(cx) {
    if (shown()?.visible === false || !this.drawn) { this.ticking = false; return; }
    this.drawn = false;
    const at = location();
    this.at = at;
    this.sys.read(at, cx, (cx) => this.sampled(cx));
    this.act.read(at, cx, (cx) => this.loaded(cx, "act", this.act.days));
    this.ci.read(at, cx, (cx) => this.loaded(cx, "ci", this.ci.runs));
    cx.timer.after(TICK, (cx) => this.tick(cx));
  }

  later(cx, ms, f) { cx.timer.after(ms, (cx) => { f(); cx.notify(); }); }

  // A new sample: the chart is drawn one step right, then slides left into place.
  sampled(cx) {
    this.slide = { id: ++this.seq, moved: false };
    const slide = this.slide;
    this.later(cx, ARM, () => { slide.moved = true; });
    cx.notify();
  }

  loaded(cx, which, value) {
    const seen = JSON.stringify(value);
    if (this.seen[which] !== seen) {
      this.seen[which] = seen;
      const r = (this.reveal[which] = { id: ++this.seq, on: false });
      this.later(cx, ARM, () => { r.on = true; });
    }
    cx.notify();
  }

  measure(key) {
    return (size, cx) => {
      const w = size.width / zoom();
      if (Math.abs((this.width[key] ?? 0) - w) < 0.5) return;
      this.width[key] = w;
      cx.notify();
    };
  }

  // ---- render

  render(cx) {
    this.drawn = true;
    if (shown()?.visible !== false) this.go(cx);
    const t = theme();
    t.card = t.surface ?? t.raised ?? t.background;
    return div().id("showcase").size_full().overflow_y_scroll().bg(t.background).text_color(t.foreground)
      .child(div().flex().flex_col().gap(14).p(16)
        .child(this.hero(t))
        .child(this.kpis(t))
        .child(div().flex().flex_wrap().gap(14).child(this.cpuCard(t)).child(this.memCard(t)))
        .child(div().flex().flex_wrap().gap(14).child(this.heatCard(t)).child(this.weekCard(t)))
        .child(div().flex().flex_wrap().gap(14).child(this.ciCard(t)).child(this.agentCard(t)))
        .child(this.gallery(t)));
  }

  card(t, id, title, sub, body, grow = true) {
    return div().id(id).flex().flex_col().gap(12).p(16).rounded(12).bg(t.card).border(1).border_color(t.border).shadow_md().min_w(0)
      .when(grow, (el) => el.flex_1())
      .child(div().flex().items_center().gap(8)
        .child(div().text_sm().font_semibold().child(title))
        .child(div().flex_1().min_w(0).truncate().text_xs().text_color(t.dim).child(sub ?? "")))
      .child(body);
  }

  // A striped "sample data" pill, for a card whose reader found nothing real to show.
  sample(t, on) {
    if (!on) return div();
    return div().relative().overflow_hidden().rounded(6).px(7).py(2).flex_none().border(1).border_color(alpha(t.blocked, 0.5))
      .child(layer(RECT(), Background.pattern_slash(alpha(t.blocked, 0.25), 2, 7)))
      .child(div().relative().text_xs().text_color(t.blocked).child("sample data"));
  }

  hero(t) {
    const w = this.width.hero ?? 900, ink = light(t.accent) ? t.background : "#ffffff";
    const at = this.at, where = at?.cwd ? `${at.on ?? "local"} · ${at.cwd.replace(/^\/home\/[^/]+/, "~")}` : "no folder";
    const blob = (size, color, x, y, period) => div().absolute().w(size).h(size).rounded_full().bg(alpha(color, 0.22))
      .loop("left", { from: x[0], to: x[1], period }).loop("top", { from: y[0], to: y[1], period: period * 1.37 });
    // A shimmer: a soft white band (two gradient halves) sweeping across.
    const shimmer = div().absolute().top(0).h_full().w(220).flex()
      .loop("left", { from: -260, to: w + 40, period: 6400 })
      .child(div().relative().h_full().w(110).child(layer(RECT(), fade("#ffffff", 0, 0.16, 90))))
      .child(div().relative().h_full().w(110).child(layer(RECT(), fade("#ffffff", 0.16, 0, 90))));
    return div().id("hero").relative().overflow_hidden().rounded(16).h(140).shadow_lg()
      .on_size_change(this.measure("hero"))
      .child(layer(RECT(), Background.linear_gradient(115, Background.stop(t.accent, 0), Background.stop(mix(t.ansi13 ?? t.accent, t.accent, 0.25), 1)).color_space("oklab")))
      .child(blob(180, t.ansi14 ?? "#ffffff", [w * 0.55, w * 0.7], [-60, 10], 7000))
      .child(blob(120, "#ffffff", [w * 0.78, w * 0.9], [30, 70], 5200))
      .child(blob(90, t.ansi11 ?? "#ffffff", [w * 0.35, w * 0.45], [70, 20], 8300))
      .child(shimmer)
      .child(div().absolute().inset_0().p(22).flex().flex_col().justify_between().text_color(ink)
        .child(div().flex().items_center().gap(10)
          .child(div().text_3xl().font_bold().child("GPUI showcase"))
          .child(div().flex().items_center().gap(6).px(9).py(3).rounded_full().bg(alpha(ink, 0.16))
            .child(div().relative().w(8).h(8).flex().items_center().justify_center()
              .child(div().absolute().w(8).h(8).rounded_full().bg(ink).loop("opacity", { from: 0.25, to: 1, period: 1100 })))
            .child(div().text_xs().font_bold().child("LIVE"))))
        .child(div().flex().flex_col().gap(2)
          .child(div().text_sm().opacity(0.9).child("Vector paths, gradients, springs and loops. Nothing here is a character grid."))
          .child(div().text_xs().opacity(0.75).child(where))));
  }

  kpis(t) {
    const sys = this.sys, now = sys.total.at(-1);
    const weeks = this.weeks(), runs = this.ci.runs ?? [];
    const passed = runs.filter((r) => r.result === "passed").length;
    const tile = (id, label, value, sub, extra) => div().id(id).relative().flex_1().min_w(190).flex().flex_col().gap(6).p(14).rounded(12)
      .bg(t.card).border(1).border_color(this.lift === id ? alpha(t.accent, 0.6) : t.border).shadow_md().cursor_pointer()
      .top(this.lift === id ? -4 : 0).spring("top", { response: 280, damping: 0.55 })
      .on_hover((h, cx) => { this.lift = h ? id : this.lift === id ? null : this.lift; cx.notify(); })
      .child(div().text_xs().text_color(t.dim).child(label))
      .child(div().flex().items_end().justify_between().gap(10)
        .child(div().flex().flex_col().gap(2)
          .child(div().text_2xl().font_bold().child(value))
          .child(div().text_xs().text_color(t.muted).child(sub)))
        .child(extra));
    const memF = sys.mem ? sys.mem.used / sys.mem.total : 0;
    const thisWeek = weeks.at(-1) ?? 0, lastWeek = weeks.at(-2) ?? 0;
    const delta = thisWeek - lastWeek;
    return div().flex().flex_wrap().gap(14)
      .child(tile("kpi-cpu", "CPU", now == null ? "…" : pct(now), `${sys.cores.length || "?"} cores`, sparkline(sys.total.slice(-30), 110, 40, t.accent, "spark-cpu")))
      .child(tile("kpi-mem", "Memory", sys.mem ? gb(sys.mem.used) : "…", sys.mem ? `of ${gb(sys.mem.total)}` : "",
        div().relative().w(110).h(8).rounded_full().bg(alpha(t.foreground, 0.08)).overflow_hidden()
          .child(div().id("mem-bar").absolute().top(0).left(0).h_full().rounded_full().bg(mix(t.ansi2, t.ansi1, memF)).w(110 * memF).transition("width", { duration: 700, easing: "ease-out" }))))
      .child(tile("kpi-commits", "Commits this week", String(thisWeek),
        div().flex().gap(4).child(div().text_color(delta >= 0 ? t.ansi2 : t.ansi1).child(`${delta >= 0 ? "▲" : "▼"} ${Math.abs(delta)}`)).child("vs last week"),
        sparkline(weeks.slice(-12), 110, 40, t.ansi13 ?? t.accent, "spark-commits")))
      .child(tile("kpi-ci", "CI pass rate", runs.length ? pct(passed / runs.length) : "…", `${runs.length} runs`,
        sparkline(runs.slice(-20).map((r) => r.minutes), 110, 40, t.ansi11 ?? t.accent, "spark-ci")));
  }

  // ---- CPU

  cpuCard(t) {
    const W = this.width.cpu ?? 600, H = CHART_H, pad = 10;
    const data = this.sys.total, n = data.length, step = W / (HISTORY - 1);
    const y = (v) => H - pad - v * (H - 2 * pad);
    const pts = data.map((v, i) => [W - (n - 1 - i) * step, y(v)]);
    const grid = [0, 0.25, 0.5, 0.75, 1];
    const line = fit(data.map((v, i) => [i, v]));
    const slide = this.slide;
    const chart = div().id("cpu-chart").relative().h(H).w_full().overflow_hidden()
      .on_size_change(this.measure("cpu"))
      .on_mouse_move((e, cx) => { this.cpuX = e.local_position.x / zoom(); cx.notify(); })
      .on_hover((h, cx) => { if (!h) { this.cpuX = null; cx.notify(); } })
      .children(grid.map((g) => layer(PathBuilder.stroke(1).dash_array(g === 0 ? [] : [2, 4]).move_to(0, y(g)).line_to(W, y(g)).build(), alpha(t.foreground, g === 0 ? 0.18 : 0.08))))
      .children(grid.slice(1).map((g) => div().absolute().right(4).top(y(g) - 14).text_xs().text_color(t.dim).child(pct(g))));
    if (n >= 2) {
      const moving = avg(data, AVERAGE).map((v, i) => [pts[i][0], y(v)]);
      const group = div().id(`cpu-slide-${slide.id}`).absolute().top(0).h_full().w(W)
        .left(slide.moved ? 0 : step).transition("left", { duration: TICK - ARM - 20, easing: "linear" })
        .child(layer(area(pts, H, pad, H - pad), fade(t.accent, 0.5, 0.02)))
        .child(layer(smooth(PathBuilder.stroke(2), pts, pad, H - pad).build(), t.accent))
        .child(layer(smooth(PathBuilder.stroke(1.5).dash_array([5, 4]), moving, pad, H - pad).build(), t.ansi13 ?? t.foreground));
      if (line && n >= 5) group.child(layer(PathBuilder.stroke(1).move_to(pts[0][0], y(line.a)).line_to(pts.at(-1)[0], y(line.a + line.b * (n - 1))).build(), alpha(t.ansi11 ?? t.foreground, 0.9)));
      chart.child(group);
    } else {
      chart.child(div().absolute().inset_0().flex().items_center().justify_center().gap(8).text_color(t.dim)
        .child(svg(SPINNER).size(14).text_color(t.dim).spin(900)).child("Sampling /proc/stat…"));
    }
    // The crosshair, its dot and a value pill, which follow the pointer on springs.
    if (this.cpuX != null && n >= 2) {
      const i = Math.max(0, Math.min(n - 1, Math.round(n - 1 - (W - this.cpuX) / step))), [px, py] = pts[i];
      const ago = n - 1 - i, spring = { response: 220, damping: 0.85 };
      chart.child(div().id("cpu-cross").absolute().top(0).w(1).h(H).bg(alpha(t.foreground, 0.35)).left(px).spring("left", spring))
        .child(div().id("cpu-dot").absolute().w(10).h(10).rounded_full().bg(t.accent).border(2).border_color(t.card).left(px - 5).top(py - 5).spring("left", spring).spring("top", spring))
        .child(div().id("cpu-pill").absolute().top(4).px(8).py(3).rounded(6).bg(t.popover ?? t.raised ?? t.card).border(1).border_color(t.border).shadow_md().text_xs()
          .left(Math.max(0, Math.min(W - 110, px + 10))).spring("left", spring)
          .child(div().flex().gap(6).child(div().font_bold().child(pct(data[i]))).child(div().text_color(t.dim).child(ago ? `${ago} s ago` : "now"))));
    }
    const key = (color, label, dashed) => div().flex().items_center().gap(5)
      .child(div().relative().w(16).h(8).child(layer(PathBuilder.stroke(2).dash_array(dashed ? [4, 3] : []).move_to(0, 4).line_to(16, 4).build(), color)))
      .child(div().text_xs().text_color(t.muted).child(label));
    const slope = line && n >= 5 ? `trend ${signed(line.b * 60 * 100)} pts/min` : "trend";
    return this.card(t, "cpu-card", "CPU", `last ${HISTORY} s · hover for values`, div().flex().flex_col().gap(8)
      .child(div().flex().gap(14).child(key(t.accent, "total", false)).child(key(t.ansi13 ?? t.foreground, `${AVERAGE} s average`, true)).child(key(t.ansi11 ?? t.foreground, slope, false)))
      .child(chart)).min_w(420);
  }

  memCard(t) {
    const mem = this.sys.mem, f = mem ? mem.used / mem.total : 0;
    const S = 170, c = S / 2, r = 64, a0 = 150, span = 240;
    const ticks = PathBuilder.stroke(1.5);
    for (let k = 0; k <= 10; k++) {
      const a = ((a0 + (span * k) / 10) * Math.PI) / 180, r1 = r + 13, r2 = r + (k % 5 ? 17 : 20);
      ticks.move_to(c + r1 * Math.cos(a), c + r1 * Math.sin(a)).line_to(c + r2 * Math.cos(a), c + r2 * Math.sin(a));
    }
    const gauge = div().relative().w(S).h(S * 0.86).flex_none()
      .child(layer(arc(PathBuilder.stroke(12), c, c, r, a0, a0 + span), alpha(t.foreground, 0.08)))
      .child(layer(ticks.build(), alpha(t.foreground, 0.3)))
      .when(f > 0.005, (el) => el.child(layer(arc(PathBuilder.stroke(12), c, c, r, a0, a0 + span * f),
        Background.linear_gradient(90, Background.stop(t.ansi2, 0), Background.stop(t.ansi1, 1)).color_space("oklab"))))
      .child(div().absolute().top(c - 22).left(0).w(S).flex().flex_col().items_center()
        .child(div().text_2xl().font_bold().child(mem ? pct(f) : "…"))
        .child(div().text_xs().text_color(t.dim).child("memory")));
    const cores = this.sys.cores;
    const bars = div().flex().items_end().gap(cores.length > 16 ? 2 : 4).h(64).w_full()
      .children(cores.map((v, i) => div().id(`core-${i}`).flex_1().h(64).relative().rounded(3).bg(alpha(t.foreground, 0.06)).overflow_hidden()
        .tooltip(`core ${i}: ${pct(v)}`)
        .child(div().id(`core-bar-${i}`).absolute().left(0).bottom(0).w_full().rounded(3).bg(mix(t.ansi2, t.ansi1, v)).h(Math.max(2, v * 64)).transition("height", { duration: 650, easing: "ease-out" }))));
    return this.card(t, "mem-card", "Memory & cores", mem ? `${gb(mem.used)} of ${gb(mem.total)}` : "",
      div().flex().flex_col().items_center().gap(10).child(gauge).child(bars), false).w(300).flex_none();
  }

  // ---- git

  weeks() {
    const days = this.act.days ?? [];
    return Array.from({ length: WEEKS }, (_v, w) => days.slice(w * 7, w * 7 + 7).reduce((a, b) => a + b, 0)).slice(0, days.length ? WEEKS : 0);
  }

  heatCard(t) {
    const days = this.act.days, r = this.reveal.act ?? { id: 0, on: true };
    if (!days) return this.card(t, "heat-card", "Commit activity", "", this.waiting(t, "Reading git log…"), false);
    const top = Math.max(1, ...days), start = gridStart(), today = Math.floor((Date.now() - start.getTime()) / 86400000);
    const shade = (n) => (n === 0 ? alpha(t.foreground, 0.06) : mix(t.card, t.ansi2, 0.3 + 0.7 * Math.sqrt(n / top)));
    const date = (i) => new Date(start.getTime() + i * 86400000);
    const months = [];
    for (let w = 0; w < WEEKS; w++) { const m = date(w * 7).getMonth(); if (!w || m !== date((w - 1) * 7).getMonth()) months.push([w, MONTH[m]]); }
    const grid = div().flex().gap(GAP).children(Array.from({ length: WEEKS }, (_v, w) => div().id(`heat-${r.id}-${w}`).relative().flex().flex_col().gap(GAP)
      .opacity(r.on ? 1 : 0).top(r.on ? 0 : 8)
      .transition("opacity", { duration: 380, delay: w * 22 }).transition("top", { duration: 420, delay: w * 22, easing: "ease-out" })
      .children(Array.from({ length: 7 }, (_x, d) => {
        const i = w * 7 + d, n = days[i], d0 = date(i);
        return div().id(`cell-${i}`).w(CELL).h(CELL).rounded(3).bg(i > today ? "#00000000" : shade(n))
          .when(i <= today, (el) => el.hover((s) => s.border(1).border_color(t.foreground))
            .tooltip(`${DAY[d]} ${d0.getDate()} ${MONTH[d0.getMonth()]}: ${n} commit${n === 1 ? "" : "s"}`))
          .when(i === today, (el) => el.border(1).border_color(t.accent));
      }))));
    const labels = div().relative().h(14).children(months.map(([w, m]) => div().absolute().left(w * (CELL + GAP)).text_xs().text_color(t.dim).child(m)));
    const legend = div().flex().items_center().gap(4).text_xs().text_color(t.dim).child("less")
      .children([0, 0.15, 0.4, 0.7, 1].map((f) => div().w(CELL).h(CELL).rounded(3).bg(shade(f * top)))).child("more");
    const total = days.reduce((a, b) => a + b, 0);
    return this.card(t, "heat-card", "Commit activity", `${total} commits in ${WEEKS} weeks`, div().flex().flex_col().gap(6)
      .child(labels).child(grid).child(div().flex().items_center().justify_between().mt(4).child(this.sample(t, this.act.sample)).child(legend)), false).flex_none();
  }

  weekCard(t) {
    const weeks = this.weeks(), r = this.reveal.act ?? { id: 0, on: true };
    if (!weeks.length) return this.card(t, "week-card", "Weekly commits", "", this.waiting(t, "Reading git log…"));
    const W = this.width.week ?? 400, H = WEEK_H, gap = 4, top = Math.max(1, ...weeks);
    const bw = (W - gap * (WEEKS - 1)) / WEEKS, cxOf = (i) => i * (bw + gap) + bw / 2, y = (v) => H - (v / top) * (H - 8);
    const line = fit(weeks.map((v, i) => [i, v]));
    const bars = div().id("week-chart").relative().h(H).w_full().on_size_change(this.measure("week"))
      .child(div().absolute().inset_0().flex().items_end().gap(gap).children(weeks.map((v, i) => div().id(`week-${r.id}-${i}`).flex_1().rounded(3)
        .bg(i === weeks.length - 1 ? t.accent : alpha(t.accent, 0.35 + 0.35 * (v / top)))
        .hover((s) => s.bg(t.accent)).tooltip(`week of ${(() => { const d = new Date(gridStart().getTime() + i * 7 * 86400000); return `${d.getDate()} ${MONTH[d.getMonth()]}`; })()}: ${v}`)
        .h(r.on ? Math.max(2, (v / top) * (H - 8)) : 0)
        .transition("height", { duration: 700, delay: i * 30, easing: "ease-out" }))));
    if (line) {
      bars.child(div().absolute().inset_0().opacity(r.on ? 1 : 0).transition("opacity", { duration: 500, delay: WEEKS * 30 + 300 }).id(`week-trend-${r.id}`)
        .child(layer(PathBuilder.stroke(2).dash_array([6, 4]).move_to(cxOf(0), y(line.a)).line_to(cxOf(WEEKS - 1), y(line.a + line.b * (WEEKS - 1))).build(), t.ansi11 ?? t.foreground)));
    }
    const up = (line?.b ?? 0) >= 0;
    return this.card(t, "week-card", "Weekly commits", "least-squares trend", div().flex().flex_col().gap(10)
      .child(div().flex().items_center().gap(8)
        .child(div().px(8).py(2).rounded_full().bg(alpha(up ? t.ansi2 : t.ansi1, 0.15)).text_xs().font_semibold().text_color(up ? t.ansi2 : t.ansi1)
          .child(`${up ? "↗" : "↘"} ${signed(line?.b ?? 0, 2)} commits/week each week`))
        .child(this.sample(t, this.act.sample)))
      .child(bars)).min_w(360);
  }

  // ---- CI

  ciCard(t) {
    const runs = this.ci.runs, r = this.reveal.ci ?? { id: 0, on: true };
    if (!runs) return this.card(t, "ci-card", "CI run durations", "", this.waiting(t, "Asking gh for recent runs…"));
    const W = this.width.ci ?? 600, H = SCATTER_H, pad = 12;
    const t0 = runs[0]?.at ?? 0, t1 = runs.at(-1)?.at ?? 1, top = Math.max(1, ...runs.map((x) => x.minutes)) * 1.1;
    const x = (at) => pad + ((at - t0) / (t1 - t0 || 1)) * (W - 2 * pad), y = (m) => H - pad - (m / top) * (H - 2 * pad);
    const sorted = runs.map((x) => x.minutes).sort((a, b) => a - b);
    const p25 = quantile(sorted, 0.25), med = quantile(sorted, 0.5), p75 = quantile(sorted, 0.75);
    const line = fit(runs.map((q, i) => [i, q.minutes]));
    const color = (q) => (q.result === "passed" ? t.ansi2 : q.result === "failed" ? t.ansi1 : t.dim);
    const chart = div().id("ci-chart").relative().h(H).w_full().on_size_change(this.measure("ci"))
      .child(layer(PathBuilder.fill().add_polygon([[0, y(p75)], [W, y(p75)], [W, y(p25)], [0, y(p25)]], true).build(), alpha(t.accent, 0.08)))
      .child(layer(PathBuilder.stroke(1).dash_array([4, 4]).move_to(0, y(med)).line_to(W, y(med)).build(), alpha(t.accent, 0.7)))
      .child(div().absolute().right(4).top(y(med) - 16).text_xs().text_color(t.accent).child(`median ${med.toFixed(1)} min`))
      .child(layer(PathBuilder.stroke(1).move_to(0, H - pad).line_to(W, H - pad).build(), alpha(t.foreground, 0.15)));
    if (line && runs.length > 2) {
      const xi = (i) => x(runs[i].at);
      chart.child(layer(PathBuilder.stroke(1.5).move_to(xi(0), y(line.a)).line_to(xi(runs.length - 1), y(line.a + line.b * (runs.length - 1))).build(), alpha(t.ansi11 ?? t.foreground, 0.85)));
    }
    // Dots rain in one after another; the one under the pointer grows on a spring.
    const spring = { response: 260, damping: 0.5 };
    chart.children(runs.map((q, i) => {
      const big = this.run === i, s = big ? 16 : 9;
      return div().id(`run-${r.id}-${i}`).absolute().left(x(q.at)).w(0).h(0)
        .top(r.on ? y(q.minutes) : 0).opacity(r.on ? 1 : 0)
        .transition("top", { duration: 600, delay: i * 18, easing: "ease-out" }).transition("opacity", { duration: 300, delay: i * 18 })
        .child(div().id(`run-dot-${i}`).absolute().rounded_full().bg(color(q)).border(2).border_color(t.card).cursor_pointer()
          .w(s).h(s).left(-s / 2).top(-s / 2)
          .spring("width", spring).spring("height", spring).spring("left", spring).spring("top", spring)
          .tooltip(`${q.name}: ${q.title}\n${q.result} · ${q.minutes.toFixed(1)} min · ${new Date(q.at).toLocaleString()}`)
          .on_hover((h, cx) => { this.run = h ? i : this.run === i ? null : this.run; cx.notify(); })
          .on_click((_e, cx) => { if (/^https:\/\//.test(q.url ?? "")) cx.open_url(q.url); }));
    }));
    const count = (result) => runs.filter((q) => q.result === result).length;
    const dot = (c, label) => div().flex().items_center().gap(5).child(div().w(8).h(8).rounded_full().bg(c)).child(div().text_xs().text_color(t.muted).child(label));
    return this.card(t, "ci-card", "CI run durations", "each dot is a run · click to open", div().flex().flex_col().gap(8)
      .child(div().flex().items_center().gap(14)
        .child(dot(t.ansi2, `${count("passed")} passed`)).child(dot(t.ansi1, `${count("failed")} failed`)).child(dot(t.dim, `${count("other")} other`))
        .child(div().text_xs().text_color(t.muted).child(line ? `trend ${signed(line.b * 10, 2)} min per 10 runs` : ""))
        .child(div().flex_1()).child(this.sample(t, this.ci.sample)))
      .child(chart)).min_w(420);
  }

  // ---- agents

  agentCard(t) {
    const all = agents(), order = [["working", t.working], ["blocked", t.blocked], ["done", t.done], ["idle", t.idle]];
    const counts = order.map(([s, c]) => [s, c, all.filter((a) => a.status === s).length]);
    const total = all.length, S = 150, c = S / 2, r = 56;
    const donut = div().relative().w(S).h(S).flex_none().child(layer(arc(PathBuilder.stroke(16), c, c, r, 0, 360), alpha(t.foreground, 0.07)));
    let a = -90;
    for (const [, color, n] of counts) {
      if (!n) continue;
      const span = (360 * n) / total, g = total > n ? 2 : 0;
      donut.child(layer(arc(PathBuilder.stroke(16), c, c, r, a + g / 2, a + span - g / 2), color));
      a += span;
    }
    donut.child(div().absolute().inset_0().flex().flex_col().items_center().justify_center()
      .child(div().text_3xl().font_bold().child(String(total))).child(div().text_xs().text_color(t.dim).child(total === 1 ? "agent" : "agents")));
    const legend = div().flex().flex_col().gap(6).w_full().children(counts.map(([s, color, n]) => div().flex().items_center().gap(8)
      .child(div().w(10).h(10).rounded_full().bg(color).when(s === "working" && n > 0, (el) => el.loop("opacity", { from: 0.35, to: 1, period: 900 })))
      .child(div().flex_1().text_sm().text_color(t.muted).child(s))
      .child(div().text_sm().font_semibold().child(String(n)))));
    return this.card(t, "agent-card", "Agents", "live from herdr", div().flex().flex_col().items_center().gap(12).child(donut).child(legend), false).w(300).flex_none();
  }

  waiting(t, label) {
    return div().h(120).flex().items_center().justify_center().gap(8).text_sm().text_color(t.dim)
      .child(div().font_family("monospace").frames(["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"], 80)).child(label);
  }

  // ---- native motion

  gallery(t) {
    const tile = (id, name, what, body) => div().id(id).w(190).h(150).flex_none().flex().flex_col().rounded(10).bg(t.raised ?? t.card).border(1).border_color(t.border)
      .child(div().flex_1().flex().items_center().justify_center().relative().overflow_hidden().child(body))
      .child(div().px(10).py(7).border_t(1).border_color(t.border).flex().flex_col()
        .child(div().text_xs().font_semibold().font_family("monospace").child(name))
        .child(div().text_xs().text_color(t.dim).child(what)));
    const hues = [9, 11, 10, 14, 12, 13, 9, 11, 10].map((i) => t[`ansi${i}`] ?? t.accent);
    const eq = div().flex().items_end().gap(4).h(56).children(hues.map((c, i) => div().w(8).rounded(2).bg(c)
      .loop("height", { from: 6 + (i % 3) * 4, to: 40 + ((i * 7) % 16), period: 420 + ((i * 137) % 360) })));
    const ball = div().relative().w(60).h(80)
      .child(div().absolute().left(20).w(20).h(20).rounded_full().bg(t.ansi13 ?? t.accent).shadow_md().loop("top", { from: 2, to: 56, period: 900, easing: "ease-in" }))
      .child(div().absolute().top(74).left(0).w(60).flex().justify_center()
        .child(div().h(5).rounded_full().bg(alpha(t.foreground, 0.25)).loop("width", { from: 8, to: 30, period: 900, easing: "ease-in" })));
    const on = this.toggle, bounce = { response: 380, damping: 0.45 };
    const toggle = div().id("toggle").relative().w(64).h(34).rounded_full().cursor_pointer().bg(on ? t.ansi2 : alpha(t.foreground, 0.18))
      .on_click((_e, cx) => { this.toggle = !this.toggle; cx.notify(); })
      .child(div().id("toggle-knob").absolute().top(3).w(28).h(28).rounded_full().bg("#ffffff").shadow_md().left(on ? 33 : 3).spring("left", bounce));
    const SEG = 56, names = ["Day", "Week", "Month"];
    const segmented = div().relative().flex().p(3).rounded(9).bg(alpha(t.foreground, 0.08))
      .child(div().id("seg-pill").absolute().top(3).h(26).w(SEG).rounded(7).bg(t.accent).shadow_md().left(3 + this.segment * SEG).spring("left", { response: 320, damping: 0.62 }))
      .children(names.map((n, i) => div().id(`seg-${i}`).relative().w(SEG).h(26).flex().items_center().justify_center().text_xs().font_semibold().cursor_pointer()
        .text_color(i === this.segment ? (light(t.accent) ? t.background : "#ffffff") : t.muted)
        .on_click((_e, cx) => { this.segment = i; cx.notify(); }).child(n)));
    const p = this.progress, TRACK = 140;
    const progress = div().flex().flex_col().items_center().gap(10)
      .child(div().relative().w(TRACK).h(10).rounded_full().bg(alpha(t.foreground, 0.1)).overflow_hidden()
        .child(div().id(`progress-${p.id}`).absolute().top(0).left(0).h_full().rounded_full().w(p.on ? TRACK : 0)
          .transition("width", { duration: 1800, easing: "ease-in-out" })
          .child(layer(RECT(), Background.linear_gradient(90, Background.stop(t.accent, 0), Background.stop(t.ansi13 ?? t.accent, 1))))))
      .child(div().id("progress-run").px(12).py(4).rounded(6).text_xs().font_semibold().cursor_pointer().border(1).border_color(t.border)
        .bg(p.done ? alpha(t.ansi2, 0.2) : "#00000000").hover((s) => s.bg(alpha(t.foreground, 0.08)))
        .on_click((_e, cx) => this.runProgress(cx)).child(p.done ? "✓ Done" : p.on ? "Working…" : "Run"));
    const ripple = div().relative().w(80).h(80).children([0, 1, 2].map((k) => div().absolute().inset_0().flex().items_center().justify_center()
      .child(div().rounded_full().border(2).border_color(t.accent)
        .loop("width", { from: 10, to: 74, period: 1800 + k * 500, easing: "ease-out" }).loop("height", { from: 10, to: 74, period: 1800 + k * 500, easing: "ease-out" })
        .loop("opacity", { from: 0.9, to: 0, period: 1800 + k * 500, easing: "ease-out" }))))
      .child(div().absolute().inset_0().flex().items_center().justify_center().child(div().w(12).h(12).rounded_full().bg(t.accent)));
    const spinners = div().flex().items_center().gap(16)
      .child(svg(SPINNER).size(26).text_color(t.accent).spin(800))
      .child(div().text_2xl().font_family("monospace").text_color(t.ansi13 ?? t.accent).frames(["◐", "◓", "◑", "◒"], 120))
      .child(div().text_2xl().font_family("monospace").text_color(t.ansi11 ?? t.accent).frames(["⣾", "⣽", "⣻", "⢿", "⡿", "⣟", "⣯", "⣷"], 90));
    return this.card(t, "gallery", "Native motion", "runs on the GPU side: no render, no timers in the mod", div().flex().flex_wrap().gap(12)
      .child(tile("g-eq", ".loop(\"height\")", "equalizer, nine periods", eq))
      .child(tile("g-ball", ".loop(\"top\", ease-in)", "a bounce and its shadow", ball))
      .child(tile("g-ripple", ".loop(width, opacity)", "ripples out of step", ripple))
      .child(tile("g-spin", ".spin() · .frames()", "spinners, never re-rendered", spinners))
      .child(tile("g-toggle", ".spring(\"left\")", "click: under-damped knob", toggle))
      .child(tile("g-seg", ".spring(\"left\")", "click: sliding selection", segmented))
      .child(tile("g-progress", ".transition(\"width\")", "click: eased 1.8 s fill", progress)), false);
  }

  runProgress(cx) {
    if (this.progress.on) return;
    const p = (this.progress = { id: ++this.seq, on: false, done: false });
    this.later(cx, ARM, () => { p.on = true; });
    this.later(cx, ARM + 1850, () => { p.done = true; });
    this.later(cx, ARM + 3600, () => { if (this.progress === p) this.progress = { id: ++this.seq, on: false, done: false }; });
    cx.notify();
  }
}
