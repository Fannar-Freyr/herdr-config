import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, agents, theme, run, window, keys, focused, exec } from "herdr";

// What a machine is called on screen; its real name (for hc and addresses) stays.
const machineLabel = (m) => ({ localhost: "WSL" })[m] ?? m;

// The custom palette mod, else Herdr's own.
const PALETTE = "mod.open:palette";

export default class WorkspaceStatus extends View {
  init(_props, cx) {
    this.git = null;
    this.key = null;
    cx.timer.every(3000, (cx) => { if (window()?.visible !== false) this.refresh(cx); });
  }

  // The focused terminal's folder in the shown space, else the space's own.
  where() {
    const space = spaces().find(s => s.active);
    if (!space) return null;
    const f = focused();
    const cwd = (f?.space === space.id && f.cwd) || space.folder;
    return cwd ? { cwd, on: space.machine ?? null } : null;
  }

  refresh(cx) {
    const at = this.where();
    const key = at ? JSON.stringify(at) : null;
    if (this.busy) { this.again = true; return; }
    if (!at) { this.git = null; this.key = null; return; }
    this.busy = true;
    cx.spawn(async (cx) => {
      let git = null;
      try {
        const r = await exec("git", ["--no-optional-locks", "status", "--porcelain", "--branch"], { cwd: at.cwd, on: at.on, timeout: 5000 });
        if (r.code === 0) {
          const [head = "", ...rest] = r.stdout.split("\n");
          git = {
            changed: rest.filter(Boolean).length,
            ahead: Number(/ahead (\d+)/.exec(head)?.[1] ?? 0),
            behind: Number(/behind (\d+)/.exec(head)?.[1] ?? 0),
          };
        }
      } catch {}
      this.busy = false;
      const same = JSON.stringify(this.git) === JSON.stringify(git) && this.key === key;
      this.git = git; this.key = key;
      if (this.again) { this.again = false; this.refresh(cx); }
      if (!same) cx.notify();
    });
  }

  // The palette key as actually bound, not a hardcoded one; without a
  // binding the hint stays useful ("commands") instead of lying.
  hint() {
    const mac = window()?.platform === "macos";
    const mod = { cmd: mac ? "⌘" : "Ctrl+", ctrl: mac ? "⌃" : "Ctrl+", shift: mac ? "⇧" : "Shift+", alt: mac ? "⌥" : "Alt+", option: mac ? "⌥" : "Alt+" };
    const b = keys().find((k) => k.section === "global" && k.action === PALETTE)
      ?? keys().find((k) => k.section === "global" && k.action === "app.palette");
    const parts = b && b.keys.endsWith("--") ? [...b.keys.slice(0, -2).split("-"), "-"] : b?.keys.split("-");
    const key = parts && parts.map((p) => mod[p.toLowerCase()] ?? p.toUpperCase()).join("");
    return key ? `${key}  commands` : "commands";
  }

  render(cx) {
    const t = theme();
    const space = spaces().find(s => s.active);
    const at = this.where();
    if ((at ? JSON.stringify(at) : null) !== this.key) this.refresh(cx);
    const list = agents();
    const needs = list.filter(a => a.status === "blocked").length;
    const g = this.git;
    const label = (icon, text) => h_flex().gap(6).items_center().child(svg(`mods/workspace-chrome/${icon}.svg`).size(13)).child(text);
    return h_flex().size_full().px(14).gap(16).items_center().bg(t.chrome).border_t(1).border_color(t.border).text_size(11.8).text_color(t.muted)
      .child(label(space?.machine ? "server" : "monitor", space?.machine ? machineLabel(space.machine) : "This computer"))
      .when(Boolean(space?.branch), el => el.child(h_flex().gap(10).items_center()
        .child(label("branch", space.branch))
        .when(Boolean(g?.changed), el => el.child(div().text_color(t.foreground).child(`${g.changed} changed`)))
        .when(Boolean(g?.ahead || g?.behind), el => el.child(div().child([g.ahead ? `↑${g.ahead}` : "", g.behind ? `↓${g.behind}` : ""].filter(Boolean).join(" "))))))
      .child(h_flex().gap(6).items_center().child(div().size(6).rounded(3).bg(t.dim)).child(`${list.length} ${list.length === 1 ? "agent" : "agents"}`)
        .when(needs > 0, el => el.child(div().text_color(t.blocked).child(`· ${needs} ${needs === 1 ? "needs" : "need"} you`))))
      .child(div().flex_1())
      .child(div().id("palette").text_color(t.dim).cursor_pointer().hover(s => s.text_color(t.muted))
        .on_click(() => (keys().some((k) => k.action === PALETTE) ? run("mod.open", { name: "palette" }) : run("app.palette")))
        .child(this.hint()));
  }
}
