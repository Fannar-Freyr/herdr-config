// GPUI vector showcase: charts, interface pieces, toys and a reference, all native paths.
import { View, div } from "gpui-kit";
import { checking, props, settings, theme, window as shown } from "herdr";
import { W, H, alpha, grad, paint, fill, stroke, seeded, clamp } from "./draw.js";
import { CHARTS } from "./charts.js";
import { INTERFACE, initNodes } from "./ui.js";
import { FUN } from "./fun.js";
import { ANATOMY } from "./anatomy.js";

const PAGES = [
  { name: "Charts", cards: CHARTS, blurb: "Data drawn as paths: hover any chart." },
  { name: "Interface", cards: INTERFACE, blurb: "Controls and shapes the box model can't draw. Drag things." },
  { name: "Fun", cards: FUN, blurb: "One clock, rebuilt paths every frame." },
  { name: "Anatomy", cards: ANATOMY, blurb: "The API piece by piece, with the code." },
];
const FRAME = 33, LIVE_MS = 500;

export default class GpuiVectors extends View {
  init(p) {
    p = p ?? props();
    const want = Number(p?.page);
    this.page = clamp(Number.isInteger(want) ? want : 0, 0, PAGES.length - 1);
    this.s = {};
    this.drag = null;
    this.nodes = initNodes();
    this.ease = [0.34, 1.5, 0.64, 1];
    this.knobs = [0.35, 0.9, 0.5];
    const r = seeded(5); let x = 50;
    this.live = Array.from({ length: 60 }, () => (x = clamp(x + (r() - 0.5) * 18, 8, 96)));
    this.time = 0; this.moving = false; this.drawn = true; this.at = Date.now(); this.liveAt = 0;
  }

  // Hover and click state for the examples: notify only on a change.
  set(key, value, cx) {
    if (this.s[key] === value) return;
    this.s[key] = value;
    cx.notify();
  }
  zoom() { return settings()?.zoom ?? 1; }
  pt(e) { const z = this.zoom(), p = e.local_position ?? { x: 0, y: 0 }; return [p.x / z, p.y / z]; }

  go(cx) {
    if (this.moving) return;
    this.moving = true; this.at = Date.now(); this.drawn = true;
    cx.timer.after(FRAME, (cx) => this.step(cx));
  }

  step(cx) {
    // No render since the last frame means the tab isn't on screen: stop until it renders again.
    if (shown()?.visible === false || !this.drawn) { this.moving = false; return; }
    this.drawn = false;
    const now = Date.now(), dt = Math.min(0.1, (now - this.at) / 1000);
    this.at = now;
    const name = PAGES[this.page].name;
    if (name === "Charts") {
      if (now - this.liveAt >= LIVE_MS) {
        this.liveAt = now;
        const last = this.live[this.live.length - 1], kick = Math.random() < 0.08 ? 30 : 0;
        this.live = [...this.live.slice(1), clamp(last + (Math.random() - 0.5) * 18 + kick * (Math.random() < 0.5 ? -1 : 1), 4, 98)];
        cx.notify();
      }
      cx.timer.after(LIVE_MS, (cx) => this.step(cx));
      this.drawn = true; // the live chart only redraws on its own tick
      return;
    }
    if (name === "Interface") { this.moving = false; return; } // input-driven only
    this.time += dt;
    this.warpZ = ((this.warpZ ?? 0) + (this.s.warp ? 0.9 : 0.25) * dt) % 1;
    cx.timer.after(FRAME, (cx) => this.step(cx));
    cx.notify();
  }

  render(cx) {
    this.drawn = true;
    if (!checking() && shown()?.visible !== false) this.go(cx);
    const t = theme();
    const pages = checking() ? PAGES : [PAGES[this.page]];
    return div().id("gpui-vectors").size_full().bg(t.background).text_color(t.foreground).overflow_y_scrollbar()
      .child(div().max_w(1240).mx_auto().p(22).flex().flex_col().gap(18)
        .child(this.hero(t))
        .child(this.tabs(t))
        .children(pages.map((p) => this.grid(t, p))));
  }

  hero(t) {
    const c2 = t.ansi13 ?? t.accent, c3 = t.ansi14 ?? t.accent;
    // Percent coordinates: the waves stretch with the window.
    const wave = (y, a, b) => fill().move_to("0%", "100%").line_to("0%", y)
      .cubic_bezier_to("50%", a, "18%", b, "32%", a).cubic_bezier_to("100%", y, "70%", b, "84%", a).line_to("100%", "100%").close();
    return div().relative().overflow_hidden().rounded(16).h(140).bg(t.surface ?? t.background).border_1().border_color(t.border)
      .child(paint(wave("55%", "80%", "20%"), grad(alpha(t.accent, 0.3), alpha(c2, 0.05), 90)))
      .child(paint(wave("75%", "60%", "95%"), grad(alpha(c3, 0.04), alpha(c2, 0.25), 90)))
      .child(paint(stroke(1.5).dash_array([2, 6]).move_to("0%", "35%").cubic_bezier_to("100%", "30%", "40%", "-10%", "60%", "90%"), alpha(t.foreground, 0.2)))
      .child(div().absolute().inset_0().px(24).flex().flex_col().justify_center().gap(6)
        .child(div().text_xs().font_bold().text_color(t.accent).child("PATHBUILDER · PAINT_PATH · BACKGROUND"))
        .child(div().text_3xl().font_bold().child("Drawing with GPUI vectors"))
        .child(div().text_sm().text_color(t.muted).max_w(640)
          .child("Charts, controls and toys built from native paths: lines, Béziers, arcs, gradients and patterns, with hover and drag read from the pointer.")));
  }

  tabs(t) {
    return div().flex().items_center().gap(12)
      .child(div().flex().gap(3).p(3).rounded(10).bg(alpha(t.foreground, 0.06))
        .children(PAGES.map((p, i) => div().id(`page-${i}`).h(30).px(16).rounded(7).flex().items_center().text_sm().cursor_pointer()
          .bg(this.page === i ? (t.surface ?? t.background) : "#00000000")
          .text_color(this.page === i ? t.foreground : t.muted).when(this.page === i, (e) => e.font_semibold())
          .hover((s) => s.text_color(t.foreground))
          .on_click((_e, cx) => { this.page = i; this.drag = null; cx.notify(); })
          .child(`${p.name}  ${p.cards.length}`))))
      .child(div().text_sm().text_color(t.dim).child(PAGES[this.page].blurb));
  }

  grid(t, page) {
    return div().flex().flex_wrap().gap(14).children(page.cards.map((c) => this.card(t, c)));
  }

  card(t, c) {
    let body;
    try { body = c.draw(this, t); }
    catch (err) { if (checking()) throw err; body = div().w(W).h(H).p(12).text_xs().text_color(t.blocked ?? t.ansi1).child(String(err?.stack ?? err)); }
    return div().id(`card-${c.id}`).w(W + 24).flex().flex_col().rounded(12).border_1().border_color(t.border)
      .bg(t.surface ?? t.background).overflow_hidden()
      .child(div().px(12).pt(10).pb(6).flex().flex_col().gap(2)
        .child(div().flex().items_center().justify_between().gap(8)
          .child(div().text_sm().font_semibold().truncate().child(c.title))
          .child(div().flex().gap(4).children((c.tags ?? []).map((g) =>
            div().px(6).h(16).rounded(8).flex().items_center().text_size(9.5).bg(alpha(t.accent, 0.12)).text_color(t.accent).child(g)))))
        .child(div().text_xs().text_color(t.muted).truncate().child(c.sub)))
      .child(div().px(12).pb(12).child(body))
      .when(!!c.code, (e) => e.child(div().mx(12).mb(12).px(10).py(7).rounded(7).bg(alpha(t.foreground, 0.05))
        .font_family("monospace").text_size(10.5).text_color(t.foreground)
        .children(c.code.split("\n").map((l) => div().whitespace_nowrap().child(l)))));
  }
}
