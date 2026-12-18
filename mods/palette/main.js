// A lighter command palette (Ctrl+Shift+P). Only the rows in view are drawn,
// so held arrow keys stay smooth. "Browse themes…" lists every theme with a
// sample beside it; resting on one shows it on the whole app, Enter keeps it,
// Esc puts the old one back.
//
// Themes in themes-library/ (beside themes/) are listed too. Herdr's Settings
// draws every theme in themes/ and gives up past a few dozen, so the library
// keeps the rest out of its sight. Only an explicit pick installs a library
// theme under its real name. Previews have a reserved, Git-ignored prefix.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import {
  commands, keys, spaces, layouts, themes, settings, run, theme, props, closeOverlay,
  notify, window as appWindow, appHome, shared, setShared, layout, checking, writeTextFile,
} from "herdr";
import * as fs from "fs/promises";
import { machine } from "./machine.js";

const ROW = 34;
const SHOWN = 11;
const PREVIEW_MS = 160;
const RECENT = 6;
const LIBRARY = "themes-library";
const PREVIEW = "herdr-preview-";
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

// The `palette` entries of every mods/<name>/mod.json, as Herdr's own palette reads them.
let cachedMods = [];
async function modPalettes() {
  const dir = folder("mods");
  let names;
  try { names = new Set((await fs.readdir(dir)).filter((n) => !n.startsWith("."))); } catch { return cachedMods; }
  const groups = await Promise.all([...names].sort().map(async (mod) => {
    const found = [];
    try {
      const list = JSON.parse(await fs.readFile(`${dir}/${mod}/mod.json`, "utf8")).palette;
      if (!Array.isArray(list)) return found;
      for (const p of list) {
        if (!p || typeof p !== "object" || typeof p.title !== "string" || !p.title.trim() || typeof p.command !== "string") continue;
        const args = p.args ?? {};
        if (typeof args !== "object" || Array.isArray(args)) continue;
        if (p.command === "mod.open" && !(names.has(args.name) && await fs.exists(`${dir}/${args.name}/main.js`))) continue;
        found.push({ title: p.title, command: p.command, args, words: typeof p.words === "string" ? p.words : "", mod });
      }
    } catch {}
    return found;
  }));
  return groups.flat();
}

// Lower is better, -1 is no match. Each word matches a substring or letters in order.
function score(text, words) {
  let total = 0;
  for (const word of words) {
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
    const raw = await fs.readFile(path, "utf8");
    const state = JSON.parse(raw);
    if (edit(state) === false) return false;
    await writeTextFile(path, JSON.stringify(state, null, 2) + "\n", raw);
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
    const initialMods = cachedMods;
    this.entries = this.commandEntries(initialMods);
    this.commandInput = this.makeInput("Run a command, go to a space or tab…");
    this.input = this.commandInput;
    this.filter();
    this.library = null;
    this.installing = new Map();
    this.favorites = favoriteThemes();
    this.overlay = p?.overlay ?? props()?.overlay;
    if (checking()) return;
    cx.spawn(async (cx) => {
      const [mods, config] = await Promise.all([modPalettes(), machine()]);
      this.config = config;
      cachedMods = mods;
      this.entries = this.commandEntries(mods);
      if (this.mode !== "commands") return;
      const selected = this.list[this.at]?.id;
      const preserve = this.at !== 0 || this.top !== 0;
      this.filter();
      if (preserve) {
        this.at = Math.max(0, this.list.findIndex(e => e.id === selected));
        this.reveal();
      }
      cx.notify();
    });
    cx.timer.after(600, () => this.input.focus());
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

  // Never infer ownership from matching colors: someone may have installed that theme.
  async sweep() {
    const s = settings();
    const used = new Set([s.theme, s.theme_light, s.theme_dark, ...Object.values(this.originalPicks)].filter(Boolean));
    const files = [`${folder("")}settings.json`];
    let installed;
    try {
      installed = (await fs.readdir(folder("themes"))).filter(f => f.startsWith(PREVIEW) && f.endsWith(".json"));
      if (!installed.length) return;
      for (const sub of ["layouts", "layouts/.state"]) {
        files.push(...(await fs.readdir(folder(sub))).filter(f => f.endsWith(".json")).map(f => `${folder(sub)}/${f}`));
      }
      for (const file of files) {
        JSON.parse(await fs.readFile(file, "utf8"), (_, value) => {
          if (typeof value === "string" && value.startsWith(PREVIEW)) used.add(value);
          return value;
        });
      }
    } catch { return; } // Unknown references: leave every preview in place.
    for (const f of installed) {
      const alias = f.slice(0, -5), name = alias.slice(PREVIEW.length);
      const lib = this.library.get(name);
      if (!lib || used.has(alias) || localStorage.getItem(`preview:${alias}`) !== name) continue;
      const path = `${folder("themes")}/${f}`;
      try {
        if (await fs.readFile(path, "utf8") !== lib.text) continue;
        if (this.installing.has(alias) || alias === this.applied || alias === this.original) continue;
        await fs.unlink(path);
        localStorage.removeItem(`preview:${alias}`);
      } catch {}
    }
  }

  // Copies a library theme into themes/ and waits for Herdr to load it.
  async install(name, keep, cx) {
    if (themes().some(t => t.name === name)) return name;
    const lib = this.library?.get(name);
    if (!lib) return null;
    const target = keep ? name : PREVIEW + name;
    if (this.installing.has(target)) return this.installing.get(target);
    const work = this.copyTheme(lib, target, cx);
    this.installing.set(target, work);
    try { return await work; } finally { this.installing.delete(target); }
  }

  async copyTheme(lib, name, cx) {
    const path = `${folder("themes")}/${name}.json`;
    try {
      if (!await fs.exists(path)) {
        await writeTextFile(path, lib.text, null);
        if (name !== lib.name) localStorage.setItem(`preview:${name}`, lib.name);
      } else if (name !== lib.name && await fs.readFile(path, "utf8") !== lib.text) return null;
    } catch { return null; }
    for (let i = 0; i < 60; i++) {
      if (themes().some(t => t.name === name)) return name;
      await cx.sleep(i < 5 ? 16 : 50);
    }
    return null;
  }

  // Esc and clicks outside both end here; revert's commands run before its first await.
  async close(cx) {
    if (this.input !== this.commandInput) this.input.release();
    this.commandInput.release();
    if (!this.closing && !this.kept) await this.revert();
    else if (this.rollback) await this.rollback;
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
    const bindings = keys();
    for (const section of ["global", "terminal"]) {
      for (const k of bindings) {
        if (k.section !== section) continue;
        const p = parseAction(k.action, byName);
        if (!p) {
          if (typeof k.action === "string" && k.action.includes(".") && !k.action.includes(":")) {
            const id = idOf(k.action, {});
            if (!bound.has(id)) bound.set(id, keyLabel(k.keys));
          }
          continue;
        }
        const id = idOf(p.command, p.args);
        if (!bound.has(id)) bound.set(id, keyLabel(k.keys));
        if (Object.keys(p.args).length && !SELECTS.has(p.command) && !extra.has(id)) extra.set(id, p);
      }
    }

    const out = [];
    const seen = new Set();
    const add = (e) => {
      const id = e.id ?? idOf(e.command, e.args);
      if (seen.has(id)) return;
      seen.add(id);
      out.push({ ...e, id, key: bound.get(id), hay: `${e.title} ${e.about ?? ""} ${e.command ?? ""} ${e.words ?? ""}`.toLowerCase() });
    };
    add({ id: "themes", title: "Browse themes…", about: "Preview the installed and library themes and pick one", pick: (cx) => this.enterThemes(cx) });
    const cfg = this.config;
    if (cfg?.error) {
      add({ id: "machine-error", title: "Machine: Invalid configuration", about: cfg.error,
        pick: () => notify({ title: "Machine configuration", body: cfg.error, level: "error" }) });
    } else if (cfg) {
      add({ title: `Machine: Start ${cap(cfg.agent)}`, about: `Preferred agent for ${cfg.profile} in a new tab`,
        command: "tab.new", args: { argv: [cfg.agent] } });
      if (cfg.layout && layouts().includes(cfg.layout)) {
        add({ title: `Layout: ${cfg.layout}`, about: `Preferred ${cfg.profile} layout`, words: "machine",
          command: "layout.switch", args: { name: cfg.layout } });
      } else if (cfg.layout) {
        add({ id: "missing-layout", title: `Machine: Missing layout ${cfg.layout}`, about: "Check machine.local.json",
          pick: () => notify({ title: "Layout unavailable", body: `No layout named ${cfg.layout}`, level: "warning" }) });
      }
    }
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
    for (const m of mods) {
      if ((m.mod === "jira-sprint" && cfg?.jira === false) || (m.mod === "ai-usage" && cfg?.aiUsage === false)) continue;
      const known = byName.get(m.command);
      if (!known && !m.command.startsWith(`${m.mod}.`)) continue;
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
      const words = q.split(/\s+/);
      this.list = src
        .map((e) => {
          let s = score(e.title.toLowerCase(), words);
          if (s < 0 && (s = score(e.hay, words)) >= 0) s += 30;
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
    this.at = name && !names.includes(name) ? 0 : -1;
    this.top = 0;
  }

  reveal() {
    if (this.at < this.top) this.top = this.at;
    if (this.at >= this.top + SHOWN) this.top = this.at - SHOWN + 1;
  }

  move(delta, cx) {
    const n = this.list.length;
    if (!n) return;
    this.at = this.at < 0 ? (delta > 0 ? 0 : n - 1) : (this.at + delta + n) % n;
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
      if (g === this.gen && this.mode === "themes") cx.spawn(async (cx) => this.applyTheme(t, g, false, cx));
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
    this.appearance = { pending: 0 };
    this.originalPicks = this.themePicks();
    this.original = this.applied = this.originalPicks[this.dark ? "dark" : "light"];
    this.touched = new Set();
    this.kept = false;
    this.closing = false;
    this.input = this.makeInput("Browse themes…");
    this.buildThemes();
    cx.notify();
    if (!this.library && !this.loadingLibrary) {
      this.loadingLibrary = true;
      cx.spawn(async (cx) => {
        this.library = await this.loadLibrary();
        await this.sweep();
        this.loadingLibrary = false;
        if (this.mode === "themes") {
          const previous = this.list[this.at]?.id;
          this.buildThemes();
          if (this.input.value() && previous !== this.list[this.at]?.id) this.moved(cx);
          cx.notify();
        }
      });
    }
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
    const installed = themes().filter(t => !t.name.startsWith(PREVIEW));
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
    if (name !== this.list[this.at]?.id) this.moved(cx);
    notify({
      title: this.favorites.has(name) ? "Theme favorited" : "Theme unfavorited",
      body: entry.title,
      level: "success",
      timeout: 1800,
    });
    cx.notify();
  }

  leaveThemes() {
    if (this.mode === "themes") this.rollback = this.revert();
    this.input.release();
    this.mode = "commands";
    this.input = this.commandInput;
    this.input.focus();
    this.filter();
  }

  async applyTheme(t, g, keep, cx) {
    const stale = () => g !== this.gen || this.mode !== "themes" || this.kept;
    if (stale()) return;
    const name = await this.install(t.name, keep, cx);
    if (stale()) return;
    if (!name) {
      if (keep) notify({ title: `Couldn't install ${t.name}`, body: `Check the theme file in ${LIBRARY}/.`, level: "error" });
      return;
    }
    if (!await this.setAppearance(t.light ? "light" : "dark", cx, g, keep) || stale()) return;
    const other = t.light ? "dark" : "light";
    if (keep && this.touched.has(other) && this.originalPicks[other]) run("app.theme", { name: this.originalPicks[other] });
    if (this.applied !== name) this.show({ name, light: t.light });
    if (keep) {
      this.kept = true;
      this.dismiss();
    }
  }

  show({ name, light }) {
    run("app.theme", { name });
    this.touched.add(light ? "light" : "dark");
    this.applied = name;
  }

  // Puts back the theme picks and appearance at once: close() only gets 250 ms,
  // and app.theme/settings.json are all a preview changed.
  async revert() {
    if (this.mode !== "themes" || this.kept) return;
    this.gen++;
    this.closing = true;
    for (const half of this.touched) {
      const name = this.originalPicks?.[half];
      if (name) run("app.theme", { name });
    }
    this.touched.clear();
    this.applied = this.original;
    const appearance = this.appearance;
    if (!appearance.pending && appearance.current === appearance.original) return;
    try {
      await editSettings((state) => {
        if (appearance.original === undefined || state.appearance !== appearance.current ||
            appearance.current === appearance.original) return false;
        if (appearance.original == null) delete state.appearance;
        else state.appearance = appearance.original;
      });
    } catch {
      notify({ title: "Couldn't restore appearance", body: "Herdr's settings.json could not be updated.", level: "error" });
    }
  }

  async setAppearance(value, cx, generation, keep) {
    const wantedDark = value === "dark";
    // settings().dark is live, but the explicit appearance is only in settings.json.
    const appearance = this.appearance;
    if (!appearance.pending && !!settings().dark === wantedDark &&
        (appearance.current === value || (!keep && appearance.current == null))) return true;
    appearance.pending++;
    try {
      await editSettings((state) => {
        if (generation !== this.gen) return false;
        if (appearance.original === undefined) appearance.original = state.appearance ?? null;
        appearance.current = value;
        if (state.appearance === value) return false;
        state.appearance = value;
      });
    } catch {
      notify({ title: "Couldn't switch appearance", body: "Herdr's settings.json could not be updated.", level: "error" });
      return false;
    } finally {
      appearance.pending--;
    }
    for (let i = 0; i < 40; i++) {
      if (generation !== this.gen) return false;
      if (!!settings().dark === wantedDark) return true;
      await cx.sleep(i < 5 ? 16 : 50);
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
      cx.spawn(async (cx) => this.applyTheme(e.theme, g, true, cx));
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
        if (this.at >= 0 && at !== this.at) {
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
        else if (k === "backspace" && (themesMode || saveMode) && !this.input.value()) this.leaveThemes();
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .child(
        h_flex().items_center().gap(8)
          .child(div().text_size(15).font_semibold().text_color(t.foreground).child(themesMode ? "Themes" : saveMode ? "Save space layout" : "Commands"))
          .child(div().flex_1().text_size(11.5).text_color(t.dim).child(n ? `${this.at + 1} / ${n}` : ""))
          .child(div().text_size(11).text_color(t.dim).child(themesMode ? "f: l: d: filter · ↑↓ preview · Enter keep · Ctrl+Enter ★ · Esc undo · ⌫ back" : saveMode ? "↑↓ select · Enter save · Esc close · ⌫ back" : "↑↓ move · Enter run · Esc close")),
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
