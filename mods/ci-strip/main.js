import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Scrollbar } from "gpui-base";
import { spaces, theme, settings, run, notify, checking, layout, panes, focused, window as app } from "herdr";
import { fetchRuns, fetchFailedJobs, rerunFailed, groupByBranch, fmtDuration, fmtAgo } from "./ci.js";
import { machine } from "./machine.js";

const POLL_IDLE = 60000;
const POLL_RUNNING = 20000;

function layoutVisible(node = layout()) {
  if (!node || typeof node !== "object" || node.hidden) return false;
  if (node.content?.mod === "ci-strip") return true;
  if (node.type === "stack") {
    const active = (node.children ?? []).find((c) => c.id === node.active) ?? node.children?.[0];
    return layoutVisible(active);
  }
  return (node.children ?? []).some((c) => layoutVisible(c));
}
const CHROME = (name) => `mods/workspace-chrome/${name}.svg`;
const GIT_ICON = (name) => `mods/git-panel/${name}.svg`;
const ORBIT = "mods/my-agents/orbit.svg";
const tint = (c, a) => `${String(c).slice(0, 7)}${Math.round(a * 255).toString(16).padStart(2, "0")}`;

function stateColor(t, state) {
  if (state === "fail") return t.ansi1;
  if (state === "running") return t.ansi3;
  if (state === "cancelled") return t.dim;
  return t.ansi2;
}

function splitBranch(branch) {
  const m = /^([A-Z][A-Z0-9]+-\d+)[/_-](.+)$/i.exec(branch);
  if (m) return { key: m[1].toUpperCase(), rest: m[2] };
  return { key: null, rest: branch };
}

export default class CiStrip extends View {
  init(_props, cx) {
    this.filter = localStorage.getItem("ci.filter") || "active";
    this.runs = checking() ? [] : null;
    this.error = null;
    this.loading = false;
    this.busy = false;
    this.etag = null;
    this.nextAt = 0;
    this.failures = 0;
    this.inspect = null; // failed run object when inspecting
    this.failedJobs = null;
    this.inspectError = null;
    this.inspectLoading = false;
    this.rerunning = false;
    if (checking()) return;
    cx.spawn(async cx => {
      const cfg = await machine();
      this.repo = cfg.ciRepo;
      if (this.repo) {
        this.poll(cx);
        cx.timer.every(5000, (cx) => this.poll(cx));
      } else {
        this.error = cfg.error ?? "Set ciRepo in machine.local.json to enable Actions";
      }
      cx.notify();
    });
  }

  poll(cx) {
    if (!this.busy && Date.now() >= this.nextAt && app()?.visible !== false && this.shows()) this.refresh(cx);
  }

  shows() {
    if (layoutVisible()) return true;
    const tab = focused()?.tab;
    return Boolean(tab) && panes().some((p) => p.tab === tab && p.mod === "ci-strip");
  }

  refresh(cx, { manual = false } = {}) {
    if (!this.repo || this.busy) return;
    this.busy = true;
    if (manual || this.runs === null) {
      this.loading = true;
      cx.notify();
    }
    const prevEtag = this.etag;
    cx.spawn(async (cx) => {
      let changed = false;
      try {
        const res = await fetchRuns(this.repo, undefined, { etag: prevEtag, force: manual });
        this.failures = 0;
        this.etag = res.etag ?? this.etag;
        if (!res.unchanged) {
          this.runs = res.runs;
          changed = true;
        }
        if (this.error !== null) {
          this.error = null;
          changed = true;
        }
      } catch (e) {
        this.failures++;
        this.error = String(e?.message ?? e);
        changed = true;
      }
      const wasLoading = this.loading;
      this.busy = false;
      this.loading = false;
      const running = this.runs?.some((r) => r.state === "running");
      this.nextAt = Date.now() + (this.failures ? Math.min(300000, 15000 * 2 ** (this.failures - 1))
        : running ? POLL_RUNNING : POLL_IDLE);
      if (changed || wasLoading) cx.notify();
    });
  }

  setFilter(f, cx) {
    if (this.filter === f) return;
    this.filter = f;
    localStorage.setItem("ci.filter", f);
    cx.notify();
  }

  openFailure(r, cx) {
    this.inspect = r;
    this.failedJobs = null;
    this.inspectError = null;
    this.inspectLoading = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const jobs = await fetchFailedJobs(r.id, this.repo);
        if (this.inspect?.id === r.id) this.failedJobs = jobs;
      } catch (e) {
        if (this.inspect?.id === r.id) this.inspectError = String(e?.message ?? e);
      }
      if (this.inspect?.id === r.id) this.inspectLoading = false;
      cx.notify();
    });
  }

  triggerRerun(r, cx) {
    if (this.rerunning) return;
    this.rerunning = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await rerunFailed(r.id, this.repo);
        notify({ title: "Re-running failed jobs", body: `${r.workflow} on ${r.branch}` });
        this.inspect = null;
        this.refresh(cx);
      } catch (e) {
        this.inspectError = String(e?.message ?? e);
      }
      this.rerunning = false;
      cx.notify();
    });
  }

  statusMark(t, state, size = 7) {
    if (state === "running") {
      return svg(ORBIT).size(size + 4).flex_none().text_color(t.ansi3).spin(1100);
    }
    return div().size(size).flex_none().rounded_full().bg(stateColor(t, state));
  }

  renderInspect(t, mono) {
    const r = this.inspect;
    return v_flex().id("ci-inspect").size_full().bg(t.background)
      .child(h_flex().h(32).flex_none().px(10).gap(6).items_center().border_b(1).border_color(t.border)
        .child(h_flex().id("ci-back").h(22).px(6).gap(4).items_center().rounded(5).cursor_pointer()
          .text_size(11).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => { this.inspect = null; cx.notify(); })
          .child(svg(CHROME("chevron-left")).size(10))
          .child("CI"))
        .child(div().size(7).flex_none().rounded_full().bg(t.ansi1))
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).font_semibold().text_color(t.foreground)
          .child(`${r.workflow} · ${r.branch}`))
        .child(h_flex().id("ci-rerun").h(22).px(7).gap(4).items_center().rounded(5)
          .bg(tint(t.ansi3, 0.16)).text_size(10.5).font_medium().text_color(t.ansi3).cursor_pointer()
          .hover((s) => s.bg(tint(t.ansi3, 0.26)))
          .on_click((_e, cx) => this.triggerRerun(r, cx))
          .child(this.rerunning ? "Re-running…" : "Re-run failed"))
        .when(Boolean(r.url), (e) => e.child(h_flex().id("ci-open-url").h(22).px(7).gap(4).items_center().rounded(5)
          .bg(tint(t.accent, 0.14)).text_size(10.5).font_medium().text_color(t.accent).cursor_pointer()
          .hover((s) => s.bg(tint(t.accent, 0.24)))
          .on_click((_e, cx) => cx.open_url(r.url))
          .child("Logs").child(svg(GIT_ICON("open")).size(10)))))
      .child(div().flex_1().min_h(0).relative()
        .child(v_flex().id("ci-fail-scroll").absolute().inset_0().overflow_y_scroll().px(10).py(8).gap(6)
          .when(this.inspectLoading, (e) => e.child(div().text_size(11.5).text_color(t.dim).child("Loading failed jobs…")))
          .when(Boolean(this.inspectError), (e) => e.child(div().text_size(11.5).text_color(t.ansi1).child(this.inspectError)))
          .when(!this.inspectLoading && Array.isArray(this.failedJobs) && !this.failedJobs.length, (e) =>
            e.child(div().text_size(11.5).text_color(t.dim).child("No failed job details returned. Open Logs in GitHub.")))
          .when(Array.isArray(this.failedJobs) && this.failedJobs.length > 0, (e) => e.children(this.failedJobs.map((j, idx) =>
            v_flex().id(`ci-job-${idx}`).px(9).py(6).gap(3).rounded(6)
              .bg(tint(t.ansi1, 0.08)).border(1).border_color(tint(t.ansi1, 0.22))
              .child(h_flex().gap(6).items_center()
                .child(div().size(6).rounded_full().bg(t.ansi1))
                .child(div().text_size(11.5).font_semibold().text_color(t.foreground).child(j.name)))
              .when(j.steps.length > 0, (el) => el.child(v_flex().pl(12).gap(2)
                .children(j.steps.map((st) => div().font_family(mono).text_size(10.5).text_color(t.ansi1).child(`✕ ${st}`)))))))))
        .child(Scrollbar.vertical("ci-fail-scroll").absolute().inset_0()));
  }

  renderCard(t, group, idx, spList, mono) {
    const { key, rest } = splitBranch(group.branch);
    const matched = spList.find((s) => s.branch && s.branch === group.branch) ?? null;
    const sc = stateColor(t, group.state);
    const borderTint = group.state === "fail" ? tint(t.ansi1, 0.35)
      : group.state === "running" ? tint(t.ansi3, 0.35)
      : tint(t.foreground, 0.08);
    return v_flex().id(`ci-card-${idx}`).w(252).h_full().flex_none().rounded(7).overflow_hidden()
      .bg(tint(t.foreground, 0.025)).border(1).border_color(borderTint)
      .child(h_flex().h(30).flex_none().px(8).gap(5).items_center()
        .bg(tint(sc, 0.07)).border_b(1).border_color(tint(t.foreground, 0.06))
        .child(this.statusMark(t, group.state, 7))
        .when(Boolean(key), (e) => e.child(div().flex_none().px(4).h(15).flex().items_center().rounded(3)
          .bg(tint(t.foreground, 0.08)).font_family(mono).text_size(9.5).text_color(t.foreground).child(key)))
        .child(div().flex_1().min_w(0).truncate().text_size(11).font_medium().text_color(t.foreground)
          .tooltip(group.branch).child(rest))
        .when(Boolean(matched), (e) => e.child(div().id(`ci-sp-${idx}`).size(16).flex_none().flex().items_center().justify_center()
          .rounded(4).cursor_pointer().hover((s) => s.bg(t.hover)).tooltip(`Switch to space: ${matched.name}`)
          .on_click(() => run("space.select", { id: matched.id }))
          .child(div().size(6).rounded_full().bg(t.accent))))
        .child(div().flex_none().text_size(10).text_color(t.dim).child(fmtAgo(group.updated))))
      .child(div().flex_1().min_h(0).relative()
        .child(v_flex().id(`ci-card-list-${idx}`).absolute().inset_0().overflow_y_scroll().p(5).gap(2)
          .children(group.runs.map((r, rIdx) => {
            const rc = stateColor(t, r.state);
            return h_flex().id(`ci-run-${idx}-${rIdx}`).h(22).flex_none().px(6).gap(6).items_center().rounded(5)
              .cursor_pointer().hover((s) => s.bg(t.hover))
              .tooltip(`${r.workflow}\n${r.state.toUpperCase()} · ${fmtDuration(r.durationSec)}\n${r.title}`)
              .on_click((_e, cx) => {
                if (r.state === "fail") this.openFailure(r, cx);
                else if (/^https:\/\//.test(r.url)) cx.open_url(r.url);
              })
              .child(this.statusMark(t, r.state, 6))
              .child(div().flex_1().min_w(0).truncate().text_size(11)
                .text_color(r.state === "fail" ? t.ansi1 : r.state === "running" ? t.foreground : t.muted)
                .child(r.workflow))
              .child(div().flex_none().text_size(10).text_color(r.state === "fail" ? rc : t.dim)
                .child(r.state === "fail" ? "Failed" : fmtDuration(r.durationSec)));
          })))
        .child(Scrollbar.vertical(`ci-card-list-${idx}`).absolute().inset_0()));
  }

  render(cx) {
    if (!checking() && !this.repo) return div().p(10).text_size(12).text_color(theme().muted).child(this.error ?? "");
    if (!checking() && !this.busy && !this.refreshQueued && Date.now() >= this.nextAt && app()?.visible !== false) {
      this.refreshQueued = true;
      cx.timer.after(0, (cx) => { this.refreshQueued = false; this.poll(cx); });
    }
    const t = theme();
    const mono = settings().font_family ?? "JetBrains Mono";
    if (this.inspect) return this.renderInspect(t, mono);

    const groups = groupByBranch(this.runs ?? [], this.filter);
    const spList = spaces();
    const failing = groups.filter((g) => g.state === "fail").length;
    const running = groups.filter((g) => g.state === "running").length;
    const summary = failing ? { text: `${failing} failing`, color: t.ansi1 }
      : running ? { text: `${running} running`, color: t.ansi3 }
      : groups.length ? { text: "All passing", color: t.ansi2 }
      : null;

    const pill = (id, label) => {
      const on = this.filter === id;
      return h_flex().id(`ci-f-${id}`).h(20).px(7).items_center().rounded(4).text_size(10.5).cursor_pointer()
        .when(on, (e) => e.bg(t.selected).font_medium().text_color(t.foreground))
        .when(!on, (e) => e.text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground)))
        .on_click((_e, cx) => this.setFilter(id, cx))
        .child(label);
    };

    const say = (text, color = t.dim) => div().px(10).py(12).text_size(11.5).text_color(color).child(text);

    return v_flex().id("ci-strip").size_full().bg(t.background)
      .child(h_flex().h(32).flex_none().px(10).gap(7).items_center().border_b(1).border_color(t.border)
        .child(div().text_size(12).font_semibold().text_color(t.foreground).child("Actions"))
        .child(div().px(5).h(16).flex().items_center().rounded(4).bg(tint(t.foreground, 0.06))
          .text_size(10).text_color(t.muted).child(this.repo?.split(/[\\/]/).filter(Boolean).pop() ?? ""))
        .when(Boolean(summary), (e) => e.child(h_flex().px(6).h(17).gap(4).items_center().rounded(8)
          .bg(tint(summary.color, 0.14)).text_size(10).font_medium().text_color(summary.color)
          .child(this.statusMark(t, failing ? "fail" : running ? "running" : "pass", 5))
          .child(summary.text)))
        .child(div().flex_1())
        .child(h_flex().p(2).gap(2).rounded(6).bg(tint(t.foreground, 0.05))
          .child(pill("active", "Active"))
          .child(pill("all", "All")))
        .child(h_flex().id("ci-refresh").size(22).items_center().justify_center().rounded(5).cursor_pointer()
          .text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .tooltip(this.error && this.runs ? `Last refresh failed: ${this.error}` : "Refresh workflow runs")
          .on_click((_e, cx) => this.refresh(cx, { manual: true }))
          .child(this.loading ? svg(GIT_ICON("fetch")).size(11).spin(900) : svg(GIT_ICON("fetch")).size(11))))
      .child(div().flex_1().min_h(0).relative()
        .child(this.error && !this.runs ? say(`Could not load runs: ${this.error}`, t.ansi1)
          : this.runs === null ? say("Loading GitHub Actions…")
          : !groups.length ? say("No matching workflow runs.")
          : h_flex().id("ci-cards").absolute().inset_0().overflow_x_scroll().p(8).gap(8)
              .children(groups.map((g, idx) => this.renderCard(t, g, idx, spList, mono)))));
  }
}
