// The branch's pull request, for the status bar: draft or ready (merged/closed when it is),
// the CI state, whether Copilot is reviewing it, and its unresolved review threads.
// One `gh api graphql` call in the space's folder (on its machine): gh fills in {owner} and
// {repo} from that checkout (placeholders only work with -F); the branch is the one the bar
// shows, as a raw -f string. Every minute, every 20s while CI runs or Copilot
// reviews, and at once on a cache miss.
import { exec, shared, setShared, window as app } from "herdr";
import { checkState } from "./checks.js";
import { threads } from "./freshness.js";

const QUERY = `query($owner:String!,$repo:String!,$branch:String!){repository(owner:$owner,name:$repo){
pullRequests(headRefName:$branch,first:1,orderBy:{field:CREATED_AT,direction:DESC}){nodes{number url state isDraft headRefOid updatedAt repository{nameWithOwner}
reviewRequests(first:20){nodes{requestedReviewer{__typename ... on Bot{login}}}}
reviewThreads(first:100){totalCount nodes{isResolved}}
commits(last:1){nodes{commit{statusCheckRollup{state contexts(first:100){nodes{__typename ... on CheckRun{status conclusion} ... on StatusContext{state}}}}}}}
timelineItems(last:40,itemTypes:[REVIEW_REQUESTED_EVENT,REVIEW_REQUEST_REMOVED_EVENT,PULL_REQUEST_REVIEW]){nodes{__typename
... on ReviewRequestedEvent{requestedReviewer{... on Bot{login}}}
... on ReviewRequestRemovedEvent{requestedReviewer{... on Bot{login}}}
... on PullRequestReview{author{login}}}}}}}}`;

const SLOW = 60000, FAST = 20000, NONE = 180000;

const tokens = new Map();
const remotes = new Map();

async function authToken(on) {
  const key = on ?? "";
  if (tokens.has(key)) return tokens.get(key);
  try {
    const r = await exec("gh", ["auth", "token"], { on, timeout: 10000 });
    const tok = r.code === 0 ? r.stdout.trim() : null;
    if (tok) tokens.set(key, tok);
    return tok;
  } catch { return null; }
}

async function githubRepo(where) {
  const key = `${where.on ?? ""}|${where.cwd}`;
  const cached = remotes.get(key);
  if (cached && cached.until > Date.now()) return cached.info;
  let info = null;
  try {
    const r = await exec("git", ["remote", "get-url", "origin"], { cwd: where.cwd, on: where.on, timeout: 5000 });
    const m = r.code === 0 ? /github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(r.stdout.trim()) : null;
    if (m) info = { owner: m[1], repo: m[2] };
  } catch {}
  remotes.set(key, { info, until: Date.now() + (info ? 300000 : 30000) });
  if (remotes.size > 40) remotes.delete(remotes.keys().next().value);
  return info;
}

async function queryBranchPr(where, branch) {
  const [info, tok] = await Promise.all([githubRepo(where), authToken(where.on)]);
  if (info && tok) {
    try {
      const res = await fetch("https://api.github.com/graphql", {
        method: "POST",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${tok}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ query: QUERY, variables: { owner: info.owner, repo: info.repo, branch } }),
      });
      if (res.status === 401 || res.status === 403) {
        tokens.delete(where.on ?? "");
      } else if (res.ok) {
        const json = await res.json();
        if (json?.data) return parse(json);
      }
    } catch { /* fall back to gh CLI */ }
  }
  const r = await exec("gh", ["api", "graphql", "-F", "owner={owner}", "-F", "repo={repo}", "-f", `branch=${branch}`, "-f", `query=${QUERY}`],
    { cwd: where.cwd, on: where.on, timeout: 15000 });
  return r.code === 0 ? parse(JSON.parse(r.stdout)) : null;
}

// Local patch: shared "ci.prs" ({"owner/repo#1": {s: "pass" | "fail" | "running", at}}) keeps this bar
// and git-panel's PR list (prs.js) in step. Each one writes a PR's CI state after a read when it
// differs from what is there; the other, holding an older read that disagrees, reads again at once.
const CI = { passed: "pass", failed: "fail", running: "running" };
const AGAIN = 10000, KEEP = 2 * 86400000;
export function publishCi(key, s) {
  const all = shared("ci.prs") ?? {};
  if (!key || !s || all[key]?.s === s) return;
  const now = Date.now(), out = {};
  for (const [k, v] of Object.entries(all)) if (now - v.at < KEEP) out[k] = v;
  out[key] = { s, at: now };
  setShared("ci.prs", out);
}
const isCopilot = (login) => /copilot/i.test(login ?? "");

// Red if anything failed, else yellow if anything still runs, else green (passed, skipped,
// neutral). Null without checks. The color is GitHub's own rollup, as git-panel's PR list shows;
// the counts (for the tooltip) are this file's.
const ROLLUP = { SUCCESS: "passed", FAILURE: "failed", ERROR: "failed", PENDING: "running", EXPECTED: "running" };
function checks(contexts, rollup) {
  if (!contexts.length) return null;
  let failed = 0, running = 0;
  for (const c of contexts) {
    const result = checkState(c);
    if (result === "fail") failed++;
    else if (result === "running") running++;
  }
  const state = ROLLUP[rollup] ?? (failed ? "failed" : running ? "running" : "passed");
  return { state, failed, running, total: contexts.length };
}

function parse(json) {
  const nodes = json?.data?.repository?.pullRequests?.nodes;
  if (json?.errors?.length || !Array.isArray(nodes)) return null;
  const pr = nodes[0];
  if (!pr) return { none: true };
  // Copilot reviews: its request stays until the review is posted. The timeline backs that up.
  let last = null;
  for (const n of pr.timelineItems?.nodes ?? []) {
    const who = n.__typename === "PullRequestReview" ? n.author?.login : n.requestedReviewer?.login;
    if (isCopilot(who)) last = n.__typename;
  }
  const requested = (pr.reviewRequests?.nodes ?? []).some((r) => r.requestedReviewer?.__typename === "Bot" && isCopilot(r.requestedReviewer.login));
  return {
    number: pr.number, url: pr.url, state: pr.state, draft: pr.isDraft,
    oid: pr.headRefOid, updated: Date.parse(pr.updatedAt) / 1000,
    key: pr.repository?.nameWithOwner ? `${pr.repository.nameWithOwner}#${pr.number}` : null,
    ci: checks(pr.commits?.nodes?.[0]?.commit?.statusCheckRollup?.contexts?.nodes ?? [], pr.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state),
    reviewing: pr.state === "OPEN" && (requested || last === "ReviewRequestedEvent"),
    ...threads(pr.reviewThreads),
  };
}

export class PullRequest {
  // `reads`: each folder and branch's last read ({data, at}), shown at once when it is back on
  // screen. `busy`: the keys being read now.
  constructor() { this.data = null; this.key = null; this.at = 0; this.busy = new Set(); this.reads = new Map(); }

  // Pure synchronous key sync for render() so space switches show cached PR data without spawning I/O.
  syncKey(where, branch) {
    const generation = shared("prs.refresh");
    if (this.generation !== generation) {
      this.generation = generation;
      this.busy.clear();
      for (const read of this.reads.values()) read.at = 0;
      this.at = 0;
    }
    const key = where && branch ? JSON.stringify([where.cwd, where.on, branch]) : null;
    if (key !== this.key) {
      const kept = this.reads.get(key);
      this.key = key; this.data = kept?.data ?? null; this.at = kept?.at ?? 0;
      return true;
    }
    return false;
  }

  // `where` is { cwd, on }; `branch` the space's. Fetches when they change or it's time.
  // From render, pass `rendering`: cx.notify() throws there, and that render reads the reset anyway.
  tick(where, branch, cx, rendering = false) {
    if (this.syncKey(where, branch) && !rendering) cx.notify();
    const key = this.key;
    if (!key || this.busy.has(key) || app()?.visible === false) return;
    const push = shared("git-panel.index-changed");
    const pushed = push?.op === "push" && push.at > this.at && (push.on ?? null) === where.on &&
      (push.root === where.cwd || (shared("git-panel.branch")?.cwd === where.cwd && shared("git-panel.branch")?.root === push.root));
    const every = this.data?.ci?.state === "running" || this.data?.reviewing ? FAST
      : this.data?.none ? NONE : SLOW;
    const other = this.data?.key && this.data.ci ? shared("ci.prs")?.[this.data.key] : null;
    const behind = other && other.at > this.at && other.s !== CI[this.data.ci.state] && Date.now() - this.at > AGAIN;
    if (!pushed && !behind && Date.now() - this.at < every) return;
    // The inbox only covers some PRs. Reuse a positive match for a known
    // open PR, not a missing row or a branch name shared by different forks.
    const inbox = shared("git-panel.prs");
    const p = this.data;
    const row = p?.key && inbox && inbox.on === where.on && inbox.items?.[p.key];
    const lastRead = this.reads.get(key);
    if (this.at && !pushed && !behind && row && !inbox.stale && p.state === "OPEN" && !p.stale && p.oid && row.oid === p.oid &&
        row.updated === p.updated && row.checks === (CI[p.ci?.state] ?? null) && !p.reviewing &&
        !row.reviewing && row.draft === p.draft && row.unresolved === p.unresolved && row.incomplete === p.incomplete && p.ci?.state !== "running" &&
        inbox.at > this.at && Date.now() - inbox.at < SLOW && lastRead && Date.now() - lastRead.at < 300000) {
      this.at = inbox.at;
      this.data = lastRead.data = { ...p, success: inbox.at };
      if (!rendering) cx.notify();
      return;
    }
    const started = Date.now();
    const generation = this.generation;
    this.busy.add(key); this.at = started;
    cx.spawn(async (cx) => {
      let data = null;
      try {
        data = await queryBranchPr(where, branch);
      } catch { /* Keep the last confirmed result for this exact checkout. */ }
      if (generation !== shared("prs.refresh")) return;
      this.busy.delete(key);
      if (data?.url) data.success = started;
      if (!data) {
        const previous = this.reads.get(key)?.data;
        if (previous?.url) data = { ...previous, stale: true };
      }
      if (!data?.stale && data?.ci && data.state === "OPEN") publishCi(data.key, CI[data.ci.state]);
      const at = started;
      this.reads.delete(key); this.reads.set(key, { data, at });
      if (this.reads.size > 40) this.reads.delete(this.reads.keys().next().value);
      if (this.key !== key) return;
      this.at = at;
      if (JSON.stringify(data) !== JSON.stringify(this.data)) { this.data = data; cx.notify(); }
    });
  }
}
