// Windows notifications for agents while Herdr isn't focused: one when an agent
// needs you (blocked), one when it finishes (working -> done/idle). Clicking it
// brings Herdr to the front on that agent's pane (open.ps1). Herdr's own sound
// and in-app toast are unchanged; this toast is silent. Coming back to Herdr
// clears the ones it sent from the notification centre.

import { agents, window, exec, appHome, settings } from "herdr";

// How long a state must hold before it's news: an agent that finishes and
// starts again within this is still working.
const SETTLE = { blocked: 800, done: 1500 };

const hash = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7).toString(36);

function describe(a, kind) {
  const name = a.pane_name || a.program?.name || a.app || "Agent";
  const where = [a.space_name, /^\d+$/.test(a.tab_name ?? "") ? null : a.tab_name].filter(Boolean).join(" · ");
  return { title: kind === "blocked" ? `${name} needs your input` : `${name} finished`, body: where };
}

export class AgentAlerts {
  constructor() {
    this.last = new Map(); // address -> status, as last seen
    this.due = new Map(); // address -> { kind, at }
    this.sent = false;
  }

  // Call about once a second with the timer's cx.
  tick(cx) {
    const w = window();
    if (w?.platform !== "windows") return;
    const list = agents(), now = Date.now();
    const seen = new Set();
    for (const a of list) {
      if (!a.pane) continue; // a sub-agent: its parent's turn is the news
      seen.add(a.address);
      const before = this.last.get(a.address);
      this.last.set(a.address, a.status);
      if (before === undefined || before === a.status) continue;
      if (a.status === "blocked") this.due.set(a.address, { kind: "blocked", at: now + SETTLE.blocked });
      else if (before === "working" && (a.status === "done" || a.status === "idle")) this.due.set(a.address, { kind: "done", at: now + SETTLE.done });
      else this.due.delete(a.address);
    }
    for (const address of this.last.keys()) if (!seen.has(address)) { this.last.delete(address); this.due.delete(address); }

    if (w.active) {
      this.due.clear();
      if (this.sent) { this.sent = false; this.run(cx, ["-Clear"]); }
      return;
    }
    for (const [address, d] of this.due) {
      if (d.at > now) continue;
      this.due.delete(address);
      const a = list.find((x) => x.address === address);
      if (!a || (d.kind === "blocked" ? a.status !== "blocked" : a.status !== "done" && a.status !== "idle")) continue;
      const { title, body } = describe(a, d.kind);
      this.sent = true;
      this.run(cx, ["-Title", title, "-Body", body, "-Pane", a.pane, "-Tag", hash(address)]);
    }
  }

  run(cx, args) {
    cx.spawn(async () => {
      try {
        // WSL mode starts commands without Windows' folders on PATH.
        const ps = settings()?.wsl ? "/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe" : "powershell.exe";
        await exec(ps, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", `${appHome()}/mods/my-status/toast.ps1`, ...args], { timeout: 20_000 });
      } catch (e) {
        console.warn(`agent notification failed: ${e}`);
      }
    });
  }
}
