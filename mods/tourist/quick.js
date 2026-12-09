// LOCAL: the Quick summary's diff, gathered up front so the agent needs no tools. See AGENTS.local.md.
import { exec } from "herdr";
import { newFileDiff } from "./git.js";

// Lockfiles and build output: listed by name, never inlined.
const SKIP = /(^|\/)(package-lock\.json|bun\.lockb?|pnpm-lock\.yaml|yarn\.lock|Cargo\.lock|poetry\.lock|uv\.lock|go\.sum)$|(^|\/)(dist|build|out|\.next|coverage)\/|\.min\.(js|css)$|\.snap$/;
// The prompt goes on copilot's command line, which takes about 100 KB (agent.js ARG_MAX).
const PER_FILE = 40_000, TOTAL = 80_000;

async function run(args, root, on) {
  try { const r = await exec("git", args, { cwd: root, on }); return r.code === 0 ? r.stdout : ""; } catch { return ""; }
}

/** Splits a unified diff into `{ file, text }` per file. */
function perFile(diff) {
  return diff.split(/^(?=diff --git )/m).filter(p => p.startsWith("diff --git")).map(text => {
    const m = /^diff --git a\/(.+?) b\/(.+)$/m.exec(text);
    return { file: m ? m[2] : "?", text };
  });
}

/**
 * The change as one text for the prompt: every file's diff, lockfiles and generated files named
 * only, each file cut at 12 KB and the whole at 80 KB. The largest files lose out first.
 */
export async function quickDiff(scope, repo, pr, on) {
  const root = repo.root;
  let parts;
  if (scope === "pr") {
    const from = pr.sinceOid ?? pr.mergeBase;
    parts = perFile(await run(["diff", "--no-color", "-U3", from, pr.headOid, ...(pr.sinceOid ? ["--", ...pr.sinceFiles] : [])], root, on));
  }
  else if (scope === "commit") parts = perFile(await run(["show", "--no-color", "-U3", "--format=", "HEAD"], root, on));
  else {
    parts = perFile(await run(["diff", "--no-color", "-U3", repo.mergeBase], root, on));
    const added = await Promise.all((repo.untracked ?? []).slice(0, 30).map(f => newFileDiff(f, { cwd: root, on })));
    added.forEach((text, i) => { if (text) parts.push({ file: repo.untracked[i], text }); });
  }
  const skipped = parts.filter(p => SKIP.test(p.file)).map(p => p.file);
  const kept = parts.filter(p => !SKIP.test(p.file));
  // Smallest first gets the budget; the output keeps the diff's own order.
  let left = TOTAL;
  const budget = new Map();
  for (const p of [...kept].sort((a, b) => a.text.length - b.text.length)) {
    const room = Math.min(PER_FILE, left);
    budget.set(p, room);
    left -= Math.min(room, p.text.length);
  }
  const body = kept.map(p => {
    const room = budget.get(p);
    if (room < 400) return `diff --git a/${p.file} b/${p.file}\n(diff left out: too large)\n`;
    return p.text.length > room ? `${p.text.slice(0, room)}\n(rest of this file's diff cut)\n` : p.text;
  }).join("");
  return { text: body, files: parts.map(p => p.file), shown: kept.map(p => p.file), skipped };
}
