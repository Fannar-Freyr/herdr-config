import { View, div, PathBuilder, Background } from "gpui-kit";
import { Button, Tab, Tabs } from "gpui-base";
import { checking, settings, theme } from "herdr";

const W = 400, H = 190;
const MOD = "gpui-vectors";
const PAGES = ["Practical", "Art & motion", "Path anatomy"];

function rgb(color) {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(color ?? "");
  if (!match) return [128, 128, 128];
  const raw = match[1].length === 3 ? [...match[1]].map((x) => x + x).join("") : match[1];
  return [0, 2, 4].map((i) => parseInt(raw.slice(i, i + 2), 16));
}

function alpha(color, opacity) {
  return "#" + rgb(color).map((n) => n.toString(16).padStart(2, "0")).join("")
    + Math.round(opacity * 255).toString(16).padStart(2, "0");
}

function mix(a, b, amount) {
  const left = rgb(a), right = rgb(b);
  return "#" + left.map((n, i) => Math.round(n + (right[i] - n) * amount)
    .toString(16).padStart(2, "0")).join("");
}

function paint(builder, color) {
  return window.paint_path(builder.build(), color).absolute().inset_0().size_full();
}

function polygon(points, color, closed = true) {
  return paint(PathBuilder.fill().add_polygon(points, closed), color);
}

function line(points, color, width = 1.5, dashed = []) {
  const p = PathBuilder.stroke(width).dash_array(dashed);
  p.move_to(...points[0]);
  for (const point of points.slice(1)) p.line_to(...point);
  return paint(p, color);
}

function smooth(points, builder = PathBuilder.fill()) {
  builder.move_to(...points[0]);
  for (let i = 0; i < points.length - 1; i++) {
    const before = points[i - 1] ?? points[i];
    const start = points[i];
    const end = points[i + 1];
    const after = points[i + 2] ?? end;
    builder.cubic_bezier_to(
      ...end,
      start[0] + (end[0] - before[0]) / 6,
      start[1] + (end[1] - before[1]) / 6,
      end[0] - (after[0] - start[0]) / 6,
      end[1] - (after[1] - start[1]) / 6,
    );
  }
  return builder;
}

function arc(builder, x, y, radius, from, to) {
  const point = (angle) => [
    x + radius * Math.cos(angle * Math.PI / 180),
    y + radius * Math.sin(angle * Math.PI / 180),
  ];
  builder.move_to(...point(from));
  for (let angle = from; angle < to - 0.001;) {
    angle = Math.min(to, angle + 179);
    builder.arc_to(radius, radius, 0, false, true, ...point(angle));
  }
  return builder;
}

function gradient(from, to, angle = 90) {
  return Background.linear_gradient(
    angle,
    Background.stop(from, 0),
    Background.stop(to, 1),
  ).color_space("oklab");
}

const DATA = [18, 26, 21, 34, 40, 37, 48, 46, 59, 68, 62, 78, 74, 88, 82, 94];

export default class GpuiVectors extends View {
  init(p) {
    this.page = Number.isInteger(p?.page) ? Math.max(0, Math.min(PAGES.length - 1, p.page)) : 0;
    this.hoverPoint = null;
    this.mode = 0;
  }

  render() {
    const t = theme();
    return div().id(MOD).size_full().bg(t.background).text_color(t.foreground).overflow_y_scrollbar()
      .child(div().max_w(1220).mx_auto().p(24).flex().flex_col().gap(20)
        .child(this.hero(t))
        .child(Tabs.new("vector-tabs").flex().gap(3).p(3).rounded(10).bg(alpha(t.foreground, 0.06))
          .children(PAGES.map((name, index) =>
            Tab.new(`vector-tab-${index}`).h(32).px(16).rounded(7).flex().items_center().justify_center()
              .text_sm().font_medium().cursor_pointer().selected(this.page === index)
              .bg(this.page === index ? t.surface : "#00000000")
              .text_color(this.page === index ? t.foreground : t.muted)
              .on_click((_event, cx) => { this.page = index; cx.notify(); })
              .child(name))))
        .child(checking()
          ? div().flex().flex_col().gap(16).children([this.practical(t), this.art(t), this.anatomy(t)])
          : this.page === 0 ? this.practical(t) : this.page === 1 ? this.art(t) : this.anatomy(t)));
  }

  hero(t) {
    return div().relative().overflow_hidden().rounded(16).h(150).bg(t.surface ?? t.background)
      .border(1).border_color(t.border).shadow_lg()
      .child(paint(PathBuilder.fill()
        .move_to(0, "100%").cubic_bezier_to(130, 20, 18, 155, 80, 10)
        .cubic_bezier_to(270, 155, 175, -10, 220, 170)
        .cubic_bezier_to(W, 20, 320, 170, 370, 40)
        .line_to(W, H).line_to(0, H).close(),
      gradient(alpha(t.accent, 0.32), alpha(t.ansi13 ?? t.accent, 0.02), 25)))
      .child(paint(PathBuilder.stroke(2)
        .move_to("58%", -10).curve_to("94%", 140, "86%", 12).curve_to("108%", 170, "104%", 210),
      alpha(t.ansi11 ?? t.accent, 0.55)))
      .child(div().absolute().inset_0().p(22).flex().items_center().justify_between().gap(20)
        .child(div().flex().flex_col().gap(6)
          .child(div().text_xs().font_bold().text_color(t.accent).child("PATHBUILDER / PAINT_PATH / GRADIENTS"))
          .child(div().text_3xl().font_bold().child("Vector graphics in GPUI"))
          .child(div().max_w(700).text_sm().text_color(t.muted)
            .child("Practical diagrams and expressive generative art, all drawn as native geometry. No SVGs, canvases or web views.")))
        .child(div().flex().items_center().gap(8).text_xs().font_family("monospace").text_color(t.dim)
          .child(div().px(8).py(4).rounded(6).border(1).border_color(t.border).bg(t.background).child("fill"))
          .child(div().px(8).py(4).rounded(6).border(1).border_color(t.border).bg(t.background).child("stroke"))
          .child(div().px(8).py(4).rounded(6).border(1).border_color(t.border).bg(t.background).child("gradient"))));
  }

  practical(t) {
    return div().flex().flex_col().gap(16)
      .child(this.grid([
        this.card(t, "line-chart", "Area and line chart", "smooth cubic curves, range fill and a crosshair", this.lineChart(t)),
        this.card(t, "bar-chart", "Grouped bar chart", "layered fills, axes and label rows", this.barChart(t)),
        this.card(t, "donut-chart", "Segmented donut", "arc paths with gaps and a center label", this.donut(t)),
        this.card(t, "gauge", "Threshold gauge", "stroke geometry, ticks and warning bands", this.gauge(t)),
      ]))
      .child(this.grid([
        this.card(t, "timeline", "Product timeline", "milestones and status paths", this.timeline(t)),
        this.card(t, "network", "Dependency graph", "nodes, edges, dashed links and direction", this.network(t)),
        this.card(t, "gantt", "Gantt overview", "duration bars and dependency arrows", this.gantt(t)),
        this.card(t, "flow", "Architecture flow", "practical service diagram", this.flow(t)),
      ]))
      .child(this.grid([
        this.card(t, "funnel", "Conversion funnel", "compound trapezoids and labels", this.funnel(t)),
        this.card(t, "heatmap", "Matrix heatmap", "many vector rectangles with semantic color", this.heatmap(t)),
      ]));
  }

  art(t) {
    return div().flex().flex_col().gap(16)
      .child(this.grid([
        this.card(t, "aurora", "Aurora ribbons", "layered Bezier waves with transparent fills", this.aurora(t)),
        this.card(t, "orbit", "Orbital system", "native loop motion over vector rings", this.orbits(t)),
        this.card(t, "bloom", "Generative bloom", "rotated petals and a radial color walk", this.bloom(t)),
        this.card(t, "topography", "Topographic field", "nested contour-like paths", this.topography(t)),
      ]))
      .child(this.grid([
        this.card(t, "constellation", "Constellation", "connected stars with staged shimmer", this.constellation(t)),
        this.card(t, "ribbons", "Chromatic ribbons", "interleaved curves and gradient strokes", this.ribbons(t)),
        this.card(t, "terrain", "Wire terrain", "projected geometry with depth tinting", this.terrain(t)),
        this.card(t, "signal", "Signal garden", "oscillating paths and seeded growth", this.signal(t)),
      ]));
  }

  anatomy(t) {
    const examples = [
      ["Move + line", PathBuilder.stroke(3).move_to(24, 150).line_to(95, 35).line_to(175, 150).line_to(250, 70).line_to(330, 120)],
      ["Quadratic curve", PathBuilder.stroke(3).move_to(20, 140).curve_to(370, 140, 195, 0)],
      ["Cubic Bezier", smooth([[20, 140], [75, 55], [140, 155], [215, 35], [290, 125], [370, 48]], PathBuilder.stroke(3))],
      ["Arc", arc(PathBuilder.stroke(3), 180, 105, 70, 205, 515)],
      ["Closed polygon", PathBuilder.fill().add_polygon([[40, 145], [95, 35], [170, 62], [225, 22], [330, 145]], true)],
      ["Dashed stroke", PathBuilder.stroke(3).dash_array([10, 7]).move_to(20, 95).line_to(365, 95)],
    ];
    return div().flex().flex_col().gap(16)
      .child(this.card(t, "construction", "A path is a description, not an image", "PathBuilder produces immutable geometry; paint_path applies the visual fill or stroke.",
        div().flex().flex_col().gap(10)
          .child(div().h(72).rounded(10).p(14).bg(t.background).border(1).border_color(t.border)
            .font_family("monospace").text_sm().text_color(t.muted)
            .child("PathBuilder.stroke(3).move_to(x, y).cubic_bezier_to(...).build()"))
          .child(div().text_sm().text_color(t.muted)
            .child("Coordinates may be fixed logical pixels or percentage strings. The resulting path can be painted with a solid color, linear gradient or pattern."))))
      .child(this.grid(examples.map(([name, builder], i) =>
        this.card(t, `anatomy-${i}`, name, i < 3 ? "open path geometry" : i === 3 ? "arc segments, swept as geometry" : "closed or patterned paths",
          div().relative().h(180).w(400).max_w_full().overflow_hidden()
            .children(Array.from({ length: 9 }, (_, n) => line([[0, 20 + n * 20], [400, 20 + n * 20]], alpha(t.foreground, 0.04), 1)))
            .child(paint(builder, i === 4 ? gradient(t.accent, t.ansi13 ?? t.accent) : t.accent))
            .child(this.pathDots(t, i))))));
  }

  lineChart(t) {
    const x = (i) => 24 + i * 23;
    const y = (v) => 165 - v * 1.35;
    const points = DATA.map((v, i) => [x(i), y(v)]);
    const area = smooth(points, PathBuilder.fill());
    area.line_to(points.at(-1)[0], 170).line_to(points[0][0], 170).close();
    const canvas = div().relative().h(H).w(W).overflow_hidden()
      .children([40, 80, 120, 160].map((yy) => line([[18, yy], [382, yy]], alpha(t.foreground, 0.08), 1, [4, 5])))
      .child(paint(area, gradient(alpha(t.accent, 0.42), alpha(t.accent, 0.01), 180)))
      .child(paint(smooth(points, PathBuilder.stroke(2.5)), t.accent))
      .children(points.map(([px, py], i) => div().absolute().left(px - 3).top(py - 3).w(6).h(6).rounded_full()
        .bg(this.hoverPoint === i ? t.accent : t.surface).border(1.5).border_color(t.accent)
        .on_hover((hovered, cx) => { this.hoverPoint = hovered ? i : null; cx.notify(); })
        .tooltip(`${i + 1} days: ${DATA[i]}k`)))
      .on_mouse_move((event, cx) => {
        const next = Math.max(0, Math.min(DATA.length - 1,
          Math.round((event.local_position.x / (Number(settings().zoom) || 1) - 24) / 23)));
        if (next !== this.hoverPoint) { this.hoverPoint = next; cx.notify(); }
      });
    if (this.hoverPoint != null) {
      const px = points[this.hoverPoint][0], py = points[this.hoverPoint][1];
      canvas.child(line([[px, 8], [px, 170]], alpha(t.foreground, 0.25), 1, [3, 4]))
        .child(div().absolute().left(Math.min(px + 8, 315)).top(Math.max(5, py - 28)).px(7).py(3).rounded(5)
          .bg(t.popover ?? t.raised).border(1).border_color(t.border).shadow_sm().text_xs().child(`${DATA[this.hoverPoint]}k`));
    }
    return canvas;
  }

  barChart(t) {
    const values = [[42, 30], [60, 42], [48, 55], [72, 64], [57, 39], [88, 71], [76, 67]];
    const canvas = div().relative().h(H).w(W)
      .children([40, 80, 120, 160].map((yy) => line([[24, yy], [386, yy]], alpha(t.foreground, 0.07))));
    values.forEach(([a, b], i) => {
      const x = 38 + i * 49, h1 = a * 1.25, h2 = b * 1.25;
      canvas.child(div().absolute().left(x).bottom(22).w(15).h(h1).rounded_t(4).bg(t.accent)
        .tooltip(`This week: ${a}`))
        .child(div().absolute().left(x + 17).bottom(22).w(15).h(h2).rounded_t(4).bg(alpha(t.ansi13 ?? t.accent, 0.58))
          .tooltip(`Last week: ${b}`));
    });
    return canvas.children(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day, i) =>
      div().absolute().left(39 + i * 49).bottom(4).w(34).text_center().text_xs().text_color(t.dim).child(day)));
  }

  donut(t) {
    const colors = [t.accent, t.ansi13 ?? t.accent, t.ansi2, t.ansi11 ?? t.accent];
    const values = [42, 28, 18, 12];
    const canvas = div().relative().h(H).w(W);
    let angle = -90;
    values.forEach((value, i) => {
      const end = angle + value * 3.6;
      canvas.child(paint(arc(PathBuilder.stroke(24), 135, 95, 58, angle + 2, end - 2), colors[i]));
      angle = end;
    });
    canvas.child(div().absolute().left(95).top(64).w(80).flex().flex_col().items_center()
      .child(div().text_2xl().font_bold().child("12.4k"))
      .child(div().text_xs().text_color(t.dim).child("total")))
      .child(div().absolute().left(235).top(46).flex().flex_col().gap(10)
        .children(["Application", "Terminal", "Editor", "Other"].map((label, i) =>
          div().flex().items_center().gap(7).text_sm()
            .child(div().w(8).h(8).rounded_full().bg(colors[i]))
            .child(div().w(75).text_color(t.muted).child(label))
            .child(div().font_semibold().child(`${values[i]}%`)))));
    return canvas;
  }

  gauge(t) {
    const canvas = div().relative().h(H).w(W)
      .child(paint(arc(PathBuilder.stroke(15), 200, 105, 72, 145, 395), alpha(t.foreground, 0.08)))
      .child(paint(arc(PathBuilder.stroke(15), 200, 105, 72, 145, 330), gradient(t.ansi2, t.ansi11 ?? t.accent, 90)))
      .child(paint(arc(PathBuilder.stroke(15), 200, 105, 72, 330, 395), alpha(t.blocked, 0.55)));
    for (let i = 0; i <= 10; i++) {
      const angle = (145 + i * 25) * Math.PI / 180;
      canvas.child(line([[200 + Math.cos(angle) * 88, 105 + Math.sin(angle) * 88],
        [200 + Math.cos(angle) * (i % 5 ? 93 : 98), 105 + Math.sin(angle) * (i % 5 ? 93 : 98)]],
      alpha(t.foreground, 0.35)));
    }
    return canvas.child(paint(PathBuilder.fill().add_polygon([[200, 108], [218, 105], [200, 48]], true), t.foreground))
      .child(div().absolute().left(150).top(118).w(100).flex().flex_col().items_center()
        .child(div().text_2xl().font_bold().child("74%"))
        .child(div().text_xs().text_color(t.dim).child("healthy range")));
  }

  timeline(t) {
    const steps = [
      [38, "Idea", t.accent], [122, "Build", t.accent], [206, "Beta", t.ansi11 ?? t.accent],
      [290, "Launch", t.ansi2], [368, "Scale", t.dim],
    ];
    const canvas = div().relative().h(H).w(W)
      .child(line([[38, 83], [368, 83]], alpha(t.foreground, 0.14), 5))
      .child(line([[38, 83], [290, 83]], gradient(t.accent, t.ansi2, 90), 5));
    steps.forEach(([x, label, color], i) => canvas
      .child(div().absolute().left(x - 8).top(75).w(16).h(16).rounded_full().bg(t.surface).border(3).border_color(color))
      .child(div().absolute().left(x - 35).top(i % 2 ? 104 : 47).w(70).text_center().flex().flex_col()
        .child(div().text_sm().font_semibold().child(label))
        .child(div().text_xs().text_color(t.dim).child(["Q1", "Q2", "Q3", "Q4", "Next"][i]))));
    return canvas;
  }

  network(t) {
    const nodes = [[70, 95], [165, 45], [165, 145], [270, 64], [270, 128], [345, 95]];
    const edges = [[0, 1], [0, 2], [1, 3], [2, 4], [1, 4], [3, 5], [4, 5]];
    const canvas = div().relative().h(H).w(W);
    edges.forEach(([a, b], i) => canvas.child(line([nodes[a], nodes[b]], i > 4 ? alpha(t.foreground, 0.22) : alpha(t.accent, 0.42), 1.5, i === 4 ? [5, 4] : [])));
    nodes.forEach(([x, y], i) => canvas
      .child(div().absolute().left(x - 18).top(y - 18).w(36).h(36).rounded(10).bg(i === 0 ? t.accent : t.surface)
        .border(1.5).border_color(i === 0 ? t.accent : t.input).shadow_md().flex().items_center().justify_center()
        .text_xs().font_bold().text_color(i === 0 ? t.accent_foreground : t.foreground).child(String(i + 1))));
    return canvas;
  }

  gantt(t) {
    const rows = [["Research", 28, 95, 0], ["Prototype", 82, 125, 1], ["API", 112, 108, 2], ["Review", 220, 75, 3], ["Ship", 292, 72, 4]];
    const canvas = div().relative().h(H).w(W);
    for (let x = 110; x <= 370; x += 52) canvas.child(line([[x, 16], [x, 172]], alpha(t.foreground, 0.06)));
    rows.forEach(([name, x, length, i]) => {
      const y = 28 + i * 29;
      canvas.child(div().absolute().left(8).top(y).w(82).h(18).text_xs().text_color(t.muted).child(name))
        .child(div().absolute().left(x).top(y).w(length).h(18).rounded(4)
          .bg(mix(t.accent, t.ansi13 ?? t.accent, i / 5)).shadow_sm()
          .tooltip(`${name}: ${Math.round(length / 15)} days`));
    });
    return canvas.child(paint(PathBuilder.stroke(1.5)
      .move_to(177, 57).line_to(177, 70).line_to(112, 70).line_to(112, 82), alpha(t.foreground, 0.4)))
      .child(paint(PathBuilder.stroke(1.5)
        .move_to(220, 106).line_to(238, 106).line_to(238, 142).line_to(292, 142), alpha(t.foreground, 0.4)));
  }

  flow(t) {
    const nodes = [
      [18, 75, 78, "Client"], [125, 24, 82, "Gateway"], [125, 128, 82, "Auth"],
      [245, 24, 84, "Agents"], [245, 128, 84, "Store"], [360, 75, 30, "UI"],
    ];
    const links = [[78, 85, 125, 45], [78, 95, 125, 145], [207, 45, 245, 45], [207, 145, 245, 145], [329, 45, 360, 87], [329, 145, 360, 97]];
    const canvas = div().relative().h(H).w(W);
    links.forEach((coords, i) => {
      const [x1, y1, x2, y2] = coords;
      canvas.child(paint(PathBuilder.stroke(1.5).dash_array(i === 1 || i === 3 ? [5, 4] : [])
        .move_to(x1, y1).cubic_bezier_to(x2, y2, x1 + 30, y1, x2 - 30, y2), alpha(t.accent, 0.5)))
        .child(polygon([[x2, y2], [x2 - 7, y2 - 4], [x2 - 7, y2 + 4]], alpha(t.accent, 0.7)));
    });
    nodes.forEach(([x, y, width, label]) => canvas.child(div().absolute().left(x).top(y).w(width).h(38).rounded(9)
      .border(1).border_color(t.input).bg(t.surface).shadow_sm().flex().items_center().justify_center()
      .text_xs().font_medium().child(label)));
    return canvas;
  }

  funnel(t) {
    const stages = [
      [30, 370, 26, t.accent], [65, 335, 58, mix(t.accent, t.ansi13 ?? t.accent, 0.3)],
      [105, 295, 90, mix(t.accent, t.ansi13 ?? t.accent, 0.6)], [145, 255, 122, t.ansi13 ?? t.accent],
    ];
    const labels = [["Visitors", "24.8k"], ["Signup", "9.4k"], ["Activated", "5.1k"], ["Paid", "1.8k"]];
    const canvas = div().relative().h(H).w(W);
    stages.forEach(([left, right, y, color], i) => {
      canvas.child(polygon([[left, y], [right, y], [right - 24, y + 27], [left + 24, y + 27]], color));
      canvas.child(div().absolute().left(145).top(y + 5).w(110).flex().flex_col().items_center()
        .text_xs().text_color(t.accent_foreground ?? "#ffffff")
        .child(div().font_bold().child(labels[i][0]))
        .child(div().opacity(0.8).child(labels[i][1])));
    });
    return canvas;
  }

  heatmap(t) {
    const values = [0.1, 0.3, 0.7, 0.25, 0.9, 0.4, 0.55, 0.2, 0.8, 0.35, 0.65, 1, 0.15, 0.45, 0.7, 0.3, 0.5, 0.85, 0.95, 0.6, 0.2, 0.75, 0.4, 0.55];
    return div().relative().h(H).w(W).children(values.map((value, i) => {
      const x = 35 + (i % 8) * 42, y = 22 + Math.floor(i / 8) * 48;
      return div().absolute().left(x).top(y).w(34).h(38).rounded(5)
        .bg(alpha(t.accent, 0.08 + value * 0.82)).tooltip(`${Math.round(value * 100)} events`);
    })).children(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun", "Sun"].map((day, i) =>
      div().absolute().left(35 + i * 42).top(168).w(34).text_center().text_xs().text_color(t.dim).child(day)));
  }

  aurora(t) {
    const hues = [t.accent, t.ansi13 ?? t.accent, t.ansi14 ?? t.accent, t.ansi11 ?? t.accent];
    const canvas = div().relative().h(H).w(W).overflow_hidden().bg(alpha(t.background, 0.98));
    hues.forEach((color, i) => {
      const wave = PathBuilder.fill().move_to(0, 170 - i * 20)
        .cubic_bezier_to(W, 20 + i * 12, 75, 5 - i * 10, 210, 190 - i * 10)
        .cubic_bezier_to(W, 175 - i * 12, 310, 45, 360, 230 - i * 15)
        .line_to(W, H).line_to(0, H).close();
      canvas.child(paint(wave, gradient(alpha(color, 0.28), alpha(color, 0.02), 150 + i * 20)));
    });
    return canvas.child(paint(PathBuilder.stroke(1.5)
      .move_to(0, 152).cubic_bezier_to(W, 38, 90, 5, 260, 185), alpha(t.accent, 0.75)));
  }

  orbits(t) {
    const canvas = div().relative().h(H).w(W).overflow_hidden();
    [38, 62, 88].forEach((radius, i) => canvas.child(paint(
      arc(PathBuilder.stroke(i ? 1 : 1.5), 200, 95, radius, 0, 360),
      alpha(i === 0 ? t.accent : t.foreground, 0.25),
    )));
    const satellites = [
      [0, t.accent, 9000], [1, t.ansi13 ?? t.accent, 7000], [2, t.ansi11 ?? t.accent, 12000],
    ];
    satellites.forEach(([ring, color, period]) => {
      const radius = [38, 62, 88][ring];
      canvas.child(div().absolute().w(12).h(12).rounded_full().bg(color).shadow_md()
        .left(200 - radius).top(89).loop("left", { from: 200 - radius, to: 200 + radius, period })
        .loop("top", { from: 89 - radius * 0.18, to: 89 + radius * 0.18, period: period * 0.67 })
        .loop("opacity", { from: 0.55, to: 1, period: 1400 + ring * 330 }));
    });
    return canvas.child(div().absolute().left(187).top(82).w(26).h(26).rounded_full()
      .bg(t.foreground).shadow_lg().loop("opacity", { from: 0.65, to: 1, period: 1800 }));
  }

  bloom(t) {
    const canvas = div().relative().h(H).w(W).overflow_hidden();
    const colors = [t.accent, t.ansi13 ?? t.accent, t.ansi11 ?? t.accent, t.ansi2];
    for (let i = 0; i < 24; i++) {
      const angle = i * 15 * Math.PI / 180, radius = i % 3 === 0 ? 63 : 48;
      const cx = 200 + Math.cos(angle) * radius * 0.46;
      const cy = 95 + Math.sin(angle) * radius * 0.46;
      const points = Array.from({ length: 7 }, (_, p) => {
        const a = angle + (p / 6) * Math.PI * 2, r = 18 + (p % 2) * 11;
        return [cx + Math.cos(a) * r, cy + Math.sin(a) * r * 0.72];
      });
      canvas.child(paint(smooth(points, PathBuilder.stroke(i % 4 === 0 ? 2 : 1)),
        alpha(colors[i % 4], 0.72)));
    }
    return canvas.child(div().absolute().left(194).top(89).w(12).h(12).rounded_full()
      .bg(t.foreground).loop("opacity", { from: 0.5, to: 1, period: 1600 }));
  }

  topography(t) {
    const canvas = div().relative().h(H).w(W).overflow_hidden();
    for (let ring = 0; ring < 11; ring++) {
      const points = Array.from({ length: 18 }, (_, i) => {
        const angle = i / 17 * Math.PI * 2;
        const wobble = Math.sin(i * 1.7 + ring * 0.45) * (5 + ring * 0.25);
        const radiusX = 18 + ring * 14 + wobble;
        const radiusY = 8 + ring * 6 + wobble * 0.5;
        return [198 + Math.cos(angle) * radiusX, 94 + Math.sin(angle) * radiusY];
      });
      canvas.child(paint(smooth(points, PathBuilder.stroke(ring % 3 ? 1 : 1.5)), alpha(ring % 3 === 0 ? t.accent : t.foreground, 0.16 + ring * 0.035)));
    }
    return canvas.children([[120, 70], [279, 117], [205, 35]].map(([x, y]) =>
      div().absolute().left(x).top(y).w(5).h(5).rounded_full().bg(t.accent).loop("opacity", { from: 0.2, to: 1, period: 1800 + x })));
  }

  constellation(t) {
    const stars = [[30, 52], [82, 118], [137, 35], [176, 105], [228, 55], [265, 145], [318, 38], [368, 110]];
    const edges = [[0, 1], [0, 2], [1, 3], [2, 3], [2, 4], [3, 5], [4, 5], [4, 6], [5, 7], [6, 7]];
    const canvas = div().relative().h(H).w(W);
    edges.forEach(([a, b], i) => canvas.child(line([stars[a], stars[b]], alpha(t.accent, i % 2 ? 0.18 : 0.32), 1)));
    stars.forEach(([x, y], i) => canvas.child(div().absolute().left(x - 3).top(y - 3).w(6 + i % 3 * 2).h(6 + i % 3 * 2)
      .rounded_full().bg(i % 2 ? t.ansi11 ?? t.accent : t.accent)
      .shadow_md().loop("opacity", { from: 0.35, to: 1, period: 900 + i * 230 })));
    return canvas;
  }

  ribbons(t) {
    const canvas = div().relative().h(H).w(W).overflow_hidden();
    [0, 1, 2, 3].forEach((i) => {
      const color = [t.accent, t.ansi13 ?? t.accent, t.ansi2, t.ansi11 ?? t.accent][i];
      const y = 36 + i * 34;
      canvas.child(paint(smooth([[0, y], [75, y - 24], [145, y + 35], [220, y - 18], [300, y + 25], [400, y - 12]], PathBuilder.stroke(16 - i * 2)), gradient(alpha(color, 0.15), alpha(color, 0.9), 90)))
        .child(paint(smooth([[0, y], [75, y - 24], [145, y + 35], [220, y - 18], [300, y + 25], [400, y - 12]], PathBuilder.stroke(1.5)), alpha(color, 0.95)));
    });
    return canvas;
  }

  terrain(t) {
    const canvas = div().relative().h(H).w(W).overflow_hidden();
    for (let row = 0; row < 11; row++) {
      const points = [];
      for (let col = 0; col <= 14; col++) {
        const x = 30 + col * 25;
        const horizon = 32 + row * 12;
        const peak = Math.sin(col * 0.72 + row * 0.5) * 10 + Math.cos(col * 0.3 - row) * 6;
        points.push([x + row * 2, horizon + peak]);
      }
      canvas.child(paint(smooth(points, PathBuilder.stroke(row === 10 ? 1.8 : 1)),
        alpha(mix(t.accent, t.ansi13 ?? t.accent, row / 10), 0.25 + row * 0.05)));
    }
    for (let col = 0; col <= 10; col++) {
      const points = [];
      for (let row = 0; row < 11; row++) {
        const x = 30 + col * 35 + row * 2;
        const y = 32 + row * 12 + Math.sin(col * 0.9 + row * 0.5) * 10;
        points.push([x, y]);
      }
      canvas.child(line(points, alpha(t.foreground, 0.08), 0.8));
    }
    return canvas;
  }

  signal(t) {
    const canvas = div().relative().h(H).w(W);
    for (let stem = 0; stem < 9; stem++) {
      const x = 35 + stem * 42, top = 26 + (stem % 4) * 22, sway = stem % 2 ? 9 : -9;
      canvas.child(paint(PathBuilder.stroke(2).move_to(x, 172)
        .cubic_bezier_to(x + sway, 115, x - sway, 90, x + sway, top), alpha(t.accent, 0.42)))
        .child(div().absolute().left(x + sway - 4).top(top - 4).w(8).h(8).rounded_full()
          .bg(stem % 3 === 0 ? t.ansi11 ?? t.accent : t.accent)
          .loop("opacity", { from: 0.25, to: 1, period: 1100 + stem * 170 }));
    }
    return canvas;
  }

  pathDots(t, index) {
    const points = [
      [[20, 145], [95, 35], [175, 150], [250, 70], [330, 120]],
      [[20, 140], [195, 0], [370, 140]],
      [[20, 140], [75, 55], [140, 155], [215, 35], [290, 125], [370, 48]],
    ][index] ?? [];
    return div().children(points.map(([x, y]) => div().absolute().left(x - 3).top(y - 3).w(6).h(6)
      .rounded_full().bg(t.surface).border(1.5).border_color(t.accent)));
  }

  grid(cards) {
    return div().flex().flex_wrap().gap(16).children(cards);
  }

  card(t, id, title, subtitle, body) {
    return div().id(id).flex_1().min_w(420).min_h(270).rounded(12).p(14).bg(t.surface ?? t.background)
      .border(1).border_color(t.border).shadow_md().overflow_hidden().flex().flex_col().gap(10)
      .child(div().flex().items_start().justify_between().gap(12)
        .child(div().flex().flex_col().gap(2)
          .child(div().text_sm().font_semibold().child(title))
          .child(div().text_xs().text_color(t.dim).child(subtitle)))
        .child(div().px(6).py(2).rounded(5).bg(alpha(t.foreground, 0.05))
          .font_family("monospace").text_xs().text_color(t.dim).child("PATH")))
      .child(div().flex_1().min_h(0).flex().items_center().justify_center().overflow_hidden().child(body));
  }
}
