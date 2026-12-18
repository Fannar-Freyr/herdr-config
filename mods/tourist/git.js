// Finding the folder to tour and reading facts about its git repo.
import { spaces, panes, focused, exec } from "herdr";
import { inWsl } from "./wsl.js";

/** The folder of the pane the tour was opened from, else the space's folder. */
export function startFolder() {
  const f = focused(), space = spaces().find(s => s.active), all = panes();
  const mine = f?.pane ? all.find(p => p.pane === f.pane) : null;
  const sibling = mine ? all.find(p => p.tab === mine.tab && p.cwd) : null;
  return { cwd: mine?.cwd || sibling?.cwd || f?.cwd || space?.folder || null, on: space?.machine ?? null };
}

/** Runs git and returns trimmed stdout, or null on failure. */
export async function git(args, { cwd, on }) {
  try {
    const r = await exec("git", args, { cwd: cwd ?? undefined, on });
    return r.code === 0 ? r.stdout.trim() : null;
  } catch { return null; }
}

export async function readGit(args, { cwd, on }) {
  const r = await exec("git", args, { cwd, on });
  if (r.code !== 0) throw new Error(r.stderr.trim() || `git ${args[0]} failed.`);
  return r.stdout;
}

/**
 * The diff of a file git does not know yet: every line added. Null when it cannot be read.
 * Git ends this command with code 1 because the two sides differ, so that is not a failure here.
 */
export async function newFileDiff(file, { cwd, on }) {
  const r = await exec("git", ["diff", "--no-color", "--unified=3", "--no-index", "--", "/dev/null", file], { cwd, on });
  if (r.code !== 0 && r.code !== 1) throw new Error(r.stderr.trim() || `Cannot read ${file}`);
  return r.stdout;
}

// One WSL round trip. File names are NUL-delimited; an empty field separates the lists.
const BRANCH = String.raw`
set -e
branch=$(git branch --show-current)
base=$(git symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null || true)
if [ -z "$base" ]; then
  for ref in main master; do
    if git rev-parse --verify --quiet "$ref" >/dev/null; then base=$ref; break; fi
  done
fi
merge=
if [ -n "$base" ] && git rev-parse --verify --quiet HEAD >/dev/null; then merge=$(git merge-base HEAD "$base"); fi
printf '%s\0' "$branch" "$base" "$merge"
if [ -n "$merge" ]; then
  git diff --name-only -z "$merge"
  printf '\0'
  git ls-files --others --exclude-standard -z
fi
`;

/**
 * The repo around `cwd`: root, branch, last commit, base branch, merge base and the
 * files changed since the merge base (uncommitted edits included, and new files not yet added
 * to git, which are also listed alone in `untracked`). Null outside a repo.
 */
export async function readRepo(cwd, on, basic = false) {
  const root = (await readGit(["rev-parse", "--show-toplevel"], { cwd, on })).trim();
  if (!root) return null;
  const run = args => git(args, { cwd: root, on });
  const repo = { root, branch: "", head: "", base: null, mergeBase: null, changed: [], untracked: [] };
  if (basic) return { ...repo, basic: true };
  if (inWsl() && !on) {
    const r = await exec("sh", ["-c", BRANCH], { cwd: root });
    if (r.code !== 0) throw new Error(r.stderr.trim() || "Could not read branch changes.");
    const [branch, base, mergeBase, ...paths] = r.stdout.split("\0");
    const untracked = paths.slice(paths.indexOf("") + 1).filter(Boolean);
    return { ...repo, branch: branch || "detached HEAD", base, mergeBase, changed: paths.filter(Boolean), untracked };
  }
  // Each git call costs a few hundred ms on Windows, so the independent ones run together.
  const [branch, head, originHead, main, master, others] = await Promise.all([
    run(["branch", "--show-current"]), run(["log", "-1", "--format=%h %s"]),
    run(["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]),
    run(["rev-parse", "--verify", "--quiet", "main"]), run(["rev-parse", "--verify", "--quiet", "master"]),
    // New files git does not know yet. A diff leaves them out, so they are asked for by name.
    readGit(["ls-files", "--others", "--exclude-standard", "-z"], { cwd: root, on }),
  ]);
  repo.branch = branch || "detached HEAD";
  repo.head = head || "";
  const base = originHead || (main ? "main" : master ? "master" : null);
  repo.base = base;
  if (base) {
    repo.mergeBase = await run(["merge-base", "HEAD", base]);
    const files = repo.mergeBase ? await readGit(["diff", "--name-only", "-z", repo.mergeBase], { cwd: root, on }) : "";
    repo.changed = files.split("\0").filter(Boolean);
    if (repo.mergeBase) {
      repo.untracked = others.split("\0").filter(Boolean);
      repo.changed = [...repo.changed, ...repo.untracked.filter(f => !repo.changed.includes(f))];
    }
  }
  return repo;
}
