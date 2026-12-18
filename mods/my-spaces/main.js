// Workspace spaces: stable colored avatars, listed under the repo their first
// terminal is in now (its main checkout and every worktree together), else under
// their folder; grouped by machine when more than one is known. A group folds on
// click (chevron on the right) and right-click opens a menu: a new space there, or (in a repo) a new space
// on a new worktree branched from the remote's default branch, both set up with
// the default space layout profile when there is one. After a space's name, only what's
// unusual: branch, ahead/behind, and a ring on the mark while an agent works, waits or is done.
// Click to switch, right-click for its menu, drag to reorder within its group.

import { View, div, svg, image, PathBuilder } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle, Popover } from "gpui-base";
import * as dev from "./dev.js";
import { spaces, machines, panes, terminals, run, openOverlay, exec, hc, theme, shared, setShared, watchFolder, window, layout, settings, checking, nextCommand } from "herdr";

// my-status builds the space with the default space layout profile (space-layouts.js).
function newSpaceWithLayout(args) {
  setShared("spaceLayouts.request", { id: `${Date.now()}-${Math.random()}`, at: Date.now(), op: "new-space", args });
  run("my-status.space-layouts");
}

// What a machine is called on screen; its real name (for hc and addresses) stays.
const machineLabel = (m) => ({ localhost: "WSL" })[m] ?? m;
// In WSL mode this computer is the distro.
const localLabel = () => (settings()?.wsl ? "WSL" : "This computer");

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

// Where a space is now: its first terminal's live folder, else where it was made.
// `ps`: panes(), read once by the caller (each read copies every pane).
const place = dev.place;
const ROW_HEIGHT = 28;
// A row whose git line shows under the name.
const ROW_HEIGHT_GIT = 42;
const GROUP_INDENT = 4;
const RAIL_CELL = 32;
const railCell = (el) => h_flex().flex_none().justify_center().child(el);
const where = (s, ps) => JSON.stringify([s.machine ?? null, place(s, ps)]);
const base = (path) => path.replace(/[\\/]+$/, "").split(/[\\/]/).pop();
// A folder group's name: its last part, "~" for a home folder.
const folderName = (path) => !path || /^(\/home\/[^/]+|\/root|\/Users\/[^/]+|[A-Za-z]:\\Users\\[^\\]+)[\\/]*$/.test(path) ? "~" : base(path) || path;
// A repo's name from its git folder: the folder holding .git, a bare repo's own
// name, or the folder holding a hidden bare repo (<project>/.bare).
const repoName = (common) => {
  if (common.endsWith("/.git")) return base(common.slice(0, -5));
  const own = base(common);
  return own === ".bare" ? base(common.slice(0, -own.length - 1)) : own.replace(/\.git$/, "");
};
// Changes made outside Herdr (an editor's save, a commit in another app): looked
// for this often, in repos the list shows, while the window is in front.
const FALLBACK = 60000;
// Places looked at together. All at once, a few hundred spaces
// run out of the app's open files (256 when started from the Dock on macOS) or
// past a machine core's 16 running execs, and those spaces wait for FALLBACK.
const AT_ONCE = 6;

// One core execution. Keep Git's final newline separate from any in the paths.
const REFS = String.raw`
git rev-parse --path-format=absolute --show-toplevel || exit 1
printf '\0'
git rev-parse --path-format=absolute --git-common-dir || exit 1
printf '\0'
git symbolic-ref -q HEAD
printf '\0'
git rev-list --left-right --count 'HEAD...@{upstream}' 2>/dev/null || :
`;

async function readRefs(cwd, on) {
  if (on || settings()?.wsl || window()?.platform !== "windows") return exec("sh", ["-c", REFS], { cwd, on });
  // Native Windows Git does not require sh on PATH.
  const git = (...args) => exec("git", args, { cwd, on });
  const paths = await Promise.all(["--show-toplevel", "--git-common-dir"].map(arg =>
    git("rev-parse", "--path-format=absolute", arg)));
  const failed = paths.find(r => r.code !== 0);
  if (failed) return failed;
  const refs = await Promise.all([git("symbolic-ref", "-q", "HEAD"), git("rev-list", "--left-right", "--count", "HEAD...@{upstream}")]);
  return { code: 0, stdout: [...paths, ...refs].map(r => r.code === 0 ? r.stdout : "").join("\0") };
}

// What a stored color name looks like on an avatar (the same in every mod
// that draws space avatars): one strong color per hue, light and dark alike.
const MARK = {
  "orb-cobalt": "#3b82f6",
  "orb-emerald": "#10b981",
  "orb-ruby": "#ef4444",
  "orb-gold": "#f59e0b",
  "orb-pearl": "#cbd5e1",
  outrun: "#f43f5e",
  cyber: "#06b6d4",
  miami: "#2dd4bf",
  holo: "#c084fc",
  plasma: "#8b5cf6",
  "oil-slick": "#10b981",
  eclipse: "#f59e0b",
  toxic: "#84cc16",
  glitch: "#e11d48",
  thermal: "#f97316",
  nebula: "#a855f7",
  prism: "#38bdf8",
  mercury: "#94a3b8",
  matcha: "#65a30d",
  "blood-moon": "#dc2626",
  disco: "#e879f9",
  acid: "#a3e635",
  vapor: "#ec4899",
  lava: "#f97316",
  aurora: "#14b8a6",
  sherbet: "#fb7185",
  ansi6: "#22a99a",
  ansi3: "#e3814f",
  ansi4: "#5b8def",
  ansi5: "#8b7cf6",
  ansi2: "#3fae6a",
  ansi1: "#d9649a",
};

// The disc's gradient per stored color: `marks/<name>.svg`, drawn as an image in the
// mark's 20 px box (paint_path fills only a gradient's first stop).
const PALETTE = Object.keys(MARK);
const GRADIENT = new Set(PALETTE);

// A leading emoji in a space name (same rule in spaces and picker).
// Newer pictographs such as 🖥 may be drawn as emoji without VS16. A trailing
// selector, modifier or joiner can signal that we matched only part of a glyph.
const EMOJI = /^(?:[#*0-9]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|(?:\p{Emoji_Presentation}|(?=[\u{1F000}-\u{1FFFF}])\p{Extended_Pictographic}|\p{Extended_Pictographic}(?=\uFE0F)|\p{Emoji_Modifier_Base}(?=\p{Emoji_Modifier}))\uFE0F?[\p{Emoji_Modifier}\u{E0020}-\u{E007F}]*(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)(?![\p{Grapheme_Extend}\p{Emoji_Modifier}\u200D])/u;

const tint = (c, a) => c.slice(0, 7) + Math.round(a * 255).toString(16).padStart(2, "0");

// Dev server controls on a row (dev.js). Presses on them stop at the control, so they neither
// select nor drag the row.
const DEV_ICON = (name) => `mods/my-spaces/dev/${name}.svg`;
// What a yes/no question from a start script is called on the row.
const askLabel = (q) => (/remote swagger and generate new API files/i.test(q) ? "Generate API files?" : "asks");
const stopPress = (el) => el.on_mouse_down("left", (_e, cx) => cx.stop_propagation());
function devButton(id, icon, color, tip, act, t, size = 11, rest = color) {
  return stopPress(div().id(id).flex_none().size(20).flex().items_center().justify_center().rounded(5)
    .text_color(rest).hover((s) => s.bg(tint(color, 0.16)).text_color(color)).tooltip(tip))
    .on_click((_e, cx) => { cx.stop_propagation(); act(cx); })
    .child(svg(DEV_ICON(icon)).size(size).flex_none());
}
function devChip(id, text, color, tip, act) {
  return stopPress(div().id(id).flex_none().h(16).px(5).flex().items_center().justify_center().rounded(4)
    .text_size(10.5).font_semibold().text_color(color).bg(tint(color, 0.14)).hover((s) => s.bg(tint(color, 0.28))).tooltip(tip))
    .on_click((_e, cx) => { cx.stop_propagation(); act(cx); }).child(text);
}

// A space speaks up only when something in it needs you.
export function glyph(status) {
  return status === "blocked" || status === "done" ? "●" : "·";
}

// The space mark is a plain disc. While an agent works, waits or has finished, a status dot
// sits on its upper right like a notification badge, inside a halo of the row's own background
// (the sidebar's, then the selected or hover tint, as the row paints them). All are paths in one
// box, so they share an origin at any zoom. The dot breathes while an agent works, and is
// steady when one waits or has finished.
const MARK_BOX = 20;
const BADGE = new Set(["working", "blocked", "done"]);
const C = { x: 9, y: 11, r: 8 };
const A0 = -Math.PI / 4;
const B = { x: C.x + C.r * Math.cos(A0), y: C.y + C.r * Math.sin(A0), r: 3, halo: 4.5 };
function circlePath(b, cx, cy, r) {
  const k = 0.5522847498 * r;
  return b.move_to(cx + r, cy)
    .cubic_bezier_to(cx, cy + r, cx + r, cy + k, cx + k, cy + r)
    .cubic_bezier_to(cx - r, cy, cx - k, cy + r, cx - r, cy + k)
    .cubic_bezier_to(cx, cy - r, cx - r, cy - k, cx - k, cy - r)
    .cubic_bezier_to(cx + r, cy, cx + k, cy - r, cx + r, cy - k)
    .close();
}
const DISC = circlePath(PathBuilder.fill(), C.x, C.y, C.r).build();
const HALO = circlePath(PathBuilder.fill(), B.x, B.y, B.halo).build();
const DOT = circlePath(PathBuilder.fill(), B.x, B.y, B.r).build();
const layer = (path, color) => globalThis.window.paint_path(path, color).absolute().inset_0().size_full();
function spaceMark(t, w, fill, tint) {
  return div().relative().size(MARK_BOX).flex_none()
    .child(typeof fill === "object" ? image(fill.image).absolute().inset_0().size(MARK_BOX) : layer(DISC, fill))
    .when(BADGE.has(w.status), (el) => el
      .child(layer(HALO, t.background))
      .when(Boolean(tint), (h) => h.child(layer(HALO, tint)))
      .child(div().id(`badge-${w.id}`).absolute().inset_0()
        .when(w.status === "working", (r) => r.loop("opacity", { from: 0.35, to: 1, period: 1800 }))
        .child(layer(DOT, tone(t, w.status)))));
}

export function tone(t, status) {
  return t[status] ?? t.unknown;
}

export default class Spaces extends View {
  init(_props, cx) {
    this.git = {}; // where() -> { name, branch, ahead, behind, repo, linked }, null: not a repo
    this.checked = {}; // where() -> when it was last looked at
    this.unsure = new Set(); // where()s git couldn't answer for (a machine away)
    this.pending = new Set(); // where()s to look at next
    this.busy = {}; // pane -> an agent working or a program in front of its shell
    this.ready = {}; // machine -> its layout was readable at the last look
    this.at = {}; // space -> its where() at the last look
    this.watching = new Map(); // local repos' pending folder watches
    // Spaces made while this runs wait (at most a moment) for their git, so a
    // worktree appears under its repo instead of jumping there.
    this.shown = new Set(spaces().map((s) => s.id));
    this.born = {};
    this.pressed = null;
    this.over = null;
    this.scroll = ScrollHandle.new(); // the list's position: the active space is brought into view through it
    this.activeAt = -1; // the active space's place among the list's children (headers and rows), -1 when not drawn
    this.machines = [];
    try {
      this.reconnecting = JSON.parse(localStorage.getItem("machines.reconnecting") ?? "{}");
      if (!this.reconnecting || typeof this.reconnecting !== "object" || Array.isArray(this.reconnecting)) this.reconnecting = {};
      for (const state of Object.values(this.reconnecting)) state.busy = false;
    } catch { this.reconnecting = {}; }
    try { this.folded = new Set(JSON.parse(localStorage.getItem("machines.folded") ?? "[]")); } catch { this.folded = new Set(); }
    try { this.foldedGroups = new Set(JSON.parse(localStorage.getItem("groups.folded") ?? "[]")); } catch { this.foldedGroups = new Set(); }
    this.groupMenu = null;
    this.groupOf = {}; // space -> its group's key, as last listed
    this.moveQueued = false;
    this.colorQueued = false;
    if (checking()) return;
    this.refreshMachines(cx);
    cx.spawn(async () => {
      for (;;) if (await nextCommand() === "refresh-dev") dev.refresh();
    });
    cx.timer.every(15000, cx => { if (window()?.visible !== false) this.refreshMachines(cx); });
    // Refresh only when the refs could have changed (see `due`).
    cx.timer.every(250, (cx) => this.checkNew(cx));
  }

  close() {
    for (const pending of this.watching?.values() ?? []) pending?.cancel?.();
    this.watching?.clear?.();
  }

  ensureColors(sp) {
    const ids = new Set(sp.map(p => p.id));
    const current = shared("space.colors") ?? {};
    const kept = Object.fromEntries(Object.entries(current).filter(([id]) => ids.has(id)));
    let changed = Object.keys(kept).length !== Object.keys(current).length;
    for (const p of sp) {
      if (kept[p.id] || p.name === "~") continue;
      const uses = c => Object.values(kept).filter(v => v === c).length;
      kept[p.id] = PALETTE.reduce((best, c) => uses(c) < uses(best) ? c : best);
      changed = true;
    }
    if (changed) setShared("space.colors", kept);
    return kept;
  }

  checkNew(cx) {
    if (window()?.visible === false) return;
    const now = Date.now();
    const sp = spaces();
    this.ensureColors(sp);
    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    const due = this.due(now, sp, panes());
    if (due.size) this.refreshGit(due, cx);
    if (sp.some((s) => !this.shown.has(s.id)) || this.orderingDue(now)) cx.notify();
  }

  // Places whose git could have changed: new ones (a new space, a cd), where a
  // command or an agent's turn just ended (a checkout, a commit, edits), those on
  // a machine that is back, and repos in view whose fallback is due.
  due(now, sp, ps) {
    // Moved there: what it knew of that place may be old.
    const at = {};
    for (const s of sp) at[s.id] = where(s, ps);
    const keys = new Set(Object.values(at).filter((k) => JSON.parse(k)[1]));
    for (const k of Object.keys(this.git)) if (!keys.has(k)) {
      delete this.git[k];
      delete this.checked[k];
      this.unsure.delete(k);
    }
    const repos = new Set(Object.values(this.git).filter(Boolean).map((g) => g.repo));
    for (const [repo, pending] of this.watching) if (!repos.has(JSON.stringify([null, repo]))) {
      this.watching.delete(repo);
      pending.cancel();
    }
    const due = new Set([...keys].filter((k) => !(k in this.git)));
    for (const [id, k] of Object.entries(at)) if (this.at[id] && this.at[id] !== k && keys.has(k)) due.add(k);
    this.at = at;
    const spaceOf = {};
    for (const s of sp) for (const t of s.tabs ?? []) spaceOf[t.id] = s;
    const busy = {};
    for (const p of ps) {
      if (!p.terminal || !spaceOf[p.tab]) continue;
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);
      if (this.busy[p.pane] && !busy[p.pane]) this.sameRepo(at[spaceOf[p.tab].id], keys).forEach((k) => due.add(k));
    }
    this.busy = busy;
    for (const m of machines()) {
      const ready = m.layout === "ready";
      if (ready && this.ready[m.name] === false) for (const k of keys) if (JSON.parse(k)[0] === m.name) due.add(k);
      this.ready[m.name] = ready;
    }
    if (window()?.active) {
      for (const k of keys) {
        const asks = this.git[k] || this.unsure.has(k);
        if (asks && !this.folded.has(JSON.parse(k)[0]) && now - (this.checked[k] ?? 0) > FALLBACK) due.add(k);
      }
    }
    return due;
  }

  // `key` and the other places in its repo (a commit there moves their ahead/behind).
  sameRepo(key, keys) {
    const repo = this.git[key]?.repo;
    return [key, ...(repo ? [...keys].filter((k) => this.git[k]?.repo === repo) : [])];
  }

  refreshMachines(cx) {
    cx.spawn(async cx => {
      try { const r = await hc(["machine", "ls", "--json"]); if (r.code === 0) this.machines = (JSON.parse(r.stdout).machines ?? []).filter((m) => !m.temporary); } catch {}
      cx.notify();
    });
  }

  rebuilt(machine) {
    return machine?.state === "unreachable" && /^a different core answers there \("[^"]+"\)$/.test(machine.why ?? "");
  }

  reconnect(machine, cx) {
    const name = machine.name;
    if (this.reconnecting[name]?.busy) return;
    const state = this.reconnecting[name] ??= { machine, removed: false };
    state.busy = true;
    state.error = null;
    localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
    cx.notify();
    cx.spawn(async cx => {
      try {
        const ask = async args => {
          const r = await hc([...args, "--json"]);
          if (r.code !== 0) {
            let error;
            try { error = JSON.parse(r.stdout || r.stderr).error?.message; } catch {}
            throw new Error(error || r.stderr || r.stdout || "Couldn't connect.");
          }
        };
        if (!state.removed) {
          await ask(["machine", "rm", name]);
          state.removed = true;
          localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
        }
        const args = ["machine", "add"];
        if (machine.via) args.push("--via", machine.target);
        else args.push(machine.target);
        args.push("--name", name);
        if (machine.session) args.push("--session", machine.session);
        if (machine.temporary) args.push("--temp");
        await ask(args);
        this.folded.delete(name);
        localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
        delete this.reconnecting[name];
      } catch (e) {
        state.error = String(e.message ?? e);
        state.busy = false;
      }
      localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
      this.refreshMachines(cx);
      cx.notify();
    });
  }

  // One look at a time, each place once however often it was asked for meanwhile.
  refreshGit(keys, cx) {
    for (const k of keys) this.pending.add(k);
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (cx) => {
      while (this.pending.size) {
        const keys = [...this.pending];
        this.pending.clear();
        let next = 0;
        await Promise.all(Array.from({ length: Math.min(AT_ONCE, keys.length) }, async () => {
          while (next < keys.length) await this.check(keys[next++], cx);
        }));
      }
      this.refreshing = false;
      cx.notify();
    });
  }

  // One place's git: branch, ahead/behind, its repo.
  async check(key, cx) {
    const [on, cwd] = JSON.parse(key);
    this.checked[key] = Date.now();
    this.unsure.delete(key);
    try {
      const r = await readRefs(cwd, on);
      if (r.code !== 0) {
        // Only git's own "no" is remembered as no repo; anything else is asked again.
        if (!/not a git repository/i.test(r.stderr)) {
          this.unsure.add(key);
          this.git[key] ??= null;
        } else this.git[key] = null;
        return;
      }
      // The repo's own .git folder names it; a worktree's top differs from it.
      const [top, repo, branch, counts] = r.stdout.split("\0").map(s => s.replace(/\n$/, ""));
      if (!top || !repo || counts === undefined) throw new Error("Incomplete git response");
      const name = repoName(repo);
      const [ahead, behind] = counts ? counts.trim().split(/\s+/).map(Number) : [0, 0];
      const info = { name, branch: branch.replace(/^refs\/heads\//, "") || "(detached)", ahead, behind, repo: JSON.stringify([on, repo]), on, top, linked: repo !== `${top}/.git` };
      if (this.git[key]?.branch !== info.branch) dev.invalidate(top, on);
      this.git[key] = info;
      if (!on) this.watch(repo, cx);
    } catch {
      // Couldn't ask (the machine is away): keep what it showed, look again later.
      this.git[key] ??= null;
      this.unsure.add(key);
    }
  }

  watch(repo, cx) {
    if (this.watching.has(repo)) return;
    const pending = watchFolder(repo);
    this.watching.set(repo, pending);
    cx.spawn(async (cx) => {
      let current = pending;
      try {
        for (;;) {
          await current;
          if (this.watching.get(repo) !== current) return;
          const mine = JSON.stringify([null, repo]);
          const keys = Object.keys(this.git).filter((k) => this.git[k]?.repo === mine);
          if (!keys.length) break;
          this.refreshGit(keys, cx);
          current = watchFolder(repo);
          this.watching.set(repo, current);
        }
      } catch {}
      if (this.watching.get(repo) === current) this.watching.delete(repo);
    });
  }

  menu(w) {
    const key = where(w, panes());
    const hasGit = Object.prototype.hasOwnProperty.call(this.git, key);
    const g = this.git[key];
    const git = hasGit ? (g ? (g.linked ? "linked" : "main") : null) : undefined;
    // A popup is as tall as its items; height is only the most.
    openOverlay({ mod: "my-menu", kind: "popup", width: 222, height: 260, props: { tab: "space", target: { id: w.id }, ...(hasGit ? { git } : {}) } });
  }

  orderingDue(now) {
    return this.ordering && now - this.ordering.at >= 1000
      && this.ordering.machines.every(name => machines().some(m => m.name === name && m.layout === "ready"));
  }

  // Spaces in order, each repo's (main checkout and worktrees) or folder's together,
  // groups where their first space was. Each row carries its group.
  ordered(cx) {
    const sp = spaces(), ps = panes();
    const ready = (w) => this.shown.has(w.id) || where(w, ps) in this.git || Date.now() - (this.born[w.id] ??= Date.now()) > 1500;
    for (const w of sp) if (!this.shown.has(w.id) && ready(w)) this.shown.add(w.id);
    const groups = new Map();
    for (const [i, w] of sp.entries()) {
      const at = place(w, ps), g = this.git[where(w, ps)] ?? null;
      const common = g ? JSON.parse(g.repo)[1] : null;
      const key = g ? g.repo : JSON.stringify(["folder", w.machine ?? null, at]);
      if (!groups.has(key)) groups.set(key, {
        key, machine: w.machine ?? null, repo: Boolean(g),
        label: g ? g.name : folderName(at),
        // New spaces open in the main checkout; a bare repo has none, so where its first space is.
        folder: common?.endsWith("/.git") ? common.slice(0, -5) : at,
        rows: [],
      });
      groups.get(key).rows.push({ w, i, g });
    }
    const out = [...groups.values()].flatMap((group) => group.rows.map((r) => ({ ...r, group })));
    this.groupOf = Object.fromEntries(out.map((r) => [r.w.id, r.group.key]));
    // Simulate the batch so later indexes include earlier moves. An attempted
    // write can lose a sync conflict: allow the echo to settle before retrying.
    const order = sp.map(w => w.id);
    const target = out.map(r => r.w.id);
    const key = JSON.stringify([order, target, machines()]);
    if (order.every((id, i) => id === target[i])) {
      this.ordering = null;
    } else if (!checking() && cx && !this.moveQueued && (this.ordering?.key !== key || this.orderingDue(Date.now()))) {
      const moves = [], moved = new Set();
      for (let i = 0; i < out.length; i++) {
        const from = order.indexOf(out[i].w.id);
        if (from === i) continue;
        moves.push({ id: out[i].w.id, index: i + 1 });
        moved.add(out[i].w.machine ?? null);
        order.splice(i, 0, order.splice(from, 1)[0]);
      }
      this.ordering = { key, at: Date.now(), machines: [...moved] };
      this.moveQueued = true;
      cx.timer.after(0, () => {
        this.moveQueued = false;
        for (const m of moves) run("space.move", m);
      });
    }
    return out.filter(r => this.shown.has(r.w.id));
  }

  // The rows, under a header per machine once one isn't this computer.
  grouped(t, collapsed, cx) {
    const rows = this.ordered(cx);
    // Where the active space's row lands among the children this returns: the list scrolls by its direct
    // children, and machine headers, login notes and loading rows count too.
    this.activeAt = -1;
    let before = 0;
    const remote = [...new Set([...rows.map(r => r.w.machine).filter(Boolean), ...this.machines.map(m => m.name), ...Object.keys(this.reconnecting)])].sort();
    const loading = m => {
      const layout = machines().find(k => k.name === m)?.layout;
      return layout === "loading" || (!layout && this.machines.some(k => k.name === m && k.state === "connected"))
        || spaces().some(s => (s.machine ?? null) === m && !this.shown.has(s.id));
    };
    const loadingRow = m => h_flex().id(`machine-loading-${m ?? "local"}`).h(28).flex_none().px(collapsed ? 0 : 8).items_center().when(collapsed, el => el.justify_center()).text_size(12).text_color(t.dim).child(collapsed ? "…" : "Loading…");
    if (!remote.length) {
      if (loading(null) && !rows.length) return [loadingRow(null)];
      const { items, active } = this.withGroups(rows, t, collapsed, cx);
      this.activeAt = active;
      return items;
    }
    // This computer gets a header only while it has spaces (or some are loading).
    const local = rows.some(r => !r.w.machine) || loading(null);
    const machineNames = [...(local ? [null] : []), ...remote];
    return machineNames.flatMap((m) => {
      const mine = rows.filter((r) => (r.w.machine ?? null) === m);
      const repair = this.reconnecting[m];
      const machine = this.machines.find(k => k.name === m) ?? repair?.machine;
      const connected = !m || machine?.state === "connected";
      const rebuilt = this.rebuilt(machine) || !!repair;
      const login = machine?.state === "needs_login" ? `hc machine login ${m}` : null;
      const folded = this.folded.has(m);
      const icon = svg(`mods/workspace-chrome/${m ? "server" : "monitor"}.svg`).size(13).flex_none();
      const badge = div().absolute().right(-3).bottom(-2).size(6).rounded(3).border_1().border_color(t.background).bg(connected ? t.ansi2 : t.dim);
      const head = h_flex().id(`machine-${m ?? "local"}`).h(26).flex_none().px(collapsed ? 0 : 8).gap(7).items_center().text_size(11).text_color(t.dim)
        .when(collapsed, el => el.mt(4).w(RAIL_CELL).justify_center().rounded(6).tooltip(login ? `${machineLabel(m)} needs a login: run ${login}. Click for Copy.` : m ? `${machineLabel(m)} · ${connected ? "connected" : (machine?.state ?? "asleep").replace(/_/g, " ")}` : "This computer"))
        .cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => {
          if (collapsed && login) { run("app.settings", { section: "machines" }); return; }
          folded ? this.folded.delete(m) : this.folded.add(m);
          localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
          cx.notify();
        })
        .when(machine?.keeps_running_after_logout === false, el => el.child(div().id(`machine-logout-${m}`)
          .flex_none().text_color(t.blocked).tooltip("Agents stop when you disconnect. Click for the fix.")
          .on_click((_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "machine-add", kind: "dialog", width: 560 }); }).child("⚠")))
        .when(!collapsed, el => el.child(icon))
        .when(collapsed, el => el.child(div().relative().flex_none().child(icon).when(Boolean(m), el => el.child(badge))))
        .when(!collapsed, el => el.child(div().flex_1().truncate().child(m ? machineLabel(m) : localLabel()))
          .when(!connected && !rebuilt && !login, el => el.child(div().flex_none().child((machine?.state ?? "asleep").replace(/_/g, " "))))
          .when(rebuilt, el => el.child(h_flex().flex_none().gap(3).items_center()
            .child(div().max_w(140).truncate().child(repair?.error || "rebuilt ·"))
            .child(div().id(`machine-connect-${m}`).text_color(repair?.error ? t.blocked : t.muted)
              .hover(s => s.text_color(t.foreground))
              .tooltip(repair?.error || "This machine was rebuilt or replaced. Click to connect to the new one.")
              .on_click((_e, cx) => { cx.stop_propagation(); this.reconnect(machine, cx); })
              .child(repair?.busy ? "Connecting…" : "Connect"))))
          .when(connected, el => el.child(div().id(`machine-add-${m ?? "local"}`).flex_none().px(4).rounded(4).hover(s => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => { cx.stop_propagation(); run("space.new", { machine: m ?? "" }); }).child("+")))
          .child(div().size(6).rounded(3).flex_none().bg(connected ? t.ansi2 : t.dim))
          .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none()));
      const empty = h_flex().id(`machine-new-${m ?? "local"}`).h(28).flex_none().px(collapsed ? 0 : 8).gap(7).items_center().rounded(7)
        .text_size(12).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
        .on_click(() => run("space.new", { machine: m ?? "" }))
        .when(collapsed, el => el.w(RAIL_CELL).rounded(6).justify_center().tooltip(`New space on ${m ? machineLabel(m) : localLabel().replace(/^This/, "this")}`)
          .child(h_flex().size(18).rounded(5).border_1().border_color(t.dim).items_center().justify_center()
            .child(svg("mods/workspace-chrome/plus.svg").size(10))))
        .when(!collapsed, el => el.child(svg("mods/workspace-chrome/plus.svg").size(12)).child("New space there"));
      if (!collapsed && rebuilt) { before += 1; return [head]; }
      const cell = collapsed ? railCell : (el) => el;
      const guidance = !collapsed && login ? [v_flex().px(8).pb(6).gap(3).flex_none()
        .child(div().text_size(11).text_color(t.blocked).child("needs a login: run"))
        .child(h_flex().gap(5).items_center()
          .child(div().flex_1().min_w(0).truncate().tooltip(login).text_size(11).text_color(t.muted).child(login))
          .child(div().id(`machine-login-copy-${m}`).flex_none().px(5).py(2).rounded(4)
            .text_size(11).text_color(t.foreground).bg(t.raised).cursor_pointer().hover(s => s.bg(t.hover))
            .on_click((_e, cx) => { cx.stop_propagation(); cx.write_to_clipboard(login); this.copiedLogin = login; cx.notify(); })
            .child(this.copiedLogin === login ? "Copied" : "Copy")))] : [];
      const listed = folded ? { items: [], active: -1 } : this.withGroups(mine, t, collapsed, cx);
      const items = [cell(head), ...guidance, ...(folded ? [] : mine.length ? listed.items : [loading(m) ? loadingRow(m) : cell(empty)])];
      const first = listed.active;
      if (first >= 0) this.activeAt = before + 1 + guidance.length + first;
      before += items.length;
      return items;
    });
  }

  // A group's rows under its header (the rail lists spaces alone), and where the
  // active space is among them: its header's place when its group is folded.
  withGroups(rows, t, collapsed, cx) {
    if (collapsed) return { items: rows.map((r) => this.compact(r, t)), active: rows.findIndex((r) => r.w.active) };
    const items = [];
    let active = -1, header = -1;
    for (const [n, r] of rows.entries()) {
      if (n === 0 || rows[n - 1].group.key !== r.group.key) {
        header = items.length;
        items.push(this.groupHeader(r.group, rows.filter((k) => k.group.key === r.group.key), t, cx));
      }
      if (this.foldedGroups.has(r.group.key)) {
        if (r.w.active) active = header;
        continue;
      }
      if (r.w.active) active = items.length;
      items.push(this.row(r, t, cx));
    }
    return { items, active };
  }

  // A repo's or folder's row: click folds it (chevron on the right), right-click opens its new-space menu.
  groupHeader(group, members, t, cx) {
    const on = group.machine ?? null;
    // A repo's primary checkout runs its dev server from here, as ports' "main" row did.
    const d = group.repo && group.folder ? dev.look(group.folder, on, cx) : null;
    const shows = d && d.state !== "none";
    const folded = this.foldedGroups.has(group.key), hovered = this.hoverGroup === group.key;
    const id = `group-${[...group.key].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7).toString(36)}`;
    const fold = (open) => {
      open ? this.foldedGroups.delete(group.key) : this.foldedGroups.add(group.key);
      localStorage.setItem("groups.folded", JSON.stringify([...this.foldedGroups]));
    };
    const line = shows ? this.devLine(id, d, group.folder, on, t) : null;
    return h_flex().id(id).h(26).flex_none().mt(4).pl(8).pr(8).gap(6).items_center().rounded(6)
      .text_size(12.5).font_semibold().text_color(members.some((r) => r.w.active) ? t.foreground : t.muted)
      .cursor_pointer().hover((s) => s.bg(t.hover))
      .when(this.groupMenu === group.key, (el) => el.bg(t.hover))
      .on_click((_e, cx) => { fold(folded); cx.notify(); })
      .on_mouse_down("right", (_e, cx) => { this.groupMenu = group.key; cx.notify(); })
      .child(div().size(13).flex_none().flex().items_center().justify_center().text_color(t.dim).child(
        hovered ? svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none()
        : folded ? div().text_size(11).child(String(members.length))
        : svg("mods/workspace-chrome/folder.svg").size(13).flex_none()))
      .on_hover((hovered, cx) => {
        const next = hovered ? group.key : this.hoverGroup === group.key ? null : this.hoverGroup;
        if (next !== this.hoverGroup) { this.hoverGroup = next; cx.notify(); }
      })
      // A dev server's status or question stands in for the folder name while it has one.
      .child(line ?? div().min_w(0).truncate().tooltip(group.folder || "~").child(group.label))
      .child(div().flex_1())
      .when(Boolean(shows), (el) => el.child(this.devControls(id, d, group.folder, on, group.label, t, { hover: hovered, main: true })))
      .child(this.groupMenuButton(group, id, fold, t));
    return head;
  }

  // The group's menu, opened by a right-click on its header and anchored to an empty spot at
  // the header's right end. "New worktree" only in a repo: it opens the
  // my-worktree dialog, which fetches and branches from origin's default branch.
  groupMenuButton(group, id, fold, t) {
    const open = this.groupMenu === group.key;
    const close = (cx) => { this.groupMenu = null; cx.notify(); };
    const item = (key, icon, label, act) => h_flex().id(`${id}-${key}`).h(28).px(8).gap(8).items_center().rounded(6)
      .text_color(t.foreground).cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { cx.stop_propagation(); close(cx); fold(true); act(); })
      .child(svg(`mods/workspace-chrome/${icon}.svg`).size(14).flex_none().text_color(t.muted))
      .child(div().flex_1().whitespace_nowrap().child(label));
    const items = [item("space", "plus", "New space", () => (shared("spaceLayouts.profiles")?.default
      ? newSpaceWithLayout({ folder: group.folder, machine: group.machine ?? "" })
      : run("space.new", { folder: group.folder, machine: group.machine ?? "" })))];
    if (group.repo) items.push(item("worktree", "git-branch", "New worktree", () => openOverlay({
      mod: "my-worktree", kind: "dialog", width: 460, height: 340,
      props: { folder: group.folder, machine: group.machine ?? null, action: "new", base: "default", layout: true },
    })));
    // -6: the header's gap before this zero-width anchor would push its right end in.
    return div().id(`${id}-menu`).flex_none().ml(-6).on_click((_e, cx) => cx.stop_propagation())
      .child(Popover.new(`${id}-pop`).anchor("top_right").open(open)
        .on_open_change((value, cx) => { this.groupMenu = value ? group.key : null; cx.notify(); })
        .trigger(div().id(`${id}-new`).w(0).h(20))
        .content(v_flex().mt(4).w(170).p(4).gap(1).bg(t.popover).border_1().border_color(t.border).rounded(8).shadow_lg()
          .text_size(12.8).font_normal().children(items)));
  }

  // Only what's unusual, on a line under the name: "spike \u21912 \u21931", or
  // null. The repo is on the group's row; the branch goes when the name already
  // says it (a worktree is named after its branch), and master/main go: nearly
  // every space is on one.
  gitLine(g, name, t) {
    const raw = g.branch ?? "detached";
    const fullName = name.toLowerCase();
    const emoji = EMOJI.exec(name)?.[0];
    const label = emoji ? name.slice(emoji.length).trim().toLowerCase() : fullName;
    const same = (a) => {
      const text = a.toLowerCase();
      return text === fullName || text === label;
    };
    const branch = same(raw) || raw === "master" || raw === "main" ? "" : raw;
    if (!branch && !(g.ahead > 0) && !(g.behind > 0)) return null;
    return h_flex()
      .min_w(0)
      .gap(5)
      .items_center()
      .text_size(11.5)
      .text_color(t.dim)
      .when(Boolean(branch), (el) => el.child(div().min_w(0).truncate().child(branch)))
      .when(g.ahead > 0, (el) => el.child(div().flex_none().text_color(t.ansi2).child(`\u2191${g.ahead}`)))
      .when(g.behind > 0, (el) => el.child(div().flex_none().text_color(t.ansi1).child(`\u2193${g.behind}`)));
  }

  row({ w, i, g }, t, cx) {
    const on = w.active;
    const fromIndex = this.pressed === null ? -1 : spaces().findIndex(s => s.id === this.pressed);
    const colors = shared("space.colors") ?? {};
    const color = colors[w.id] ?? "ansi6";
    const fill = color.startsWith("#") ? color : (GRADIENT.has(color) ? { image: `mods/my-spaces/marks/${color}.svg` } : MARK[color] ?? t[color]);
    // The primary checkout's server belongs to the repo header (groupHeader); its row
    // only offers the hover buttons, so status isn't shown twice.
    const d = g?.top ? dev.look(g.top, g.on ?? null, cx) : null;
    const line = (d && g.linked && this.devLine(w.id, d, g.top, g.on ?? null, t)) ?? (g ? this.gitLine(g, w.name, t) : null);
    return v_flex()
      .relative()
      .id(`space-${w.id}`)
      .pl(7 + GROUP_INDENT)
      .pr(8)
      .h(line ? ROW_HEIGHT_GIT : ROW_HEIGHT)
      .flex_none()
      .justify_center()
      .rounded(8)
      .when(on, (el) => el.bg(t.selected))
      .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
      .when(this.pressed === w.id && this.over !== w.id, (el) => el.opacity(0.5))
      .when(this.pressed !== null && this.over === w.id && this.pressed !== w.id, (el) => el.child(
        div().absolute().left(0).right(0).h(2).bg(t.accent)
          .when(fromIndex < i, line => line.bottom(0))
          .when(fromIndex > i, line => line.top(0)),
      ))
      .on_mouse_down("left", () => {
        this.pressed = w.id;
        this.over = w.id;
      })
      .on_mouse_move((_e, cx) => {
        const source = spaces().find(s => s.id === this.pressed);
        // Within its group: a space dropped elsewhere would go straight back.
        const over = source && this.groupOf[source.id] === this.groupOf[w.id] ? w.id : null;
        if (this.pressed !== null && this.over !== over) {
          this.over = over;
          cx.notify();
        }
      })
      .on_mouse_up("left", (_e, cx) => {
        const from = this.pressed;
        const over = this.over;
        this.pressed = null;
        this.over = null;
        if (from !== null && over === w.id && from !== w.id) {
          const index = spaces().findIndex(s => s.id === w.id);
          if (index !== -1) run("space.move", { id: from, index: index + 1 });
        } else if (from === w.id) run("space.select", { id: w.id });
        cx.notify();
      })
      .on_mouse_down("right", () => this.menu(w))
      .on_hover((hovered, cx) => {
        const next = hovered ? w.id : this.hoverRow === w.id ? null : this.hoverRow;
        if (next !== this.hoverRow) { this.hoverRow = next; cx.notify(); }
      })
      .child(
        h_flex()
          .gap(6)
          .items_center()
          .child(spaceMark(t, w, fill, on ? t.selected : this.hoverRow === w.id ? t.hover : null))
          .child(v_flex().flex_1().min_w(0)
            .child(div().truncate().text_color(t.foreground).child(w.name))
            .when(Boolean(line), (el) => el.child(line)))
          .when(Boolean(d) && d.state !== "none", (el) => el.child(this.devControls(w.id, d, g.top, g.on ?? null, w.name, t, { hover: this.hoverRow === w.id, main: !g.linked, quiet: !g.linked }))),
      );
  }

  // What a dev server says under a row or a repo header while it needs a word: starting, a
  // question (yes/no), a pull, an exit. Null when it has nothing to say.
  devLine(id, d, top, on, t) {
    const text = (s, c) => div().min_w(0).truncate().text_color(c).child(s);
    const line = h_flex().id(`dev-line-${id}`).min_w(0).gap(4).items_center().text_size(11.5).font_normal();
    if (d.behind === "unknown") return line
      .child(text("Can't check · run?", t.ansi3))
      .child(devChip(`dev-run-${id}`, "yes", t.ansi2, "Start without checking upstream", cx => dev.skipPull(top, on, cx)))
      .child(devChip(`dev-cancel-${id}`, "no", t.ansi1, "Cancel start", cx => dev.cancelStart(top, on, cx)));
    if (d.behind) return line
      .child(text(`${d.behind} behind \u00b7 pull?`, t.ansi3))
      .child(devChip(`dev-pull-y-${id}`, "yes", t.ansi2, `Pull ${d.behind} commit${d.behind === 1 ? "" : "s"}, then start`, (cx) => dev.pull(top, on, cx)))
      .child(devChip(`dev-pull-n-${id}`, "no", t.ansi1, "Start without pulling", (cx) => dev.skipPull(top, on, cx)));
    if (d.question) return line.tooltip(d.question)
      .child(text(d.yn ? askLabel(d.question) : "needs an answer", t.ansi3))
      .when(d.yn, (el) => el
        .child(devChip(`dev-ask-y-${id}`, "yes", t.ansi2, `Answer y: ${d.question}`, (cx) => dev.answer(d.srv.address, "y", cx)))
        .child(devChip(`dev-ask-n-${id}`, "no", t.ansi1, `Answer n: ${d.question}`, (cx) => dev.answer(d.srv.address, "n", cx))));
    if (d.state === "starting") return line.child(text(`${d.note}\u2026`, t.dim).loop("opacity", { from: 0.45, to: 1, period: 1400 }));
    if (d.state === "exited") return line.tooltip(d.err).child(text(d.err, t.ansi1));
    return null;
  }

  // A dev server's controls: the orbit while it starts, and on hover output, ■ while live or ▶
  // when it can start; the port pill while it runs. `main`: ▶ fetches first and asks to pull
  // (the primary checkout, on its repo header).
  devControls(id, d, top, on, name, t, { hover, main, quiet }) {
    const live = d.srv?.state === "live", can = (d.state === "stopped" || d.state === "exited") && Boolean(d.script);
    const tip = `Run "${d.script ?? "start"}" in ${base(top)}`;
    return h_flex().flex_none().gap(1).items_center().font_normal()
      .when(!quiet && d.state === "starting" && !(hover && live), (el) => el.child(svg(DEV_ICON("orbit")).size(12).mx(4).flex_none().text_color(t.ansi4).spin(1100)))
      .when(hover && Boolean(d.srv), (el) => el.child(devButton(`dev-out-${id}`, "output", t.accent, "Show its output", () => this.devOutput(d.srv.address, name), t, 12, t.dim)))
      .when(hover && live, (el) => el.child(devButton(`dev-stop-${id}`, "stop", t.ansi1, "Stop the dev server", (cx) => dev.stop(d.srv.address, cx), t, 9)))
      .when(hover && !live && can, (el) => el.child(
        devButton(`dev-start-${id}`, "play", t.ansi2, tip, (cx) => (main ? dev.startMain(top, on, cx) : dev.start(top, on, cx)), t, 10)))
      .when(!quiet && d.state === "running", (el) => el.child(stopPress(h_flex().id(`dev-port-${id}`).flex_none().h(18).pl(6).pr(5).ml(2).gap(3).items_center().rounded(9)
        .bg(tint(t.ansi2, 0.14)).text_color(t.ansi2).text_size(10.5).font_semibold()
        .hover((s) => s.bg(tint(t.ansi2, 0.26))).tooltip(`Open ${d.url}`))
        .on_click((_e, cx) => { cx.stop_propagation(); cx.open_url(d.url); })
        .child(d.port).child(svg(DEV_ICON("open")).size(9).flex_none())));
  }

  // The server's output in a window, with the ports mod's title bar.
  devOutput(addr, name) {
    openOverlay({ kind: "window", key: `dev-output-${addr}`, width: 800, height: 350, layout: { type: "column", children: [
      { type: "block", size: { px: 30 }, content: { mod: "ports", props: { bar: addr, title: name } } },
      { type: "block", content: { terminal: addr } }] } });
  }

  compact({ w, i }, t) {
    return railCell(h_flex()
      .id(`space-${w.id}`)
      .relative()
      .w(RAIL_CELL)
      .h(26)
      .rounded(6)
      .justify_center()
      .items_center()
      .when(w.active, (el) => el.bg(t.selected))
      .when(!w.active, (el) => el.hover((s) => s.bg(t.hover)))
      .on_click(() => run("space.select", { id: w.id }))
      .child(div().text_color(w.active ? t.foreground : t.muted).child(String(i + 1)))
      .child(div().absolute().right(5).text_color(tone(t, w.status)).child(glyph(w.status))));
  }

  render(cx) {
    const t = theme();
    const collapsed = narrow();
    const sp = spaces();
    if (!checking() && !this.colorQueued) {
      const current = shared("space.colors") ?? {};
      const ids = new Set(sp.map(p => p.id));
      const stale = Object.keys(current).some(id => !ids.has(id)) || sp.some(p => p.name !== "~" && !current[p.id]);
      if (stale) {
        this.colorQueued = true;
        cx.timer.after(0, () => { this.colorQueued = false; this.ensureColors(spaces()); });
      }
    }
    const list = this.grouped(t, collapsed, cx);
    // Bring the active space into view when it, or its place in the list, changes; a row already in view stays put.
    const active = sp.find(p => p.active)?.id;
    if (active !== this.revealed || this.activeAt !== this.revealedAt) {
      this.revealed = active;
      this.revealedAt = this.activeAt;
      if (this.activeAt >= 0) this.scroll.scroll_to_item(this.activeAt);
    }
    return v_flex().size_full().min_h(0).bg(t.background).text_size(13)
      .child(h_flex().h(31).pl(16).pr(10).items_center().justify_between().text_size(11.5).text_color(t.dim)
        .when(collapsed, el => el.pl(0).pr(0).justify_center())
        .when(!collapsed, el => el.child("Spaces"))
        .child(div().id("space-new").size(26).flex_none().flex().items_center().justify_center().rounded(6).hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => run("space.new")).child(svg("mods/workspace-chrome/plus.svg").size(14))))
      .child(v_flex().flex_1().min_h(0).px(collapsed ? 0 : 8).pb(14).overflow_y_scrollbar().mode("always").track_scroll(this.scroll)
        // A block above (another mod's) growing, or the window resizing, shrinks this list and can push the active space out.
        .on_size_change((_size, cx) => { if (this.activeAt >= 0) { this.scroll.scroll_to_item(this.activeAt); cx.notify(); } })
        .on_mouse_up("left", (_e, cx) => { this.pressed = null; cx.notify(); })
        .children(list));
  }
}
