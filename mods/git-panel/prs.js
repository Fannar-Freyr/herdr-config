// Local addition: the PR section under Changes. Open pull requests across GitHub that the
// signed-in user wrote ("mine"), and ones waiting for their review ("review": asked of them,
// not of one of their teams). Read with `gh api graphql` on the panel's machine; one read is
// shared by every copy of the panel.

import { exec, shared, setShared, appHome, readTextFile } from "herdr";
import { checkResult } from "./checks.js";
import { machine } from "./machine.js";
import { threads } from "./freshness.js";

const FRAGMENT = [
  "fragment P on PullRequest { number title titleHTML bodyHTML url isDraft updatedAt reviewDecision headRefOid headRefName",
  "repository { nameWithOwner } author { login }",
  "commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }",
  // Local addition: Copilot reviewing and unresolved review threads, as my-status's pr.js reads them.
  "reviewRequests(first: 20) { nodes { requestedReviewer { __typename ... on Bot { login } } } }",
  "reviewThreads(first: 100) { totalCount nodes { isResolved } }",
  "timelineItems(last: 40, itemTypes: [REVIEW_REQUESTED_EVENT, REVIEW_REQUEST_REMOVED_EVENT, PULL_REQUEST_REVIEW]) { nodes { __typename",
  "... on ReviewRequestedEvent { requestedReviewer { ... on Bot { login } } }",
  "... on ReviewRequestRemovedEvent { requestedReviewer { ... on Bot { login } } }",
  "... on PullRequestReview { author { login } } } } }",
].join(" ");
const MINE = "is:pr is:open author:@me archived:false sort:updated-desc";
const REVIEW = "is:pr is:open user-review-requested:@me archived:false -author:app/dependabot sort:updated-desc";
const TEAM_REVIEW = (team) => `is:pr is:open team-review-requested:${team} -author:@me archived:false -author:app/dependabot sort:updated-desc`;

async function reviewTeams() {
  const cfg = await machine();
  if (cfg.reviewTeams) return cfg.reviewTeams;
  try {
    const raw = await readTextFile(`${appHome()}/mods/git-panel/local.json`);
    const teams = JSON.parse(raw || "{}")?.reviewTeams;
    return Array.isArray(teams) ? teams.filter((s) => typeof s === "string" && s.includes("/")) : [];
  } catch { return []; }
}

function buildQuery(teams) {
  const vars = ["$mine: String!", "$review: String!", ...teams.map((_, i) => `$team${i}: String!`)];
  const fields = [
    "mine: search(type: ISSUE, query: $mine, first: 50) { nodes { ...P } }",
    "review: search(type: ISSUE, query: $review, first: 50) { nodes { ...P } }",
    ...teams.map((_, i) => `team${i}: search(type: ISSUE, query: $team${i}, first: 50) { nodes { ...P } }`),
  ];
  const variables = { mine: MINE, review: REVIEW };
  teams.forEach((team, i) => { variables[`team${i}`] = TEAM_REVIEW(team); });
  return { query: `query(${vars.join(", ")}) { viewer { login } ${fields.join(" ")} } ${FRAGMENT}`, variables };
}

// How often to read again: normally, while a check runs or Copilot reviews, and after a failed read.
const EVERY = 60000, RUNNING = 20000, FAILED = 180000;

const reads = new Map();
// A read whose task was cancelled (the copy that began it closed) never finishes; after STALE
// it no longer counts as running, so another copy reads again.
const STALE = 45000;
const busy = (r) => Boolean(r?.loading && Date.now() - (r.started ?? 0) < STALE);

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

// Copilot's request stays until its review is posted; the timeline backs that up.
const isCopilot = (login) => /copilot/i.test(login ?? "");
function reviewing(n) {
  let last = null;
  for (const e of n.timelineItems?.nodes ?? []) {
    const who = e.__typename === "PullRequestReview" ? e.author?.login : e.requestedReviewer?.login;
    if (isCopilot(who)) last = e.__typename;
  }
  return (n.reviewRequests?.nodes ?? []).some((r) => r.requestedReviewer?.__typename === "Bot" && isCopilot(r.requestedReviewer.login))
    || last === "ReviewRequestedEvent";
}

function ticketLinks(html) {
  const map = {};
  if (!html) return map;
  for (const m of html.matchAll(/href="(https:\/\/[^"]+)"/gi)) {
    const url = m[1].replace(/&amp;/g, "&");
    const key = /\/([A-Z][A-Z0-9]+-\d+)(?:[/?#]|$)/i.exec(url)?.[1]?.toUpperCase();
    if (key && !map[key]) map[key] = url;
  }
  return map;
}

function shape(n) {
  const title = plain(n.titleHTML, n.title);
  const tickets = ticketLinks(n.bodyHTML);
  const keys = new Set();
  for (const text of [title, n.headRefName]) {
    for (const match of (text ?? "").matchAll(/(?:^|[^A-Z0-9])([A-Z][A-Z0-9_]*-\d+)(?![A-Z0-9])/gi)) {
      keys.add(match[1].toUpperCase());
    }
  }
  for (const [key, url] of Object.entries(tickets)) {
    if (/\/browse\//i.test(url)) keys.add(key);
  }
  return {
    number: n.number, title, url: n.url, draft: Boolean(n.isDraft),
    branch: n.headRefName, keys: [...keys],
    repo: n.repository?.nameWithOwner ?? "", author: n.author?.login ?? "ghost",
    updated: Date.parse(n.updatedAt) / 1000, oid: n.headRefOid, review: n.reviewDecision ?? null,
    checks: checkResult(n.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state),
    reviewing: reviewing(n),
    ...threads(n.reviewThreads),
    tickets,
  };
}

// { at, loading, error, data: { mine: [...], review: [...] }, running } or null before a read.
export function get(on) { return reads.get(on ?? "") ?? null; }

export function invalidate(on) {
  const r = get(on);
  if (r) r.invalid = true;
}

export function due(on, now) {
  const r = get(on);
  if (!r || r.generation !== shared("prs.refresh")) return true;
  if (busy(r)) return false;
  if (r.invalid || r.at == null) return true;
  if (r.error) return now - r.at > FAILED;
  return now - r.at > (r.running ? RUNNING : EVERY) || (now - r.at > AGAIN && behind(r));
}

// Local patch: shared "ci.prs" ({"owner/repo#1": {s, at}}) keeps this list and my-status's PR
// (its pr.js) in step. A read writes a PR's checks when they differ from what is there; a newer
// entry from the other that disagrees with this read makes it read again at once.
const AGAIN = 10000, KEEP = 2 * 86400000;
function publishAll(entries) {
  if (!entries.length) return;
  const all = shared("ci.prs") ?? {};
  const changed = entries.some(([key, s]) => all[key]?.s !== s);
  if (!changed) return;
  const now = Date.now(), out = {};
  for (const [k, v] of Object.entries(all)) if (now - v.at < KEEP) out[k] = v;
  for (const [key, s] of entries) {
    if (out[key]?.s !== s) out[key] = { s, at: now };
  }
  setShared("ci.prs", out);
}
function behind(r) {
  const all = shared("ci.prs");
  if (!all || !r.data) return false;
  return [...r.data.mine, ...r.data.review].some((p) => {
    const o = all[`${p.repo}#${p.number}`];
    return p.checks && o && o.at > r.at && o.s !== p.checks;
  });
}

// Cached GitHub token per machine so GraphQL polls can use direct fetch() without spawning `gh`.
const tokens = new Map();
async function authToken(on) {
  const key = on ?? "";
  if (tokens.has(key)) return tokens.get(key);
  try {
    const res = await exec("gh", ["auth", "token"], { on, timeout: 10000 });
    const tok = res.code === 0 ? res.stdout.trim() : null;
    if (tok) tokens.set(key, tok);
    return tok;
  } catch { return null; }
}

function complete(json, variables) {
  if (json?.errors?.length) throw new Error(json.errors[0].message || "Incomplete GitHub response");
  if (Object.keys(variables).some(k => !Array.isArray(json?.data?.[k]?.nodes))) throw new Error("Incomplete PR lists");
  return json.data;
}

async function graphql(on) {
  const teams = await reviewTeams();
  const { query, variables } = buildQuery(teams);
  const tok = await authToken(on);
  if (tok) {
    let json;
    try {
      const res = await globalThis.fetch("https://api.github.com/graphql", {
        method: "POST",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${tok}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ query, variables }),
      });
      if (res.status === 401 || res.status === 403) {
        tokens.delete(on ?? "");
      } else if (res.ok) {
        json = await res.json();
      }
    } catch { /* fall back to gh CLI */ }
    if (json) return complete(json, variables);
  }
  const args = ["api", "graphql", "-f", `query=${query}`];
  for (const [k, v] of Object.entries(variables)) args.push("-f", `${k}=${v}`);
  const res = await exec("gh", args, { on, timeout: 30000 });
  if (res.code !== 0) throw new Error(res.stderr.trim().split("\n")[0] || "gh failed");
  return complete(JSON.parse(res.stdout || "null"), variables);
}

// Marks a read as begun, or says one already is (null). `fetch` does it: started inside a
// task (`cx.spawn`), since a host call begun outside one doesn't go on.
export function start(on) {
  const key = on ?? "", was = reads.get(key);
  const generation = shared("prs.refresh");
  if (busy(was) && was.generation === generation) return null;
  const r = { ...was, generation, loading: true, invalid: false, started: Date.now() };
  reads.set(key, r);
  return r;
}

export async function fetch(on, r) {
  try {
    const d = await graphql(on);
    if (get(on) !== r || r.invalid || r.generation !== shared("prs.refresh")) return;
    const list = (s) => (s?.nodes ?? []).filter((n) => n?.number).map((n) => ({ ...shape(n), viewer: d.viewer?.login }));
    const seen = new Set();
    const review = [];
    for (const [k, v] of Object.entries(d)) {
      if (k !== "review" && !k.startsWith("team")) continue;
      for (const p of list(v)) {
        const id = `${p.repo}#${p.number}`;
        if (seen.has(id)) continue;
        seen.add(id);
        review.push(p);
      }
    }
    review.sort((a, b) => b.updated - a.updated);
    r.data = { mine: list(d.mine), review };
    r.running = [...r.data.mine, ...r.data.review].some((p) => p.checks === "running" || p.reviewing);
    const ciEntries = [], items = {};
    for (const p of [...r.data.mine, ...r.data.review]) {
      const key = `${p.repo}#${p.number}`;
      if (p.checks) ciEntries.push([key, p.checks]);
      items[key] = { oid: p.oid, updated: p.updated, checks: p.checks, draft: p.draft,
        reviewing: p.reviewing, unresolved: p.unresolved, incomplete: p.incomplete, keys: p.keys, url: p.url,
        branch: p.branch, review: p.review, title: p.title };
    }
    setShared("git-panel.prs", { on: on ?? null, at: r.started, items });
    publishAll(ciEntries);
    r.success = r.started;
    r.error = null;
  } catch (e) {
    if (get(on) !== r || r.invalid || r.generation !== shared("prs.refresh")) return;
    r.error = String(e?.message ?? e);
    const last = shared("git-panel.prs");
    if (last && last.on === (on ?? null) && !last.stale) setShared("git-panel.prs", { ...last, stale: true });
  }
  finally { r.loading = false; r.at = Date.now(); }
}
