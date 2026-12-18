import { callsign, spaceColorKey, pick, classify } from "./classify.js";
import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { agents, hc, settings, theme, checking, shared, layout, focused, window as app } from "herdr";

const POLL_MS = 3000;

function hasSharedRadio() {
  if (shared("radio.owner")?.active !== true) return false;
  const walk = (n) => {
    if (!n || typeof n !== "object" || n.hidden) return false;
    if (n.content?.mod === "my-tabs") return true;
    return (n.children ?? []).some(walk);
  };
  return walk(layout());
}

const alpha = (hex, a) =>
  `${String(hex).slice(0, 7)}${Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, "0")}`;

export default class AgentRadio extends View {
  init(_props, cx) {
    this.lastPick = new Map();
    this.lastByAgent = new Map();
    this.polling = false;
    this.current = {
      callsign: "SYS",
      colorKey: 0,
      role: "DEEP SPACE",
      severity: "idle",
      text: "All channels quiet. Monitoring background radiation.",
    };
    if (checking()) return;
    cx.timer.every(POLL_MS, (cx) => this.poll(cx));
    this.poll(cx);
  }

  poll(cx) {
    if (this.polling || app()?.visible === false || (this.drawnIn && this.drawnIn !== focused()?.tab) || hasSharedRadio()) return;
    this.polling = true;
    cx.spawn(async (cx) => {
      try {
        const list = agents();
        const active = list
          .filter((a) => a.status === "working" || a.status === "blocked" || a.status === "done")
          .sort((a, b) => (b.seq ?? 0) - (a.seq ?? 0))
          .slice(0, 3);

        if (active.length === 0) {
          if (this.current.role !== "DEEP SPACE") {
            this.current = {
              callsign: "SYS",
              colorKey: 0,
              role: "DEEP SPACE",
              severity: "idle",
              text: pick(this.lastPick, "idle", [
                "All channels quiet. Monitoring background radiation.",
                "Carrier silent. Listening to cosmic microwave static.",
                "All bays dark. Sonar sweeping empty water.",
                "Zero active burns. Holding low-power watch mode.",
              ]),
            };
            cx.notify();
          }
          return;
        }

        for (const ag of active) {
          let output = "";
          try {
            const res = await hc(["read", ag.address, "--lines", "18"]);
            output = res?.stdout || "";
          } catch {
            output = "";
          }

          const prev = this.lastByAgent.get(ag.address) || { key: null, repeat: 0 };
          let d = classify(ag, output, this.lastPick);
          if (!d) continue;

          if (prev.key === d.key) {
            prev.repeat++;
            if (prev.repeat === 3 && ag.status === "working") {
              d = {
                key: `loop:${d.key}`,
                role: "FLIGHT",
                severity: "warn",
                text: pick(this.lastPick, "loop", [
                  "Guidance computer is arguing with itself. Standing by...",
                  "Autopilot oscillating on same waypoint. Holding breath...",
                  "Navigation loop detected — recalculating approach vector...",
                  "Crew running third pass over the same circuit breaker...",
                ]),
              };
            } else {
              this.lastByAgent.set(ag.address, prev);
              continue;
            }
          } else {
            this.lastByAgent.set(ag.address, { key: d.key, repeat: 1 });
          }

          this.current = {
            callsign: callsign(ag.space_name),
            colorKey: spaceColorKey(ag.space),
            role: d.role,
            severity: d.severity,
            text: d.text,
          };
          cx.notify();
          break;
        }
      } finally {
        this.polling = false;
      }
    });
  }

  render() {
    this.drawnIn = focused()?.tab ?? this.drawnIn;
    const t = theme();
    const mono = settings().font_family ?? "JetBrains Mono";
    const item = (hasSharedRadio() && shared("radio.feed")?.current) || this.current;
    const active = item.severity !== "idle";

    const spaceColors = [t.ansi14 ?? t.ansi6 ?? t.accent, t.ansi13 ?? t.ansi5 ?? t.accent, t.ansi11 ?? t.ansi3 ?? t.accent];
    const sc = active ? spaceColors[item.colorKey % 3] : t.dim;
    const rc =
      item.severity === "err" ? (t.blocked ?? t.ansi9 ?? t.accent)
      : item.severity === "warn" ? (t.ansi11 ?? t.ansi3 ?? t.accent)
      : item.severity === "ok" ? (t.done ?? t.ansi10 ?? t.accent)
      : item.severity === "idle" ? t.dim
      : t.accent;

    return h_flex().size_full().min_w(0).px(10).gap(6).items_center().justify_center()
      .bg(t.background).border_b(1).border_color(t.border)
      .child(h_flex().max_w_full().min_w(0).gap(6).items_center()
        .child(div().size(5).flex_none().rounded_full().bg(active ? rc : t.dim)
          .loop("opacity", { from: 0.3, to: 1, period: active ? 1000 : 2600 }))
        .child(div().flex_none().font_family(mono).text_size(10).font_semibold().text_color(sc)
          .child(`[${item.callsign}]`))
        .child(div().flex_none().font_family(mono).text_size(10).font_semibold().text_color(rc)
          .child(`${item.role}:`))
        .child(div().min_w(0).truncate().font_family(mono).text_size(10)
          .text_color(active ? t.muted : t.dim)
          .child(item.text)));
  }
}
