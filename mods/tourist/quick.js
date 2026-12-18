// LOCAL: the Quick summary's diff, gathered up front so the agent needs no tools. See AGENTS.local.md.
import { newFileDiff, readGit } from "./git.js";

// Lockfiles and build output: listed by name, never inlined.
const SKIP = /(^|\/)(package-lock\.json|bun\.lockb?|pnpm-lock\.yaml|yarn\.lock|Cargo\.lock|poetry\.lock|uv\.lock|go\.sum)$|(^|\/)(dist|build|out|\.next|coverage)\/|\.min\.(js|css)$|\.snap$/;
// The prompt goes on copilot's command line, which takes about 100 KB (agent.js ARG_MAX).
const PER_FILE = 40_000, TOTAL = 80_000;

// The mod runtime has no TextEncoder. Iterate code points, not UTF-16 units.
export function utf8Size(text, limit = Infinity) {
  let bytes = 0;
  for (const ch of text) {
    const n = ch.codePointAt(0);
    bytes += n < 128 ? 1 : n < 2048 ? 2 : n < 65536 ? 3 : 4;
    if (bytes > limit) break;
  }
  return bytes;
}

function prefix(text, limit) {
  if (utf8Size(text, limit) <= limit) return text;
  let bytes = 0, end = 0;
  for (const ch of text) {
    bytes += utf8Size(ch);
    if (bytes > limit) break;
    end += ch.length;
  }
  return text.slice(0, end);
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
 * only, each file cut at 40 KB and the whole at 80 KB. The largest files lose out first.
 */
export async function quickDiff(scope, repo, pr, on) {
  const root = repo.root;
  const run = args => readGit(["-c", "core.quotePath=false", ...args], { cwd: root, on });
  let parts;
  if (scope === "pr") {
    const from = pr.sinceOid ?? pr.mergeBase;
    parts = perFile(await run(["diff", "--no-color", "-U3", from, pr.headOid, ...(pr.sinceOid ? ["--", ...pr.sinceFiles] : [])]));
  }
  else if (scope === "commit") parts = perFile(await run(["show", "--no-color", "-U3", "--format=", "HEAD"]));
  else {
    parts = perFile(await run(["diff", "--no-color", "-U3", repo.mergeBase]));
    const added = await Promise.all((repo.untracked ?? []).slice(0, 30).map(f => newFileDiff(f, { cwd: root, on })));
    added.forEach((text, i) => { if (text) parts.push({ file: repo.untracked[i], text }); });
  }
  const skipped = parts.filter(p => SKIP.test(p.file)).map(p => p.file);
  const kept = parts.filter(p => !SKIP.test(p.file));
  // Smallest first gets the budget; the output keeps the diff's own order.
  let left = TOTAL;
  const budget = new Map();
  for (const p of kept) p.bytes = utf8Size(p.text);
  for (const p of [...kept].sort((a, b) => a.bytes - b.bytes)) {
    const room = Math.min(PER_FILE, left);
    budget.set(p, room);
    left -= Math.min(room, p.bytes);
  }
  const body = kept.map(p => {
    const room = budget.get(p);
    if (p.bytes <= room) return p.text;
    const suffix = "\n(rest of this file's diff cut)\n";
    return room < 400 ? "" : prefix(p.text, room - suffix.length) + suffix;
  }).join("");
  const cut = kept.filter(p => p.bytes > budget.get(p)).map(p => p.file);
  if (scope === "branch") cut.push(...(repo.untracked ?? []).slice(30));
  return { text: body, files: parts.map(p => p.file), shown: kept.map(p => p.file), skipped, cut };
}
