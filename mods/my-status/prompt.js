// Ctrl+G (keys.json: my-status.prompt). On a Copilot agent: opens the prompt-editor mod
// to its right (or goes to the one already open for it). Anywhere else the key goes to the program.
import { run, focused, agents, panes } from "herdr";

const APPS = new Set(["copilot"]);
const same = (a, b) => Boolean(a && b) && (a === b || a.split("/").pop() === b.split("/").pop());

export function openPrompt(cx) {
  const f = focused();
  if (!f?.terminal) return;
  const agent = agents().find((a) => same(a.address, f.terminal));
  if (!f.pane || !agent || !APPS.has(agent.app)) {
    run("terminal.send_key", { keys: "ctrl-g", terminal: f.terminal });
    return;
  }
  const open = panes().find((p) => p.mod === "prompt-editor" && p.tab === f.tab);
  if (open) {
    run("pane.focus", { pane: open.pane });
    run("prompt-editor.focus"); // pane.focus doesn't put the keyboard in the editor itself
    return;
  }
  const before = new Set(panes().map((p) => p.pane));
  run("pane.split", { pane: f.pane, direction: "right", mod: "prompt-editor", props: { terminal: agent.address } });
  // Name it once it shows up.
  cx.spawn(async (cx) => {
    for (let i = 0; i < 60; i++) {
      const made = panes().find((p) => p.tab === f.tab && p.mod === "prompt-editor" && !before.has(p.pane));
      if (made) {
        run("pane.rename", { pane: made.pane, name: "Prompt" });
        return;
      }
      await cx.sleep(20);
    }
  });
}
