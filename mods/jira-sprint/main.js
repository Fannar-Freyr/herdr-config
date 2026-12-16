import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, TextView } from "gpui-base";
import { spaces, theme, settings, run, openOverlay, checking, layout, panes, focused, setShared, window as app, appHome, readTextFile } from "herdr";
import { fetchSite, fetchSprint, fetchDetail, relativeTime } from "./jira.js";

const POLL = 120000;

function layoutVisible(node = layout()) {
  if (!node || typeof node !== "object" || node.hidden) return false;
  if (node.content?.mod === "jira-sprint") return true;
  if (node.type === "stack") {
    const active = (node.children ?? []).find((c) => c.id === node.active) ?? node.children?.[0];
    return layoutVisible(active);
  }
  return (node.children ?? []).some((c) => layoutVisible(c));
}
const CHROME = (name) => `mods/workspace-chrome/${name}.svg`;
const GIT_ICON = (name) => `mods/git-panel/${name}.svg`;
const tint = (c, a) => `${String(c).slice(0, 7)}${Math.round(a * 255).toString(16).padStart(2, "0")}`;

// Workflow ordering: ready/queued -> active development -> PR/review -> done.
function groupRank(status, category) {
  const s = status.toLowerCase();
  if (category === "done" || s === "done" || s === "closed") return 40;
  if (category === "new" || /\b(ready|todo|to do|open|backlog)\b/.test(s)) return 10;
  if (/develop|progress|doing|active/.test(s)) return 20;
  if (/pr|review|qa|test|verify/.test(s)) return 30;
  if (category === "indeterminate") return 35;
  return 15;
}

function statusColor(t, status, category) {
  const rank = groupRank(status, category);
  if (rank <= 15) return t.ansi3;
  if (rank === 20) return t.ansi4;
  if (rank < 40) return t.ansi5;
  return t.ansi2;
}

function typeColor(t, type) {
  const k = (type ?? "").toLowerCase();
  if (k === "bug") return t.ansi1;
  if (k === "story") return t.ansi2;
  if (k.includes("sub")) return t.ansi6;
  if (k === "epic") return t.ansi5;
  return t.ansi4;
}

function priorityBadge(t, priority) {
  const p = (priority ?? "").toLowerCase();
  if (p === "highest" || p === "blocker" || p === "critical") return { label: priority, color: t.ansi1 };
  if (p === "high") return { label: "High", color: t.ansi3 };
  return null;
}

export default class JiraSprint extends View {
  init(_props, cx) {
    this.scope = localStorage.getItem("jira.scope") || "mine";
    this.local = {};
    this.site = null;
    this.items = checking() ? [] : null;
    this.error = null;
    this.loading = false;
    this.req = 0;
    this.lastAt = 0;
    this.folded = new Set(JSON.parse(localStorage.getItem("jira.folded") ?? '["Done"]'));
    this.selected = null; // ticket key when viewing details
    this.details = new Map();
    this.detailError = null;
    this.detailLoading = false;
    if (checking()) return;
    if (this.shows()) this.refresh(cx);
    cx.timer.every(POLL, (cx) => { if (app()?.visible !== false && this.shows()) this.refresh(cx); });
  }

  async loadLocal() {
    try {
      const raw = await readTextFile(`${appHome()}/mods/jira-sprint/local.json`);
      if (raw) this.local = JSON.parse(raw);
    } catch {}
  }

  shows() {
    if (layoutVisible()) return true;
    const tab = focused()?.tab;
    return Boolean(tab) && panes().some((p) => p.tab === tab && p.mod === "jira-sprint");
  }

  refresh(cx, { force = false } = {}) {
    if (this.loading && !force) return;
    const req = ++this.req;
    this.loading = true;
    cx.notify();
    const scope = this.scope;
    cx.spawn(async (cx) => {
      try {
        await this.loadLocal();
        const [site, items] = await Promise.all([fetchSite(), fetchSprint(scope)]);
        if (site) this.site = site;
        if (req !== this.req || this.scope !== scope) return;
        this.items = items;
        const active = items.filter((i) => !/done|closed|resolved/i.test(i.status ?? "")).length;
        const blocked = items.filter((i) => /block/i.test(i.status ?? "")).length;
        setShared("jira.summary", { total: items.length, active, blocked, items: items.slice(0, 6).map((i) => `${i.key} ${i.status ?? ""}`.trim()) });
        this.error = null;
        this.lastAt = Date.now();
      } catch (e) {
        if (req !== this.req || this.scope !== scope) return;
        this.error = String(e?.message ?? e);
      } finally {
        if (req === this.req) {
          this.loading = false;
          cx.notify();
        }
      }
    });
  }

  setScope(scope, cx) {
    if (this.scope === scope) return;
    this.scope = scope;
    localStorage.setItem("jira.scope", scope);
    this.selected = null;
    this.items = null;
    this.error = null;
    this.refresh(cx, { force: true });
  }

  toggleFold(status, cx) {
    this.folded.has(status) ? this.folded.delete(status) : this.folded.add(status);
    localStorage.setItem("jira.folded", JSON.stringify([...this.folded]));
    cx.notify();
  }

  openTicket(key, cx) {
    this.selected = key;
    this.detailError = null;
    if (this.details.has(key)) { cx.notify(); return; }
    this.loadDetail(key, cx);
  }

  loadDetail(key, cx) {
    this.detailLoading = true;
    this.detailError = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const d = await fetchDetail(key);
        this.details.set(key, d);
        if (this.selected === key) this.detailError = null;
      } catch (e) {
        if (this.selected === key) this.detailError = String(e?.message ?? e);
      }
      if (this.selected === key) this.detailLoading = false;
      cx.notify();
    });
  }

  ticketUrl(key) {
    return this.site ? `${this.site}/browse/${key}` : null;
  }

  // Match a ticket key against open Herdr spaces (branch name or space name).
  matchSpace(key, spList) {
    const k = key.toLowerCase();
    return spList.find((s) =>
      (s.branch ?? "").toLowerCase().includes(k) || (s.name ?? "").toLowerCase().includes(k)) ?? null;
  }

  progressBar(t, items) {
    if (!items?.length) return null;
    let dev = 0, rev = 0, todo = 0, done = 0;
    for (const it of items) {
      const r = groupRank(it.status, it.category);
      if (r <= 15) todo++;
      else if (r === 20) dev++;
      else if (r < 40) rev++;
      else done++;
    }
    const total = items.length;
    const pct = (n) => `${(n / total) * 100}%`;
    const active = dev + rev;
    return v_flex().flex_none().px(12).pb(8).gap(5)
      .child(h_flex().items_center().justify_between().text_size(10.5).text_color(t.dim)
        .child(h_flex().gap(8).items_center()
          .child(div().text_color(t.muted).child(`${done}/${total} done`))
          .when(active > 0, (e) => e.child(div().child(`${active} active`)))
          .when(todo > 0, (e) => e.child(div().child(`${todo} queued`))))
        .child(div().font_medium().text_color(t.muted).child(`${Math.round((done / total) * 100)}%`)))
      .child(h_flex().id("jira-progress").h(5).w_full().rounded(3).overflow_hidden().bg(tint(t.foreground, 0.08)).gap(1)
        .when(done > 0, (e) => e.child(div().id("jp-done").h_full().w(pct(done)).bg(t.ansi2)
          .transition("width", { duration: 380, easing: "ease-out" }).tooltip(`${done} Done`)))
        .when(rev > 0, (e) => e.child(div().id("jp-rev").h_full().w(pct(rev)).bg(t.ansi5)
          .transition("width", { duration: 380, easing: "ease-out" }).tooltip(`${rev} In PR / Review`)))
        .when(dev > 0, (e) => e.child(div().id("jp-dev").h_full().w(pct(dev)).bg(t.ansi4)
          .transition("width", { duration: 380, easing: "ease-out" }).tooltip(`${dev} In Development`)))
        .when(todo > 0, (e) => e.child(div().id("jp-todo").h_full().w(pct(todo)).bg(tint(t.ansi3, 0.55))
          .transition("width", { duration: 380, easing: "ease-out" }).tooltip(`${todo} Ready / To Do`))));
  }

  renderCard(t, item, spList, mono) {
    const tc = typeColor(t, item.type);
    const prio = priorityBadge(t, item.priority);
    const matched = this.matchSpace(item.key, spList);
    const done = item.category === "done";
    const url = this.ticketUrl(item.key);
    return v_flex().id(`jira-card-${item.key}`).flex_none().px(9).py(7).gap(4).rounded(7)
      .bg(tint(t.foreground, done ? 0.015 : 0.028))
      .border(1).border_color(tint(t.foreground, done ? 0.05 : 0.075))
      .cursor_pointer().hover((s) => s.bg(t.hover).border_color(tint(t.foreground, 0.16)))
      .on_click((_e, cx) => this.openTicket(item.key, cx))
      .child(h_flex().gap(5).items_center().min_w(0)
        .child(div().flex_none().px(5).h(16).flex().items_center().gap(4).rounded(4)
          .bg(tint(tc, 0.14)).text_size(10).font_medium().text_color(tc)
          .child(div().size(5).rounded_full().bg(tc))
          .child(item.type))
        .child(div().id(`jira-key-${item.key}`).flex_none().px(5).h(16).flex().items_center().rounded(4)
          .bg(tint(t.foreground, 0.06)).font_family(mono).text_size(10).text_color(t.muted)
          .when(Boolean(url), (el) => el.cursor_pointer()
            .hover((s) => s.bg(tint(t.accent, 0.18)).text_color(t.accent))
            .tooltip(`Open ${item.key} in Jira`)
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .on_click((_e, cx) => { cx.stop_propagation(); cx.open_url(url); }))
          .child(item.key))
        .when(Boolean(matched), (e) => e.child(h_flex().id(`jira-sp-${item.key}`).flex_shrink(1).min_w(0)
          .px(5).h(16).gap(4).items_center().rounded(4).bg(tint(t.ansi2, 0.14)).text_size(10).font_medium().text_color(t.ansi2)
          .cursor_pointer().hover((s) => s.bg(tint(t.ansi2, 0.24)))
          .tooltip(`Switch to space: ${matched.name}`)
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => { cx.stop_propagation(); run("space.select", { id: matched.id }); })
          .child(div().size(5).flex_none().rounded_full().bg(t.ansi2))
          .child(div().min_w(0).truncate().child(matched.name))))
        .child(div().flex_1())
        .when(Boolean(prio), (e) => e.child(div().flex_none().px(5).h(16).flex().items_center().rounded(4)
          .bg(tint(prio.color, 0.14)).text_size(9.5).font_medium().text_color(prio.color).child(prio.label))))
      .child(div().min_w(0).text_size(12).font_medium()
        .text_color(done ? t.muted : t.foreground).child(item.summary))
      .when(this.scope === "all" && Boolean(item.assignee), (e) => e.child(
        div().text_size(10.5).text_color(t.dim).truncate().child(item.assignee)));
  }

  renderDetail(t, spList, mono) {
    const key = this.selected;
    const base = (this.items ?? []).find((x) => x.key === key);
    const d = this.details.get(key);
    const item = d ?? base ?? { key, summary: "", status: "", category: "undefined", type: "", priority: "" };
    const url = this.ticketUrl(key);
    const matched = this.matchSpace(key, spList);
    const activeSpace = spList.find((s) => s.active) ?? spList[0];
    const sc = statusColor(t, item.status, item.category);
    const tc = typeColor(t, item.type);
    const prio = priorityBadge(t, item.priority);

    return v_flex().id("jira-detail").size_full().bg(t.background)
      .child(h_flex().h(36).flex_none().px(10).gap(6).items_center().border_b(1).border_color(t.border)
        .child(h_flex().id("jira-back").h(24).px(7).gap(4).items_center().rounded(6).cursor_pointer()
          .text_size(11.5).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => { this.selected = null; cx.notify(); })
          .child(svg(CHROME("chevron-left")).size(11))
          .child("Sprint"))
        .child(div().font_family(mono).text_size(11.5).font_semibold().text_color(t.foreground).child(key))
        .child(div().flex_1())
        .child(h_flex().id("jira-detail-reload").size(24).items_center().justify_center().rounded(6).cursor_pointer()
          .text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("Refresh ticket")
          .on_click((_e, cx) => this.loadDetail(key, cx))
          .child(this.detailLoading ? svg(GIT_ICON("fetch")).size(12).spin(900) : svg(GIT_ICON("fetch")).size(12)))
        .when(Boolean(url), (e) => e.child(h_flex().id("jira-open-web").h(24).px(8).gap(4).items_center().rounded(6)
          .bg(tint(t.accent, 0.14)).text_size(11).font_medium().text_color(t.accent).cursor_pointer()
          .hover((s) => s.bg(tint(t.accent, 0.24)))
          .on_click((_e, cx) => cx.open_url(url))
          .child("Jira")
          .child(svg(GIT_ICON("open")).size(11)))))
      .child(div().flex_1().min_h(0).relative()
        .child(v_flex().id("jira-detail-scroll").absolute().inset_0().overflow_y_scroll().px(12).py(10).gap(10)
          .child(div().text_size(14).font_semibold().text_color(t.foreground).child(item.summary || key))
          .child(h_flex().flex_wrap().gap(5).items_center()
            .when(Boolean(item.status), (e) => e.child(div().px(6).h(19).flex().items_center().gap(5).rounded(5)
              .bg(tint(sc, 0.16)).text_size(10.5).font_medium().text_color(sc)
              .child(div().size(5).rounded_full().bg(sc)).child(item.status)))
            .when(Boolean(item.type), (e) => e.child(div().px(6).h(19).flex().items_center().rounded(5)
              .bg(tint(tc, 0.14)).text_size(10.5).font_medium().text_color(tc).child(item.type)))
            .when(Boolean(prio), (e) => e.child(div().px(6).h(19).flex().items_center().rounded(5)
              .bg(tint(prio.color, 0.14)).text_size(10.5).font_medium().text_color(prio.color).child(prio.label)))
            .children((d?.labels ?? []).map((lbl) =>
              div().px(6).h(19).flex().items_center().rounded(5).bg(tint(t.foreground, 0.07))
                .text_size(10).text_color(t.muted).child(lbl))))
          .child(h_flex().gap(6).items_center()
            .when(Boolean(matched), (e) => e.child(h_flex().id("jira-go-space").h(26).px(9).gap(5).items_center().rounded(6)
              .bg(tint(t.ansi2, 0.16)).text_size(11.5).font_medium().text_color(t.ansi2).cursor_pointer()
              .hover((s) => s.bg(tint(t.ansi2, 0.26)))
              .on_click(() => run("space.select", { id: matched.id }))
              .child(div().size(6).rounded_full().bg(t.ansi2))
              .child(`Open space: ${matched.name}`)))
            .when(!matched && Boolean(this.local.worktreeRepo), (e) => e.child(h_flex().id("jira-new-wt").h(26).px(9).gap(5).items_center().rounded(6)
              .bg(tint(t.foreground, 0.08)).text_size(11.5).font_medium().text_color(t.foreground).cursor_pointer()
              .hover((s) => s.bg(t.hover))
              .on_click(() => openOverlay({
                mod: "my-worktree", kind: "dialog", width: 460, height: 340,
                props: { folder: this.local.worktreeRepo, machine: null, action: "new", base: "default", layout: true, prefill: `${key}/` },
              }))
              .child("+ New worktree"))))
          .when(Boolean(d?.assignee || d?.updated), (e) => e.child(h_flex().gap(8).text_size(11).text_color(t.dim)
            .when(Boolean(d?.assignee), (el) => el.child(d.assignee))
            .when(Boolean(d?.updated), (el) => el.child(`Updated ${relativeTime(d.updated)}`))))
          .child(div().h(1).w_full().bg(t.border))
          .when(this.detailLoading && !d, (e) => e.child(div().py(8).text_size(12).text_color(t.dim).child("Loading ticket details…")))
          .when(Boolean(this.detailError), (e) => e.child(div().py(6).text_size(11.5).text_color(t.ansi1).child(this.detailError)))
          .when(Boolean(d), (e) => e.child(v_flex().gap(10)
            .child(d.description
              ? div().text_size(12).text_color(t.foreground)
                  .child(TextView.markdown(`jira-md-${key}`, d.description).selectable(true).raw_html(false))
              : div().text_size(12).text_color(t.dim).child("No description."))
            .when((d.comments?.length ?? 0) > 0, (el) => el.child(v_flex().gap(6).pt(6)
              .child(div().h(1).w_full().bg(t.border))
              .child(div().pt(4).text_size(11).font_semibold().text_color(t.muted).child(`Recent comments (${d.comments.length})`))
              .children(d.comments.map((c, idx) =>
                v_flex().p(8).gap(4).rounded(6).bg(tint(t.foreground, 0.03)).border(1).border_color(tint(t.foreground, 0.06))
                  .child(h_flex().justify_between().text_size(10.5)
                    .child(div().font_medium().text_color(t.foreground).child(c.author))
                    .child(div().text_color(t.dim).child(relativeTime(c.created))))
                  .child(div().text_size(11.5).text_color(t.muted)
                    .child(TextView.markdown(`jira-cm-${key}-${idx}`, c.body || "_Empty comment_").selectable(true).raw_html(false))))))))))
        .child(Scrollbar.vertical("jira-detail-scroll").absolute().inset_0()));
  }

  render(cx) {
    if (!checking() && !this.loading && !this.refreshQueued && (this.items === null || Date.now() - this.lastAt >= POLL)) {
      this.refreshQueued = true;
      cx.timer.after(0, (cx) => { this.refreshQueued = false; if (this.shows()) this.refresh(cx); });
    }
    const t = theme();
    const mono = settings().font_family ?? "JetBrains Mono";
    const spList = spaces();
    if (this.selected) return this.renderDetail(t, spList, mono);

    const pill = (id, label) => {
      const on = this.scope === id;
      return h_flex().id(`jira-scope-${id}`).h(22).px(8).items_center().rounded(5).text_size(11).cursor_pointer()
        .when(on, (e) => e.bg(t.selected).font_medium().text_color(t.foreground))
        .when(!on, (e) => e.text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground)))
        .on_click((_e, cx) => this.setScope(id, cx))
        .child(label);
    };

    const grouped = new Map();
    for (const it of this.items ?? []) {
      if (!grouped.has(it.status)) grouped.set(it.status, { status: it.status, category: it.category, items: [] });
      grouped.get(it.status).items.push(it);
    }
    const groups = [...grouped.values()].sort((a, b) =>
      groupRank(a.status, a.category) - groupRank(b.status, b.category) || a.status.localeCompare(b.status));

    const say = (text, color = t.dim) => div().px(12).py(12).text_size(12).text_color(color).child(text);
    const body = this.error && !this.items ? [say(`Could not load sprint: ${this.error}`, t.ansi1)]
      : this.items === null ? [say("Loading active sprint…")]
      : !groups.length ? [say(this.scope === "mine" ? "No tickets assigned to you in the active sprint." : "No tickets in the active sprint.")]
      : groups.map((g) => {
          const folded = this.folded.has(g.status);
          const sc = statusColor(t, g.status, g.category);
          return v_flex().flex_none().gap(5)
            .child(h_flex().id(`jira-grp-${g.status}`).h(24).px(4).gap(6).items_center().rounded(5).cursor_pointer()
              .hover((s) => s.bg(t.hover))
              .on_click((_e, cx) => this.toggleFold(g.status, cx))
              .child(svg(CHROME(folded ? "chevron-right" : "chevron-down")).size(10).flex_none().text_color(t.dim))
              .child(div().size(6).flex_none().rounded_full().bg(sc))
              .child(div().flex_1().min_w(0).truncate().text_size(11).font_semibold().text_color(t.muted).child(g.status))
              .child(div().px(6).h(16).flex().items_center().rounded(8).bg(tint(sc, 0.14))
                .text_size(10).font_semibold().text_color(sc).child(String(g.items.length))))
            .when(!folded, (e) => e.child(v_flex().gap(5).children(g.items.map((it) => this.renderCard(t, it, spList, mono)))));
        });

    return v_flex().id("jira-sprint").size_full().bg(t.background)
      .child(h_flex().h(36).flex_none().px(12).gap(6).items_center()
        .child(div().text_size(12.5).font_semibold().text_color(t.foreground).child("Sprint"))
        .when(Boolean(this.local.boardUrl), (e) => e.child(h_flex().id("jira-board-link").size(22).items_center().justify_center().rounded(5).cursor_pointer()
          .text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.accent))
          .tooltip(this.local.boardLabel || "Open board in Jira")
          .on_click((_e, cx) => cx.open_url(this.local.boardUrl))
          .child(svg(GIT_ICON("open")).size(12))))
        .child(div().flex_1())
        .child(h_flex().p(2).gap(2).rounded(7).bg(tint(t.foreground, 0.05))
          .child(pill("mine", "Mine"))
          .child(pill("all", "All")))
        .child(h_flex().id("jira-refresh").size(24).items_center().justify_center().rounded(6).cursor_pointer()
          .text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .tooltip(this.error && this.items ? `Last refresh failed: ${this.error}` : "Refresh sprint")
          .on_click((_e, cx) => this.refresh(cx))
          .child(this.loading ? svg(GIT_ICON("fetch")).size(12).spin(900) : svg(GIT_ICON("fetch")).size(12))))
      .when(Boolean(this.items?.length), (e) => e.child(this.progressBar(t, this.items)))
      .child(div().flex_none().h(1).bg(t.border))
      .child(div().flex_1().min_h(0).relative()
        .child(v_flex().id("jira-list").absolute().inset_0().overflow_y_scroll().px(8).py(8).gap(10).children(body))
        .child(Scrollbar.vertical("jira-list").absolute().inset_0()));
  }
}
