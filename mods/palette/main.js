// A lighter command palette (Ctrl+Shift+P). Only the rows in view are drawn,
// so held arrow keys stay smooth. "Browse themes…" lists every theme with a
// sample beside it; resting on one shows it on the whole app, Enter keeps it,
// Esc puts the old one back.
//
// Themes in themes-library/ (beside themes/) are listed too. Herdr's Settings
// draws every theme in themes/ and gives up past a few dozen, so the library
// keeps the rest out of its sight: previewing or picking one copies it into
// themes/, moving on removes that copy again, and each time the palette opens
// it removes library copies that no layout uses.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import {
  commands, keys, spaces, layouts, themes, settings, run, theme, props, closeOverlay,
  notify, window as appWindow, appHome, shared, setShared, layout,
} from "herdr";
import * as fs from "fs/promises";

const ROW = 34;
const SHOWN = 11;
const PREVIEW_MS = 450;
const RECENT = 6;
const LIBRARY = "themes-library";
const PRESETS = ["graphite", "ink", "moss", "paper"];

const folder = (sub) => `${appHome()}/${sub}`;
// The two kinds sit far apart (dark below 0.07, light above 0.6).
function luminance(hex) {
  const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
}
// A library file as themes() gives a theme, with the raw colors standing in for the derived ones.
function libraryTheme(name, text) {
  const f = JSON.parse(text);
  const ansi = Object.fromEntries((f.ansi ?? []).map((c, i) => [`ansi${i}`, c]));
  return { name, light: luminance(f.background) > 0.3, colors: { ...ansi, ...f, ...(f.colors ?? {}) }, text };
}
// Space layout profiles are built by my-status (space-layouts.js), which outlives the palette.
function askLayouts(op, more = {}) {
  setShared("spaceLayouts.request", { id: `${Date.now()}-${Math.random()}`, at: Date.now(), op, ...more });
  run("my-status.space-layouts");
}
const sleep = (cx, ms) => new Promise((resolve) => cx.timer.after(ms, () => resolve()));

// Commands that need a target, only make sense from a key, or have their own entries below.
const SKIP = new Set([
  "overlay.close", "app.palette", "app.reset", "layout.reset", "space.select", "tab.select",
  "tab.move", "tab.unsettle", "pane.focus", "pane.swap", "terminal.show", "terminal.select",
  "terminal.scroll", "agent.select",
]);
const MAC_ONLY = new Set(["app.quit", "app.hide", "app.hide_others", "app.show_all"]);
const SELECTS = new Set(["space.select", "tab.select", "agent.select"]);

const cap = (s) => s.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
const titleOf = (name) => {
  const [a, b] = name.split(".");
  return b ? `${cap(a)}: ${cap(b)}` : cap(a);
};
const idOf = (command, args) => `${command} ${JSON.stringify(args ?? {})}`;

function keyLabel(chord) {
  const parts = [];
  let rest = chord;
  for (let m; (m = /^(ctrl|shift|alt|cmd|super|fn)-(.+)$/.exec(rest)); rest = m[2]) parts.push(cap(m[1]));
  parts.push(rest.length === 1 ? rest.toUpperCase() : cap(rest));
  return parts.join("+");
}

// A keys.json action as {command, args}: "name", "name:value" (the value
// fills the first argument) or {command, args}. Null for anything else.
function parseAction(action, byName) {
  let a = action;
  if (typeof a === "string" && a.startsWith("{")) {
    try { a = JSON.parse(a); } catch { return null; }
  }
  if (a && typeof a === "object") return byName.has(a.command) ? { command: a.command, args: a.args ?? {} } : null;
  if (typeof a !== "string") return null;
  const i = a.indexOf(":");
  const name = i < 0 ? a : a.slice(0, i);
  const cmd = byName.get(name);
  if (!cmd) return null;
  if (i < 0) return { command: name, args: {} };
  const first = cmd.args[0]?.name;
  if (!first) return null;
  const value = a.slice(i + 1);
  return { command: name, args: { [first]: /^\d+$/.test(value) ? Number(value) : value } };
}

// Lower is better, -1 is no match. Every word has to match, as a substring
// (best at a word start) or else as letters in order.
// The `palette` entries of every mods/<name>/mod.json, as Herdr's own palette reads them.
async function modPalettes() {
  const dir = folder("mods");
  const found = [];
  let names;
  try { names = new Set((await fs.readdir(dir)).filter((n) => !n.startsWith("."))); } catch { return found; }
  for (const mod of [...names].sort()) {
    try {
      const list = JSON.parse(await fs.readFile(`${dir}/${mod}/mod.json`, "utf8")).palette;
      if (!Array.isArray(list)) continue;
      for (const p of list) {
        if (!p || typeof p !== "object" || typeof p.title !== "string" || !p.title.trim() || typeof p.command !== "string") continue;
        const args = p.args ?? {};
        if (typeof args !== "object" || Array.isArray(args)) continue;
        if (p.command === "mod.open" && !(names.has(args.name) && await fs.exists(`${dir}/${args.name}/main.js`))) continue;
        found.push({ title: p.title, command: p.command, args, words: typeof p.words === "string" ? p.words : "", mod });
      }
    } catch {}
  }
  return found;
}

function score(text, query) {
  let total = 0;
  for (const word of query.split(/\s+/)) {
    if (!word) continue;
    const i = text.indexOf(word);
    if (i >= 0) {
      total += (i === 0 || /[\s:.›(,-]/.test(text[i - 1]) ? 0 : 4) + i / 100;
      continue;
    }
    let j = -1;
    let gaps = 0;
    for (const ch of word) {
      const n = text.indexOf(ch, j + 1);
      if (n < 0) return -1;
      if (j >= 0) gaps += n - j - 1;
      j = n;
    }
    total += 10 + gaps;
  }
  return total;
}

function recent() {
  try { return JSON.parse(localStorage.getItem("recent") ?? "[]"); } catch { return []; }
}

// settings.json edits run one after another, so a revert always lands after a preview's write.
let settingsQueue = Promise.resolve();
function editSettings(edit) {
  const path = `${folder("")}settings.json`;
  const done = settingsQueue.then(async () => {
    const state = JSON.parse(await fs.readFile(path, "utf8"));
    if (edit(state) === false) return false;
    await fs.writeFile(path, JSON.stringify(state, null, 2) + "\n");
    return true;
  });
  settingsQueue = done.catch(() => {});
  return done;
}

// Prefixes in the theme browser's search: "f:", "l:", "d:" (or the whole word).
const THEME_FILTERS = {
  f: (e) => e.favorite,
  l: (e) => e.theme.light,
  d: (e) => !e.theme.light,
};

function favoriteThemes() {
  try { return new Set(JSON.parse(localStorage.getItem("favoriteThemes") ?? "[]")); }
  catch { return new Set(); }
}

export default class Palette extends View {
  init(p, cx) {
    this.mode = "commands";
    this.handle = cx.focus_handle();
    this.gen = 0;
    this.wheel = 0;
    this.entries = this.commandEntries();
    this.commandInput = this.makeInput("Run a command, go to a space or tab…");
    this.input = this.commandInput;
    this.filter();
    this.library = null;
    this.installed = new Set();
    this.favorites = favoriteThemes();
    this.overlay = p?.overlay ?? props()?.overlay;
    cx.spawn(async (cx) => {
      const mods = await modPalettes();
      if (!mods.length || this.mode !== "commands") return;
      this.entries = this.commandEntries(mods);
      this.filter();
      cx.notify();
    });
    cx.timer.after(600, () => this.input.focus());
    cx.spawn(async (cx) => {
      this.library = await this.loadLibrary();
      if (this.mode === "themes") {
        this.buildThemes();
        cx.notify();
      }
      await this.sweep();
    });
  }

  async loadLibrary() {
    const lib = new Map();
    let files = [];
    try { files = await fs.readdir(folder(LIBRARY)); } catch { return lib; }
    await Promise.all(files.filter((f) => f.endsWith(".json")).map(async (f) => {
      const name = f.slice(0, -5);
      try { lib.set(name, libraryTheme(name, await fs.readFile(`${folder(LIBRARY)}/${f}`, "utf8"))); } catch {}
    }));
    return lib;
  }

  // Removes unedited library copies from themes/ that no layout or setting names.
  async sweep() {
    const s = settings();
    const used = new Set([s.theme, s.theme_light, s.theme_dark].filter(Boolean));
    const files = [`${folder("")}settings.json`];
    for (const sub of ["layouts", "layouts/.state"]) {
      try { files.push(...(await fs.readdir(folder(sub))).filter((f) => f.endsWith(".json")).map((f) => `${folder(sub)}/${f}`)); } catch {}
    }
    for (const file of files) {
      try {
        for (const m of (await fs.readFile(file, "utf8")).matchAll(/"theme"\s*:\s*("[^"]*"|\{[^}]*\})/g)) {
          for (const q of m[1].matchAll(/"([^"]*)"/g)) used.add(q[1]);
        }
      } catch {}
    }
    let installed = [];
    try { installed = await fs.readdir(folder("themes")); } catch {}
    for (const f of installed) {
      const name = f.slice(0, -5);
      const lib = this.library?.get(name);
      if (!f.endsWith(".json") || !lib || used.has(name) || this.installed.has(name) || name === this.applied || name === this.original) continue;
      try { if ((await fs.readFile(`${folder("themes")}/${f}`, "utf8")) === lib.text) await fs.unlink(`${folder("themes")}/${f}`); } catch {}
    }
  }

  // Copies a library theme into themes/ and waits for Herdr to load it.
  async install(name, cx) {
    if (themes().some((t) => t.name === name)) return true;
    const lib = this.library?.get(name);
    if (!lib) return false;
    try { await fs.writeFile(`${folder("themes")}/${name}.json`, lib.text); } catch { return false; }
    this.installed.add(name);
    for (let i = 0; i < 60; i++) {
      if (themes().some((t) => t.name === name)) return true;
      await sleep(cx, 50);
    }
    return false;
  }

  // Forgets a copy this palette made. Its file stays until the next sweep: deleting it
  // while Herdr may still be switching away from it leaves the layout naming a missing theme.
  drop(name) {
    if (name !== this.applied) this.installed.delete(name);
  }

  // Esc and clicks outside both end here; revert's commands run before its first await.
  async close(cx) {
    if (this.closing || this.kept) return;
    await this.revert(cx);
  }

  makeInput(placeholder) {
    const input = InputState.new({ placeholder });
    input.on("change", (_e, cx) => {
      this.filter();
      this.moved(cx);
      cx.notify();
    });
    input.on("submit", (e, cx) => {
      if (this.mode === "themes" && e.secondary) this.toggleFavorite(cx);
      else this.choose(this.list[this.at], cx);
    });
    input.focus();
    return input;
  }

  commandEntries(mods = []) {
    const all = commands();
    const byName = new Map(all.map((c) => [c.name, c]));
    const mac = appWindow()?.platform === "macos";
    const bound = new Map();
    const extra = new Map();
    for (const section of ["global", "terminal"]) {
      for (const k of keys()) {
        if (k.section !== section) continue;
        const p = parseAction(k.action, byName);
        if (!p) continue;
        const id = idOf(p.command, p.args);
        if (!bound.has(id)) bound.set(id, keyLabel(k.keys));
        if (Object.keys(p.args).length && !SELECTS.has(p.command) && !extra.has(id)) extra.set(id, p);
      }
    }

    const out = [];
    const add = (e) => {
      const id = e.id ?? idOf(e.command, e.args);
      out.push({ ...e, id, key: bound.get(id), hay: `${e.title} ${e.about ?? ""} ${e.command ?? ""} ${e.words ?? ""}`.toLowerCase() });
    };
    add({ id: "themes", title: "Browse themes…", about: "Preview the installed and library themes and pick one", pick: (cx) => this.enterThemes(cx) });
    add({ id: "filetree-split", title: "Open file tree", about: "The filetree mod, in a new pane right of the focused one", pick: () => { this.dismiss(); run("pane.split", { direction: "right", mod: "filetree" }); } });
    add({ id: "icosahedron-split", title: "Icosahedron", about: "A flat-shaded icosahedron in a new pane right of the focused one; click it to spin", pick: () => { this.dismiss(); run("pane.split", { direction: "right", mod: "icosahedron" }); } });
    add({ id: "showcase-tab", title: "GPUI showcase", about: "Live charts and native motion: what the app draws that a terminal can't, in a new tab", pick: () => { this.dismiss(); run("tab.new", { name: "Showcase", mod: "showcase" }); } });
    add({ id: "gpui-ui-tab", title: "GPUI UI showcase", about: "Interactive forms, controls, navigation, feedback and display cards in a new tab", pick: () => { this.dismiss(); run("tab.new", { name: "GPUI UI", mod: "gpui-ui" }); } });
    add({ id: "gpui-vectors-tab", title: "GPUI vectors", about: "Vector showcase: charts, custom UI, fun art and path anatomy, in a new tab", pick: () => { this.dismiss(); run("tab.new", { name: "GPUI Vectors", mod: "gpui-vectors" }); } });
    add({ id: "gpui-editor-tab", title: "GPUI editor playground", about: "Native code editor and live rich Markdown preview with formatting and templates", pick: () => { this.dismiss(); run("tab.new", { name: "GPUI Editor", mod: "gpui-editor" }); } });
    const lay = shared("spaceLayouts.profiles");
    for (const name of lay?.names ?? []) {
      add({ id: `layout-apply:${name}`, title: `Space layout: ${name}`, about: `${name === lay.default ? "The default. " : ""}Builds it in this tab if it's a lone shell, else in a new tab`,
        pick: () => { askLayouts("apply", { name }); this.dismiss(); } });
    }
    for (const name of lay?.names ?? []) {
      add({ id: `layout-here:${name}`, title: `Space layout: Apply ${name} here`, about: "Rebuilds this tab as it, in place; Copilot sessions in it resume",
        pick: () => { askLayouts("here", { name }); this.dismiss(); } });
    }
    add({ id: "layout-save", title: "Space layout: Save this tab as…", about: "Its panes and their sizes, as a profile", pick: (cx) => this.enterSave(cx) });
    for (const name of lay?.names ?? []) {
      if (name === lay.default) continue;
      add({ id: `layout-default:${name}`, title: `Space layout: Make "${name}" the default`, about: "For New space and New worktree in the sidebar",
        pick: () => { askLayouts("default", { name }); this.dismiss(); } });
    }
    const seen = new Set(out.map((e) => e.id));
    for (const m of mods) {
      const known = byName.get(m.command);
      if (!known && !m.command.startsWith(`${m.mod}.`)) continue;
      const id = idOf(m.command, m.args);
      if (seen.has(id)) continue;
      seen.add(id);
      add({ title: m.title, about: `From the ${m.mod} mod`, command: m.command, args: m.args, words: `${m.words} ${m.mod}` });
    }
    for (const c of all) {
      if (SKIP.has(c.name) || (!mac && MAC_ONLY.has(c.name)) || c.args.some((a) => a.required)) continue;
      add({ title: titleOf(c.name), about: c.about, command: c.name, args: {} });
    }
    for (const p of extra.values()) {
      const what = Object.values(p.args).filter((v) => typeof v !== "object").join(", ");
      add({ title: `${titleOf(p.command)} (${what})`, about: byName.get(p.command).about, command: p.command, args: p.args });
    }
    for (const section of ["look", "alerts", "updates"]) {
      add({ title: `Settings: ${cap(section)}`, about: "Open the settings", command: "app.settings", args: { section } });
    }
    for (const name of layouts()) add({ title: `Layout: ${name}`, about: "Switch to this layout", command: "layout.switch", args: { name } });
    for (const s of spaces()) {
      add({ title: `Go to space: ${s.name}`, about: s.folder ?? "", command: "space.select", args: { id: s.id } });
      s.tabs.forEach((t, i) => add({ title: `Go to tab: ${s.name} › ${t.name || `Tab ${i + 1}`}`, about: "", command: "tab.select", args: { id: t.id } }));
    }
    add({ title: "Herdr palette", about: "The built-in command palette", command: "app.palette", args: {} });
    return out;
  }

  filter() {
    if (this.mode === "save") return this.saveChoices();
    let q = this.input.value().trim().toLowerCase();
    let src = this.mode === "themes" ? this.themeEntries : this.entries;
    if (this.mode === "themes") {
      const m = q.match(/^(f|favorites|favourites|l|light|d|dark):\s*/);
      if (m) {
        const only = THEME_FILTERS[m[1][0]];
        src = src.filter(only);
        q = q.slice(m[0].length);
      }
    }
    if (!q) {
      if (this.mode === "commands") {
        const pos = new Map(recent().map((id, i) => [id, i]));
        const top = src.filter((e) => pos.has(e.id)).sort((a, b) => pos.get(a.id) - pos.get(b.id)).map((e) => ({ ...e, recent: true }));
        this.list = [...top, ...src.filter((e) => !pos.has(e.id))];
      } else this.list = src;
    } else {
      this.list = src
        .map((e) => {
          let s = score(e.title.toLowerCase(), q);
          if (s < 0 && (s = score(e.hay, q)) >= 0) s += 30;
          return [s, e];
        })
        .filter(([s]) => s >= 0)
        .sort((a, b) => a[0] - b[0])
        .map(([, e]) => e);
    }
    this.at = 0;
    this.top = 0;
  }

  enterSave(cx) {
    this.mode = "save";
    this.input = this.makeInput("Name this layout, e.g. dev");
    this.filter();
    cx.notify();
  }

  // What's typed as a new name, then the saved ones it matches, to replace.
  saveChoices() {
    const name = this.input.value().trim();
    const names = shared("spaceLayouts.profiles")?.names ?? [];
    const q = name.toLowerCase();
    this.list = [
      ...(name ? [{ id: "save", title: `Save as "${name}"`, about: names.includes(name) ? "Replaces it" : "A new profile", save: name }] : []),
      ...names.filter((n) => n !== name && n.toLowerCase().includes(q)).map((n) => ({ id: `save:${n}`, title: `Replace "${n}"`, about: "Saves this tab over it", save: n })),
    ];
    this.at = 0;
    this.top = 0;
  }

  reveal() {
    if (this.at < this.top) this.top = this.at;
    if (this.at >= this.top + SHOWN) this.top = this.at - SHOWN + 1;
  }

  move(delta, cx) {
    const n = this.list.length;
    if (!n) return;
    this.at = (this.at + delta + n) % n;
    this.reveal();
    this.moved(cx);
  }

  // In themes, the whole app follows the highlighted theme once it rests there.
  moved(cx) {
    if (this.mode !== "themes") return;
    const g = ++this.gen;
    const t = this.list[this.at]?.theme;
    if (!t) return;
    cx.timer.after(PREVIEW_MS, (cx) => {
      if (g === this.gen && this.mode === "themes") this.preview(t, cx);
    });
  }

  currentTheme() {
    const s = settings();
    return (this.dark ? s.theme_dark : s.theme_light) ?? s.theme ?? (this.dark ? "graphite" : "paper");
  }

  enterThemes(cx) {
    this.mode = "themes";
    this.dark = !!settings().dark;
    this.original = this.currentTheme();
    this.applied = this.original;
    this.originalAppearance = undefined;
    editSettings((state) => {
      this.originalAppearance = state.appearance ?? null;
      return false;
    }).catch(() => {});
    this.originalPicks = this.themePicks();
    this.touched = new Set();
    this.kept = false;
    this.closing = false;
    this.previewing = null;
    this.input = this.makeInput("Browse themes…");
    this.buildThemes();
    cx.notify();
  }

  // The light and dark theme the shown layout uses now (its theme picks included).
  themePicks() {
    const s = settings();
    const picks = { light: s.theme_light ?? null, dark: s.theme_dark ?? null };
    const th = layout()?.theme;
    if (th && typeof th === "object") {
      if (th.light) picks.light = th.light;
      if (th.dark) picks.dark = th.dark;
    } else if (typeof th === "string") {
      picks[themes().find((t) => t.name === th)?.light ? "light" : "dark"] = th;
    }
    if (this.dark) picks.dark ??= this.original;
    else picks.light ??= this.original;
    return picks;
  }

  // Installed themes and the library's, this appearance's first; keeps the highlighted one.
  buildThemes() {
    const keep = this.list?.[this.at]?.theme?.name ?? this.original;
    const installed = themes();
    const names = new Set(installed.map((t) => t.name));
    const rank = (t) => this.favorites.has(t.name) ? -1 : PRESETS.includes(t.name) ? PRESETS.indexOf(t.name) : PRESETS.length;
    const all = [...installed, ...[...(this.library?.values() ?? [])].filter((t) => !names.has(t.name))]
      .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
    const favorites = all.filter((t) => this.favorites.has(t.name));
    const regular = all.filter((t) => !this.favorites.has(t.name));
    const mine = regular.filter((t) => t.light !== this.dark);
    const other = regular.filter((t) => t.light === this.dark);
    this.themeEntries = [...favorites, ...mine, ...other].map((t) => ({
      id: t.name,
      title: t.name.replace(/-/g, " "),
      about: t.light ? "light" : "dark",
      hay: `${t.name.replace(/-/g, " ")} ${t.name}`.toLowerCase(),
      favorite: this.favorites.has(t.name),
      theme: t,
    }));
    this.filter();
    this.at = Math.max(0, this.list.findIndex((e) => e.theme.name === keep));
    this.reveal();
  }

  toggleFavorite(cx) {
    if (this.mode !== "themes") return;
    const entry = this.list[this.at];
    if (!entry?.theme) return;
    const name = entry.theme.name;
    if (this.favorites.has(name)) this.favorites.delete(name);
    else this.favorites.add(name);
    localStorage.setItem("favoriteThemes", JSON.stringify([...this.favorites]));
    this.buildThemes();
    notify({
      title: this.favorites.has(name) ? "Theme favorited" : "Theme unfavorited",
      body: entry.title,
      level: "success",
      timeout: 1800,
    });
    cx.notify();
  }

  async leaveThemes(cx) {
    if (this.mode === "themes") await this.revert(cx);
    this.mode = "commands";
    this.input = this.commandInput;
    this.input.focus();
    this.filter();
  }

  preview(t, cx) {
    if (this.applied === t.name && !!settings().dark === !t.light) return;
    const g = this.gen;
    const work = (async (cx) => {
      const ready = await this.install(t.name, cx);
      if (!ready || g !== this.gen || this.mode !== "themes" || this.kept) return this.drop(t.name);
      if (!await this.setAppearance(t.light ? "light" : "dark", cx, null, g)) return this.drop(t.name);
      if (g !== this.gen || this.mode !== "themes" || this.kept) return this.drop(t.name);
      this.show(t.name);
    })(cx);
    this.previewing = work;
    work.finally(() => { if (this.previewing === work) this.previewing = null; });
  }

  show(name) {
    const was = this.applied;
    run("app.theme", { name });
    const t = themes().find((x) => x.name === name);
    if (t) this.touched.add(t.light ? "light" : "dark");
    this.applied = name;
    this.drop(was);
  }

  // Puts back the theme picks and appearance at once: close() only gets 250 ms,
  // and app.theme/settings.json are all a preview changed.
  async revert(cx) {
    if (this.mode !== "themes" || this.kept) return;
    this.gen++;
    this.closing = true;
    for (const half of this.touched) {
      const name = this.originalPicks?.[half];
      if (name) run("app.theme", { name });
    }
    this.touched.clear();
    this.applied = this.original;
    for (const name of [...this.installed]) this.drop(name);
    try {
      await editSettings((state) => {
        if (this.originalAppearance === undefined || (state.appearance ?? null) === this.originalAppearance) return false;
        if (this.originalAppearance == null) delete state.appearance;
        else state.appearance = this.originalAppearance;
      });
    } catch {
      notify({ title: "Couldn't restore appearance", body: "Herdr's settings.json could not be updated.", level: "error" });
    }
  }

  async setAppearance(value, cx, expectedDark = null, generation = null) {
    const current = settings().appearance;
    const wantedDark = value == null ? expectedDark : value === "dark";
    if ((value === current || (value == null && current == null))
      && (wantedDark == null || !!settings().dark === wantedDark)) return true;
    try {
      const wrote = await editSettings((state) => {
        if (generation != null && generation !== this.gen) return false;
        if (value == null) delete state.appearance;
        else state.appearance = value;
      });
      if (!wrote) return false;
    } catch {
      notify({ title: "Couldn't switch appearance", body: "Herdr's settings.json could not be updated.", level: "error" });
      return false;
    }
    if (value == null && wantedDark == null) {
      await sleep(cx, 150);
      return true;
    }
    for (let i = 0; i < 40; i++) {
      if (generation != null && generation !== this.gen) return false;
      if (!!settings().dark === wantedDark) return true;
      await sleep(cx, 50);
    }
    notify({ title: "Couldn't switch appearance", body: `Herdr did not enter ${value} mode.`, level: "error" });
    return false;
  }

  dismiss() {
    closeOverlay(this.overlay);
  }

  choose(e, cx) {
    if (!e) return;
    if (this.mode === "themes") {
      const g = ++this.gen;
      const keep = async (cx) => {
        if (g !== this.gen || this.mode !== "themes") return this.drop(e.theme.name);
        const appearance = e.theme.light ? "light" : "dark";
        if (!await this.setAppearance(appearance, cx)) {
          this.dismiss();
          return;
        }
        if (g !== this.gen || this.mode !== "themes") return this.drop(e.theme.name);
        if (this.applied !== e.theme.name) this.show(e.theme.name);
        this.kept = true;
        this.dismiss();
      };
      if (themes().some((t) => t.name === e.theme.name)) return cx.spawn(async (cx) => keep(cx));
      cx.spawn(async (cx) => {
        if (g === this.gen && await this.install(e.theme.name, cx)) return keep(cx);
        notify({ title: `Couldn't install ${e.title}`, body: `Copying it from ${LIBRARY}/ into themes/ failed.`, timeout: 5000 });
        this.dismiss();
      });
      return;
    }
    if (this.mode === "save") {
      askLayouts("capture", { name: e.save });
      return this.dismiss();
    }
    if (e.pick) return e.pick(cx);
    localStorage.setItem("recent", JSON.stringify([e.id, ...recent().filter((id) => id !== e.id)].slice(0, RECENT)));
    this.dismiss();
    run(e.command, e.args);
  }

  sample(t, th) {
    const c = th.colors;
    const a = (i) => c[`ansi${i}`] ?? c.foreground;
    const border = c.border ?? t.border;
    const line = (...parts) =>
      h_flex().children(parts.map(([color, text, bg]) => div().text_color(color).when(!!bg, (el) => el.bg(bg)).child(text)));
    const chips = (from) => h_flex().gap(4).children([0, 1, 2, 3, 4, 5, 6, 7].map((i) => div().flex_1().h(14).rounded(3).bg(a(from + i))));
    return v_flex()
      .flex_1()
      .min_w(0)
      .h(ROW * SHOWN)
      .rounded(8)
      .overflow_hidden()
      .border_1()
      .border_color(border)
      .bg(c.background)
      .child(
        h_flex().h(28).flex_none().px(10).gap(6).items_center().bg(c.chrome ?? c.background).border_b(1).border_color(border)
          .children([1, 3, 2].map((i) => div().size(8).rounded_full().bg(a(i))))
          .child(div().flex_1().pl(4).text_size(11).text_color(c.muted ?? c.foreground).child(th.name))
          .child(div().px(6).rounded(4).text_size(10.5).bg(c.accent ?? a(4)).text_color(c.accent_foreground ?? c.background).child(th.light ? "light" : "dark")),
      )
      .child(
        v_flex().flex_1().p(12).gap(3).font_family(settings().font_family ?? "monospace").text_size(12.5).text_color(c.foreground)
          .child(line([a(2), "fannar"], [c.foreground, ":"], [a(4), "~/notes"], [a(5), " (main)"], [c.foreground, " $ git status"]))
          .child(line([c.foreground, "On branch main"]))
          .child(line([a(1), "    modified:   src/main.ts"]))
          .child(line([a(2), "    new file:   notes/ideas.md"]))
          .child(line([a(3), "warning: "], [c.foreground, "2 files changed"]))
          .child(line([a(6), "➜ "], [c.foreground, "bun dev  "], [a(8), "# http://localhost:5173"]))
          .child(line([c.foreground, "selected text", c.selection], [c.foreground, " and a cursor "], [c.background, " ", c.foreground]))
          .child(div().flex_1())
          .child(v_flex().gap(4).child(chips(0)).child(chips(8))),
      );
  }

  render() {
    const t = theme();
    const themesMode = this.mode === "themes";
    const saveMode = this.mode === "save";
    const n = this.list.length;
    const sel = this.list[this.at];
    const kbd = (label) => div().flex_none().px(6).py(1).rounded(5).border_1().border_color(t.border).text_size(10.5).text_color(t.muted).child(label);

    const row = (e, i) => {
      const idx = this.top + i;
      const th = e.theme;
      return h_flex()
        .id(`pl-${idx}`)
        .h(ROW)
        .flex_none()
        .px(10)
        .gap(10)
        .items_center()
        .rounded(7)
        .cursor_pointer()
        .when(idx === this.at, (el) => el.bg(t.hover))
        .hover((s) => s.bg(t.hover))
        .on_click((_ev, cx) => {
          this.at = idx;
          this.choose(e, cx);
        })
        .when(!!th, (el) => el.child(
          h_flex().w(34).h(18).flex_none().gap(3).px(5).items_center().rounded(4).bg(th.colors.background).border_1().border_color(t.border)
            .children([1, 2, 4].map((k) => div().size(5).rounded_full().bg(th.colors[`ansi${k}`] ?? th.colors.foreground))),
        ))
        .child(div().flex_none().text_color(t.foreground).child(e.title))
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(e.about ?? ""))
        .when(!!th && this.favorites.has(th.name), (el) => el.child(
          div().id(`favorite-${th.name}`).flex_none().tooltip("Favorite · Ctrl+Enter to remove")
            .child(svg("mods/palette/star.svg").size(13).text_color(t.ansi3 ?? t.accent)),
        ))
        .when(!!th && th.name === this.original, (el) => el.child(
          svg("mods/my-chrome/check.svg").size(13).flex_none().text_color(t.accent).tooltip("Current theme"),
        ))
        .when(!!e.recent, (el) => el.child(div().text_size(11).text_color(t.dim).child("recent")))
        .when(!!e.key, (el) => el.child(kbd(e.key)));
    };

    const list = v_flex()
      .id("pl-list")
      .h(themesMode ? ROW * SHOWN : ROW * Math.max(1, Math.min(SHOWN, n)))
      .min_w(0)
      .overflow_hidden()
      .on_scroll_wheel((e, cx) => {
        this.wheel += e.delta.y;
        const steps = Math.trunc(this.wheel / ROW);
        if (!steps) return;
        this.wheel -= steps * ROW;
        this.top = Math.max(0, Math.min(this.top - steps, n - SHOWN));
        const at = Math.max(this.top, Math.min(this.at, this.top + SHOWN - 1));
        if (at !== this.at) {
          this.at = at;
          this.moved(cx);
        }
        cx.notify();
      })
      .when(n === 0, (el) => el.child(div().px(10).py(8).text_color(t.dim).child(saveMode ? "Type a name" : "No matches")))
      .children(this.list.slice(this.top, this.top + SHOWN).map(row));

    return v_flex()
      .id("palette")
      .track_focus(this.handle)
      .w_full()
      .p(16)
      .gap(10)
      .bg(t.popover)
      .text_size(13)
      .on_key_down((e, cx) => {
        const k = e.key;
        const ctrl = e.modifiers.control;
        if (k === "escape") {
          closeOverlay(this.overlay);
          cx.stop_propagation();
          return;
        }
        if (k === "down" || (ctrl && (k === "n" || k === "j"))) this.move(1, cx);
        else if (k === "up" || (ctrl && (k === "p" || k === "k"))) this.move(-1, cx);
        else if (k === "backspace" && (themesMode || saveMode) && !this.input.value()) this.leaveThemes(cx);
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .child(
        h_flex().items_center().gap(8)
          .child(div().text_size(15).font_semibold().text_color(t.foreground).child(themesMode ? "Themes" : saveMode ? "Save space layout" : "Commands"))
          .child(div().flex_1().text_size(11.5).text_color(t.dim).child(n ? `${this.at + 1} / ${n}` : ""))
          .child(div().text_size(11).text_color(t.dim).child(themesMode ? "f: l: d: filter · ↑↓ preview · Enter keep · Ctrl+Enter ★ · Esc undo · ⌫ back" : saveMode ? "Enter save · Esc close · ⌫ back" : "↑↓ move · Enter run · Esc close")),
      )
      .child(
        h_flex().h(36).flex_none().px(10).gap(8).items_center().rounded(9).border_1().border_color(t.accent).bg(t.background)
          .child(svg("mods/workspace-chrome/search.svg").size(15).text_color(t.dim))
          .child(Input.new(this.input).flex_1().h_full().text_size(12.8).text_color(t.foreground)),
      )
      .child(
        themesMode
          ? h_flex().gap(12).items_start().child(v_flex().w(320).flex_none().child(list)).when(!!sel, (el) => el.child(this.sample(t, sel.theme)))
          : list,
      );
  }
}
