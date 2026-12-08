// Copilot CLI can move to another folder (another worktree) inside its session while its
// process, and so its terminal's cwd, stays where it started. It writes the folder it works
// in to ~/.copilot/session-state/<id>/execution-directory.json; the session is the one whose
// inuse.<pid>.lock belongs to the terminal's foreground process (or its child). One small
// script on the terminal's machine finds it; every 3 s per terminal at most.
import { exec } from "herdr";

const SCRIPT = `PATH="$HOME/.local/bin:$PATH"
fg=$(hc get "$1" --json 2>/dev/null | grep -o '"foreground":{[^}]*' | grep -o '"pid":[0-9]*' | cut -d: -f2)
[ -n "$fg" ] || exit 0
for f in "$HOME"/.copilot/session-state/*/inuse.*.lock; do
  [ -e "$f" ] || continue
  p=\${f##*/inuse.}; p=\${p%.lock}
  if [ "$p" = "$fg" ] || [ "$(ps -o ppid= -p "$p" 2>/dev/null | tr -d ' ')" = "$fg" ]; then
    grep -o '"execution_directory":"[^"]*"' "\${f%/*}/execution-directory.json" 2>/dev/null | cut -d'"' -f4
    exit 0
  fi
done`;
const EVERY = 10000;

export class AgentDirs {
  constructor() { this.dirs = new Map(); this.at = new Map(); this.busy = new Set(); }

  // The folder Copilot works in for terminal `addr`, or null when unknown or not moved.
  get(addr) { return this.dirs.get(addr) ?? null; }

  tick(addr, on, cx) {
    if (!addr || this.busy.has(addr) || Date.now() - (this.at.get(addr) ?? 0) < EVERY) return;
    this.busy.add(addr); this.at.set(addr, Date.now());
    cx.spawn(async (cx) => {
      let dir = null;
      try {
        const r = await exec("bash", ["-c", SCRIPT, "agent-dir", addr.replace(/^.*\//, "")], { on, timeout: 5000 });
        dir = r.code === 0 ? r.stdout.trim() || null : this.get(addr);
      } catch { dir = this.get(addr); }
      this.busy.delete(addr);
      if (dir !== this.get(addr)) { if (dir) this.dirs.set(addr, dir); else this.dirs.delete(addr); cx.notify(); }
    });
  }
}
