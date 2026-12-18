// Space layout profiles: a tab's panes, their kinds and sizes, saved by name in
// space-layouts.json and rebuilt on demand. Lives in my-status because the
// status bar is always shown and the work outlives the palette or dialog that
// asked for it.
//
// Ask with setShared(REQUEST, { id, at, op, ... }) then run("my-status.space-layouts"):
//   { op: "apply", name? }            this tab if it's one plain shell, else a new tab
//   { op: "here", name?, tab? }       rebuild this tab (same name and place), resuming its Copilot sessions
//   { op: "new-space", args }         space.new(args) with the default profile
//   { op: "capture", name }           save the focused tab as `name`
//   { op: "default", name }           make `name` the default
// Or, for keys.json and the CLI: "my-status.layout-apply[:name]", "my-status.layout-here[:name]",
// "my-status.layout-capture:name", "my-status.layout-default:name".
//
// space-layouts.json: { "default": "dev", "profiles": { "dev": <node> } }
//   container: { "type": "row" | "column", "weight": 1, "children": [ ... ] }
//   terminal:  { "weight": 1, "run"?: "npm run dev", "name"?: "server" }
//   mod pane:  { "weight": 1, "mod": "git-panel", "props"?: { ... } }
// Weights are shares of their container. `run` is typed into the new shell.
//
// Herdr has no command that sets pane sizes, and its window doesn't say how big
// a tab is. So sizes are dragged into place with pane.resize (only on a shown
// tab), reading the weights back from herdr-core's document to learn how many
// px one share is. That's remembered per profile, so next time one drag each
// usually lands.
//
// Copilot: a shell leaf whose `run` starts with "copilot" takes a session to resume
// (`copilot --resume=<id>`). "here" hands it the Copilot sessions running in the tab
// it replaces; those that don't fit are parked for the space (localStorage), and the
// next layout applied in that space resumes them. The session id comes from
// `~/.copilot/session-state/<id>/inuse.<pid>.lock`, whose pid runs under the terminal's
// foreground process (`hc get`).

import { panes, spaces, focused, shared, setShared, exec, run, home, appHome, settings, readTextFile, writeTextFile, notify, checking, openOverlay, window } from "herdr";
import { machine } from "./machine.js";

export const REQUEST = "spaceLayouts.request";
export const PROFILES = "spaceLayouts.profiles";

const file = () => `${appHome()}/space-layouts.json`;
// herdr-app.exe sits under the Windows profile, which appHome() (always on Windows) is in.
// In WSL mode exec runs in the distro, so it needs the /mnt/c path.
let exePath = null;
async function exe() {
  if (exePath) return exePath;
  const cfg = await machine();
  if (cfg.herdrApp) return (exePath = cfg.herdrApp);
  const at = (profile) => `${profile}\\AppData\\Local\\Programs\\herdr-app\\herdr-app.exe`;
  if (!settings()?.wsl) return (exePath = window()?.platform === "windows" ? at(home()) : "herdr-app");
  const win = at(appHome().replace(/[\\/]\.config[\\/]herdr-app[\\/]?$/, ""));
  const r = await exec("wslpath", ["-u", win.replace(/\\/g, "/")], { timeout: 5_000 });
  if (r.code !== 0 || !r.stdout.trim()) throw new Error(`Couldn't find herdr-app.exe: ${r.stderr.trim() || win}`);
  return (exePath = r.stdout.trim());
}
const local = (address) => address.slice(address.indexOf("/") + 1);
const isLeaf = (n) => !n.children;
const round = (x) => Math.round(x * 1000) / 1000;

const COPILOT = /^\s*copilot(\s|$)/;
const isCopilot = (p) => Boolean(p.terminal) && (p.program?.key === "copilot" || p.app === "copilot");
const PARKED = "parkedCopilot"; // localStorage: { [space id]: [session id] }

// Runs on the space's machine. `sessions <t>...`: { t: session id } for terminals running
// Copilot; `state <id>...`: { id: "open" | "free" | "gone" }.
const SESSIONS = String.raw`
import glob, json, os, subprocess, sys
home = os.path.expanduser("~")
hc = os.path.join(home, ".local/bin/hc")
if not os.access(hc, os.X_OK): hc = "hc"
def alive(pid): return os.path.exists(f"/proc/{pid}")
def parent(pid):
    try: return int(open(f"/proc/{pid}/stat").read().rsplit(")", 1)[1].split()[1])
    except Exception: return 0
def locks():
    out = []
    for l in glob.glob(f"{home}/.copilot/session-state/*/inuse.*.lock"):
        pid = l.rsplit("inuse.", 1)[1][:-5]
        if pid.isdigit() and alive(int(pid)): out.append((os.path.basename(os.path.dirname(l)), int(pid)))
    return out
mode, args = sys.argv[1], sys.argv[2:]
res = {}
if mode == "sessions":
    open_ = locks()
    for t in args:
        try: fg = (json.loads(subprocess.run([hc, "get", t], capture_output=True, text=True, timeout=5).stdout) or {}).get("foreground") or {}
        except Exception: continue
        want = fg.get("pid")
        for sid, pid in open_ if want else []:
            q, n = pid, 0
            while q > 1 and n < 64 and q != want: q, n = parent(q), n + 1
            if q == want: res[t] = sid; break
else:
    open_ = {sid for sid, _ in locks()}
    for sid in args:
        res[sid] = "open" if sid in open_ else "free" if os.path.isdir(f"{home}/.copilot/session-state/{sid}") else "gone"
print(json.dumps(res))
`;

async function copilotQuery(machine, mode, args) {
  if (!args.length) return {};
  const r = await exec("python3", ["-c", SESSIONS, mode, ...args], { on: machine, timeout: 15_000 });
  if (r.code) throw new Error(`Couldn't read Copilot sessions: ${r.stderr.trim() || `exit ${r.code}`}`);
  return JSON.parse(r.stdout);
}

// A copy of the profile whose Copilot shells resume `queue`'s sessions, in order.
function withResumes(profile, queue) {
  const copy = JSON.parse(JSON.stringify(profile));
  const left = [...new Set(queue)], resumes = new Map();
  const walk = (n) => {
    if (!isLeaf(n)) return n.children.forEach(walk);
    if (!n.mod && COPILOT.test(n.run ?? "") && left.length) {
      const id = left.shift();
      resumes.set(n, id);
      n.run = `${n.run.trim()} --resume=${id}`;
    }
  };
  walk(copy);
  return { profile: copy, left, resumes };
}

// An app command through the CLI: unlike run(), it says what it made.
async function app(command, args = {}) {
  const r = await exec(await exe(), ["do", command, JSON.stringify(args)], { timeout: 20_000 });
  const text = r.stdout.replace(/\r/g, "").trim();
  let out;
  try { out = JSON.parse(text); } catch { throw new Error(`${command}: ${text || r.stderr.trim() || `exit ${r.code}`}`); }
  if (r.code || out?.error) throw new Error(`${command}: ${out?.error || r.stderr.trim() || `exit ${r.code}`}`);
  return out;
}

// Never infer ownership from arrival order: another client can create a tab or split concurrently.
export async function create(command, args, cx) {
  const split = command === "pane.split";
  const parent = split && panes().find(p => p.pane === args.pane);
  if (split && !parent) throw new Error("The pane to split is gone.");
  const made = await app(command, args);
  const tab = split ? parent.tab : made?.tab;
  const space = command === "tab.new" ? args.space : made?.space;
  if (!tab || (!split && !space) || (split && !made?.pane) || (!args.mod && !made?.terminal))
    throw new Error(`${command}: missing target ID.`);
  for (let i = 0; i < 80; i++) {
    const owner = spaces().find(s => s.tabs.some(t => t.id === tab));
    const pane = panes().find(p => p.tab === tab && (split ? p.pane === made.pane : p.terminal === made.terminal));
    if (owner && (split || owner.id === space) && pane &&
        (args.mod ? pane.mod === args.mod : pane.terminal === made.terminal)) return made;
    await cx.sleep(50);
  }
  throw new Error(`${command}: couldn't verify the new pane in the requested tab and space.`);
}

// The tab's pane tree with weights, from herdr-core's document on that machine.
export async function tree(machine, tab, pending = false) {
  let text;
  // This computer in WSL mode is the distro: read the file directly, no process.
  if (!machine && settings()?.wsl) text = await readTextFile(`${home()}/.local/state/herdr-core/default/docs.json`).catch(() => null);
  if (text == null) {
    const r = await exec("sh", ["-c", 'cat "$HOME/.local/state/herdr-core/default/docs.json"'], { on: machine, timeout: 10_000 });
    if (r.code) throw new Error(`Couldn't read herdr-core's layout: ${r.stderr.trim() || `exit ${r.code}`}`);
    text = r.stdout;
  }
  const id = local(tab);
  for (const s of JSON.parse(text)?.["herdr-app"]?.value?.spaces ?? []) {
    for (const t of s.tabs ?? []) if (t.id === id) return t.root;
  }
  if (pending) return null;
  throw new Error("Couldn't find the tab in herdr-core's layout.");
}

function toProfile(node, byPane) {
  const weight = node.size?.weight ?? 1;
  if (node.type === "block") {
    const c = node.content ?? {};
    if (c.mod) return { weight, mod: c.mod, ...(c.props && Object.keys(c.props).length ? { props: c.props } : {}) };
    const p = byPane.get(node.id);
    const leaf = { weight };
    if (p?.program?.agent) leaf.run = p.app ?? p.program.key;
    if (p?.name) leaf.name = p.name;
    return leaf;
  }
  const children = (node.children ?? []).map((c) => toProfile(c, byPane));
  if (children.length === 1) return { ...children[0], weight };
  const sum = children.reduce((s, c) => s + c.weight, 0) || 1;
  for (const c of children) c.weight = round(c.weight / sum);
  return { type: node.type, weight, children };
}

// Saving over a profile keeps the commands typed into its shells, where the shape still matches.
function keepRuns(next, old) {
  if (!old || isLeaf(next) !== isLeaf(old)) return;
  if (isLeaf(next)) {
    if (!next.mod && !old.mod && !next.run && old.run) next.run = old.run;
    return;
  }
  if (next.type !== old.type || next.children.length !== old.children.length) return;
  next.children.forEach((c, i) => keepRuns(c, old.children[i]));
}

// The leaf touching a container's border: the last one along `type` (or the first).
const edge = (n, type, last) => isLeaf(n) ? n : edge(n.type === type && last ? n.children.at(-1) : n.children[0], type, last);

// Profile containers next to the document's, while their shapes agree.
function pair(p, d, out = []) {
  if (isLeaf(p)) return out;
  while (d && d.type !== "block" && d.children?.length === 1) d = d.children[0];
  if (!d || d.type !== p.type || d.children?.length !== p.children.length) return out;
  out.push([p, d]);
  p.children.forEach((c, i) => pair(c, d.children[i], out));
  return out;
}

const shares = (list) => {
  const w = list.map((c) => c.size?.weight ?? c.weight ?? 1);
  const sum = w.reduce((a, b) => a + b, 0) || 1;
  return w.map((x) => x / sum);
};

export class SpaceLayouts {
  constructor() {
    this.done = shared(REQUEST)?.id ?? null; // not again after a reload
    this.busy = false;
  }

  start(cx) {
    if (checking()) return;
    const refresh = () => cx.spawn(async () => { try { this.publish((await this.load()).data); } catch {} });
    refresh();
    cx.timer.every(5000, refresh); // picks up hand edits of space-layouts.json
  }

  // A command string from nextCommand(); true if it was one of these.
  command(c, cx) {
    if (c === "space-layouts") { this.take(cx); return true; }
    const ok = /^layout-confirm:(.+)$/.exec(c);
    if (ok) {
      if (this.pending?.token === ok[1]) { const r = this.pending.r; this.pending = null; this.run(r, cx); }
      return true;
    }
    const m = /^layout-(apply|here|capture|default)(?::(.+))?$/.exec(c);
    if (!m) return false;
    this.run({ op: m[1], name: m[2] }, cx);
    return true;
  }

  async load() {
    const raw = await readTextFile(file());
    if (raw === null) return { raw, data: { default: null, profiles: {} } };
    const data = JSON.parse(raw);
    data.profiles ??= {};
    return { raw, data };
  }

  // Resolve markers only in the selected launch tree, never on save.
  async launchProfile(requested) {
    const { data } = await this.load();
    const name = requested ?? data.default;
    const profile = data.profiles[name];
    const markers = [];
    const visit = node => {
      if (node.children) node.children.forEach(visit);
      else if (!node.mod && node.run === "@agent") markers.push(node);
    };
    if (profile) visit(profile);
    if (markers.length) {
      const cfg = await machine();
      if (cfg.error) throw Error(cfg.error);
      for (const leaf of markers) leaf.run = cfg.agent;
    }
    return { name, profile };
  }

  async save(raw, data) {
    await writeTextFile(file(), `${JSON.stringify(data, null, 2)}\n`, raw);
    this.publish(data);
  }

  // What the palette lists.
  publish(data) {
    const value = { default: data.default ?? null, names: Object.keys(data.profiles ?? {}) };
    if (JSON.stringify(shared(PROFILES)) !== JSON.stringify(value)) setShared(PROFILES, value);
  }

  take(cx) {
    const r = shared(REQUEST);
    if (!r?.id || r.id === this.done || r.taken || this.busy || checking()) return;
    this.done = r.id;
    if (Date.now() - (r.at ?? 0) > 20_000) return;
    setShared(REQUEST, { ...r, taken: true }); // one copy of this mod does it
    this.run(r, cx);
  }

  run(r, cx) {
    if (this.busy) return notify({ title: "Space layout", body: "Still building the last one.", level: "warning", timeout: 4000 });
    this.busy = true;
    cx.spawn(async (cx) => {
      try { await (typeof r === "function" ? r() : this.handle(r, cx)); }
      catch (e) { notify({ title: "Space layout", body: String(e?.message ?? e), level: "error", timeout: 8000 }); }
      finally { this.busy = false; }
    });
  }

  async handle(r, cx) {
    if (r.op === "capture") return this.capture(r.name);
    if (r.op === "default") {
      const { raw, data } = await this.load();
      if (!data.profiles[r.name]) throw new Error(`No profile named "${r.name}".`);
      data.default = r.name;
      await this.save(raw, data);
      return notify({ title: `"${r.name}" is the default space layout`, body: "New space and New worktree in the sidebar use it.", level: "success", timeout: 5000 });
    }
    if (r.op === "new-space") {
      const { name, profile } = await this.launchProfile();
      if (!profile) return run("space.new", { ...r.args, focus: true });
      const made = await create("space.new", { ...r.args, focus: true }, cx);
      return this.build(name, profile, made.tab, made.terminal, null, cx);
    }
    if (r.op === "apply") {
      const { name, profile } = await this.launchProfile(r.name);
      if (!profile) throw new Error(name ? `No profile named "${name}".` : "No default profile yet: save one first.");
      const f = focused();
      const space = spaces().find((s) => s.id === f?.space);
      if (!space) throw new Error("No space is shown.");
      const tab = space.tabs.find((t) => t.id === f.tab);
      const only = tab?.panes === 1 ? panes().find((p) => p.tab === tab.id) : null;
      const plan = withResumes(profile, await this.usable(space));
      const opts = { resumes: plan.resumes };
      if (only?.terminal && only.program?.shell && !only.app) return this.build(name, plan.profile, tab.id, only.terminal, only.pane, cx, opts);
      const made = await create("tab.new", { space: space.id, focus: true }, cx);
      return this.build(name, plan.profile, made.tab, made.terminal, null, cx, opts);
    }
    if (r.op === "here") return this.here(r, cx);
  }

  // Rebuilds a tab as a profile: a new tab with the layout takes the old one's place and
  // name, and the Copilot sessions that ran in it resume in the layout's Copilot shells.
  async here(r, cx) {
    const { name, profile } = await this.launchProfile(r.name);
    if (!profile) throw new Error(name ? `No profile named "${name}".` : "No default profile yet: save one first.");
    const tabId = r.tab ?? focused()?.tab;
    const space = spaces().find((s) => s.tabs.some((t) => t.id === tabId));
    const tab = space?.tabs.find((t) => t.id === tabId);
    if (!tab) throw new Error("No tab is shown.");
    const inTab = panes().filter((p) => p.tab === tab.id);
    const signature = ps => JSON.stringify(ps.map(p => [p.pane, p.terminal, p.mod, p.app, p.program?.key, p.status]));
    const before = signature(inTab);
    const copilots = inTab.filter(isCopilot);
    const found = await copilotQuery(space.machine, "sessions", copilots.map((p) => local(p.terminal)));
    const sessionOf = (p) => found[local(p.terminal)];

    // Only what can't come back is worth a question.
    const lost = [];
    for (const p of inTab) {
      if (!p.terminal) {
        lost.push(`${p.name || p.title || p.mod || "Mod pane"} closes; its current view won't be restored`);
        continue;
      }
      const what = p.name ? `"${p.name}"` : p.program?.name ?? "A program";
      const copilot = `Copilot${p.name ? ` (${what})` : ""}`;
      if (isCopilot(p)) {
        if (!sessionOf(p)) lost.push(`${copilot}: its session can't be found, so it won't resume`);
        else if (p.status === "working" || p.status === "blocked") lost.push(`${copilot} is in the middle of a turn: it resumes, but the turn stops`);
      } else if (p.program?.agent) lost.push(`${what} ends`);
      else if (!p.program?.shell) lost.push(`${what} stops`);
    }
    if (lost.length && r.confirmed !== before) return this.confirm(
      `Apply "${name}" to this tab?`, lost, { ...r, name, tab: tab.id, confirmed: before });

    const sessions = copilots.map(sessionOf).filter(Boolean);
    const plan = withResumes(profile, [...sessions, ...(await this.usable(space))]);
    const folder = (inTab.find((p) => p.focused && p.cwd) ?? inTab.find((p) => p.cwd))?.cwd ?? space.folder;
    const focus = r.focus !== false;
    const made = await create("tab.new", { space: space.id, focus, ...(folder ? { folder } : {}) }, cx);
    await this.build(name, plan.profile, made.tab, made.terminal, null, cx, {
      focus, resumes: plan.resumes,
      // Before anything is typed: a session must be closed before it can resume.
      before: async () => {
        if (signature(panes().filter(p => p.tab === tab.id)) !== before) throw new Error("The original tab changed. It was left open.");
        this.park(space.id, [...sessions, ...(this.parked()[space.id] ?? [])]);
        run("tab.close", { id: tab.id, confirmed: true });
        await this.released(space.machine, sessions, cx);
        run("tab.move", { id: made.tab, index: tab.index });
        if (tab.named) run("tab.rename", { id: made.tab, name: tab.name });
      },
    });
    if (plan.left.length) notify({
      title: `Kept ${plan.left.length} Copilot ${plan.left.length === 1 ? "session" : "sessions"} for this space`,
      body: `"${name}" has no free Copilot pane for ${plan.left.length === 1 ? "it" : "them"}. The next layout applied in this space resumes ${plan.left.length === 1 ? "it" : "them"}.`,
      level: "info", timeout: 8000,
    });
  }

  // A space's parked sessions that can still resume (closed, not deleted).
  async usable(space) {
    const ids = this.parked()[space.id] ?? [];
    if (!ids.length) return [];
    const state = await copilotQuery(space.machine, "state", ids);
    return ids.filter((id) => state[id] === "free");
  }

  parked() {
    try { return JSON.parse(localStorage.getItem(PARKED) ?? "{}") ?? {}; } catch { return {}; }
  }

  park(space, ids) {
    const all = this.parked();
    if (ids.length) all[space] = [...new Set(ids)]; else delete all[space];
    for (const id of Object.keys(all)) if (!spaces().some((s) => s.id === id)) delete all[id];
    localStorage.setItem(PARKED, JSON.stringify(all));
  }

  // Waits (up to about 8 s) until these sessions' Copilot processes have exited.
  async released(machine, ids, cx) {
    if (!ids.length) return;
    for (let i = 0; i < 40; i++) {
      const state = await copilotQuery(machine, "state", ids);
      if (!ids.some((id) => state[id] === "open")) return;
      await cx.sleep(200);
    }
    throw new Error("A Copilot session is still open. Startup stopped; sessions kept for retry.");
  }

  confirm(title, lines, request) {
    const token = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    this.pending = { token, r: request };
    openOverlay({ mod: "confirm", kind: "dialog", width: 480, height: Math.min(520, 150 + 30 * lines.length), props: {
      title, detail: lines.map(l => `• ${l}`).join("\n"),
      command: { name: `my-status.layout-confirm:${token}` },
    } });
  }

  async capture(name) {
    name = String(name ?? "").trim();
    if (!name) throw new Error("Give the profile a name.");
    const f = focused();
    const space = spaces().find((s) => s.id === f?.space);
    if (!space) throw new Error("No space is shown.");
    const root = await tree(space.machine, f.tab);
    const byPane = new Map(panes().filter(p => p.tab === f.tab).map(p => [local(p.pane), p]));
    const profile = toProfile(root, byPane);
    delete profile.weight;
    const { raw, data } = await this.load();
    const replacing = Object.hasOwn(data.profiles, name);
    if (replacing) keepRuns(profile, data.profiles[name]);
    data.profiles[name] = profile;
    data.default ??= name;
    if (replacing) return this.confirm(`Replace "${name}"?`, ["The saved layout will be replaced by this tab's panes and sizes."],
      () => this.saveProfile(name, raw, data));
    return this.saveProfile(name, raw, data);
  }

  async saveProfile(name, raw, data) {
    await this.save(raw, data);
    notify({
      title: `Saved space layout "${name}"`,
      body: `${data.default === name ? "It's the default. " : ""}Add startup commands ("run") in space-layouts.json.`,
      level: "success", timeout: 6000,
    });
  }

  // The pane a new terminal sits in, once Herdr lists it.
  async paneOf(terminal, cx) {
    for (let i = 0; i < 40; i++) {
      const p = panes().find((x) => x.terminal === terminal);
      if (p) return p;
      await cx.sleep(100);
    }
    throw new Error("The new pane didn't show up.");
  }

  async build(name, profile, tab, terminal, pane, cx, opts = {}) {
    const first = await this.paneOf(terminal, cx);
    pane ??= first.pane;
    const space = spaces().find(s => s.tabs.some(t => t.id === tab));
    if (!space || first.tab !== tab || first.pane !== pane) throw new Error("The layout target changed.");
    const machine = space.machine ?? null;
    const at = new Map(); // profile leaf -> pane
    const shells = []; // [leaf, terminal]

    const place = async (node, pane, terminal, direction) => {
      if (isLeaf(node)) {
        if (node.mod) { // a mod can't replace a terminal: put it beside, then close the terminal
          const r = await create("pane.split", { pane, direction, mod: node.mod, props: node.props ?? {} }, cx);
          run("pane.close", { pane });
          at.set(node, r.pane);
        } else {
          at.set(node, pane);
          shells.push([node, terminal]);
        }
        return;
      }
      const dir = node.type === "row" ? "right" : "down";
      const made = [];
      // Each split lands right next to the first pane, so make the last one first.
      for (let i = node.children.length - 1; i >= 1; i--) {
        const c = node.children[i];
        made[i] = await create("pane.split", { pane, direction: dir, ...(isLeaf(c) && c.mod ? { mod: c.mod, props: c.props ?? {} } : {}) }, cx);
      }
      await place(node.children[0], pane, terminal, dir);
      for (let i = 1; i < node.children.length; i++) {
        const c = node.children[i];
        if (isLeaf(c) && c.mod) at.set(c, made[i].pane);
        else await place(c, made[i].pane, made[i].terminal, dir);
      }
    };
    await place(profile, pane, terminal, "right");
    const current = panes().filter(p => p.tab === tab);
    if ([...at.values()].some(id => !current.some(p => p.pane === id))) throw new Error("A replacement pane disappeared. The original tab was left open.");

    for (const [leaf] of shells) if (leaf.name) run("pane.rename", { pane: at.get(leaf), name: leaf.name });
    const focus = shells.find(([leaf]) => leaf.run)?.[0] ?? shells[0]?.[0];
    if (focus && opts.focus !== false) run("pane.focus", { pane: at.get(focus) });
    // Only typing a resume command needs to wait for the old session to exit.
    const ready = opts.before?.();
    const sizing = this.size(name, profile, tab, machine, at, cx)
      .catch(e => console.warn(`space layout sizes: ${e}`));
    await ready;
    const runs = shells.filter(([leaf]) => leaf.run);
    // Typed while the sizes settle; a shell keeps what's typed before its prompt.
    if (runs.length) {
      await cx.sleep(150);
      const failures = await Promise.all(runs.map(async ([leaf, t]) => {
        try {
          const target = panes().find(p => p.tab === tab && p.pane === at.get(leaf) && p.terminal === t);
          if (!target?.program?.shell || target.app) throw new Error("Not an available shell");
          const result = await exec("sh", ["-c", 'h="$HOME/.local/bin/hc"; [ -x "$h" ] || h=hc; exec "$h" send "$0" -- "$1"', local(t), leaf.run], { on: machine, timeout: 10_000 });
          if (result.code !== 0) throw new Error(result.stderr?.trim() || `hc send exited ${result.code}`);
          const id = opts.resumes?.get(leaf);
          if (id) this.park(space.id, (this.parked()[space.id] ?? []).filter(s => s !== id));
        } catch (e) {
          return `${t}: ${e.message ?? e}${opts.resumes?.has(leaf) ? " (resume kept for retry)" : ""}`;
        }
      }));
      if (failures.some(Boolean)) throw new Error(`Startup failed: ${failures.filter(Boolean).join("; ")}`);
    }
    await sizing;
  }

  // Drags each border to its share, then reads back where it landed: each drag
  // shows how many px a whole share is for that border. Each border and direction
  // is learned on its own: Herdr moves a border by different amounts depending on the pane dragged.
  async size(name, profile, tab, machine, at, cx) {
    if (isLeaf(profile) || focused()?.tab !== tab) return;
    const key = `scale4:${name}`;
    localStorage.removeItem(`scale:${name}`); // older per-container caches
    localStorage.removeItem(`scale2:${name}`);
    localStorage.removeItem(`scale3:${name}`);
    let known = {};
    try { known = JSON.parse(localStorage.getItem(key) ?? "{}") ?? {}; } catch {}
    const scale = new Map(Object.entries(known)); // "container.border+/-" -> px per share
    const GUESS = { row: 2000, column: 1000 };
    const cum = (list, k) => list.slice(0, k + 1).reduce((a, b) => a + b, 0);
    const containers = (n) => isLeaf(n) ? 0 : 1 + n.children.reduce((a, c) => a + containers(c), 0);
    const all = containers(profile);
    // herdr-core's document lags the splits a little; wait until it shows them all.
    let doc = await tree(machine, tab, true);
    for (const started = Date.now(); pair(profile, doc).length < all && Date.now() - started < 1500;) {
      if (focused()?.tab !== tab) return;
      await cx.sleep(machine ? 30 : 15);
      doc = await tree(machine, tab, true);
    }
    const stuck = new Set();
    for (let pass = 0; pass < 4; pass++) {
      if (focused()?.tab !== tab) break;
      const pairs = pair(profile, doc);
      if (pairs.length !== all) break;
      const sent = []; // [container index, border, cum before, px]
      for (const [i, [p, d]] of pairs.entries()) {
        const now = shares(d.children), want = shares(p.children);
        const errs = p.children.slice(1).map((_, k) => cum(want, k) - cum(now, k));
        // Borders moving the same way go farthest-first, so no pane in between gets squeezed to its minimum.
        const order = errs.map((_, k) => k).sort((a, b) =>
          (errs[a] > 0) !== (errs[b] > 0) ? 0 : errs[a] > 0 ? b - a : a - b);
        for (const k of order) {
          const err = errs[k];
          if (Math.abs(err) < 0.003 || stuck.has(`${i}.${k}`)) continue;
          const px = Math.round(Math.abs(err) * (scale.get(`${i}.${k}${err > 0 ? "+" : "-"}`) ?? GUESS[p.type]));
          if (px < 2) continue;
          const grow = err > 0;
          const leaf = grow ? edge(p.children[k], p.type, true) : edge(p.children[k + 1], p.type, false);
          const direction = p.type === "row" ? (grow ? "right" : "left") : (grow ? "down" : "up");
          run("pane.resize", { pane: at.get(leaf), direction, px });
          sent.push([i, k, cum(now, k), px, err > 0 ? "+" : "-"]);
        }
      }
      if (!sent.length) break;
      // Until herdr-core's document shows the drags (it lags the screen a little).
      const started = Date.now();
      let landed = false;
      while (!landed && Date.now() - started < 1500) {
        if (focused()?.tab !== tab) return;
        await cx.sleep(machine ? 30 : 15);
        doc = await tree(machine, tab);
        const after = pair(profile, doc);
        landed = sent.every(([i, k, before]) => after[i] && Math.abs(cum(shares(after[i][1].children), k) - before) > 0.0005);
      }
      const after = pair(profile, doc);
      for (const [i, k, before, px, way] of sent) {
        const delta = after[i] ? Math.abs(cum(shares(after[i][1].children), k) - before) : 0;
        // Don't wait another 1.5 s for a clamped border, but finish the others.
        if (delta <= 0.0005) stuck.add(`${i}.${k}`);
        if (px >= 20 && delta > 0.002) scale.set(`${i}.${k}${way}`, px / delta); // small drags are mostly rounding
      }
    }
    localStorage.setItem(key, JSON.stringify(Object.fromEntries(scale)));
  }
}
