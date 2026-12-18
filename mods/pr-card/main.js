// A rich hover card for a pull request, opened by git-panel as a popup beside the pointer.
// props: { pr: the git-panel row ({ url, number, title, repo, author, draft, updated, review, checks }), on }.
// It shows the row at once, then details cached per machine and PR revision.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, props, theme, closeOverlay, shared, setShared, settings } from "herdr";
import { checkState } from "./checks.js";
import { freshness, threadTip } from "./freshness.js";

const FIELDS = "additions,deletions,changedFiles,headRefName,baseRefName,latestReviews,reviewRequests,statusCheckRollup,labels,comments,body,createdAt,headRefOid,mergeable,mergeStateStatus,reviews,isDraft,reviewDecision,state";
const KEEP = 60000;
const cache = new Map();
const pending = new Map();

function ago(sec) {
  const s = Math.max(0, Date.now() / 1000 - sec);
  return s < 60 ? "now" : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86400)}d`;
}

// The description's first prose lines: no headings, comments, images or template boilerplate.
function excerpt(body) {
  const lines = (body ?? "").replace(/<!--[\s\S]*?-->/g, "").split("\n").map((l) => l.trim())
    .filter((l) => l && !/^#|^!\[|^\*\*.*\*\*:?|^---|^\|/.test(l));
  return lines.slice(0, 3).join(" ").replace(/\*\*|__|`/g, "").slice(0, 240);
}

async function load(pr, on) {
  const r = await exec("gh", ["pr", "view", pr.url, "--json", FIELDS], { on, timeout: 20000 });
  if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || "gh failed");
  const { reviews = [], ...data } = JSON.parse(r.stdout.slice(r.stdout.indexOf("{")));
  if (pr.viewer) {
    const last = reviews.filter((r) => r.author?.login === pr.viewer && r.submittedAt && r.state !== "PENDING")
      .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt))[0];
    if (reviews.length >= 100) data.since = "Review history too long to compare";
    else if (last) data.reviewed = last.commit?.oid ?? null;
  }
  return data;
}

async function sinceReview(pr, d, on) {
  const from = d.reviewed, to = d.headRefOid;
  const unavailable = "Review comparison unavailable";
  if (!from || !to) return unavailable;
  if (from === to) return "No new commits since your review";
  try {
    const r = await exec("gh", ["api", `repos/${pr.repo}/compare/${from}...${to}?per_page=1`,
      "--jq", "{status, ahead_by, files: (.files | length)}"], { on, timeout: 10000 });
    if (r.code !== 0) return unavailable;
    const { status, ahead_by: commits, files } = JSON.parse(r.stdout);
    // GitHub compares from the merge base, not the reviewed tree after a rebase.
    if (status === "diverged" || status === "behind") return "History rewritten since your review";
    if (status !== "ahead" || !Number.isInteger(commits) || !Number.isInteger(files)) return unavailable;
    return `Since your review: ${commits} commit${commits === 1 ? "" : "s"} · ${files}${files >= 300 ? "+" : ""} file${files === 1 ? "" : "s"}`;
  } catch { return unavailable; }
}

function readiness(pr, d) {
  if (d.state !== "OPEN") return d.state === "MERGED" ? "Merged" : "Not open";
  if (d.isDraft) return "Draft";
  if (d.mergeable === "CONFLICTING" || d.mergeStateStatus === "DIRTY") return "Conflicts";
  if (d.reviewDecision === "CHANGES_REQUESTED") return "Changes requested";
  if (d.reviewDecision === "REVIEW_REQUIRED") return "Review required";
  if (d.mergeStateStatus === "BEHIND") return "Update branch";
  if (d.mergeStateStatus === "BLOCKED") return "Blocked";
  if (pr.oid !== d.headRefOid) return "Head changed";
  if (pr.unresolved) return "Open threads";
  if (pr.checks === "fail" || d.mergeStateStatus === "UNSTABLE") return "Checks failed";
  if (pr.checks === "running") return "Checks pending";
  if (pr.incomplete) return "Thread count incomplete";
  return d.mergeable === "MERGEABLE" && d.mergeStateStatus === "CLEAN" ? "Ready to merge" : "Readiness unknown";
}

export default class PrCard extends View {
  sync(pr, on, cx) {
    const key = JSON.stringify([on ?? null, pr.url]);
    const revision = JSON.stringify([pr.viewer, pr.oid, pr.updated, pr.checks, pr.review, pr.reviewing, pr.unresolved, pr.incomplete, shared("prs.refresh")]);
    if (this.revision === revision) return;
    this.releaseRequest();
    this.revision = revision;
    this.error = null;
    if (this.d && this.d.headRefOid !== pr.oid) { this.d = null; this.at = null; }
    const ttl = pr.checks === "running" || pr.reviewing ? 15000 : KEEP;
    const hit = cache.get(key);
    if (hit?.revision === revision) {
      this.d = hit.data; this.cached = true; this.at = hit.at;
      if (Date.now() - hit.at < ttl) return;
    }
    cx.spawn(async (cx) => {
      await cx.sleep(0);
      // A popup's tasks die with it. Wait on the owner, not on its promise.
      while (this.revision === revision && pending.get(key)?.revision === revision) await cx.sleep(40);
      if (this.revision !== revision) return;
      const ready = cache.get(key);
      if (ready?.revision === revision && Date.now() - ready.at < ttl) {
        this.d = ready.data; this.at = ready.at;
        cx.notify();
        return;
      }
      const request = this.request = { key, revision };
      pending.set(key, request);
      try {
        const data = await load(pr, on);
        if (this.revision !== revision) return;
        this.d = data; this.at = Date.now();
        if (data.reviewed !== undefined) {
          cx.notify();
          data.since = await sinceReview(pr, data, on);
        }
        if (pending.get(key) === request) {
          cache.delete(key);
          cache.set(key, { at: this.at, revision, data });
          if (cache.size > 32) cache.delete(cache.keys().next().value);
        }
      } catch (e) { if (this.revision === revision) this.error = String(e?.message ?? e); }
      finally { if (this.request === request) this.releaseRequest(); }
      cx.notify();
    });
  }

  releaseRequest() {
    if (this.request && pending.get(this.request.key) === this.request) pending.delete(this.request.key);
  }

  // Esc, a click beside it, or follow(): either way the panel learns it is gone.
  close() {
    this.releaseRequest();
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

  render(cx) {
    const t = theme(), { pr: original, on, at, stale } = props() ?? {};
    if (!original?.url) return div();
    const inbox = shared("git-panel.prs");
    const latest = inbox && inbox.on === (on ?? null) && inbox.at >= at;
    const row = latest && inbox.items?.[`${original.repo}#${original.number}`];
    const pr = row?.url === original.url ? { ...original, ...row } : original;
    this.sync(pr, on, cx);
    const list = freshness(latest ? inbox.at : at, latest ? inbox.stale : stale);
    const details = freshness(this.at, this.error);
    const outdated = list.stale || details.stale || (latest && !row);
    const d = this.d;
    const decision = { APPROVED: ["Approved", t.ansi2], CHANGES_REQUESTED: ["Changes requested", t.ansi1], REVIEW_REQUIRED: ["Review required", t.muted] }[d ? d.reviewDecision : pr.review];
    const ready = d && (outdated ? "Stale" : readiness(pr, d));
    const text = d && excerpt(d.body);
    const reviews = d && this.reviews(t), checks = d && this.checks(t);
    return v_flex().id("pr-card").w(360).p(14)
      .on_window_mouse_move((e) => this.follow(e)).gap(12).text_size(12.5).text_color(t.foreground)
      .child(h_flex().gap(8).items_start()
        .child(svg(`mods/git-panel/${pr.draft ? "pr-draft" : "pr-open"}.svg`).size(16).mt(1).flex_none().text_color(pr.draft ? t.dim : t.ansi2))
        .child(v_flex().flex_1().min_w(0).gap(3)
          .child(div().font_semibold().child(pr.title))
          .child(div().text_size(11).text_color(t.dim).child(`${pr.repo} #${pr.number} · ${pr.author} · updated ${ago(pr.updated)}`))
          .child(div().text_size(11).text_color(outdated ? t.ansi3 : t.dim)
            .child(`Inbox ${list.time} · Details ${details.time}${outdated ? " · Stale" : ""}`))))
      .child(h_flex().flex_wrap().gap(5)
        .child(this.pill(t, ready ?? (pr.draft ? "Draft" : "Open"), ready === "Ready to merge" ? t.ansi2 : ready === "Conflicts" ? t.ansi1 : t.muted))
        .when(Boolean(decision && decision[0] !== ready), (e) => e.child(this.pill(t, decision[0], decision[1])))
        .when(Boolean(d), (e) => e.children((d.labels ?? []).slice(0, 4).map((l) => this.pill(t, l.name, t.foreground, `#${l.color}55`)))))
      .child(this.grow(d ? v_flex().gap(12)
        .child(h_flex().gap(8).flex_wrap().text_size(11).text_color(t.muted)
          .child(div().child(d.mergeable === "MERGEABLE" ? "No conflicts" : d.mergeable === "CONFLICTING" ? "Conflicting" : "Conflicts unknown"))
          .when(d.headRefOid === pr.oid, (el) => el
            .child(div().child(`CI: ${pr.checks ?? "no checks"}`))
            .child(div().child(threadTip(pr)))))
        .when(Boolean(d.since || d.reviewed !== undefined), (e) => e.child(div().text_size(11.5).text_color(t.accent)
          .child(d.since ?? "Comparing with your review…")))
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
        .when(Boolean(reviews), (e) => e.child(reviews))
        .when(Boolean(checks), (e) => e.child(checks))
        .when(Boolean(this.error), (e) => e.child(div().text_size(11).text_color(t.ansi3).child("Showing cached details · Refresh failed")))
        : this.error ? div().text_size(11).text_color(t.ansi1).child(this.error)
        : div().text_size(11).text_color(t.dim).child("Reading details…"), d ? "details" : this.error ? "error" : "loading"))
      .child(div().text_size(10.5).text_color(t.dim).child("Click the row to open on GitHub"));
  }
}
