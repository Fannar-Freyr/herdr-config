// Anatomy: the drawing API one piece at a time, each with the code that draws it.
import { div, Background, PathBuilder } from "gpui-kit";
import {
  W, H, alpha, mix, grad, paint, paintPath, canvas, fill, stroke, polyline, polygon,
  polar, circle, roundRect, label, clamp,
} from "./draw.js";

const dot = (x, y, c, r = 3.5) => paint(circle(fill(), x, y, r), c);
const guide = (t, pts) => polyline(pts, alpha(t.foreground, 0.3), 1, [3, 3]);

function lines(v, t) {
  return canvas().id("a-lines")
    .child(paint(stroke(3).move_to(30, 150).line_to(110, 50).line_to(190, 150).line_to(270, 50).line_to(330, 120), t.accent))
    .children([[30, 150], [110, 50], [190, 150], [270, 50], [330, 120]].map(([x, y], i) => dot(x, y, i ? t.foreground : t.blocked ?? t.ansi1)))
    .child(label(30, 166, "move_to", t.blocked ?? t.ansi1, { size: 9.5, mono: true }))
    .child(label(110, 36, "line_to", t.muted, { size: 9.5, mono: true, align: "center" }));
}

function curves(v, t) {
  const c2 = t.ansi13 ?? t.ansi5;
  return canvas().id("a-curves")
    .child(guide(t, [[20, 150], [90, 30], [160, 150]]))
    .child(paint(stroke(3).move_to(20, 150).curve_to(160, 150, 90, 30), t.accent))
    .child(dot(90, 30, t.accent)).child(label(90, 18, "ctrl", t.accent, { size: 9.5, mono: true, align: "center" }))
    .child(label(90, 172, "curve_to(to, ctrl)", t.muted, { size: 9.5, mono: true, align: "center", w: 160 }))
    .child(guide(t, [[200, 150], [210, 30]])).child(guide(t, [[340, 150], [330, 30]]))
    .child(paint(stroke(3).move_to(200, 150).cubic_bezier_to(340, 150, 210, 30, 330, 30), c2))
    .child(dot(210, 30, c2)).child(dot(330, 30, c2))
    .child(label(270, 172, "cubic_bezier_to(x, y, c1…, c2…)", t.muted, { size: 9.5, mono: true, align: "center", w: 180 }));
}

function arcs(v, t) {
  // Same endpoints, four large/sweep flag combinations.
  const col = [t.accent, t.ansi13 ?? t.ansi5, t.ansi11 ?? t.ansi3, t.ansi10 ?? t.ansi2], A = [150, 80], B = [210, 120], R = 50;
  let el = canvas().id("a-arcs");
  [[false, false], [false, true], [true, false], [true, true]].forEach(([large, sweep], i) => {
    el = el.child(paint(stroke(2.5).move_to(...A).arc_to(R, R, 0, large, sweep, ...B), col[i]))
      .child(label(8, 22 + i * 16, `large=${large ? 1 : 0} sweep=${sweep ? 1 : 0}`, col[i], { size: 9.5, mono: true, w: 140 }));
  });
  return el.child(dot(...A, t.foreground)).child(dot(...B, t.foreground))
    .child(label(8, H - 12, "arc_to(rx, ry, rot, large, sweep, x, y)", t.dim, { size: 9.5, mono: true, w: 260 }));
}

function dashes(v, t) {
  const rows = [[[8, 4]], [[2, 4]], [[14, 4, 2, 4]], [[1, 6]]];
  let el = canvas().id("a-dash");
  rows.forEach(([d], i) => {
    el = el.child(paint(stroke(i === 3 ? 4 : 2.5).dash_array(d).move_to(20, 30 + i * 30).line_to(220, 30 + i * 30), t.accent))
      .child(label(232, 30 + i * 30, `dash_array([${d.join(", ")}])`, t.muted, { size: 9.5, mono: true, w: 130 }));
  });
  return el.child(paint(roundRect(stroke(2).dash_array([6, 5]), 20, 146, 320, 40, 10), alpha(t.foreground, 0.5)))
    .child(label(W / 2, 166, "drop files here", t.muted, { size: 11, align: "center", w: 200 }));
}

function fills(v, t) {
  // A self-intersecting star: whether its middle fills shows the fill rule.
  const star = (cx, cy) => Array.from({ length: 5 }, (_, i) => polar(cx, cy, 70, -90 + i * 144));
  return canvas().id("a-fill")
    .child(polygon(star(90, 105), alpha(t.accent, 0.85)))
    .child(paint(stroke(2).add_polygon(star(270, 105), true), t.accent))
    .child(label(90, 188, "fill().add_polygon(pts, true)", t.muted, { size: 9.5, mono: true, align: "center", w: 170 }))
    .child(label(270, 188, "stroke(2).add_polygon(…)", t.muted, { size: 9.5, mono: true, align: "center", w: 170 }));
}

function backgrounds(v, t) {
  const c1 = t.accent, c2 = t.ansi9 ?? t.ansi1, sw = (x, y, bg, name) => [
    paint(roundRect(fill(), x, y, 100, 52, 8), bg),
    label(x + 50, y + 64, name, t.muted, { size: 9, mono: true, align: "center", w: 110 }),
  ];
  return canvas().id("a-bg").children([
    ...sw(14, 8, c1, "solid"),
    ...sw(130, 8, grad(c1, c2, 90, "srgb"), "gradient srgb"),
    ...sw(246, 8, grad(c1, c2, 90, "oklab"), "gradient oklab"),
    ...sw(14, 104, Background.pattern_slash(c1, 2, 6), "pattern_slash"),
    ...sw(130, 104, Background.checkerboard(alpha(t.foreground, 0.25), 8), "checkerboard"),
    ...sw(246, 104, grad(c1, c2, 180).opacity(0.4), ".opacity(0.4)"),
  ]);
}

function percents(v, t) {
  // Percent coordinates resolve against the painted bounds; the path stretches with its box.
  const wave = fill().move_to("0%", "100%").line_to("0%", "60%")
    .cubic_bezier_to("50%", "55%", "20%", "20%", "30%", "90%")
    .cubic_bezier_to("100%", "40%", "70%", "20%", "85%", "70%").line_to("100%", "100%").close();
  const k = (Math.sin(v.time * 1.4) * 0.5 + 0.5);
  return canvas().id("a-pct")
    .child(div().absolute().left(20).top(20).h(120).w(120 + k * 200).rounded(8).overflow_hidden().bg(alpha(t.foreground, 0.05))
      .child(paint(wave, grad(t.accent, t.ansi13 ?? t.accent, 90))))
    .child(label(20, 162, `box width ${Math.round(120 + k * 200)}px — same path`, t.muted, { size: 10, w: 260 }))
    .child(label(20, 180, 'move_to("0%", "100%") …', t.dim, { size: 9.5, mono: true, w: 260 }));
}

function clipping(v, t) {
  // There is no clip API: an overflow_hidden div is the clip mask, and its radius clips too.
  const big = stroke(14);
  for (let i = -10; i < 30; i++) big.move_to(i * 20, 0).line_to(i * 20 - 200, 200);
  return canvas().id("a-clip")
    .child(paint(stroke(1).add_polygon([[20, 20], [160, 20], [160, 160], [20, 160]], true), alpha(t.foreground, 0.2)))
    .child(div().absolute().left(20).top(20).size(140).child(paint(stroke(14).move_to(-40, 0).line_to(200, 160), alpha(t.accent, 0.4))))
    .child(div().absolute().left(200).top(20).size(140).rounded_full().overflow_hidden()
      .child(paint(big, grad(t.accent, t.ansi13 ?? t.accent, 135))))
    .child(label(90, 176, "no clip: spills", t.muted, { size: 9.5, align: "center" }))
    .child(label(270, 176, "overflow_hidden + rounded", t.muted, { size: 9.5, align: "center", w: 160 }));
}

// Built once at module load: a Path is immutable and paints every render without rebuilding.
const SPIRAL = (() => {
  const b = fill();
  // Dots under ~2 px radius flatten into visible polygons, so keep them at 2.2 px or more.
  for (let i = 0; i < 200; i++) { const a = i * 137.5, r = Math.sqrt(i) * 6; circle(b, ...polar(90, 100, r, a), 2.2 + i / 110); }
  return b.build();
})();
function cached(v, t) {
  return canvas().id("a-cache")
    .child(paintPath(SPIRAL, grad(t.accent, t.ansi11 ?? t.accent, 135)))
    .child(label(200, 50, "200 dots, one path", t.foreground, { size: 11, weight: "semibold", w: 150 }))
    .child(label(200, 70, "built once at module load,", t.muted, { size: 10, w: 150 }))
    .child(label(200, 85, "painted every render", t.muted, { size: 10, w: 150 }))
    .child(label(200, 115, "one path = one draw call;", t.muted, { size: 10, w: 150 }))
    .child(label(200, 130, "batch shapes per color", t.muted, { size: 10, w: 150 }));
}

export const ANATOMY = [
  { id: "a-lines", title: "move_to · line_to", sub: "the pen: lift, then draw straight segments", tags: ["basics"], draw: lines,
    code: "stroke(3).move_to(30,150).line_to(110,50)…\nwindow.paint_path(b.build(), color)" },
  { id: "a-curves", title: "Curves", sub: "quadratic has one control point, cubic has two", tags: ["bezier"], draw: curves,
    code: "b.curve_to(x, y, ctrl_x, ctrl_y)\nb.cubic_bezier_to(x, y, c1x, c1y, c2x, c2y)" },
  { id: "a-arcs", title: "arc_to flags", sub: "same ends and radius; the flags choose which arc", tags: ["arc"], draw: arcs,
    code: "b.arc_to(50, 50, 0, large, sweep, x, y)" },
  { id: "a-dash", title: "Dashes", sub: "dash_array on a stroke builder, any shape", tags: ["stroke"], draw: dashes,
    code: "PathBuilder.stroke(2).dash_array([8, 4])" },
  { id: "a-fill", title: "Fill vs stroke", sub: "the same polygon, filled or outlined", tags: ["polygon"], draw: fills,
    code: "PathBuilder.fill().add_polygon(pts, true)" },
  { id: "a-bg", title: "Backgrounds", sub: "anything a div can be painted with, a path can too", tags: ["Background"], draw: backgrounds,
    code: "Background.linear_gradient(90, stop(a,0), stop(b,1))\n  .color_space(\"oklab\")" },
  { id: "a-pct", title: "Percent coordinates", sub: "\"N%\" of the painted box, so shapes resize", tags: ["responsive"], draw: percents,
    code: "fill().move_to(\"0%\", \"100%\").line_to(\"0%\", \"60%\")" },
  { id: "a-clip", title: "Clipping", sub: "no clip API: wrap the paint in overflow_hidden", tags: ["mask"], draw: clipping,
    code: "div().rounded_full().overflow_hidden()\n  .child(window.paint_path(…))" },
  { id: "a-cache", title: "Cache and batch", sub: "a built Path is immutable: build once, paint often", tags: ["perf"], draw: cached,
    code: "const P = builder.build(); // once\nwindow.paint_path(P, bg)  // each render" },
];
