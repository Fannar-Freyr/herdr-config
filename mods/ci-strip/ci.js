// GitHub Actions workflow runs for the CI strip mod.
import { exec } from "herdr";

export const DEFAULT_REPO = "/home/fannar/projects/acquire";

const ORDER = ["fail", "running", "pass", "cancelled"];
export const worse = (a, b) => (!a ? b : !b ? a : ORDER.indexOf(a) <= ORDER.indexOf(b) ? a : b);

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
  } catch {
    return null;
  }
}

async function githubSlug(cwd, on) {
  const key = `${on ?? ""}|${cwd}`;
  if (remotes.has(key)) return remotes.get(key);
  try {
    const r = await exec("git", ["remote", "get-url", "origin"], { cwd, on, timeout: 5000 });
    const m = r.code === 0 ? /github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/.exec(r.stdout.trim()) : null;
    const slug = m ? m[1] : null;
    remotes.set(key, slug);
    return slug;
  } catch {
    return null;
  }
}

export function runState(status, conclusion) {
  const s = String(status ?? "").toLowerCase();
  const c = String(conclusion ?? "").toLowerCase();
  if (["failure", "timed_out", "action_required", "startup_failure"].includes(c)) return "fail";
  if (c === "cancelled" || c === "stale") return "cancelled";
  if (["in_progress", "queued", "pending", "waiting", "requested"].includes(s) && !c) return "running";
  if (c === "success" || c === "neutral" || c === "skipped") return "pass";
  return s === "completed" ? "pass" : "running";
}

function shapeRun(x) {
  const created = Date.parse(x.createdAt ?? x.created_at) || 0;
  const updated = Date.parse(x.updatedAt ?? x.updated_at) || created;
  const state = runState(x.status, x.conclusion);
  return {
    id: String(x.databaseId ?? x.id),
    title: (x.displayTitle ?? x.display_title ?? x.name ?? "").trim(),
    workflow: x.workflowName ?? x.name ?? "Workflow",
    branch: x.headBranch ?? x.head_branch ?? "unknown",
    state,
    created,
    updated,
    durationSec: state === "running"
      ? Math.max(0, Math.floor((Date.now() - created) / 1000))
      : Math.max(0, Math.floor((updated - created) / 1000)),
    url: x.url ?? x.html_url ?? "",
    event: x.event || "",
  };
}

// Uses REST + ETag/If-None-Match when on github.com with a token (304 costs 0 rate-limit and
// avoids spawning `gh` every poll), falling back to `gh run list` if unavailable.
export async function fetchRuns(cwd = DEFAULT_REPO, on, { etag = null, force = false } = {}) {
  const [slug, tok] = await Promise.all([githubSlug(cwd, on), authToken(on)]);
  if (slug && tok) {
    try {
      const headers = {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${tok}`,
        "X-GitHub-Api-Version": "2022-11-28",
      };
      if (etag && !force) headers["If-None-Match"] = etag;
      const res = await fetch(`https://api.github.com/repos/${slug}/actions/runs?per_page=35`, { headers });
      if (res.status === 304) return { unchanged: true, etag, runs: null };
      if (res.status === 401 || res.status === 403) {
        tokens.delete(on ?? "");
      } else if (res.ok) {
        const body = await res.json();
        const raw = Array.isArray(body?.workflow_runs) ? body.workflow_runs : [];
        return { unchanged: false, etag: res.headers.get("etag") ?? null, runs: raw.map(shapeRun) };
      }
    } catch { /* fall through to gh CLI */ }
  }
  const fields = "databaseId,displayTitle,workflowName,headBranch,status,conclusion,createdAt,updatedAt,url,event";
  const r = await exec("gh", ["run", "list", "--limit", "35", "--json", fields], { cwd, on, timeout: 25000 });
  if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim().split("\n")[0] || `gh exited ${r.code}`);
  const raw = JSON.parse(r.stdout || "[]");
  return { unchanged: false, etag: null, runs: (Array.isArray(raw) ? raw : []).map(shapeRun) };
}

export async function fetchFailedJobs(runId, cwd = DEFAULT_REPO, on) {
  const r = await exec("gh", ["run", "view", String(runId), "--json", "jobs"], { cwd, on, timeout: 25000 });
  if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim().split("\n")[0] || `gh exited ${r.code}`);
  const data = JSON.parse(r.stdout || "{}");
  return (data.jobs ?? []).map((j) => ({
    name: j.name || "Job",
    state: runState(j.status, j.conclusion),
    steps: (j.steps ?? []).filter((s) => runState(s.status, s.conclusion) === "fail").map((s) => s.name),
  })).filter((j) => j.state === "fail");
}

export async function rerunFailed(runId, cwd = DEFAULT_REPO, on) {
  const r = await exec("gh", ["run", "rerun", String(runId), "--failed"], { cwd, on, timeout: 25000 });
  if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim().split("\n")[0] || `gh exited ${r.code}`);
}

// Group runs by branch, keeping only the latest run of each workflow per branch.
export function groupByBranch(runs, filter = "active") {
  const map = new Map();
  for (const r of runs) {
    if (filter === "active") {
      if (r.branch.startsWith("dependabot/") || r.branch.startsWith("refs/pull/")) continue;
    }
    if (!map.has(r.branch)) {
      map.set(r.branch, { branch: r.branch, updated: r.updated, state: null, workflows: new Map() });
    }
    const g = map.get(r.branch);
    if (r.updated > g.updated) g.updated = r.updated;
    // Keep the most recent run per workflow name on this branch.
    if (!g.workflows.has(r.workflow)) {
      g.workflows.set(r.workflow, r);
      g.state = worse(g.state, r.state);
    }
  }
  const list = [...map.values()].map((g) => ({
    branch: g.branch,
    updated: g.updated,
    state: g.state ?? "pass",
    runs: [...g.workflows.values()].sort((a, b) => {
      // Failed first, then running, then main "Pull request" workflow, then alphabetical.
      const rank = (x) => (x.state === "fail" ? 0 : x.state === "running" ? 1 : /pull request/i.test(x.workflow) ? 2 : 3);
      return rank(a) - rank(b) || a.workflow.localeCompare(b.workflow);
    }),
  }));
  // Most recently updated branches first, with running/failed promoted slightly? Keep recency order.
  return list.sort((a, b) => b.updated - a.updated);
}

export function fmtDuration(sec) {
  if (!sec || sec < 1) return "<1s";
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60), s = sec % 60;
  return s ? `${m}m ${s}s` : `${m}m`;
}

export function fmtAgo(ms) {
  if (!ms) return "";
  const d = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (d < 60) return "now";
  if (d < 3600) return `${Math.floor(d / 60)}m`;
  if (d < 86400) return `${Math.floor(d / 3600)}h`;
  return `${Math.floor(d / 86400)}d`;
}
