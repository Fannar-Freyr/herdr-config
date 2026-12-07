// Interface pieces the box model can't draw: graphs, wires, notched shapes, dials.
import { div, Background } from "gpui-kit";
import {
  W, H, alpha, mix, grad, palette, paint, canvas, fill, stroke, polyline, polygon,
  polar, arc, arcTo, circle, roundRect, capsuleArc, label, seeded, clamp, lerp,
} from "./draw.js";

// ---- git commit graph ----------------------------------------------------------

const COMMITS = [
  { msg: "Merge fix/theme-rollback", lane: 0, parents: [1, 2], ref: "main", hash: "68a0388" },
  { msg: "palette: filter prefixes", lane: 0, parents: [3], hash: "f460d5e" },
  { msg: "fix: restore appearance", lane: 2, parents: [4], ref: "fix/theme", hash: "c07e584" },
  { msg: "Merge feature/pr-card", lane: 0, parents: [5, 6], hash: "cb689ac" },
  { msg: "fix: queue settings writes", lane: 2, parents: [7], hash: "4763c79" },
  { msg: "git-panel: auto-select", lane: 0, parents: [7], hash: "8e4a5cd" },
  { msg: "pr-card: slide-in details", lane: 1, parents: [8], ref: "feature/pr-card", hash: "9e7ba16" },
  { msg: "agents: orbit spinner", lane: 0, parents: [9], hash: "fe9c7af" },
  { msg: "pr-card: hover popup", lane: 1, parents: [9], hash: "077f956" },
  { msg: "filetree: refresh timing", lane: 0, parents: [], hash: "cae92fb" },
];

function commitGraph(v, t) {
  const ROW = 19, TOP = 10, LX = 16, LW = 16, col = [t.accent, t.ansi13 ?? t.ansi5, t.ansi11 ?? t.ansi3];
  const lx = (l) => LX + l * LW, ry = (i) => TOP + i * ROW;
  const edges = col.map(() => stroke(2));
  COMMITS.forEach((c, i) => c.parents.forEach((j) => {
    const p = COMMITS[j], x1 = lx(c.lane), y1 = ry(i), x2 = lx(p.lane), y2 = ry(j);
    if (c.lane === p.lane) edges[c.lane].move_to(x1, y1).line_to(x2, y2);
    else if (p.lane > c.lane) // a merge: leaves the merge commit and curves into the side lane at once
      edges[p.lane].move_to(x1, y1).cubic_bezier_to(x2, y1 + ROW, x1, y1 + ROW * 0.6, x2, y1 + ROW * 0.4).line_to(x2, y2);
    else // a branch point: runs down its lane and curves into the parent at the end
      edges[c.lane].move_to(x1, y1).line_to(x1, y2 - ROW).cubic_bezier_to(x2, y2, x1, y2 - ROW * 0.4, x2, y2 - ROW * 0.6);
  }));
  const h = v.s.commit;
  let el = canvas().id("commits")
    .on_mouse_move((e, cx) => v.set("commit", clamp(Math.round((v.pt(e)[1] - TOP) / ROW), 0, COMMITS.length - 1), cx))
    .on_hover((on, cx) => { if (!on) v.set("commit", null, cx); });
  if (h != null) el = el.child(div().absolute().left(4).top(ry(h) - ROW / 2).w(W - 8).h(ROW).rounded(5).bg(alpha(col[COMMITS[h].lane], 0.12)));
  el = el.children(edges.map((b, l) => paint(b, col[l])));
  COMMITS.forEach((c, i) => {
    const merge = c.parents.length > 1;
    el = el.child(paint(circle(fill(), lx(c.lane), ry(i), merge ? 5 : 4.5), col[c.lane]));
    if (merge) el = el.child(paint(circle(fill(), lx(c.lane), ry(i), 2.2), t.background));
  });
  return el.children(COMMITS.map((c, i) => div().absolute().left(66).top(ry(i) - 8).h(16).w(W - 72).flex().items_center().gap(6).text_size(10.5)
    .child(div().font_family("monospace").text_color(t.dim).text_size(9.5).child(c.hash))
    .when(!!c.ref, (e) => e.child(div().px(5).h(14).rounded(7).flex().items_center().text_size(9).font_semibold()
      .bg(alpha(col[c.lane], 0.2)).text_color(col[c.lane]).child(c.ref)))
    .child(div().flex_1().truncate().text_color(h === i ? t.foreground : t.muted).child(c.msg))));
}

// ---- node editor with draggable nodes -------------------------------------------

export function initNodes() {
  return [
    { id: "prompt", title: "Prompt", x: 10, y: 14, ins: [], outs: ["text"], hue: 0 },
    { id: "tools", title: "Tools", x: 10, y: 118, ins: [], outs: ["list"], hue: 2 },
    { id: "model", title: "Model", x: 132, y: 58, ins: ["prompt", "tools"], outs: ["reply", "cost"], hue: 1 },
    { id: "review", title: "Review", x: 258, y: 14, ins: ["reply"], outs: ["ok"], hue: 3 },
    { id: "budget", title: "Budget", x: 258, y: 124, ins: ["cost"], outs: [], hue: 4 },
  ];
}
const WIRES = [["prompt", 0, "model", 0], ["tools", 0, "model", 1], ["model", 0, "review", 0], ["model", 1, "budget", 0]];
const NW = 92, NH = 22, PR = 16;

function nodeEditor(v, t) {
  const col = palette(t), byId = Object.fromEntries(v.nodes.map((n) => [n.id, n]));
  const port = (n, side, i) => [side === "out" ? n.x + NW : n.x, n.y + NH + 9 + i * PR];
  let el = canvas().id("nodes").child(paint(roundRect(fill(), 0, 0, W, H, 0), Background.checkerboard(alpha(t.foreground, 0.03), 10)))
    .on_window_mouse_move((e, cx) => {
      if (v.drag?.kind !== "node") return;
      if (e.pressed_button !== "left") { v.drag = null; return; }
      const [px, py] = v.pt(e), n = byId[v.drag.id];
      n.x = clamp(px - v.drag.ox, 0, W - NW); n.y = clamp(py - v.drag.oy, 0, H - 40);
      cx.notify();
    })
    .on_window_mouse_up("left", () => { v.drag = null; });
  for (const [a, ai, b, bi] of WIRES) {
    const [x1, y1] = port(byId[a], "out", ai), [x2, y2] = port(byId[b], "in", bi), dx = Math.max(30, Math.abs(x2 - x1) / 2);
    const busy = v.drag?.id === a || v.drag?.id === b;
    el = el.child(paint(stroke(busy ? 3 : 2).move_to(x1, y1).cubic_bezier_to(x2, y2, x1 + dx, y1, x2 - dx, y2),
      grad(col[byId[a].hue], col[byId[b].hue], 90)));
  }
  for (const n of v.nodes) {
    const c = col[n.hue], rows = Math.max(n.ins.length, n.outs.length);
    el = el.child(div().absolute().left(n.x).top(n.y).w(NW).h(NH + 6 + rows * PR).rounded(7).overflow_hidden()
      .bg(t.surface ?? t.background).border_1().border_color(v.drag?.id === n.id ? c : t.border).shadow_md()
      .child(div().id(`node-${n.id}`).h(NH).px(8).flex().items_center().gap(6).bg(alpha(c, 0.18)).cursor_grab()
        .on_mouse_down("left", (e, cx) => {
          const z = v.zoom(); v.drag = { kind: "node", id: n.id, ox: (e.local_position?.x ?? 0) / z, oy: (e.local_position?.y ?? 0) / z };
          cx.stop_propagation(); cx.notify();
        })
        .child(div().size(7).rounded_full().bg(c))
        .child(div().text_size(10.5).font_semibold().text_color(t.foreground).child(n.title)))
      .child(div().relative().flex_1()
        .children(n.ins.map((p, i) => div().absolute().left(9).top(3 + i * PR).text_size(9.5).text_color(t.muted).child(p)))
        .children(n.outs.map((p, i) => div().absolute().right(9).top(3 + i * PR).text_size(9.5).text_color(t.muted).child(p)))));
  }
  // Ports go on top of the node boxes.
  const ports = fill(), holes = fill();
  for (const n of v.nodes) for (const [side, list] of [["in", n.ins], ["out", n.outs]]) list.forEach((_, i) => {
    const [x, y] = port(n, side, i); circle(ports, x, y, 4.5); circle(holes, x, y, 2);
  });
  return el.child(paint(ports, t.foreground)).child(paint(holes, t.surface ?? t.background))
    .child(label(W - 6, H - 10, "drag the headers", t.dim, { align: "right", size: 9 }));
}

// ---- cubic-bezier easing editor -------------------------------------------------

function bez(p1, p2, s) { const u = 1 - s; return 3 * u * u * s * p1 + 3 * u * s * s * p2 + s * s * s; }
function easeAt(e, x) { let lo = 0, hi = 1; for (let k = 0; k < 24; k++) { const m = (lo + hi) / 2; if (bez(e[0], e[2], m) < x) lo = m; else hi = m; } return bez(e[1], e[3], (lo + hi) / 2); }

function easing(v, t) {
  // y spans -0.5..1.5 so overshooting handles stay on the canvas.
  const OX = 28, OY = 143, S = 90, e = v.ease;
  const px = (x) => OX + x * S, py = (y) => OY - y * S;
  const h1 = [px(e[0]), py(e[1])], h2 = [px(e[2]), py(e[3])];
  const c2 = t.ansi13 ?? t.ansi5;
  let el = canvas().id("easing")
    .on_mouse_down("left", (ev, cx) => {
      const [x, y] = v.pt(ev), d1 = Math.hypot(x - h1[0], y - h1[1]), d2 = Math.hypot(x - h2[0], y - h2[1]);
      if (Math.min(d1, d2) < 14) { v.drag = { kind: "ease", i: d1 <= d2 ? 0 : 2 }; cx.notify(); }
    })
    .on_window_mouse_move((ev, cx) => {
      if (v.drag?.kind !== "ease") return;
      if (ev.pressed_button !== "left") { v.drag = null; return; }
      const [x, y] = v.pt(ev), i = v.drag.i;
      v.ease[i] = +clamp((x - OX) / S, 0, 1).toFixed(2);
      v.ease[i + 1] = +clamp((OY - y) / S, -0.5, 1.5).toFixed(2);
      cx.notify();
    })
    .on_window_mouse_up("left", (_e, cx) => { if (v.drag?.kind === "ease") { v.drag = null; cx.notify(); } })
    .child(paint(roundRect(fill(), OX, OY - S, S, S, 3), alpha(t.foreground, 0.04)))
    .child(paint(roundRect(stroke(1), OX, OY - S, S, S, 3), alpha(t.foreground, 0.12)))
    .child(polyline([[OX, OY], [OX + S, OY - S]], alpha(t.foreground, 0.12), 1, [3, 4]))
    .child(polyline([[OX, OY], h1], alpha(t.accent, 0.7), 1.2))
    .child(polyline([[OX + S, OY - S], h2], alpha(c2, 0.7), 1.2))
    .child(paint(stroke(2.5).move_to(OX, OY).cubic_bezier_to(OX + S, OY - S, ...h1, ...h2), t.foreground))
    .child(paint(circle(fill(), ...h1, v.drag?.i === 0 ? 7 : 5.5), t.accent))
    .child(paint(circle(fill(), ...h2, v.drag?.i === 2 ? 7 : 5.5), c2))
    .child(label(OX, OY + 14, "time →", t.dim, { size: 9 }))
    .child(label(OX + S - 6, OY - 10, "progress ↑", t.dim, { size: 9, align: "right", w: 70 }));
  // Motion trail: where an element would be at 12 even time steps.
  const TX = 190, TW = 150, n = 12, trail = fill();
  for (let k = 0; k < n; k++) circle(trail, TX + easeAt(e, k / (n - 1)) * TW, 60, 2.5 + k * 0.2);
  const bars = Array.from({ length: n }, (_, k) => easeAt(e, k / (n - 1)));
  const barPath = fill();
  bars.forEach((b, k) => roundRect(barPath, TX + k * (TW / n), 150 - clamp(b, -0.3, 1.4) * 50, TW / n - 3, Math.max(2, clamp(b, -0.3, 1.4) * 50), 2));
  return el
    .child(polyline([[TX, 60], [TX + TW, 60]], alpha(t.foreground, 0.12), 1))
    .child(paint(trail, grad(alpha(t.accent, 0.25), t.accent, 90)))
    .child(label(TX, 40, "trail at even time steps", t.dim, { size: 9, w: 150 }))
    .child(paint(barPath, grad(alpha(c2, 0.9), alpha(c2, 0.3), 180)))
    .child(polyline([[TX, 100], [TX + TW, 100]], alpha(t.foreground, 0.12), 1, [2, 3]))
    .child(div().absolute().left(TX - 6).top(166).px(6).py(3).rounded(5).bg(alpha(t.foreground, 0.06)).font_family("monospace").text_size(9.5).text_color(t.foreground)
      .child(`cubic-bezier(${e.join(", ")})`));
}

// ---- shapes beyond rounded rectangles -------------------------------------------

function shapes(v, t) {
  const panel = mix(t.accent, t.surface ?? t.background, 0.84), active = v.s.tab ?? 1, TY = 12, TB = 42, TW = 98, R = 8;
  const tabs = ["git-panel", "main.js", "AGENTS.md"];
  // A browser-style tab: concave flares at the bottom let it melt into the panel below.
  const tabShape = (x) => fill().move_to(x - R, TB).arc_to(R, R, 0, false, false, x, TB - R).line_to(x, TY + R)
    .arc_to(R, R, 0, false, true, x + R, TY).line_to(x + TW - R, TY).arc_to(R, R, 0, false, true, x + TW, TY + R)
    .line_to(x + TW, TB - R).arc_to(R, R, 0, false, false, x + TW + R, TB).close();
  let el = canvas().id("shapes")
    .child(paint(roundRect(fill(), 6, TB, W - 12, 58, 8), panel))
    .child(paint(tabShape(18 + active * (TW + 6)), panel));
  tabs.forEach((name, i) => {
    el = el.child(div().id(`tab-${i}`).absolute().left(18 + i * (TW + 6)).top(TY).w(TW).h(TB - TY).flex().items_center().justify_center()
      .text_size(10.5).text_color(i === active ? t.foreground : t.muted).cursor_pointer()
      .on_hover((on, cx) => { if (on) v.set("tab", i, cx); }).child(name));
    if (i < 2 && i !== active && i + 1 !== active) el = el.child(polyline([[18 + (i + 1) * (TW + 6) - 3, TY + 8], [18 + (i + 1) * (TW + 6) - 3, TB - 8]], alpha(t.foreground, 0.2), 1));
  });
  el = el.child(label(20, TB + 22, `${tabs[active]} — hover the tabs`, t.muted, { size: 10, w: 200 }));
  // Speech bubble: one outline with the tail folded into the bottom edge.
  const bx = 14, by = 114, bw = 150, bh = 44, r = 10;
  const bubble = fill().move_to(bx + r, by).line_to(bx + bw - r, by).arc_to(r, r, 0, false, true, bx + bw, by + r)
    .line_to(bx + bw, by + bh - r).arc_to(r, r, 0, false, true, bx + bw - r, by + bh)
    .line_to(bx + 46, by + bh).cubic_bezier_to(bx + 14, by + bh + 22, bx + 36, by + bh + 8, bx + 22, by + bh + 18)
    .line_to(bx + 26, by + bh).line_to(bx + r, by + bh).arc_to(r, r, 0, false, true, bx, by + bh - r)
    .line_to(bx, by + r).arc_to(r, r, 0, false, true, bx + r, by).close();
  const blocked = t.blocked ?? t.ansi1;
  el = el.child(paint(bubble, grad(blocked, mix(blocked, t.ansi13 ?? t.accent, 0.5), 120)))
    .child(label(bx + 12, by + 16, "copilot needs you", t.background, { size: 11, weight: "bold", w: 140 }))
    .child(label(bx + 12, by + 31, "approve: git push", alpha(t.background, 0.8), { size: 9.5, w: 140 }));
  // Ticket: concave notches on both sides and a dashed tear line.
  const kx = 190, ky = 112, kw = 156, kh = 70, n = 9, cy = ky + kh / 2, cut = kx + kw * 0.68;
  const ticket = fill().move_to(kx + 6, ky).line_to(kx + kw - 6, ky).arc_to(6, 6, 0, false, true, kx + kw, ky + 6)
    .line_to(kx + kw, cy - n);
  arcTo(ticket, kx + kw, cy, n, 270, 90)
    .line_to(kx + kw, ky + kh - 6).arc_to(6, 6, 0, false, true, kx + kw - 6, ky + kh)
    .line_to(kx + 6, ky + kh).arc_to(6, 6, 0, false, true, kx, ky + kh - 6)
    .line_to(kx, cy + n);
  arcTo(ticket, kx, cy, n, 90, -90)
    .line_to(kx, ky + 6).arc_to(6, 6, 0, false, true, kx + 6, ky).close();
  const ok = t.ansi10 ?? t.done ?? t.accent;
  return el.child(paint(ticket, grad(mix(ok, panel, 0.55), mix(ok, panel, 0.8), 90)))
    .child(polyline([[cut, ky + 8], [cut, ky + kh - 8]], alpha(t.background, 0.7), 1.5, [4, 4]))
    .child(label(kx + 14, ky + 20, "PR #42", t.foreground, { size: 13, weight: "bold" }))
    .child(label(kx + 14, ky + 38, "pr-card popup", t.muted, { size: 9.5, w: 90 }))
    .child(label(kx + 14, ky + 53, "✓ checks · 2 approvals", ok, { size: 9, w: 100 }))
    .child(label(cut + (kx + kw - cut) / 2, cy, "MERGE", t.foreground, { align: "center", size: 10, weight: "bold", w: 50 }));
}

// ---- agent status swimlanes -----------------------------------------------------

const LANES = [
  ["copilot", [[0, 14, "working"], [14, 19, "blocked"], [19, 41, "working"], [41, 52, "done"]]],
  ["claude", [[4, 22, "working"], [22, 30, "idle"], [30, 38, "working"], [38, 52, "blocked"]]],
  ["codex", [[10, 31, "working"], [31, 36, "blocked"], [36, 48, "working"], [48, 52, "done"]]],
  ["tests", [[2, 6, "working"], [6, 26, "idle"], [26, 29, "working"], [29, 44, "idle"], [44, 50, "working"], [50, 52, "done"]]],
];

function swimlanes(v, t) {
  const L = 58, R = 10, TOP = 24, ROW = 38, BH = 18, NOW = 52, END = 60;
  const x = (m) => L + m / END * (W - L - R);
  const colors = { working: t.working ?? t.ansi3, done: t.done ?? t.ansi4, idle: alpha(t.foreground, 0.12), blocked: t.blocked ?? t.ansi1 };
  const paths = { working: fill(), done: fill(), idle: fill(), blocked: fill() };
  LANES.forEach(([, segs], r) => segs.forEach(([a, b, s]) => roundRect(paths[s], x(a) + 1, TOP + r * ROW, x(b) - x(a) - 2, BH, 4)));
  const h = v.s.lane;
  let el = canvas().id("lanes")
    .on_mouse_move((e, cx) => {
      const [px, py] = v.pt(e), r = Math.floor((py - TOP + 10) / ROW), m = (px - L) / (W - L - R) * END;
      const seg = LANES[r]?.[1].findIndex(([a, b]) => m >= a && m < b);
      v.set("lane", seg != null && seg >= 0 ? `${r}:${seg}` : null, cx);
    })
    .on_hover((on, cx) => { if (!on) v.set("lane", null, cx); })
    .children([0, 15, 30, 45, 60].map((m) => polyline([[x(m), TOP - 6], [x(m), H - 22]], alpha(t.foreground, 0.06), 1)))
    .children([0, 15, 30, 45, 60].map((m) => label(x(m), H - 12, `${m}m`, t.dim, { align: "center", size: 9, w: 30 })))
    .child(paint(paths.idle, colors.idle)).child(paint(paths.working, colors.working)).child(paint(paths.done, colors.done))
    // Blocked time is hatched: a pattern fill on the same rounded shapes.
    .child(paint(paths.blocked, Background.pattern_slash(colors.blocked, 2.5, 6)))
    .children(LANES.map(([name], r) => label(L - 8, TOP + r * ROW + BH / 2, name, t.muted, { align: "right", size: 10, w: 54 })))
    .child(paint(stroke(1.5).move_to(x(NOW), TOP - 8).line_to(x(NOW), H - 22), t.foreground))
    .child(polygon([[x(NOW) - 5, TOP - 14], [x(NOW) + 5, TOP - 14], [x(NOW), TOP - 7]], t.foreground))
    .child(label(x(NOW), TOP - 19, "now", t.foreground, { align: "center", size: 9, w: 30 }));
  LANES.forEach(([, segs], r) => segs.forEach(([a, b, s]) => {
    if (s === "blocked") el = el.child(paint(roundRect(stroke(1), x(a) + 1, TOP + r * ROW, x(b) - x(a) - 2, BH, 4), colors.blocked));
  }));
  if (!h) return el;
  const [r, i] = h.split(":").map(Number), [a, b, s] = LANES[r][1][i];
  return el.child(paint(roundRect(stroke(2), x(a), TOP + r * ROW - 1, x(b) - x(a), BH + 2, 5), t.foreground))
    .child(div().absolute().left(clamp(x(a), 4, W - 110)).top(TOP + r * ROW + BH + 3).px(6).py(2).rounded(5).bg(t.popover ?? t.surface)
      .border_1().border_color(t.border).text_size(9.5).text_color(t.foreground).child(`${LANES[r][0]} · ${s} · ${b - a} min`));
}

// ---- waveform scrubber ------------------------------------------------------------

const WAVE = (() => { const r = seeded(3); return Array.from({ length: 84 }, (_, i) => { const env = Math.sin(i / 83 * Math.PI) * 0.7 + 0.3; return clamp(env * (0.35 + 0.65 * Math.abs(Math.sin(i * 0.37) * Math.cos(i * 0.11))) + r() * 0.15, 0.05, 1); }); })();

function waveform(v, t) {
  const L = 14, R = 14, MID = 86, AMP = 58, n = WAVE.length, step = (W - L - R) / n, play = v.s.play ?? 0.38, hov = v.s.scrub;
  const played = fill(), rest = fill(), refl = fill();
  WAVE.forEach((a, i) => {
    const x = L + i * step, hh = a * AMP, done = (i + 0.5) / n < play;
    roundRect(done ? played : rest, x, MID - hh, step - 1.4, hh, 1.2);
    roundRect(refl, x, MID + 2, step - 1.4, hh * 0.45, 1.2);
  });
  const fmt = (k) => { const s = Math.round(k * 225); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
  let el = canvas().id("wave").cursor_pointer()
    .on_mouse_move((e, cx) => v.set("scrub", clamp((v.pt(e)[0] - L) / (W - L - R), 0, 1), cx))
    .on_hover((on, cx) => { if (!on) v.set("scrub", null, cx); })
    .on_mouse_down("left", (e, cx) => v.set("play", clamp((v.pt(e)[0] - L) / (W - L - R), 0, 1), cx))
    .child(paint(rest, alpha(t.foreground, 0.22)))
    .child(paint(played, grad(t.accent, t.ansi13 ?? t.accent, 90)))
    .child(paint(refl, alpha(t.foreground, 0.07)))
    .child(paint(stroke(2).move_to(L + play * (W - L - R), MID - AMP - 6).line_to(L + play * (W - L - R), MID + 30), t.foreground))
    .child(paint(circle(fill(), L + play * (W - L - R), MID - AMP - 6, 4), t.foreground))
    .child(label(L, 172, fmt(play), t.foreground, { size: 10, mono: true }))
    .child(label(W - R, 172, fmt(1), t.dim, { size: 10, mono: true, align: "right", w: 40 }))
    .child(label(W / 2, 172, "click to seek", t.dim, { size: 9, align: "center" }));
  if (hov == null) return el;
  const hx = L + hov * (W - L - R);
  return el.child(polyline([[hx, MID - AMP - 2], [hx, MID + 30]], alpha(t.foreground, 0.5), 1, [3, 3]))
    .child(div().absolute().left(clamp(hx - 18, 0, W - 36)).top(MID - AMP - 26).w(36).h(16).rounded(4).bg(t.foreground)
      .flex().items_center().justify_center().text_size(9.5).font_family("monospace").text_color(t.background).child(fmt(hov)));
}

// ---- rotary knobs ------------------------------------------------------------------

const KNOBS = [["Temperature", (k) => (k * 2).toFixed(2)], ["Top-p", (k) => k.toFixed(2)], ["Max tokens", (k) => `${Math.round(k * 8)}k`]];

function knobs(v, t) {
  const CY = 88, R = 38, A0 = 135, SWEEP = 270, col = [t.ansi9 ?? t.ansi1, t.accent, t.ansi10 ?? t.ansi2];
  const cxs = [62, 180, 298];
  let el = canvas().id("knobs").cursor_pointer()
    .on_mouse_down("left", (e, cx) => {
      const [px, py] = v.pt(e), i = cxs.findIndex((c) => Math.abs(px - c) < 55);
      if (i >= 0) { v.drag = { kind: "knob", i, y0: py, v0: v.knobs[i] }; cx.notify(); }
    })
    .on_window_mouse_move((e, cx) => {
      if (v.drag?.kind !== "knob") return;
      if (e.pressed_button !== "left") { v.drag = null; return; }
      v.knobs[v.drag.i] = clamp(v.drag.v0 + (v.drag.y0 - v.pt(e)[1]) / 140, 0, 1);
      cx.notify();
    })
    .on_window_mouse_up("left", (_e, cx) => { if (v.drag?.kind === "knob") { v.drag = null; cx.notify(); } });
  KNOBS.forEach(([name, fmt], i) => {
    const cx0 = cxs[i], k = v.knobs[i], end = A0 + SWEEP * k, ticks = stroke(1.5), hot = v.drag?.i === i && v.drag.kind === "knob";
    for (let j = 0; j <= 10; j++) { const a = A0 + SWEEP * j / 10; ticks.move_to(...polar(cx0, CY, R + 10, a)).line_to(...polar(cx0, CY, R + (j % 5 ? 13 : 15), a)); }
    el = el.child(paint(ticks, alpha(t.foreground, 0.3)))
      .child(paint(capsuleArc(fill(), cx0, CY, R, 6, A0, A0 + SWEEP), alpha(t.foreground, 0.1)))
      .child(paint(capsuleArc(fill(), cx0, CY, R, 6, A0, end), grad(mix(col[i], t.background, 0.3), col[i], 90)))
      .child(paint(circle(fill(), cx0, CY, R - 10), grad(mix(t.surface ?? t.background, "#ffffff", 0.08), t.surface ?? t.background, 180)))
      .child(paint(circle(stroke(1), cx0, CY, R - 10), hot ? col[i] : alpha(t.foreground, 0.15)))
      .child(paint(stroke(3).move_to(...polar(cx0, CY, 10, end)).line_to(...polar(cx0, CY, R - 15, end)), col[i]))
      .child(paint(circle(fill(), ...polar(cx0, CY, R, end), 5), t.foreground))
      .child(label(cx0, CY + 50, fmt(k), t.foreground, { align: "center", size: 14, weight: "bold", w: 100 }))
      .child(label(cx0, CY + 67, name, t.muted, { align: "center", size: 10, w: 100 }));
  });
  return el.child(label(W / 2, H - 6, "drag up / down", t.dim, { align: "center", size: 9 }));
}

export const INTERFACE = [
  { id: "commits", title: "Commit graph", sub: "lanes and merge curves, like git-panel could draw", tags: ["cubic", "lanes"], draw: commitGraph },
  { id: "nodes", title: "Node editor", sub: "draggable nodes, Bézier wires with gradient", tags: ["drag", "checkerboard"], draw: nodeEditor },
  { id: "easing", title: "Easing curve editor", sub: "drag the two handles; trail and bars follow", tags: ["drag", "bezier math"], draw: easing },
  { id: "shapes", title: "Custom shapes", sub: "flared tabs, a bubble with a tail, a notched ticket", tags: ["arc_to", "concave"], draw: shapes },
  { id: "lanes", title: "Agent timeline", sub: "status swimlanes; blocked time is hatched", tags: ["pattern", "hover"], draw: swimlanes },
  { id: "wave", title: "Waveform scrubber", sub: "84 bars in three paths, click to seek", tags: ["batched", "click"], draw: waveform },
  { id: "knobs", title: "Rotary knobs", sub: "270° dials with ticks; drag to turn", tags: ["arcs", "drag"], draw: knobs },
];
