import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

// Herdr only resolves imports within a mod. The first mod owns each file.
const groups = [
  ["machine.js", "my-status", "palette", "ci-strip", "mission-tui", "jira-sprint", "git-panel", "tourist", "ai-usage"],
  ["dev.js", "my-spaces", "ports"],
  ["classify.js", "my-tabs", "agent-radio", "synth-scope"],
  ["label.js", "my-agents", "my-tabs"],
  ["lists.js", "file-editor", "prompt-editor", "scratchpad"],
  ["distro-watch.js", "filetree", "git-panel"],
  ["git-guard.js", "git-panel", "git-diff"],
  ["sh.js", "git-panel", "git-diff"],
  ["icons.js", "file-icons", "filetree"],
  ["checks.js", "git-panel", "my-status", "pr-card", "ci-strip"],
  ["freshness.js", "git-panel", "my-status", "pr-card", "jira-sprint"],
];

export async function sync(write = false) {
  const changed = [];
  for (const [file, source, ...targets] of groups) {
    const path = mod => new URL(`../mods/${mod}/${file}`, import.meta.url);
    const text = await readFile(path(source), "utf8");
    for (const mod of targets) {
      let current;
      try { current = await readFile(path(mod), "utf8"); }
      catch (e) { if (e.code !== "ENOENT") throw e; }
      if (text === current) continue;
      changed.push(`${source}/${file} -> ${mod}/${file}`);
      if (write) await writeFile(path(mod), text);
    }
  }
  return changed;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const write = process.argv[2] === "--write";
  const changed = await sync(write);
  for (const change of changed) console.log(change);
  if (changed.length && !write) process.exitCode = 1;
}
