// Ctrl+G (keys.json: my-status.prompt). On a Copilot agent: opens the prompt-editor mod
// to its right (or goes to the one already open for it). Anywhere else the key goes to the program.
import { run, focused, agents, panes, spaces, shared, setShared, notify } from "herdr";
import { create, tree } from "./space-layouts.js";

const APPS = new Set(["copilot"]);
const opening = new Set();

// PaneInfo omits mod props. For an existing split, match its stored target before focusing it.
function promptId(node, terminal) {
  if (node.content?.mod === "prompt-editor" && node.content.props?.terminal === terminal) return node.id;
  for (const child of node.children ?? []) {
    const id = promptId(child, terminal);
    if (id) return id;
  }
}

export function openPrompt(cx) {
  const f = focused();
  if (!f?.terminal) return;
  const agent = agents().find(a => a.address === f.terminal && a.pane === f.pane);
  if (!f.pane || !agent || !APPS.has(agent.app)) {
    run("terminal.send_key", { keys: "ctrl-g", terminal: f.terminal });
    return;
  }
  const terminal = agent.address;
  if (opening.has(terminal)) return;
  opening.add(terminal);
  cx.spawn(async (cx) => {
    try {
      const space = spaces().find(s => s.id === f.space);
      if (!space) return;
      const candidates = panes().filter(p => p.mod === "prompt-editor" && p.tab === f.tab);
      const known = shared("prompt.targets") ?? {};
      let pane = candidates.find(p => known[p.pane]?.terminal === terminal)?.pane;
      if (!pane && candidates.some(p => !known[p.pane])) {
        const id = promptId(await tree(space.machine, f.tab), terminal);
        pane = candidates.find(p => p.pane === (space.machine ? `${space.machine}/${id}` : id))?.pane;
      }
      if (focused()?.pane !== f.pane || focused()?.terminal !== terminal) return;
      if (!pane) {
        const made = await create("pane.split", { pane: f.pane, direction: "right", mod: "prompt-editor", props: { terminal } }, cx);
        pane = made.pane;
        run("pane.rename", { pane, name: "Prompt" });
      }
      const targets = shared("prompt.targets") ?? {};
      const live = panes().filter(p => p.mod === "prompt-editor");
      if (!live.some(p => p.tab === f.tab && p.pane === pane)) return;
      const bindings = Object.fromEntries(live.filter(p => targets[p.pane]).map(p => [p.pane, targets[p.pane]]));
      bindings[pane] = { terminal, app: agent.app };
      setShared("prompt.targets", bindings);
      if (focused()?.tab !== f.tab || ![f.pane, pane].includes(focused()?.pane)) return;
      run("pane.focus", { pane });
      run("prompt-editor.focus");
    } catch (e) {
      notify({ title: "Couldn't open prompt", body: String(e?.message ?? e), level: "error" });
    } finally {
      opening.delete(terminal);
    }
  });
}
