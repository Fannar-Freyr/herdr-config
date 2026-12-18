import { div, PathBuilder } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { checking, focused, props, run, settings, shared, theme, window as appWindow } from "herdr";
import { readUsage, releaseReads, sessionAgents } from "./source.js";
import { customDates, iso, period, RANGES } from "./period.js";
import { report } from "./report.js";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const pad = n => String(n).padStart(2, "0");
const duration = n => n < 60 ? `${n}m` : `${Math.floor(n / 60)}h ${n % 60}m`;
const tokens = n => n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n);
const date = d => `${d.getDate()} ${MONTHS[d.getMonth()]}`;
const credits = n => (n / 1e9).toFixed(n >= 1e11 ? 1 : 2);
const percent = (n, total) => {
  if (!total) return "-";
  const share = 100 * n / total;
  if (share > 0 && share < 1) return "<1%";
  if (share > 99 && share < 100) return ">99%";
  return `${Math.round(share)}%`;
};
const sum = items => items.reduce((a, b) => a + b, 0);
const text = (label, color, size = 12) => div().text_size(size).text_color(color).child(String(label));
const dot = color => div().size(8).flex_none().rounded_full().bg(color);
const colors = t => [t.accent, t.ansi2, t.ansi3, t.ansi5, t.ansi6, t.ansi1];
const card = (title, t) => v_flex().min_w(0).p(16).gap(12).rounded(12).bg(t.surface).border_1().border_color(t.border)
  .child(text(title, t.foreground, 14).font_semibold());

function button(t, id, label, action, selected = false) {
  return text(label, selected ? t.accent : t.muted).id(id).px(10).py(6).rounded(7).font_medium()
    .bg(selected ? t.selected : t.raised).cursor_pointer().hover(s => s.bg(t.hover))
    .on_click((_e, cx) => { action(cx); cx.notify(); });
}

function timeline(t, values, id) {
  const max = Math.max(1, ...values);
  return h_flex().gap(2).items_end().h(32).children(values.map((n, h) =>
    div().id(`${id}-${h}`).flex_1().h(Math.max(2, 32 * n / max)).bg(n ? t.accent : t.border).rounded(2)
      .tooltip(`${pad(h)}:00 · ${credits(n)} AIC`)));
}

// Parallel cuts through concentric arcs keep the separators the same width at both rims.
function sector(start, span) {
  const path = PathBuilder.fill();
  const halfGap = span >= 2 * Math.PI ? 0 : Math.min(1, 43 * span / 5);
  for (const radius of [59, 43]) {
    const inset = Math.asin(halfGap / radius);
    const outer = radius === 59;
    const from = start + (outer ? inset : span - inset);
    const point = a => [61 + radius * Math.cos(a), 61 + radius * Math.sin(a)];
    if (outer) path.move_to(...point(from)); else path.line_to(...point(from));
    const sweep = (outer ? 1 : -1) * (span - 2 * inset);
    const steps = Math.ceil(Math.abs(sweep) / (Math.PI / 2));
    for (let i = 1; i <= steps; i++)
      path.arc_to(radius, radius, 0, false, outer, ...point(from + sweep * i / steps));
  }
  return path.close().build();
}

function donut(t, activity, reveal) {
  const total = sum(Object.values(activity));
  const circle = div().size(122).flex_none().relative().flex().items_center().justify_center();
  const legend = v_flex().flex_1().min_w(0).gap(7);
  let angle = -Math.PI / 2;
  Object.entries(activity).forEach(([name, count], i) => {
    const color = colors(t)[i];
    if (count || (!total && !i)) {
      const span = 2 * Math.PI * (total ? count / total : 1);
      circle.child(div().id(`slice-${i}`).absolute().inset_0().size_full().opacity(reveal ? 1 : 0)
        .transition("opacity", { duration: 320, delay: i * 55, easing: "ease-out" })
        .child(window.paint_path(sector(angle, span), total ? color : t.border).size_full()));
      angle += span;
    }
    legend.child(h_flex().gap(7).items_center().child(dot(color))
      .child(text(name, t.muted).flex_1()).child(text(count, t.foreground).font_medium())
      .child(text(percent(count, total), t.dim, 11).w(36).text_right()));
  });
  circle.child(v_flex().items_center().child(text(total, t.foreground, 19).font_semibold()).child(text("calls", t.dim, 11)));
  return card("Call mix", t).child(h_flex().flex_wrap().items_center().gap(16).child(circle).child(legend.min_w(180)))
    .child(text("One prompt can trigger multiple model calls. Tools are counted separately.", t.muted, 11));
}

export class Dashboard {
  init(cx) {
    this.offset = 0;
    this.day = null;
    const initial = props() ?? {};
    this.hour = Date.now() - initial.at < 15000 ? initial.hour ?? null : null;
    this.range = this.hour === null ? "work" : "today";
    this.dates = period(this.range).dates;
    this.search = InputState.new({ placeholder: "Find session, ID or repository" });
    this.search.on("change", (_e, cx) => { this.page = 0; cx.notify(); });
    this.from = InputState.new({ value: iso(this.dates[0]) });
    this.to = InputState.new({ value: iso(new Date()) });
    this.page = 0;
    this.sort = "Cost";
    this.width = 1000;
    if (checking()) return;
    this.load(cx);
    cx.timer.every(3000, cx => {
      if (appWindow()?.visible === false || this.drawnIn !== focused()?.tab) { this.hidden = true; return; }
      if (!this.offset && !this.busy && (this.hidden || Date.now() - this.last >= 60000) &&
          (this.range !== "custom" || +this.custom[1] > Date.now())) this.load(cx);
      this.hidden = false;
    });
  }

  close() {
    releaseReads(this);
    for (const input of [this.search, this.from, this.to]) input.release();
  }

  select(cx, range, offset = 0, hour = null) {
    this.customError = null;
    this.customOpen = false;
    this.range = range;
    this.hour = hour;
    this.offset = offset;
    this.data = this.day = this.repo = this.model = this.open = null;
    this.page = 0;
    this.load(cx);
    cx.notify();
  }

  load(cx, refresh = false) {
    const request = period(this.range, this.offset, this.custom);
    const token = this.request = {};
    const before = this.data, error = this.error;
    if (+request.dates[0] !== +this.dates[0]) {
      this.data = this.day = this.open = null;
      this.page = 0;
    }
    this.dates = request.dates;
    this.busy = true;
    this.loading = refresh || !this.data;
    const hour = this.hour;
    cx.spawn(async cx => {
      try {
        const result = await readUsage(cx, request, { refresh, hour }, this);
        if (this.request !== token) return;
        if (!this.data) this.reveal = false;
        this.data = result;
        this.error = null;
      } catch (e) {
        if (this.request !== token) return;
        this.error = String(e.message ?? e);
      }
      const notify = this.loading || before !== this.data || error !== this.error;
      this.busy = this.loading = false;
      this.last = Date.now();
      if (notify) cx.notify();
    });
  }

  ranges(t) {
    return v_flex().flex_none().gap(6)
      .child(h_flex().gap(4).flex_wrap().items_center()
        .children(Object.entries(RANGES).map(([key, label]) => button(t, `range-${key}`, label, cx => {
          if (key === "custom") this.customOpen = !this.customOpen;
          else this.select(cx, key);
        }, this.range === key)))
        .when(this.hour !== null, el => el.child(button(t, "clear-hour", `${pad(this.hour)}:00 ×`, cx => this.select(cx, this.range, this.offset), true)))
        .children(["model", "repo"].filter(k => this[k]).map(k =>
          button(t, `clear-${k}`, `${this[k]} ×`, () => { this[k] = null; this.page = 0; }, true))))
      .when(this.customOpen, el => el.child(h_flex().gap(6).items_center().flex_wrap()
        .child(text("YYYY-MM-DD", t.muted, 11))
        .children([this.from, this.to].map(input => div().w(112).rounded(6).bg(t.raised).px(6)
          .child(Input.new(input).h(28).w_full().text_color(t.foreground))))
        .child(button(t, "apply-range", "Apply", cx => {
          const dates = customDates(this.from.value().trim(), this.to.value().trim());
          if (!dates) { this.customError = "Choose 1–92 days ending today or earlier."; return; }
          this.custom = dates;
          this.select(cx, "custom");
        }))
        .when(Boolean(this.customError), e => e.child(text(this.customError, t.ansi3)))));
  }

  daily(t, days) {
    const max = Math.max(1, ...days);
    const dense = days.length > 7;
    const stride = Math.ceil(days.length / 7);
    return card(this.hour !== null ? `${pad(this.hour)}:00 – ${pad(this.hour)}:59 · AIC` : "Daily credits", t)
      .child(h_flex().gap(dense ? 1 : 6).children(days.map((n, i) => {
        const selected = this.day === i, future = +this.dates[i] > Date.now();
        const color = selected ? t.accent : this.day === null ? t.ansi4 : t.dim;
        return v_flex().id(`day-${i}`).flex_1().min_w(0).gap(5).items_center().py(5).rounded(7)
          .tooltip(`${date(this.dates[i])} · ${future ? "Upcoming" : `${credits(n)} AIC`}`)
          .when(selected, el => el.bg(t.selected))
          .when(!future, el => el.cursor_pointer().hover(s => s.bg(t.hover)).on_click((_e, cx) => {
            this.day = selected ? null : i;
            this.reveal = false;
            this.open = null;
            this.page = 0;
            cx.notify();
          }))
          .when(!dense, el => el.child(text(future ? "-" : credits(n), selected ? t.accent : t.foreground, 11).font_medium()))
          .child(v_flex().h(75).w(dense ? "100%" : "64%").justify_end()
            .child(div().id(`bar-${i}`).h(this.reveal && n ? Math.max(3, n / max * 75) : 1)
              .transition("height", { duration: 420, delay: i * 40, easing: "ease-out" })
              .opacity(this.day === null || selected ? 1 : 0.55).transition("opacity", 200)
              .rounded(4).bg(n ? color : t.border)))
          .child(text(dense ? i % stride ? "" : this.dates[i].getDate() : DAYS[this.dates[i].getDay()], selected ? t.accent : t.muted, 11));
      })))
      .when(days.length > 1, el => el.child(text("Select a day to filter. Select again for the full period.", t.muted, 11)));
  }

  heatmap(t, r) {
    const grouped = new Map();
    this.dates.slice(0, -1).forEach((d, i) => {
      if (this.day !== null && this.day !== i || +d > Date.now()) return;
      const name = DAYS[d.getDay()];
      if (!grouped.has(name)) grouped.set(name, Array(24).fill(0));
      r.heat[i].forEach((n, h) => grouped.get(name)[h] += n);
    });
    const max = Math.max(1, ...[...grouped.values()].flat());
    return card("Credits by weekday and hour", t)
      .child(v_flex().gap(4)
        .child(h_flex().gap(3).pl(41).children(Array.from({ length: 24 }, (_, i) =>
          text(i % (this.width < 550 ? 6 : 3) ? "" : pad(i), t.dim, 10).flex_1().min_w(0))))
        .children([...grouped].map(([name, values]) => h_flex().items_center().gap(3)
          .child(text(name, t.muted, 11).w(38))
          .children(values.map((n, h) => div().id(`heat-${name}-${h}`).flex_1().h(17).rounded(3)
            .bg(n ? t.accent : t.border).opacity(n ? 0.2 + 0.8 * Math.sqrt(n / max) : 0.4)
            .tooltip(`${name} ${pad(h)}:00 · ${credits(n)} AIC`))))));
  }

  ranking(t, title, key, entries, total) {
    return card(title, t).child(v_flex().id(`rank-${key}`).max_h(220).overflow_y_scrollbar().gap(2)
      .children(entries.map((entry, i) => {
        const { name, nano, calls } = entry;
        const selected = this[key] === name;
        const avg = calls && !entry.missing ? credits(nano / calls) : "—";
        return v_flex().id(`${key}-${i}`).rounded(6).p(6).gap(5).cursor_pointer()
          .when(selected, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
          .tooltip([name, `${calls} model calls · ${avg} AIC per call`,
            ...[...entry.efforts?.values() ?? []].map(e => `${e.name} reasoning: ${credits(e.nano)} AIC`),
            "Filter dashboard"].join("\n"))
          .on_click((_e, cx) => { this[key] = selected ? null : name; this.open = null; this.page = 0; cx.notify(); })
          .child(h_flex().gap(8).items_center()
            .child(text(name, selected ? t.accent : t.foreground).flex_1().min_w(0).truncate())
            .child(text(`${calls} calls`, t.dim, 11)).child(text(percent(nano, total), t.muted, 11))
            .child(text(credits(nano), t.foreground).font_semibold()))
          .when(key === "model", el => el.child(text(
            `Avg ${avg} · Median ${entry.median == null ? "—" : credits(entry.median)} AIC` +
            (entry.partial ? "" : ` · ${tokens(entry.tokens[0])} in · ${tokens(entry.tokens[1])} out · ${percent(entry.tokens[2], entry.tokens[0])} cached`),
            t.muted, 11)))
          .child(div().h(4).rounded(2).bg(t.raised)
            .child(div().id(`fill-${key}-${i}`).h_full().rounded(2).bg(key === "model" ? t.ansi5 : t.ansi6)
              .w(`${this.reveal ? 100 * nano / (total || 1) : 0}%`)
              .transition("width", { duration: 450, delay: Math.min(i, 6) * 35, easing: "ease-out" })));
      })));
  }

  sessions(t, rows) {
    const query = this.search.value().trim().toLowerCase();
    const visible = rows.filter(r => !query || `${r.name} ${r.id} ${r.repo}`.toLowerCase().includes(query));
    const sorts = { Cost: (a, b) => b.nano - a.nano, Recent: (a, b) => b.last - a.last, Calls: (a, b) => b.calls - a.calls, Name: (a, b) => a.name.localeCompare(b.name) };
    visible.sort(sorts[this.sort]);
    const byId = sessionAgents(), pages = Math.max(1, Math.ceil(visible.length / 20));
    const page = Math.min(this.page, pages - 1);
    const panel = card(`Sessions  ·  ${visible.length}  /  ${credits(sum(visible.map(r => r.nano)))} AIC`, t)
      .child(h_flex().flex_wrap().gap(6).items_center()
        .child(div().flex_1().min_w(200).px(8).bg(t.raised).rounded(7)
          .child(Input.new(this.search).w_full().h(28).text_color(t.foreground)))
        .children(Object.keys(sorts).map(k => button(t, `sort-${k}`, k, () => { this.sort = k; this.page = 0; }, k === this.sort)))
        .when(pages > 1, el => el.child(button(t, "page-back", "‹", () => { this.page = Math.max(0, page - 1); }))
          .child(text(`${page + 1} / ${pages}`, t.muted))
          .child(button(t, "page-next", "›", () => { this.page = Math.min(pages - 1, page + 1); }))));
    return panel.child(v_flex().gap(3).children(visible.slice(page * 20, page * 20 + 20).map(r => {
      const open = this.open === r.id;
      const agent = r.live && byId.get(r.id);
      return v_flex().id(`session-${r.id}`).px(10).py(8).rounded(7).gap(6).cursor_pointer()
        .when(open, el => el.bg(t.raised)).hover(s => s.bg(t.hover))
        .on_click((_e, cx) => { this.open = open ? null : r.id; cx.notify(); })
        .child(h_flex().items_center().gap(10)
          .child(text(open ? "−" : "+", t.accent, 15))
          .child(v_flex().flex_1().min_w(0).gap(3)
            .child(text(r.name, t.foreground, 13).truncate().font_medium())
            .child(text(`${r.repo}  ·  ${r.split.map(m => m.name).join(", ")}`, t.muted, 11).truncate()))
          .when(Boolean(agent), el => el.child(text("Focus", t.accent).id(`focus-${r.id}`).cursor_pointer()
            .on_click((_e, cx) => { cx.stop_propagation(); run("agent.focus", { terminal: agent.address }); })))
          .child(text(`${r.calls} calls`, t.muted, 11))
          .child(text(`${credits(r.nano)} AIC`, t.foreground).font_semibold()))
        .when(open, el => el
          .child(text(`${r.active === null ? "Active time unavailable" : `~${duration(r.active)} active`} · ${duration(r.minutes)} elapsed · ${sum(Object.values(r.tools))} tool calls`, t.muted)
            .id(`duration-${r.id}`).tooltip("Active time sums gaps of five minutes or less between events. Elapsed spans the first to last event."))
          .when(r.active !== null, e => e
            .child(text(`${tokens(r.tokens[0])} input · ${tokens(r.tokens[1])} output · ${tokens(r.tokens[2])} cache reads · ${tokens(r.tokens[3])} cache writes`, t.muted, 11))
            .child(timeline(t, r.timeline, r.id)))
          .children(r.split.map(m => text(`${m.name}  ·  ${m.calls} model calls  ·  ${credits(m.nano)} AIC`, t.accent)))
          .when(Boolean(Object.keys(r.tools).length), e => e.child(text(Object.entries(r.tools).map(([k, n]) => `${k}: ${n}`).join(" · "), t.muted, 11)))
          .when(Boolean(r.top.length), e => e.child(text("Most expensive calls", t.foreground).font_medium())
            .children(r.top.map(m => {
              const d = new Date(m.ts * 1000);
              return text(`${date(d)} ${pad(d.getHours())}:${pad(d.getMinutes())} · ${credits(m.nano)} AIC · ${m.name}`, t.muted, 11);
            })))
          .child(text(r.id, t.dim, 11)));
    })));
  }

  render(cx) {
    this.drawnIn = focused()?.tab;
    const wanted = shared("ai-usage.open");
    if (wanted && wanted.tab === this.drawnIn && wanted.at !== this.seen && Date.now() - wanted.at < 15000) {
      this.seen = wanted.at;
      cx.timer.after(0, cx => this.select(cx, wanted.hour === null ? "work" : "today", 0, wanted.hour));
    }
    const t = theme(), dates = this.dates;
    const end = dates[dates.length - 2];
    const pair = (a, b) => this.width < 820 ? v_flex().gap(12).child(a).child(b)
      : h_flex().gap(12).child(a.flex_1()).child(b.flex_1());
    const root = v_flex().id("weekly").size_full().bg(t.background).text_size(12).p(18).gap(14)
      .on_size_change((size, cx) => { this.width = size.width / (settings().zoom || 1); cx.notify(); })
      .child(h_flex().flex_none().flex_wrap().items_center().gap(8)
        .child(text("Copilot usage", t.foreground, 20).font_semibold())
        .child(text(`${dates.length > 2 ? `${date(dates[0])} – ` : ""}${date(end)} ${end.getFullYear()}`, t.muted, 13))
        .child(div().flex_1())
        .when(!this.loading, el => el
          .child(button(t, "prev", "Previous", cx => this.select(cx, this.range, this.offset - 1, this.hour)))
          .when(this.offset < 0, e => e.child(button(t, "next", "Next", cx => this.select(cx, this.range, this.offset + 1, this.hour)))
            .child(button(t, "now", "Latest", cx => this.select(cx, this.range))))
          .child(button(t, "refresh", "Refresh", cx => this.load(cx, true))
            .tooltip("Rebuild this period from local logs, retaining archived workweeks")))
        .when(Boolean(this.loading), el => el.child(text("Reading logs…", t.muted))))
      .child(this.ranges(t));
    if (this.error) root.child(text(`Could not refresh: ${this.error}`, t.ansi1));
    if (!this.data && !checking()) return root;
    const data = this.data ?? { sessions: [], previous: [], skipped: 0 };
    const { skipped } = data;
    const filter = JSON.stringify([this.day, this.model, this.repo]);
    if (this.cached !== data || this.filter !== filter) {
      this.summary = report(data, dates, this);
      this.cached = data;
      this.filter = filter;
    }
    const r = this.summary;
    const calls = r.activity["Model calls"];
    const elapsed = Math.max(1, dates.slice(0, -1).filter(d => +d <= Date.now()).length);
    const prev = r.previous;
    const change = (n, old) => {
      if (!old || skipped || r.missing || prev.missing) return "—";
      const delta = Math.round((n / old - 1) * 100);
      return `${delta > 0 ? "+" : ""}${delta}%`;
    };
    const avg = calls ? r.total / calls : 0;
    const stats = [[this.day === null ? "Recorded AIC" : `${date(dates[this.day])} · AIC`, credits(r.total), change(r.total, prev.nano)],
      [this.day === null && elapsed > 1 ? "AIC / elapsed day" : "Sessions", this.day === null && elapsed > 1 ? credits(r.total / elapsed) : r.rows.length],
      ["Model calls", calls, change(calls, prev.calls)], ["Avg AIC / model call", calls && !r.missing ? credits(avg) : "—", change(avg, prev.nano / prev.calls)]];
    const body = v_flex().flex_none().w_full().max_w(1250).gap(12)
      .child(h_flex().id(`stats-${+dates[0]}-${this.day}`).gap(10).flex_wrap()
        .on_size_change((_size, cx) => { if (!this.reveal) { this.reveal = true; cx.notify(); } })
        .children(stats.map(([label, value, delta], i) =>
        v_flex().flex_1().min_w(145).gap(5).rounded(10).bg(i ? t.surface : t.selected).px(14).py(12)
          .child(text(label, t.muted, 11)).child(text(value, i ? t.foreground : t.accent, 22).font_semibold())
          .when(Boolean(delta), el => el.child(text(`${delta} vs previous period`, t.dim, 11))))))
      .child(pair(r.days.length === 1 && this.hour === null && !r.incomplete
        ? card("Hourly credits", t).child(timeline(t, r.heat[0], "hourly"))
          .child(h_flex().justify_between().children(["00", "06", "12", "18", "24"].map(h => text(h, t.dim, 11))))
        : this.daily(t, r.days), donut(t, r.activity, this.reveal)));
    if (data.restored) body.child(text("Includes archived workdays. Older snapshots may lack token, active-time and hourly details.", t.muted, 11));
    if (this.model) body.child(text("Tools and time cover matching session days, not just the selected model.", t.muted, 11));
    if (skipped || r.missing) body.child(text(`Partial data: ${skipped} unreadable files or events, ${r.missing} requests without reported credits.`, t.ansi3));
    if (!r.rows.length) body.child(text("No local Copilot CLI activity recorded for this period.", t.muted));
    else {
      if (!r.incomplete && this.hour === null && r.days.length > 1) body.child(this.heatmap(t, r));
      if (r.total) body.child(card("Where credits went", t)
        .child(h_flex().h(10).rounded(5).overflow_hidden().children(r.costs.map((c, i) =>
          div().id(`cost-${i}`).h_full().w(`${100 * c.nano / r.total}%`).bg(colors(t)[i % 6])
            .opacity(this.reveal ? 1 : 0).transition("opacity", { duration: 300, delay: i * 60 }))))
        .child(h_flex().flex_wrap().gap(16).children(r.costs.map((c, i) =>
          h_flex().items_center().gap(6).child(dot(colors(t)[i % 6])).child(text(c.name, t.muted))
            .child(text(`${credits(c.nano)} AIC`, t.foreground).font_medium()).child(text(percent(c.nano, r.total), t.dim, 11))))));
      body.child(pair(this.ranking(t, "Models · AIC", "model", r.models, r.total),
        this.ranking(t, "Repositories · AIC", "repo", r.repos, r.total)))
        .child(this.sessions(t, r.rows));
    }
    body.child(text("Local Copilot CLI logs · Local time · Current periods compare through this time · Not an organization invoice", t.dim, 11));
    return root.child(v_flex().id("weekly-scroll").flex_1().min_h(0).items_center().overflow_y_scrollbar().child(body));
  }
}
