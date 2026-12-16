import { View, div, PathBuilder, Background } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, settings, theme, checking, props, run, shared, layout, window as app } from "herdr";
import { MODES, alpha, cached, specLevel, createLife, tickLife, paintLifeCell } from "./modes.js";
import { createRadio, shouldPollRadio, pollRadio } from "./radio.js";

function hasSharedRadio() {
  if (shared("radio.owner")?.active !== true) return false;
  const walk = (n) => {
    if (!n || typeof n !== "object" || n.hidden) return false;
    if (n.content?.mod === "my-tabs") return true;
    return (n.children ?? []).some(walk);
  };
  return walk(layout());
}

const FRAME_MS = 33; // ~30 fps, frame-gated via timer.after so ticks never pile up
const PALETTE_COUNT = 4;
const LIFE_SPEEDS = [
  { value: 0.25, label: "25%" },
  { value: 0.5, label: "50%" },
  { value: 1, label: "100%" },
];

function mix(hexA, hexB, k) {
  const parse = (h) => {
    const s = String(h || "#808080").replace("#", "").slice(0, 6);
    return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16) || 0);
  };
  const a = parse(hexA), b = parse(hexB);
  const hex2 = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
  return "#" + a.map((v, i) => hex2(v + (b[i] - v) * k)).join("");
}

function palettesFromTheme(t) {
  const bgTop = t.background;
  const bgBot = t.surface;
  return [
    {
      id: "prism",
      label: "Prism",
      bgTop,
      bgBot,
      a: t.ansi14 ?? t.ansi6,
      b: t.ansi13 ?? t.ansi5,
      c: t.ansi11 ?? t.ansi3,
      grid: t.muted,
      hud: t.foreground,
      chipBg: t.chrome,
      core: t.foreground,
    },
    {
      id: "accent",
      label: "Accent",
      bgTop,
      bgBot,
      a: t.accent,
      b: t.ansi14 ?? t.ansi6,
      c: t.ansi12 ?? t.ansi4,
      grid: t.muted,
      hud: t.foreground,
      chipBg: t.chrome,
      core: t.foreground,
    },
    {
      id: "warm",
      label: "Warm",
      bgTop,
      bgBot,
      a: t.ansi11 ?? t.ansi3,
      b: t.ansi9 ?? t.ansi1,
      c: t.ansi13 ?? t.ansi5,
      grid: t.muted,
      hud: t.foreground,
      chipBg: t.chrome,
      core: t.foreground,
    },
    {
      id: "dim",
      label: "Dim",
      bgTop,
      bgBot,
      a: mix(bgTop, t.accent ?? t.muted, 0.42),
      b: mix(bgTop, t.ansi6 ?? t.muted, 0.34),
      c: mix(bgTop, t.foreground, 0.48),
      grid: mix(bgTop, t.muted, 0.55),
      hud: mix(bgTop, t.muted, 0.72),
      chipBg: t.chrome,
      core: mix(bgTop, t.foreground, 0.55),
    },
  ];
}

export default class SynthScope extends View {
  init() {
    this.mode = localStorage.getItem("synth.mode") || "wave";
    if (!MODES.some((m) => m.id === this.mode)) this.mode = "wave";
    this.palIdx = Number(localStorage.getItem("synth.pal") ?? 0) % PALETTE_COUNT;
    this.menuOpen = false;
    this.size = { width: 541, height: 246 };
    this.t = 0;
    this.energy = 0.55;
    this.peaks = new Array(20).fill(0.15);
    this.life = createLife();
    this.radio = createRadio();
    const savedSpeed = Number(localStorage.getItem("synth.lifeSpeed") ?? 1);
    this.lifeSpeed = LIFE_SPEEDS.some((s) => s.value === savedSpeed) ? savedSpeed : 1;
    this.lifeScale = localStorage.getItem("synth.lifeScale") !== "0";
    this.moving = false;
    this.drawn = true;
    this.at = Date.now();
  }

  // Frame-gated loop (matches gpui-vectors & icosahedron): stops if pane isn't drawn.
  go(cx) {
    if (this.moving) return;
    this.moving = true;
    this.at = Date.now();
    this.drawn = true;
    cx.timer.after(FRAME_MS, (cx) => this.step(cx));
  }

  step(cx) {
    if (app()?.visible === false || !this.drawn) {
      this.moving = false;
      return;
    }
    this.drawn = false;
    const now = Date.now();
    const dt = Math.min(0.1, (now - this.at) / 1000);
    this.at = now;
    this.t += dt;

    const working = agents().filter((a) => a.status === "working").length;
    const target = Math.min(1.15, 0.52 + working * 0.22);
    this.energy += (target - this.energy) * 0.06;

    if (this.mode === "spec") {
      for (let i = 0; i < this.peaks.length; i++) {
        const v = specLevel(i, this.peaks.length, this.t, this.energy);
        this.peaks[i] = Math.max(v, this.peaks[i] - 0.014);
      }
    } else if (this.mode === "life") {
      tickLife(this.life, dt, this.lifeSpeed);
    } else if (this.mode === "radio") {
      // Radio canvas is static scanlines; only poll on a slow fallback when topbar radio is off.
      if (!hasSharedRadio() && !this.radio.hoveredId && shouldPollRadio(this.radio, now)) {
        cx.spawn(async (cx) => {
          if (await pollRadio(this.radio)) cx.notify();
        });
      }
      cx.timer.after(1000, (cx) => this.step(cx));
      return;
    }

    cx.timer.after(FRAME_MS, (cx) => this.step(cx));
    cx.notify();
  }

  setMode(id, cx) {
    this.mode = id;
    this.menuOpen = false;
    localStorage.setItem("synth.mode", id);
    if (id === "radio" && !checking() && !hasSharedRadio()) {
      this.radio.lastPoll = 0;
      cx.spawn(async (cx) => {
        if (await pollRadio(this.radio)) cx.notify();
      });
    }
    cx.notify();
  }

  stepMode(delta, cx) {
    const idx = MODES.findIndex((m) => m.id === this.mode);
    const next = MODES[(idx + delta + MODES.length) % MODES.length];
    this.setMode(next.id, cx);
  }

  nextPalette(cx) {
    this.palIdx = (this.palIdx + 1) % PALETTE_COUNT;
    localStorage.setItem("synth.pal", String(this.palIdx));
    cx.notify();
  }

  setLifeSpeed(val, cx) {
    this.lifeSpeed = val;
    localStorage.setItem("synth.lifeSpeed", String(val));
    cx.notify();
  }

  toggleLifeScale(cx) {
    this.lifeScale = !this.lifeScale;
    localStorage.setItem("synth.lifeScale", this.lifeScale ? "1" : "0");
    cx.notify();
  }

  paintAt(e, cx) {
    if (this.mode !== "life" || this.menuOpen || !e?.local_position) return;
    const zoom = settings().zoom || 1;
    const x = e.local_position.x / zoom;
    const y = e.local_position.y / zoom;
    if (y < 30) return;
    const w = Math.max(120, this.size.width / zoom);
    const h = Math.max(80, this.size.height / zoom);
    if (paintLifeCell(this.life, x, y, w, h)) cx.notify();
  }

  render(cx) {
    this.drawn = true;
    if (!checking() && app()?.visible !== false) this.go(cx);

    const t = theme();
    const pals = palettesFromTheme(t);
    const pal = pals[this.palIdx % pals.length];
    const mono = settings().font_family ?? "JetBrains Mono";
    const zoom = settings().zoom || 1;
    const w = Math.max(120, this.size.width / zoom);
    const h = Math.max(80, this.size.height / zoom);
    const working = checking() ? 0 : agents().filter((a) => a.status === "working").length;
    const current = MODES.find((m) => m.id === this.mode) ?? MODES[0];

    const layers = current.paint(this, w, h, pal);
    const bg = Background.linear_gradient(
      180,
      Background.stop(pal.bgTop, 0),
      Background.stop(pal.bgBot, 1),
    ).color_space("oklab");
    const sky = cached(`sky:${w | 0}x${h | 0}`, () =>
      PathBuilder.fill().move_to(0, 0).line_to(w, 0).line_to(w, h).line_to(0, h).close().build()
    );

    const menuItem = (m) => {
      const on = m.id === this.mode;
      return div().id(`synth-opt-${m.id}`).px(8).h(22).flex().items_center().justify_between().rounded(4).cursor_pointer()
        .text_size(10).font_family(mono)
        .when(on, (e) => e.bg(alpha(pal.a, 0.2)).text_color(pal.a).font_semibold())
        .when(!on, (e) => e.text_color(alpha(pal.hud, 0.78)).hover((s) => s.bg(alpha(pal.hud, 0.08)).text_color(pal.hud)))
        .on_click((_e, cx) => { cx.stop_propagation(); this.setMode(m.id, cx); })
        .child(m.label)
        .when(on, (e) => e.child(div().size(4).rounded_full().bg(pal.a)));
    };

    const sharedFeed = this.mode === "radio" && hasSharedRadio() ? shared("radio.feed") : null;
    if (sharedFeed?.items?.length && !this.radio.hoveredId) {
      this.radio.log = sharedFeed.items;
    }

    const hoveredRadio = this.mode === "radio" && this.radio.hoveredId
      ? this.radio.log.find((d) => d.id === this.radio.hoveredId)
      : null;

    const radioColor = (item) => {
      if (item.severity === "err") return t.blocked ?? t.ansi9 ?? pal.b;
      if (item.severity === "warn") return t.ansi11 ?? t.ansi3 ?? pal.c;
      if (item.severity === "ok") return t.done ?? t.ansi10 ?? pal.a;
      if (item.severity === "idle") return alpha(pal.hud, 0.5);
      return pal.a;
    };
    const spaceColors = [pal.a, pal.b, pal.c];

    return div().id("synth-scope").size_full().relative().overflow_hidden().bg(pal.bgTop)
      .when(Boolean(props()?.overlay), (e) => e.w(541).h(246))
      .on_size_change((size, cx) => { this.size = size; cx.notify(); })
      .on_mouse_down("left", (e, cx) => this.paintAt(e, cx))
      .on_mouse_move((e, cx) => { if (e.pressed_button === "left") this.paintAt(e, cx); })
      .on_click((_e, cx) => { if (this.menuOpen) { this.menuOpen = false; cx.notify(); } })
      // Vector GPUI canvas layers
      .child(window.paint_path(sky, bg).absolute().inset_0().size_full())
      .children(layers)
      // Radio Mission-Control live dispatch feed
      .when(this.mode === "radio", (el) => el.child(
        v_flex().absolute().top(33).left(10).right(10).bottom(24).gap(2).overflow_hidden()
          .children(this.radio.log.slice(0, 7).map((item, idx) => {
            const sc = item.address ? spaceColors[item.colorKey % 3] : alpha(pal.hud, 0.45);
            const rc = radioColor(item);
            const isHovered = this.radio.hoveredId === item.id;
            return h_flex().id(`radio-row-${item.id}`).h(23).px(6).gap(6).items_center().rounded(4)
              .when(Boolean(item.address), (e) => e.cursor_pointer())
              .when(isHovered, (e) => e.bg(alpha(pal.hud, 0.1)))
              .when(!isHovered && idx === 0, (e) => e.bg(alpha(pal.a, 0.06)))
              .on_hover((over, cx) => {
                this.radio.hoveredId = over ? item.id : (this.radio.hoveredId === item.id ? null : this.radio.hoveredId);
                cx.notify();
              })
              .on_click((_e, cx) => {
                if (!item.address) return;
                cx.stop_propagation();
                run("agent.focus", { terminal: item.address });
              })
              .child(div().flex_none().font_family(mono).text_size(8.5).text_color(alpha(pal.hud, 0.38)).child(item.time))
              .child(div().flex_none().px(4).py(1).rounded(3).bg(alpha(sc, 0.14))
                .font_family(mono).text_size(8.5).font_semibold().text_color(sc)
                .child(`[${item.callsign}]`))
              .child(div().flex_none().font_family(mono).text_size(9).font_semibold().text_color(rc)
                .child(`${item.role}:`))
              .child(div().flex_1().min_w(0).truncate().font_family(mono).text_size(9.5)
                .text_color(idx === 0 ? pal.hud : alpha(pal.hud, 0.72))
                .child(item.text));
          }))))
      // Top minimal HUD overlay
      .child(h_flex().absolute().top(7).left(10).right(10).items_center().justify_between()
        .child(h_flex().gap(6).items_center()
          .child(div().size(6).rounded_full().bg(working ? pal.a : pal.b)
            .loop("opacity", { from: 0.35, to: 1, period: working ? 900 : 2200 }))
          .child(div().font_family(mono).text_size(9.5).text_color(alpha(pal.hud, 0.78))
            .child(this.mode === "radio"
              ? (hoveredRadio ? "CH-01 · PAUSED" : (working ? `CH-01 · LIVE (${working})` : "CH-01 · STANDBY"))
              : (working ? `OSC · ${working} ACTIVE` : "OSC · LO-FI"))))
        .child(h_flex().gap(4).items_center()
          // Life scale toggle + speed controls (25% / 50% / 100%)
          .when(this.mode === "life", (el) => el
            .child(div().id("synth-life-scale").h(21).px(6).flex().items_center().rounded(6).cursor_pointer()
              .bg(alpha(pal.chipBg, 0.78)).border(1)
              .border_color(this.lifeScale ? alpha(pal.a, 0.35) : alpha(pal.hud, 0.12))
              .font_family(mono).text_size(8.5)
              .when(this.lifeScale, (e) => e.text_color(pal.a).font_semibold())
              .when(!this.lifeScale, (e) => e.text_color(alpha(pal.hud, 0.5)).hover((s) => s.text_color(pal.hud)))
              .tooltip(`Cell grow/shrink: ${this.lifeScale ? "On" : "Off"}`)
              .on_click((_e, cx) => { cx.stop_propagation(); this.toggleLifeScale(cx); })
              .child("Scale"))
            .child(h_flex().h(21).p(2).gap(1).rounded(6).bg(alpha(pal.chipBg, 0.78)).border(1).border_color(alpha(pal.hud, 0.12)).items_center()
              .children(LIFE_SPEEDS.map((sp) => {
                const on = this.lifeSpeed === sp.value;
                return div().id(`synth-spd-${sp.label}`).px(5).h(16).flex().items_center().rounded(4).cursor_pointer()
                  .font_family(mono).text_size(8.5)
                  .when(on, (e) => e.bg(alpha(pal.a, 0.22)).text_color(pal.a).font_semibold())
                  .when(!on, (e) => e.text_color(alpha(pal.hud, 0.55)).hover((s) => s.text_color(pal.hud)))
                  .on_click((_e, cx) => { cx.stop_propagation(); this.setLifeSpeed(sp.value, cx); })
                  .child(sp.label);
              }))))
          // Mode dropdown with prev / next steppers
          .child(h_flex().h(21).rounded(6).bg(alpha(pal.chipBg, 0.78)).border(1).border_color(alpha(pal.hud, 0.12)).items_center()
            .child(div().id("synth-prev").w(18).h_full().flex().items_center().justify_center().cursor_pointer()
              .text_size(11).text_color(alpha(pal.hud, 0.65)).hover((s) => s.text_color(pal.hud))
              .on_click((_e, cx) => { cx.stop_propagation(); this.stepMode(-1, cx); })
              .child("‹"))
            .child(h_flex().id("synth-drop").h_full().px(6).gap(5).items_center().cursor_pointer()
              .border_l(1).border_r(1).border_color(alpha(pal.hud, 0.08))
              .hover((s) => s.bg(alpha(pal.hud, 0.06)))
              .on_click((_e, cx) => { cx.stop_propagation(); this.menuOpen = !this.menuOpen; cx.notify(); })
              .child(div().font_family(mono).text_size(9.5).font_semibold().text_color(pal.a).child(current.label))
              .child(div().text_size(8.5).text_color(alpha(pal.hud, 0.55)).child(this.menuOpen ? "▴" : "▾")))
            .child(div().id("synth-next").w(18).h_full().flex().items_center().justify_center().cursor_pointer()
              .text_size(11).text_color(alpha(pal.hud, 0.65)).hover((s) => s.text_color(pal.hud))
              .on_click((_e, cx) => { cx.stop_propagation(); this.stepMode(1, cx); })
              .child("›")))
          // Theme palette switcher
          .child(h_flex().id("synth-pal").h(21).px(6).gap(3).items_center().rounded(6).cursor_pointer()
            .bg(alpha(pal.chipBg, 0.78)).border(1).border_color(alpha(pal.hud, 0.12))
            .hover((s) => s.border_color(alpha(pal.a, 0.45)))
            .tooltip(`Colors: ${pal.label} (click to switch)`)
            .on_click((_e, cx) => { cx.stop_propagation(); this.nextPalette(cx); })
            .child(div().size(7).rounded_full().bg(pal.a))
            .child(div().size(7).rounded_full().bg(pal.b)))))
      // Compact single-column dropdown menu for the 7 modes
      .when(this.menuOpen, (el) => el.child(
        v_flex().id("synth-menu").absolute().top(32).right(10).w(116).p(4).gap(1).rounded(8)
          .bg(alpha(t.popover ?? pal.chipBg, 0.96)).border(1).border_color(alpha(pal.hud, 0.16)).shadow_md()
          .on_click((_e, cx) => cx.stop_propagation())
          .children(MODES.map(menuItem))))
      // Bottom subtle scope readout (or raw telemetry bar on Radio hover)
      .child(h_flex().absolute().bottom(6).left(10).right(10).gap(8).items_center().justify_between()
        .font_family(mono).text_size(9).text_color(alpha(pal.hud, hoveredRadio ? 0.85 : 0.45))
        .child(div().flex_1().min_w(0).truncate()
          .child(hoveredRadio
            ? `RAW ▸ ${hoveredRadio.raw}`
            : (this.mode === "radio" ? "HOVER TO INSPECT · CLICK TO JUMP" : `CH1 ${(432 + Math.round(Math.sin(this.t * 0.3) * 8))}Hz`)))
        .child(div().flex_none().text_color(hoveredRadio?.address ? pal.a : alpha(pal.hud, 0.45))
          .child(hoveredRadio?.address ? "JUMP ↗" : pal.label.toUpperCase())));
  }
}
