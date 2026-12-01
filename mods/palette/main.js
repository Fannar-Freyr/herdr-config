// A lighter command palette (Ctrl+Shift+P). Only the rows in view are drawn,
// so held arrow keys stay smooth. "Browse themes…" lists every theme with a
// sample beside it; resting on one shows it on the whole app, Enter keeps it,
// Esc puts the old one back.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import {
  commands, keys, spaces, layouts, themes, settings, run, theme, props, closeOverlay,
  notify, window as appWindow,
} from "herdr";

const ROW = 34;
const SHOWN = 11;
const PREVIEW_MS = 450;
const RECENT = 6;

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

export default class Palette extends View {
  init(_props, cx) {
    this.mode = "commands";
    this.handle = cx.focus_handle();
    this.gen = 0;
    this.wheel = 0;
    this.entries = this.commandEntries();
    this.commandInput = this.makeInput("Run a command, go to a space or tab…");
    this.input = this.commandInput;
    this.filter();
    cx.timer.after(600, () => this.input.focus());
  }

  close() {
    this.revert();
  }

  makeInput(placeholder) {
    const input = InputState.new({ placeholder });
    input.on("change", (_e, cx) => {
      this.filter();
      this.moved(cx);
      cx.notify();
    });
    input.on("submit", (_e, cx) => this.choose(this.list[this.at], cx));
    input.focus();
    return input;
  }

  commandEntries() {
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
      out.push({ ...e, id, key: bound.get(id), hay: `${e.title} ${e.about ?? ""} ${e.command ?? ""}`.toLowerCase() });
    };
    add({ id: "themes", title: "Browse themes…", about: "Preview the installed themes and pick one", pick: (cx) => this.enterThemes(cx) });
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
    const q = this.input.value().trim().toLowerCase();
    const src = this.mode === "themes" ? this.themeEntries : this.entries;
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
    cx.timer.after(PREVIEW_MS, () => {
      if (g === this.gen && this.mode === "themes") this.preview(t);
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
    const all = themes();
    const mine = all.filter((t) => t.light !== this.dark);
    const other = all.filter((t) => t.light === this.dark);
    this.themeEntries = [...mine, ...other].map((t) => ({
      id: t.name,
      title: t.name.replace(/-/g, " "),
      about: t.light ? "light" : "dark",
      hay: `${t.name.replace(/-/g, " ")} ${t.name}`.toLowerCase(),
      theme: t,
    }));
    this.input = this.makeInput("Browse themes…");
    this.filter();
    this.at = Math.max(0, this.list.findIndex((e) => e.theme.name === this.original));
    this.reveal();
    cx.notify();
  }

  leaveThemes() {
    this.revert();
    this.mode = "commands";
    this.input = this.commandInput;
    this.input.focus();
    this.filter();
  }

  preview(t) {
    if (t.light === this.dark || this.applied === t.name) return;
    run("app.theme", { name: t.name });
    this.applied = t.name;
  }

  revert() {
    if (this.mode !== "themes" || this.kept || this.applied === this.original) return;
    run("app.theme", { name: this.original });
    this.applied = this.original;
  }

  dismiss() {
    closeOverlay(props().overlay);
  }

  choose(e, cx) {
    if (!e) return;
    if (this.mode === "themes") {
      this.kept = true;
      if (this.applied !== e.theme.name) run("app.theme", { name: e.theme.name });
      if (e.theme.light === this.dark) {
        notify({ title: `${e.title}: your ${e.about} theme`, body: `It shows when Herdr is in ${e.about} mode.`, timeout: 5000 });
      }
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
    const away = th.light === this.dark;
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
          .when(away, (el) => el.child(div().pb(8).text_size(11).text_color(c.muted ?? a(8)).font_family(settings().ui_font_family ?? "sans-serif")
            .child(`A ${th.light ? "light" : "dark"} theme: Enter sets it for ${th.light ? "light" : "dark"} mode, so there's no live preview now.`)))
          .child(v_flex().gap(4).child(chips(0)).child(chips(8))),
      );
  }

  render() {
    const t = theme();
    const themesMode = this.mode === "themes";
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
        .when(!!th && th.name === this.original, (el) => el.child(div().text_color(t.accent).child("✓")))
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
      .when(n === 0, (el) => el.child(div().px(10).py(8).text_color(t.dim).child("No matches")))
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
          this.revert();
          return this.dismiss();
        }
        if (k === "down" || (ctrl && (k === "n" || k === "j"))) this.move(1, cx);
        else if (k === "up" || (ctrl && (k === "p" || k === "k"))) this.move(-1, cx);
        else if (k === "backspace" && themesMode && !this.input.value()) this.leaveThemes();
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .child(
        h_flex().items_center().gap(8)
          .child(div().text_size(15).font_semibold().text_color(t.foreground).child(themesMode ? "Themes" : "Commands"))
          .child(div().flex_1().text_size(11.5).text_color(t.dim).child(n ? `${this.at + 1} / ${n}` : ""))
          .child(div().text_size(11).text_color(t.dim).child(themesMode ? "↑↓ preview · Enter keep · Esc undo · ⌫ back" : "↑↓ move · Enter run · Esc close")),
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
