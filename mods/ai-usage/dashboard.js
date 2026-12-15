import { div, PathBuilder } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, exec, settings, theme, window as appWindow } from "herdr";
import { WEEK } from "./week.js";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"];
const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const COSTS = { input: "Input", output: "Output", cache_read: "Cache reads", cache_write: "Cache writes", unclassified: "Unclassified" };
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

function week(offset) {
  const now = new Date();
  const mon = now.getDate() - (now.getDay() + 6) % 7 + offset * 7;
  return Array.from({ length: 6 }, (_, i) => new Date(now.getFullYear(), now.getMonth(), mon + i));
}

function add(map, name, nano, calls) {
  if (!map.has(name)) map.set(name, { name, nano: 0, calls: 0 });
  const entry = map.get(name);
  entry.nano += nano;
  entry.calls += calls;
}

const ranked = map => [...map.values()].sort((a, b) => b.nano - a.nano || b.calls - a.calls);

function report(sessions, filter) {
  const models = new Map(), repos = new Map(), costs = new Map();
  const activity = { "Model calls": 0, Shell: 0, "Read & search": 0, Edits: 0, "Other tools": 0 };
  const days = DAYS.map(() => 0), rows = [];
  let missing = 0;
  for (const s of sessions) {
    const split = new Map();
    let first = Infinity, last = 0, tools = 0;
    for (const [i, day] of Object.entries(s.days)) {
      days[i] += sum(Object.values(day.models).map(m => m.nano));
      if (filter !== null && Number(i) !== filter) continue;
      first = Math.min(day.first, first);
      last = Math.max(day.last, last);
      for (const [name, count] of Object.entries(day.tools)) {
        activity[name] += count;
        tools += count;
      }
      for (const [name, m] of Object.entries(day.models)) {
        add(models, name, m.nano, m.calls);
        add(split, name, m.nano, m.calls);
        activity["Model calls"] += m.calls;
        missing += m.missing;
        for (const [key, n] of Object.entries(m.costs)) add(costs, COSTS[key] ?? key, n, 0);
      }
    }
    if (!last) continue;
    const nano = sum([...split.values()].map(m => m.nano));
    const calls = sum([...split.values()].map(m => m.calls));
    add(repos, s.repo, nano, calls);
    rows.push({ ...s, split, nano, calls, tools, minutes: Math.ceil((last - first) / 60) });
  }
  const total = sum(rows.map(r => r.nano));
  return { total, days, activity, missing, rows, models: ranked(models), repos: ranked(repos), costs: ranked(costs) };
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
    this.dates = week(0);
    this.width = 1000;
    if (checking()) return;
    this.load(cx);
    cx.timer.every(60000, cx => {
      if (!this.offset && !this.busy && appWindow()?.visible !== false) this.load(cx);
    });
  }

  load(cx, offset = this.offset, refresh = false) {
    if (this.busy) return;
    const dates = week(offset);
    if (+dates[0] !== +this.dates[0]) {
      this.data = this.day = this.repo = this.model = this.open = null;
    }
    this.offset = offset;
    this.dates = dates;
    this.busy = true;
    this.error = null;
    cx.spawn(async cx => {
      try {
        const args = ["-c", WEEK, ...dates.map(d => String(+d / 1000))];
        if (refresh) args.push("--refresh");
        const r = await exec("python3", args, { timeout: 120000 });
        if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || `Exit ${r.code}`);
        if (!this.data) this.reveal = false;
        this.data = JSON.parse(r.stdout);
      } catch (e) {
        this.error = String(e.message ?? e);
      }
      this.busy = false;
      cx.notify();
    });
  }

  daily(t, days) {
    const max = Math.max(1, ...days);
    return card("Daily credits", t)
      .child(h_flex().gap(6).children(days.map((n, i) => {
        const selected = this.day === i, future = +this.dates[i] > Date.now();
        const color = selected ? t.accent : this.day === null ? t.ansi4 : t.dim;
        return v_flex().id(`day-${i}`).flex_1().min_w(0).gap(5).items_center().py(5).rounded(7)
          .when(selected, el => el.bg(t.selected))
          .when(!future, el => el.cursor_pointer().hover(s => s.bg(t.hover)).on_click((_e, cx) => {
            this.day = selected ? null : i;
            this.reveal = false;
            this.repo = this.model = this.open = null;
            cx.notify();
          }))
          .child(text(future ? "-" : credits(n), selected ? t.accent : t.foreground, 11).font_medium())
          .child(v_flex().h(75).w("64%").justify_end()
            .child(div().id(`bar-${i}`).h(this.reveal && n ? Math.max(3, n / max * 75) : 1)
              .transition("height", { duration: 420, delay: i * 40, easing: "ease-out" })
              .opacity(this.day === null || selected ? 1 : 0.55).transition("opacity", 200)
              .rounded(4).bg(n ? color : t.border)))
          .child(text(DAYS[i], selected ? t.accent : t.muted, 11));
      })))
      .child(text("Select a day to filter the dashboard. Select again for the week.", t.muted, 11));
  }

  ranking(t, title, key, entries, total) {
    return card(title, t).child(v_flex().id(`rank-${key}`).max_h(220).overflow_y_scrollbar().gap(2)
      .children(entries.map(({ name, nano, calls }, i) => {
        const selected = this[key] === name;
        return v_flex().id(`${key}-${i}`).rounded(6).p(6).gap(5).cursor_pointer()
          .when(selected, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
          .tooltip(`${name}\n${calls} model calls · ${credits(nano / (calls || 1))} AIC per model call\nFilter sessions`)
          .on_click((_e, cx) => { this[key] = selected ? null : name; this.open = null; cx.notify(); })
          .child(h_flex().gap(8).items_center()
            .child(text(name, selected ? t.accent : t.foreground).flex_1().min_w(0).truncate())
            .child(text(`${calls} calls`, t.dim, 11)).child(text(percent(nano, total), t.muted, 11))
            .child(text(credits(nano), t.foreground).font_semibold()))
          .child(div().h(4).rounded(2).bg(t.raised)
            .child(div().id(`fill-${key}-${i}`).h_full().rounded(2).bg(key === "model" ? t.ansi5 : t.ansi6)
              .w(`${this.reveal ? 100 * nano / (total || 1) : 0}%`)
              .transition("width", { duration: 450, delay: Math.min(i, 6) * 35, easing: "ease-out" })));
      })));
  }

  sessions(t, rows) {
    const visible = rows.filter(r => (!this.repo || r.repo === this.repo) && (!this.model || r.split.has(this.model)));
    const amount = r => this.model ? r.split.get(this.model).nano : r.nano;
    visible.sort((a, b) => amount(b) - amount(a));
    const panel = card(`Sessions  ·  ${visible.length}  /  ${credits(sum(visible.map(amount)))} AIC`, t)
      .child(h_flex().flex_wrap().gap(6).items_center()
        .child(text("Select a model or repository above to filter. Expand a session for details.", t.muted, 11))
        .children(["model", "repo"].filter(k => this[k]).map(k =>
          button(t, `clear-${k}`, `${this[k]}  ×`, () => { this[k] = null; }, true))));
    return panel.child(v_flex().gap(3).children(visible.map(r => {
      const open = this.open === r.id;
      const models = ranked(r.split);
      const requests = this.model ? r.split.get(this.model).calls : r.calls;
      return v_flex().id(`session-${r.id}`).px(10).py(8).rounded(7).gap(6).cursor_pointer()
        .when(open, el => el.bg(t.raised)).hover(s => s.bg(t.hover))
        .on_click((_e, cx) => { this.open = open ? null : r.id; cx.notify(); })
        .child(h_flex().items_center().gap(10)
          .child(text(open ? "−" : "+", t.accent, 15))
          .child(v_flex().flex_1().min_w(0).gap(3)
            .child(text(r.name, t.foreground, 13).truncate().font_medium())
            .child(text(`${r.repo}  ·  ${this.model || models.map(m => m.name).join(", ")}`, t.muted, 11).truncate()))
          .child(text(`${requests} model calls`, t.muted, 11))
          .child(text(`${credits(amount(r))} AIC`, t.foreground).font_semibold()))
        .when(open, el => el.child(text(`All models  ·  ${r.tools} tool calls  ·  ${r.minutes} min from first to last event`, t.muted))
          .children(models.map(m => text(`${m.name}  ·  ${m.calls} model calls  ·  ${credits(m.nano)} AIC`, t.accent)))
          .child(text(r.id, t.dim, 11)));
    })));
  }

  render() {
    const t = theme(), dates = this.dates;
    const pair = (a, b) => this.width < 820 ? v_flex().gap(12).child(a).child(b)
      : h_flex().gap(12).child(a.flex_1()).child(b.flex_1());
    const root = v_flex().id("weekly").size_full().bg(t.background).text_size(12).p(18).gap(14)
      .on_size_change((size, cx) => { this.width = size.width / (settings().zoom || 1); cx.notify(); })
      .child(h_flex().flex_none().flex_wrap().items_center().gap(8)
        .child(text("Copilot usage", t.foreground, 20).font_semibold())
        .child(text(`${date(dates[0])} – ${date(dates[4])} ${dates[4].getFullYear()}`, t.muted, 13))
        .child(div().flex_1())
        .when(!this.busy, el => el
          .child(button(t, "prev", "Previous", cx => this.load(cx, this.offset - 1)))
          .when(this.offset < 0, e => e.child(button(t, "next", "Next", cx => this.load(cx, this.offset + 1)))
            .child(button(t, "now", "This week", cx => this.load(cx, 0))))
          .child(button(t, "refresh", "Refresh", cx => this.load(cx, this.offset, true))
            .tooltip("Rebuild this week's summary from local logs")))
        .when(Boolean(this.busy), el => el.child(text("Reading logs…", t.muted))));
    if (this.error) root.child(text(`Could not refresh: ${this.error}`, t.ansi1));
    if (!this.data && !checking()) return root;
    const { sessions, skipped } = this.data ?? { sessions: [], skipped: 0 };
    const r = report(sessions, this.day);
    const calls = r.activity["Model calls"];
    const elapsed = Math.max(1, dates.slice(0, 5).filter(d => +d <= Date.now()).length);
    const stats = [[this.day === null ? "Workweek · AIC" : `${DAYS[this.day]} · AIC`, credits(r.total)],
      [this.day === null ? "AIC / elapsed weekday" : "Sessions", this.day === null ? credits(r.total / elapsed) : r.rows.length],
      ["Model calls", calls], ["Avg AIC / model call", calls ? credits(r.total / calls) : "-"]];
    const body = v_flex().flex_none().w_full().max_w(1250).gap(12)
      .child(h_flex().id(`stats-${+dates[0]}-${this.day}`).gap(10).flex_wrap()
        .on_size_change((_size, cx) => { if (!this.reveal) { this.reveal = true; cx.notify(); } })
        .children(stats.map(([label, value], i) =>
        v_flex().flex_1().min_w(145).gap(5).rounded(10).bg(i ? t.surface : t.selected).px(14).py(12)
          .child(text(label, t.muted, 11)).child(text(value, i ? t.foreground : t.accent, 22).font_semibold()))))
      .child(pair(this.daily(t, r.days), donut(t, r.activity, this.reveal)));
    if (skipped || r.missing) body.child(text(`Partial data: ${skipped} unreadable files or events, ${r.missing} requests without reported credits.`, t.ansi3));
    if (!r.rows.length) body.child(text("No local Copilot CLI activity recorded for this period.", t.muted));
    else {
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
    body.child(text("Local Copilot CLI logs only  ·  Monday–Friday, local time  ·  Recorded AI credits, not an organization invoice", t.dim, 11));
    return root.child(v_flex().id("weekly-scroll").flex_1().min_h(0).items_center().overflow_y_scrollbar().child(body));
  }
}
