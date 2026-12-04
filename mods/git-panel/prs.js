// Local addition: the PR section under Changes. Open pull requests across GitHub that the
// signed-in user wrote ("mine"), and ones waiting for their review ("review": asked of them,
// not of one of their teams). Read with `gh api graphql` on the panel's machine; one read is
// shared by every copy of the panel.

import { exec } from "herdr";

const QUERY = [
  "query($mine: String!, $review: String!) {",
  "mine: search(type: ISSUE, query: $mine, first: 50) { nodes { ...P } }",
  "review: search(type: ISSUE, query: $review, first: 50) { nodes { ...P } } }",
  "fragment P on PullRequest { number title titleHTML url isDraft updatedAt reviewDecision",
  "repository { nameWithOwner } author { login }",
  "commits(last: 1) { nodes { commit { statusCheckRollup { state } } } } }",
].join(" ");
const MINE = "is:pr is:open author:@me archived:false sort:updated-desc";
const REVIEW = "is:pr is:open user-review-requested:@me archived:false -author:app/dependabot sort:updated-desc";
// Skipped and neutral checks count as passed in GitHub's rollup.
const CHECKS = { SUCCESS: "pass", FAILURE: "fail", ERROR: "fail", PENDING: "running", EXPECTED: "running" };

// How often to read again: normally, while a check runs, and after a failed read.
const EVERY = 60000, RUNNING = 20000, FAILED = 180000;

const reads = new Map();

// GitHub's titleHTML has the emoji of shortcodes such as :sparkles: (gitmoji) put in. It is
// HTML: tags are dropped and entities read back. The plain title when there is none.
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
function plain(html, title) {
  if (!html) return title;
  return html.replace(/<[^>]*>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => e[0] !== "#" ? ENTITIES[e.toLowerCase()] ?? m
      : String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1))))
    .trim() || title;
}

function shape(n) {
  return {
    number: n.number, title: plain(n.titleHTML, n.title), url: n.url, draft: Boolean(n.isDraft),
    repo: n.repository?.nameWithOwner ?? "", author: n.author?.login ?? "ghost",
    updated: Date.parse(n.updatedAt) / 1000, review: n.reviewDecision ?? null,
    checks: CHECKS[n.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state] ?? null,
  };
}

// { at, loading, error, data: { mine: [...], review: [...] }, running } or null before a read.
export function get(on) { return reads.get(on ?? "") ?? null; }

export function due(on, now) {
  const r = get(on);
  if (!r) return true;
  return !r.loading && now - r.at > (r.error && !r.data ? FAILED : r.running ? RUNNING : EVERY);
}

// Marks a read as begun, or says one already is (null). `fetch` does it: started inside a
// task (`cx.spawn`), since a host call begun outside one doesn't go on.
export function start(on) {
  const key = on ?? "", was = reads.get(key);
  if (was?.loading) return null;
  const r = { ...was, loading: true };
  reads.set(key, r);
  return r;
}

export async function fetch(on, r) {
  try {
    const res = await exec("gh", ["api", "graphql", "-f", `query=${QUERY}`, "-f", `mine=${MINE}`, "-f", `review=${REVIEW}`], { on, timeout: 30000 });
    if (res.code !== 0) throw new Error(res.stderr.trim().split("\n")[0] || "gh failed");
    const d = JSON.parse(res.stdout || "null")?.data;
    if (!d) throw new Error("GitHub sent no data");
    const list = (s) => (s?.nodes ?? []).filter((n) => n?.number).map(shape);
    r.data = { mine: list(d.mine), review: list(d.review) };
    r.running = [...r.data.mine, ...r.data.review].some((p) => p.checks === "running");
    r.error = null;
  } catch (e) { r.error = String(e?.message ?? e); }
  r.loading = false; r.at = Date.now();
}
