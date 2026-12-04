// A rich hover card for a pull request, opened by git-panel as a popup beside the pointer.
// props: { pr: the git-panel row ({ url, number, title, repo, author, draft, updated, review, checks }), on }.
// It shows the row at once, then the details from `gh pr view` (cached per URL for a minute).
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, props, theme, closeOverlay, shared, setShared, settings } from "herdr";

const FIELDS = "additions,deletions,changedFiles,headRefName,baseRefName,latestReviews,reviewRequests,statusCheckRollup,labels,comments,body,createdAt";
const KEEP = 60000;
const cache = new Map();

function ago(sec) {
  const s = Math.max(0, Date.now() / 1000 - sec);
  return s < 60 ? "now" : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86400)}d`;
}

// A check's state, from a CheckRun (status, conclusion) or a StatusContext (state).
function checkState(c) {
  const v = (c.conclusion || c.state || c.status || "").toUpperCase();
  if (["SUCCESS", "NEUTRAL", "SKIPPED"].includes(v)) return "pass";
  if (["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"].includes(v)) return "fail";
  return "running";
}

// The description's first prose lines: no headings, comments, images or template boilerplate.
function excerpt(body) {
  const lines = (body ?? "").replace(/<!--[\s\S]*?-->/g, "").split("\n").map((l) => l.trim())
    .filter((l) => l && !/^#|^!\[|^\*\*.*\*\*:?|^---|^\|/.test(l));
  return lines.slice(0, 3).join(" ").replace(/\*\*|__|`/g, "").slice(0, 240);
}

async function load(url, on) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < KEEP) return hit.data;
  const r = await exec("gh", ["pr", "view", url, "--json", FIELDS], { on, timeout: 20000 });
  if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || "gh failed");
  const data = JSON.parse(r.stdout.slice(r.stdout.indexOf("{")));
  cache.set(url, { at: Date.now(), data });
  return data;
}

export default class PrCard extends View {
  init(_p, cx) {
    const { pr, on } = props() ?? {};
    this.d = null; this.error = null;
    if (!pr?.url) return;
    const hit = cache.get(pr.url);
    if (hit) { this.d = hit.data; this.cached = true; }
    cx.spawn(async (cx) => {
      try { this.d = await load(pr.url, on); } catch (e) { this.error = String(e?.message ?? e); }
      cx.notify();
    });
  }

  // Esc, a click beside it, or follow(): either way the panel learns it is gone.
  close() {
    if (shared("pr-card.open")?.id === props()?.overlay) setShared("pr-card.open", null);
  }

  // Closes once the pointer leaves the row it was opened for.
  follow(e) {
    const r = props()?.row, { x, y } = e.position;
    if (!r || this.closed) return;
    if (x >= r.x - 1 && x <= r.x + r.width + 1 && y >= r.y - 1 && y <= r.y + r.height + 1) return;
    this.closed = true;
    if (shared("pr-card.open")?.id === props().overlay) setShared("pr-card.open", null);
    setShared("pr-card.closed", Date.now());
    closeOverlay(props().overlay);
  }

  // The part that changes when details arrive: its box slides to the new content's measured
  // height (the popup follows it), and new content fades in once measured. Details already
  // cached when the card opened are just shown.
  grow(content, key) {
    if (this.cached) return content;
    const zoom = settings().zoom ?? 1, ease = { duration: 260, easing: "ease-out" };
    // The first content (the loading line) shows at its own height: it's what the slide starts from.
    const first = this.firstKey ??= key, h = this.heights?.[key];
    return div().id("pr-card-grow").w_full().overflow_hidden()
      .when(key !== first, (el) => el.h(h ?? this.lastHeight ?? 0).transition("height", ease))
      .child(div().id(`pr-card-${key}`).w_full().flex_none().opacity(h === undefined && key !== first ? 0 : 1).transition("opacity", ease)
        .on_size_change((size, cx) => {
          const px = size.height / zoom;
          this.heights = { ...this.heights, [key]: px };
          this.lastHeight = px;
          cx.notify();
        })
        .child(content));
  }

  pill(t, text, color, bg) {
    return div().flex_none().px(6).h(18).rounded(5).flex().items_center().text_size(10.5).font_medium()
      .text_color(color).bg(bg ?? color + "22").child(text);
  }

  section(t, title, body) {
    return v_flex().gap(5).child(div().text_size(10).font_semibold().text_color(t.dim).child(title.toUpperCase())).child(body);
  }

  reviews(t) {
    const d = this.d, seen = new Set(), out = [];
    const mark = { APPROVED: ["✓", t.ansi2], CHANGES_REQUESTED: ["✕", t.ansi1], COMMENTED: ["💬", t.muted], DISMISSED: ["–", t.dim] };
    for (const r of d.latestReviews ?? []) {
      const who = r.author?.login; if (!who || seen.has(who)) continue; seen.add(who);
      const [m, c] = mark[r.state] ?? ["•", t.dim];
      out.push(h_flex().gap(4).items_center().px(6).h(20).rounded(10).bg(t.raised)
        .child(div().text_size(11).text_color(c).child(m)).child(div().text_size(11).text_color(t.foreground).child(who)));
    }
    for (const q of d.reviewRequests ?? []) {
      const who = q.login ?? q.name ?? q.slug; if (!who || seen.has(who)) continue; seen.add(who);
      out.push(h_flex().gap(4).items_center().px(6).h(20).rounded(10).border(1).border_color(t.border)
        .child(div().size(6).rounded(3).bg(t.working)).child(div().text_size(11).text_color(t.muted).child(who)));
    }
    return out.length ? this.section(t, "Reviews", h_flex().flex_wrap().gap(4).children(out)) : null;
  }

  checks(t) {
    const all = this.d.statusCheckRollup ?? [];
    if (!all.length) return null;
    const n = { pass: 0, fail: 0, running: 0 };
    for (const c of all) n[checkState(c)]++;
    const color = { pass: t.ansi2, fail: t.ansi1, running: t.working };
    const bar = h_flex().h(5).w_full().rounded(3).overflow_hidden().bg(t.raised).children(
      ["fail", "running", "pass"].filter((k) => n[k]).map((k) => div().h_full().flex_grow(n[k]).bg(color[k])));
    const words = ["pass", "fail", "running"].filter((k) => n[k])
      .map((k) => div().text_color(color[k]).child(`${n[k]} ${k === "pass" ? "passed" : k === "fail" ? "failed" : "running"}`));
    const failed = all.filter((c) => checkState(c) === "fail").slice(0, 3)
      .map((c) => h_flex().gap(5).items_center().min_w(0).child(div().text_color(t.ansi1).child("✕"))
        .child(div().truncate().text_color(t.muted).child(c.name || c.context || "check")));
    return this.section(t, `Checks · ${all.length}`, v_flex().gap(5).child(bar)
      .child(h_flex().gap(8).text_size(11).children(words)).children(failed));
  }

  render() {
    const t = theme(), { pr } = props() ?? {};
    if (!pr) return div();
    const d = this.d;
    const decision = { APPROVED: ["Approved", t.ansi2], CHANGES_REQUESTED: ["Changes requested", t.ansi1], REVIEW_REQUIRED: ["Review required", t.muted] }[pr.review];
    const text = d && excerpt(d.body);
    return v_flex().id("pr-card").w(360).p(14)
      .on_window_mouse_move((e) => this.follow(e)).gap(12).text_size(12.5).text_color(t.foreground)
      .child(h_flex().gap(8).items_start()
        .child(svg(`mods/git-panel/${pr.draft ? "pr-draft" : "pr-open"}.svg`).size(16).mt(1).flex_none().text_color(pr.draft ? t.dim : t.ansi2))
        .child(v_flex().flex_1().min_w(0).gap(3)
          .child(div().font_semibold().child(pr.title))
          .child(div().text_size(11).text_color(t.dim).child(`${pr.repo} #${pr.number} · ${pr.author} · updated ${ago(pr.updated)}`))))
      .child(h_flex().flex_wrap().gap(5)
        .child(this.pill(t, pr.draft ? "Draft" : "Open", pr.draft ? t.muted : t.ansi2))
        .when(Boolean(decision), (e) => e.child(this.pill(t, decision[0], decision[1])))
        .when(Boolean(d), (e) => e.children((d.labels ?? []).slice(0, 4).map((l) => this.pill(t, l.name, t.foreground, `#${l.color}55`)))))
      .child(this.grow(d ? v_flex().gap(12)
        .child(h_flex().gap(6).items_center().text_size(11).min_w(0)
          .child(div().flex_shrink(1).min_w(0).truncate().px(5).rounded(4).bg(t.raised).text_color(t.muted).child(d.headRefName))
          .child(div().flex_none().text_color(t.dim).child("→"))
          .child(div().flex_shrink(1).min_w(0).truncate().px(5).rounded(4).bg(t.raised).text_color(t.muted).child(d.baseRefName)))
        .child(h_flex().gap(10).text_size(11.5)
          .child(div().text_color(t.ansi2).child(`+${d.additions}`))
          .child(div().text_color(t.ansi1).child(`−${d.deletions}`))
          .child(div().text_color(t.muted).child(`${d.changedFiles} file${d.changedFiles === 1 ? "" : "s"}`))
          .child(div().text_color(t.muted).child(`${d.comments?.length ?? 0} comment${d.comments?.length === 1 ? "" : "s"}`)))
        .when(Boolean(text), (e) => e.child(div().text_size(11.5).text_color(t.muted).child(text)))
        .when(Boolean(this.reviews(t)), (e) => e.child(this.reviews(t)))
        .when(Boolean(this.checks(t)), (e) => e.child(this.checks(t)))
        : this.error ? div().text_size(11).text_color(t.ansi1).child(this.error)
        : div().text_size(11).text_color(t.dim).child("Reading details…"), d ? "details" : this.error ? "error" : "loading"))
      .child(div().text_size(10.5).text_color(t.dim).child("Click the row to open on GitHub"));
  }
}
