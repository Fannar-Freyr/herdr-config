// The branch's pull request, for the status bar: draft or ready (merged/closed when it is),
// the CI state, whether Copilot is reviewing it, and its unresolved review threads.
// One `gh api graphql` call in the space's folder (on its machine): gh fills in {owner} and
// {repo} from that checkout (placeholders only work with -F); the branch is the one the bar
// shows, as a raw -f string. Every minute, every 20s while CI runs or Copilot
// reviews, and at once when the folder or branch changes.
import { exec, shared, setShared } from "herdr";

const QUERY = `query($owner:String!,$repo:String!,$branch:String!){repository(owner:$owner,name:$repo){
pullRequests(headRefName:$branch,first:1,orderBy:{field:CREATED_AT,direction:DESC}){nodes{number url state isDraft repository{nameWithOwner}
reviewRequests(first:20){nodes{requestedReviewer{__typename ... on Bot{login}}}}
reviewThreads(first:100){nodes{isResolved}}
commits(last:1){nodes{commit{statusCheckRollup{state contexts(first:100){nodes{__typename ... on CheckRun{status conclusion} ... on StatusContext{state}}}}}}}
timelineItems(last:40,itemTypes:[REVIEW_REQUESTED_EVENT,REVIEW_REQUEST_REMOVED_EVENT,PULL_REQUEST_REVIEW]){nodes{__typename
... on ReviewRequestedEvent{requestedReviewer{... on Bot{login}}}
... on ReviewRequestRemovedEvent{requestedReviewer{... on Bot{login}}}
... on PullRequestReview{author{login}}}}}}}}`;

const SLOW = 60000, FAST = 20000;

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
const FAILED = new Set(["FAILURE", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE", "ERROR"]);
const isCopilot = (login) => /copilot/i.test(login ?? "");

// Red if anything failed, else yellow if anything still runs, else green (passed, skipped,
// neutral). Null without checks. The color is GitHub's own rollup, as git-panel's PR list shows;
// the counts (for the tooltip) are this file's.
const ROLLUP = { SUCCESS: "passed", FAILURE: "failed", ERROR: "failed", PENDING: "running", EXPECTED: "running" };
function checks(contexts, rollup) {
  if (!contexts.length) return null;
  let failed = 0, running = 0;
  for (const c of contexts) {
    if (c.__typename === "CheckRun") {
      if (c.status !== "COMPLETED") running++;
      else if (FAILED.has(c.conclusion)) failed++;
    } else if (FAILED.has(c.state)) failed++;
    else if (c.state === "PENDING" || c.state === "EXPECTED") running++;
  }
  const state = ROLLUP[rollup] ?? (failed ? "failed" : running ? "running" : "passed");
  return { state, failed, running, total: contexts.length };
}

function parse(json) {
  const pr = json?.data?.repository?.pullRequests?.nodes?.[0];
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
    key: pr.repository?.nameWithOwner ? `${pr.repository.nameWithOwner}#${pr.number}` : null,
    ci: checks(pr.commits?.nodes?.[0]?.commit?.statusCheckRollup?.contexts?.nodes ?? [], pr.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state),
    reviewing: pr.state === "OPEN" && (requested || last === "ReviewRequestedEvent"),
    unresolved: (pr.reviewThreads?.nodes ?? []).filter((t) => !t.isResolved).length,
  };
}

export class PullRequest {
  // `reads`: each folder and branch's last read ({data, at}), shown at once when it is back on
  // screen while a fresh read goes out. `busy`: the keys being read now.
  constructor() { this.data = null; this.key = null; this.at = 0; this.busy = new Set(); this.reads = new Map(); }

  // `where` is { cwd, on }; `branch` the space's. Fetches when they change or it's time.
  // From render, pass `rendering`: cx.notify() throws there, and that render reads the reset anyway.
  tick(where, branch, cx, rendering = false) {
    const key = where && branch ? JSON.stringify([where.cwd, where.on, branch]) : null;
    if (key !== this.key) {
      const kept = this.reads.get(key);
      this.key = key; this.data = kept?.data ?? null; this.at = 0;
      if (!rendering) cx.notify();
    }
    if (!key || this.busy.has(key)) return;
    const every = this.data?.ci?.state === "running" || this.data?.reviewing ? FAST : SLOW;
    const other = this.data?.key && this.data.ci ? shared("ci.prs")?.[this.data.key] : null;
    const behind = other && other.at > this.at && other.s !== CI[this.data.ci.state] && Date.now() - this.at > AGAIN;
    if (!behind && Date.now() - this.at < every) return;
    this.busy.add(key); this.at = Date.now();
    cx.spawn(async (cx) => {
      let data = null;
      try {
        const r = await exec("gh", ["api", "graphql", "-F", "owner={owner}", "-F", "repo={repo}", "-f", `branch=${branch}`, "-f", `query=${QUERY}`],
          { cwd: where.cwd, on: where.on, timeout: 15000 });
        if (r.code === 0) data = parse(JSON.parse(r.stdout));
      } catch { /* no gh, no remote, offline: show nothing */ }
      this.busy.delete(key);
      if (data?.ci && data.state === "OPEN") publishCi(data.key, CI[data.ci.state]);
      this.reads.delete(key); this.reads.set(key, { data, at: Date.now() });
      if (this.reads.size > 40) this.reads.delete(this.reads.keys().next().value);
      if (this.key !== key) return;
      if (JSON.stringify(data) !== JSON.stringify(this.data)) { this.data = data; cx.notify(); }
    });
  }
}
