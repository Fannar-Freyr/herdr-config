import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { spaces, panes, agents, shared, setShared, theme, run, checking, window, props, settings, focused, layout } from "herdr";
import { readUsage, releaseReads, sessionAgents } from "./source.js";
import { iso, period } from "./period.js";
import { Dashboard } from "./dashboard.js";
import { machine } from "./machine.js";

// Today's AI credits (AIC) and tokens per space and per Copilot CLI session.
// 1 AIC = 1e9 nano-AIU, the unit the CLI's own "Session: N AIC used" counts.
const NANO = 1e9;
const MARK = {
  "orb-cobalt": "#3b82f6",
  "orb-emerald": "#10b981",
  "orb-ruby": "#ef4444",
  "orb-gold": "#f59e0b",
  "orb-pearl": "#cbd5e1",
  outrun: "#f43f5e",
  cyber: "#06b6d4",
  miami: "#2dd4bf",
  holo: "#c084fc",
  plasma: "#8b5cf6",
  "oil-slick": "#10b981",
  eclipse: "#f59e0b",
  toxic: "#84cc16",
  glitch: "#e11d48",
  thermal: "#f97316",
  nebula: "#a855f7",
  prism: "#38bdf8",
  mercury: "#94a3b8",
  matcha: "#65a30d",
  "blood-moon": "#dc2626",
  disco: "#e879f9",
  acid: "#a3e635",
  vapor: "#ec4899",
  lava: "#f97316",
  aurora: "#14b8a6",
  sherbet: "#fb7185",
  ansi6: "#22a99a",
  ansi3: "#e3814f",
  ansi4: "#5b8def",
  ansi5: "#8b7cf6",
  ansi2: "#3fae6a",
  ansi1: "#d9649a",
};

function dashboard(hour = null) {
  const space = spaces().find(s => s.active);
  const tabs = new Set(panes().filter(p => p.mod === "ai-usage").map(p => p.tab));
  const existing = space?.tabs.find(t => t.name === "AI usage" && tabs.has(t.id));
  const request = { hour, at: Date.now() };
  if (existing) {
    setShared("ai-usage.open", { ...request, tab: existing.id });
    run("tab.select", { id: existing.id });
  } else {
    run("tab.new", { name: "AI usage", mod: "ai-usage", props: { weekly: true, ...request } });
  }
}
const aic = (n) => { const v = n / NANO; return v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2); };
const tokens = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));
const base = (p) => (p ? p.replace(/\/+$/, "").split("/").pop() || "/" : "?");
const tint = (c, a) => `${String(c).slice(0, 7)}${Math.round(a * 255).toString(16).padStart(2, "0")}`;
const sum = (hours) => Object.values(hours).reduce((a, b) => a.map((v, i) => v + b[i]), [0, 0, 0, 0, 0, 0]);

export default class AiUsage extends View {
  init(_props, cx) {
    const initial = props() ?? {};
    if (checking()) return this.start(initial, cx);
    cx.spawn(async cx => {
      this.config = await machine();
      if (this.config.aiUsage) this.start(initial, cx);
      cx.notify();
    });
  }

  start(initial, cx) {
    if (initial.weekly) {
      this.dashboard = new Dashboard();
      this.dashboard.init(cx, initial);
      return;
    }

    this.sessions = checking() ? [] : null;
    this.sidebar = !!initial.sidebar;
    this.size = { width: 220, height: 210 };
    this.error = null;
    try { this.open = new Set(JSON.parse(localStorage.getItem("open") ?? "[]")); }
    catch { this.open = new Set(); }
    if (checking()) return;
    if (this.sidebar) {
      try {
        const saved = JSON.parse(localStorage.getItem("sidebar-totals") ?? "null");
        if (saved?.date === iso(new Date()) && saved.totals?.hours && saved.totals.models) {
          this.sessions = [saved.totals];
          this.snapshot = saved;
        }
      } catch {}
    }
    this.refresh(cx);
    cx.timer.every(3000, cx => this.tick(cx));
  }

  close() {
    releaseReads(this);
    this.dashboard?.close();
  }

  saveTotals(date) {
    // Persist only the chart and totals, not session IDs, names or working directories.
    const totals = { hours: {}, models: {}, missing: 0 };
    for (const s of this.sessions) {
      totals.missing += s.missing;
      for (const [h, values] of Object.entries(s.hours)) {
        totals.hours[h] = totals.hours[h] ? values.map((n, i) => n + totals.hours[h][i]) : values;
      }
      for (const [name, cost] of Object.entries(s.models)) totals.models[name] = (totals.models[name] ?? 0) + cost;
    }
    const saved = JSON.stringify({ date: iso(date), totals });
    if (localStorage.getItem("sidebar-totals") !== saved) localStorage.setItem("sidebar-totals", saved);
  }

  tick(cx) {
    const shown = window()?.visible !== false && (this.sidebar
      ? !layout()?.children?.find(n => n.id === "sidebar")?.hidden
      : !this.drawnIn || this.drawnIn === focused()?.tab);
    if (!shown) { this.hidden = true; return; }
    const age = Date.now() - (this.last ?? 0);
    const working = agents().some(a => a.app === "copilot" && a.status === "working");
    if (this.hidden || age >= (working ? 15000 : 60000) || new Date().getDate() !== this.date) this.refresh(cx);
    this.hidden = false;
  }

  refresh(cx) {
    if (this.busy) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      const previous = this.data, error = this.error, date = new Date();
      try {
        this.data = await readUsage(cx, period("today", 0, null, date), { daily: true }, this);
        this.sessions = this.data.sessions;
        this.snapshot = null;
        if (this.sidebar && this.data !== previous) {
          try { this.saveTotals(date); } catch {}
        }
        this.error = null;
      } catch (e) {
        this.error = String(e?.message ?? e);
      }
      this.busy = false;
      this.last = Date.now();
      this.date = date.getDate();
      if (this.data !== previous || error !== this.error || this.hour !== date.getHours()) cx.notify();
      this.hour = date.getHours();
    });
  }

  // Without a terminal mapping, only a unique local space is a safe match.
  spaceOf(cwd, ps, tabSpace) {
    if (!cwd) return null;
    let best = null, depth = -1, ambiguous = false;
    for (const p of ps) {
      if (!p.cwd || !tabSpace[p.tab]) continue;
      const d = p.cwd === cwd ? 1e9 : cwd.startsWith(`${p.cwd}/`) ? p.cwd.length
        : p.cwd.startsWith(`${cwd}/`) ? 1 / p.cwd.length : -1;
      if (d > depth) { depth = d; best = tabSpace[p.tab]; ambiguous = false; }
      else if (d >= 0 && d === depth && best !== tabSpace[p.tab]) ambiguous = true;
    }
    return ambiguous ? null : best;
  }

  groups() {
    const sp = spaces().filter(s => !s.machine), ps = panes(), bySession = sessionAgents();
    const tabSpace = Object.fromEntries(sp.flatMap((s) => s.tabs.map((t) => [t.id, s])));
    const groups = new Map();
    for (const s of this.sessions ?? []) {
      const agent = s.live ? bySession.get(s.id) : null;
      const space = tabSpace[agent?.tab] ?? this.spaceOf(s.cwd, ps, tabSpace);
      const key = space?.id ?? `dir:${s.cwd}`;
      if (!groups.has(key)) groups.set(key, { key, space, name: space?.name ?? base(s.cwd), sessions: [], total: [0, 0, 0, 0, 0, 0] });
      const g = groups.get(key);
      const total = sum(s.hours);
      g.sessions.push({ ...s, total, agent });
      g.total = g.total.map((v, i) => v + total[i]);
    }
    const list = [...groups.values()].sort((a, b) => b.total[0] - a.total[0]);
    for (const g of list) g.sessions.sort((a, b) => b.total[0] - a.total[0]);
    return list;
  }

  chart(t, height) {
    const hours = Array.from({ length: 24 }, () => [0, 0]);
    for (const s of this.sessions ?? []) for (const [h, v] of Object.entries(s.hours)) {
      const i = Number(h);
      if (i >= 0 && i < 24) { hours[i][0] += v[0]; hours[i][1] += v[5]; }
    }
    const now = new Date().getHours(), top = Math.max(...hours.map((h) => h[0]), 1);
    return v_flex().flex_none().gap(2)
      .child(h_flex().id("usage-bars").h(height).gap(2).items_end().children(hours.map(([n, calls], i) =>
        div().id(`usage-h${i}`).flex_1().h_full().flex().flex_col().justify_end()
          .tooltip(`${String(i).padStart(2, "0")}:00 · ${aic(n)} AIC · ${calls} call${calls === 1 ? "" : "s"}${i <= now ? "\nClick for hourly details" : ""}`)
          .when(i <= now, el => el.cursor_pointer().hover(s => s.bg(t.hover)).on_click(() => dashboard(i)))
          .child(div().id(`usage-bar-${i}`).w_full().rounded(2).h(n ? Math.max(3, (n / top) * height) : 2)
            .transition("height", { duration: 380, easing: "ease-out" })
            .bg(i === now ? t.accent : n ? tint(t.accent, 0.55) : tint(t.foreground, i > now ? 0.08 : 0.16))))))
      .child(h_flex().justify_between().text_size(9.5).text_color(t.dim)
        .children(["0", "6", "12", "18", "24"].map((l) => div().child(l))));
  }

  sessionRow(t, s) {
    const working = s.agent?.status === "working";
    const go = s.agent ? () => run("agent.focus", { terminal: s.agent.address }) : null;
    return h_flex().id(`usage-s-${s.id}`).h(23).flex_none().pl(14).pr(4).gap(6).items_center().rounded(5).text_size(11)
      .when(Boolean(s.agent?.focused), el => el.bg(t.selected))
      .when(Boolean(go), (el) => el.cursor_pointer().hover((st) => st.bg(t.hover)).on_click(() => go()))
      .tooltip(`${s.name ?? s.id}\n${s.cwd ?? ""}\nin ${tokens(s.total[1])} \u00b7 out ${tokens(s.total[2])} \u00b7 ${s.total[5]} calls\n${Object.entries(s.models).map(([m, n]) => `${m}: ${aic(n)} AIC`).join("\n")}`)
      .child(div().size(10).flex_none().flex().items_center().justify_center().child(
        working ? svg("mods/my-agents/orbit.svg").size(10).text_color(t.ansi4).spin(1100)
        : div().size(5).rounded(3).bg(s.live ? t.ansi2 : "#00000000")))
      .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(s.name ?? s.id.slice(0, 8)))
      .child(div().flex_none().text_color(t.muted).child(aic(s.total[0])));
  }

  groupRow(t, g, total, narrow) {
    const color = g.space ? (shared("space.colors") ?? {})[g.space.id] ?? "ansi6" : null;
    const fill = !color ? t.dim : color.startsWith("#") ? color : MARK[color] ?? t[color] ?? t.accent;
    const open = this.open.has(g.key);
    const share = total ? g.total[0] / total * 100 : 0;
    const percent = share > 0 && share < 1 ? "<1%" : share > 99 && share < 100 ? ">99%" : `${Math.round(share)}%`;
    const toggle = (cx) => {
      open ? this.open.delete(g.key) : this.open.add(g.key);
      localStorage.setItem("open", JSON.stringify([...this.open]));
      cx.notify();
    };
    return v_flex().flex_none()
      .child(h_flex().id(`usage-g-${g.key}`).h(30).px(4).gap(5).items_center().rounded(5).cursor_pointer()
        .tooltip(`${g.name}\n${aic(g.total[0])} AIC · ${percent} of today · ${g.total[5]} model calls`)
        .hover((s) => s.bg(t.hover)).on_click((_e, cx) => toggle(cx))
        .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(9).flex_none().text_color(t.dim))
        .child(div().size(8).flex_none().rounded(4).bg(fill))
        .child(v_flex().flex_1().min_w(0).gap(4)
          .child(h_flex().gap(6).items_center()
            .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(g.name))
            .when(!narrow, el => el.child(div().flex_none().text_size(11).text_color(t.muted).child(percent)))
            .child(div().flex_none().font_semibold().text_color(t.foreground).child(aic(g.total[0]))))
          .child(div().h(2).w_full().rounded(1).bg(tint(t.border, 0.6))
            .child(div().h_full().rounded(1).bg(tint(fill, 0.85)).w(`${share}%`)))))
      .when(open, (el) => el.children(g.sessions.map((s) => this.sessionRow(t, s))));
  }

  render(cx) {
    if (!checking() && !this.config?.aiUsage) return div().p(10).text_size(12).text_color(theme().muted)
      .child(this.config ? this.config.error ?? "AI usage is disabled in machine.local.json" : "");
    if (this.dashboard) return this.dashboard.render(cx);
    if (!this.sidebar) this.drawnIn = focused()?.tab;
    const t = theme();
    const say = (text, color = t.dim) => div().px(4).py(6).text_size(11.5).text_color(color).child(text);
    const zoom = settings().zoom || 1;
    const width = this.size.width / zoom, height = this.size.height / zoom;
    const sidebar = Boolean(props()?.sidebar);
    const narrow = width < 290, compact = height < 260;
    const missing = (this.sessions ?? []).reduce((n, s) => n + s.missing, 0);
    const warning = this.error ? `Refresh failed: ${this.error}` : this.snapshot ? "Showing cached totals while refreshing" : missing || this.data?.skipped
      ? `Partial data: ${missing} calls without credits, ${this.data.skipped} unreadable files or events` : "";
    const root = v_flex().id("ai-usage").size_full().bg(t.background).px(narrow ? 9 : 14).py(8).gap(compact ? 6 : 10).text_size(12)
      .when(sidebar, el => el.border_t(1).border_b(1).border_color(t.border))
      .on_size_change((size, cx) => { this.size = size; cx.notify(); });
    if (width < 110) {
      const total = (this.sessions ?? []).reduce((a, s) => a + sum(s.hours)[0], 0);
      return v_flex().id("ai-usage").size_full().bg(t.background).items_center().justify_center().px(4)
        .when(sidebar, el => el.border_t(1).border_b(1).border_color(t.border))
        .on_size_change((size, cx) => { this.size = size; cx.notify(); })
        .child(v_flex().id("usage-rail").w_full().py(6).items_center().rounded(6).cursor_pointer()
          .hover(s => s.bg(t.hover))
          .tooltip(warning || (this.sessions ? `${aic(total)} AIC today · Click for weekly dashboard` : "Reading Copilot logs…"))
          .on_click(() => dashboard())
          .child(div().text_size(11).font_semibold().text_color(warning ? t.ansi3 : t.accent).child(this.sessions ? aic(total) : this.error ? "!" : "…"))
          .child(div().text_size(9).text_color(t.dim).child("AIC")));
    }
    if (this.sessions === null) return root.child(say(this.error ?? "Reading Copilot logs\u2026", this.error ? t.ansi1 : t.dim));
    const groups = sidebar ? [] : this.groups();
    const total = sum(sidebar ? this.sessions.map(s => sum(s.hours)) : groups.map(g => g.total));
    const { rolling, previous, priorMissing } = this.data ?? {};
    const delta = previous ? Math.round(100 * (total[0] / previous - 1)) : null;
    const comparison = !warning && !priorMissing && delta !== null ? `${delta > 0 ? "+" : ""}${delta}%` : null;
    const activeId = shared("filetree.sessions")?.[focused()?.terminal];
    const active = this.sessions.find(s => s.live && s.id === activeId);
    const live = this.sessions.filter((s) => s.live).length;
    const models = {};
    for (const s of this.sessions) for (const [m, n] of Object.entries(s.models)) models[m] = (models[m] ?? 0) + n;
    const cached = total[1] ? Math.round((total[3] / total[1]) * 100) : 0;
    const tokenInfo = `${tokens(total[1])} in · ${tokens(total[2])} out · ${cached}% cached`;
    const breakdown = Object.entries(models).sort((a, b) => b[1] - a[1]).map(([m, n]) => `${m}: ${aic(n)} AIC`);
    const tiny = width < 200;
    return root
      .child(v_flex().flex_none().gap(2)
        .child(h_flex().items_center().gap(6)
          .child(h_flex().id("usage-total").flex_1().min_w(0).gap(6).items_end()
            .tooltip([warning, `${aic(total[0])} AIC today`, active && `Focused session: ${aic(sum(active.hours)[0])} AIC today`,
              this.data && `Yesterday by now: ${aic(previous)} AIC${priorMissing ? " (partial)" : ""}`, tokenInfo, ...breakdown].filter(Boolean).join("\n"))
            .when(Boolean(warning), el => el.child(div().text_color(t.ansi3).child("!")))
            .child(div().text_size(tiny ? 19 : 23).font_semibold().text_color(t.foreground).child(aic(total[0])))
            .child(div().min_w(0).truncate().pb(3).text_size(11).text_color(t.muted).child(tiny ? "AIC" : "AIC today")))
          .child(h_flex().id("usage-week").flex_none().px(7).h(23).gap(4).items_center().rounded(6)
            .bg(tint(t.accent, 0.12)).text_color(t.accent).text_size(11).font_medium()
            .cursor_pointer().hover(s => s.bg(t.hover)).tooltip("Open weekly dashboard")
            .on_click(() => dashboard())
            .child("Week").child(svg("mods/workspace-chrome/chevron-right.svg").size(10))))
        .child(h_flex().id("usage-activity").gap(5).items_center().text_size(11).text_color(t.muted)
          .tooltip(this.snapshot ? warning : `${aic(rolling)} AIC in the last 60 minutes · ${total[5]} model calls · ${live} live sessions${comparison ? `\n${comparison} vs yesterday at this time` : ""}`)
          .child(div().flex_1().min_w(0).truncate().text_color(rolling ? t.accent : t.muted).child(this.snapshot ? "Cached" : `${aic(rolling)} / 1h`))
          .when(Boolean(comparison && !tiny), el => el.child(div().text_color(t.foreground).child(comparison)))
          .child(div().flex_none().child(`${total[5]} calls`))
          .when(live > 0, el => el.child(div().size(5).flex_none().rounded_full().bg(t.ansi2))
            .child(div().flex_none().child(tiny ? String(live) : `${live} live`)))))
      .when(sidebar || height >= 165, el => el.child(this.chart(t, sidebar ? 28 : compact ? 24 : 38)))
      .when(!sidebar && !compact && width >= 215, el => el.child(div().id("usage-cache").flex_none().text_size(11).text_color(t.muted)
        .tooltip("Share of input tokens read from the prompt cache").child(tokenInfo)))
      .when(!sidebar, el => el
        .child(div().flex_none().h(1).bg(t.border))
        .child(v_flex().id("usage-list").flex_1().min_h(0).overflow_y_scroll().gap(1)
          .children(groups.length ? groups.map(g => this.groupRow(t, g, total[0], narrow)) : [say("No Copilot usage today")])))
      .when(Boolean(warning && !sidebar), (el) => el.child(div().flex_none().text_size(10).text_color(t.ansi3).truncate().child(warning)));
  }
}
