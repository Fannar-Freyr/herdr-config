// Context menus (Herdr's items). Opened as a popup with
// props { tab: "pane" | "tab" | "space" | "global", target }.
// ↑/↓ move, Enter runs, Esc closes. An item is [label, command, args];
// a command "worktree" opens the worktree dialog instead.

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { run, props, closeOverlay, openOverlay, theme, keys, window, terminals, spaces, panes, exec, shared, setShared } from "herdr";

// LOCAL: predefined space marks from mods/my-spaces/marks/ (8 per row in the space menu).
const SPACE_MARKS = [
  ["orb-cobalt", "Cobalt orb"],
  ["orb-emerald", "Emerald orb"],
  ["orb-ruby", "Ruby orb"],
  ["orb-gold", "Gold orb"],
  ["orb-pearl", "Pearl orb"],
  ["vapor", "Vapor"],
  ["outrun", "Outrun"],
  ["cyber", "Cyber"],
  ["miami", "Miami"],
  ["holo", "Holo"],
  ["plasma", "Plasma"],
  ["acid", "Acid"],
  ["lava", "Lava"],
  ["aurora", "Aurora"],
  ["sherbet", "Sherbet"],
  ["oil-slick", "Oil slick"],
  ["eclipse", "Eclipse"],
  ["toxic", "Toxic"],
  ["glitch", "Glitch"],
  ["thermal", "Thermal"],
  ["nebula", "Nebula"],
  ["prism", "Prism"],
  ["mercury", "Mercury"],
  ["matcha", "Matcha"],
  ["blood-moon", "Blood moon"],
  ["disco", "Disco"],
  ["ansi6", "Teal"],
  ["ansi3", "Sunset"],
  ["ansi4", "Indigo"],
  ["ansi5", "Orchid"],
  ["ansi2", "Meadow"],
  ["ansi1", "Rose"],
];

// Where a space is now: its first terminal's live folder, else where it was made.
function place(s) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return panes().find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}

// A space's checkout: "main" (a repo's own), "linked" (a worktree), or null.
async function checkout(folder, on) {
  const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd: folder, on });
  const common = await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: folder, on });
  if (top.code !== 0 || common.code !== 0) return null;
  return common.stdout.trim() === `${top.stdout.trim()}/.git` ? "main" : "linked";
}

function items(p, git) {
  p = p ?? {};
  const tg = p.target ?? {};
  switch (p.tab) {
    case "pane": {
      // A kept sub-agent can go back under its parent, still running.
      const all = terminals();
      const term = all.find((t) => t.address === tg.terminal);
      const parent = term?.parent && all.find((t) => t.address === term.parent);
      // Once they go to the program, Shift+right-click still opens this menu.
      const toProgram = term?.labels?.["herdr.right-click"] === "program";
      // A terminal shown outside a tab (a layout terminal block, a window) has
      // no pane to split, zoom or close: its pane is the block's id.
      const inTab = panes().some((pane) => pane.pane === tg.pane);
      return [
        ...(inTab
          ? [
              ["Rename", "pane.rename", { pane: tg.pane }],
              ["Split right", "pane.split", { direction: "right", pane: tg.pane }],
              ["Split down", "pane.split", { direction: "down", pane: tg.pane }],
              ["Zoom", "pane.zoom", { pane: tg.pane }],
            ]
          : []),
        ...(term
          ? [
              toProgram
                ? ["Use Herdr right-click menu", "terminal.right_click", { terminal: term.address, to: "menu" }]
                : ["Send right-clicks to pane", "terminal.right_click", { terminal: term.address, to: "program" }],
            ]
          : []),
        ...(parent ? [[`Send back to ${parent.name || parent.address}`, "terminal.park", { terminal: term.address }]] : []),
        ...(inTab ? [["Close pane", "pane.close", { pane: tg.pane }]] : []),
      ];
    }
    case "tab":
      return [
        ["Rename", "tab.rename", { id: tg.id }],
        ["New tab", "tab.new", { space: tg.space }],
        ["Close", "tab.close", { id: tg.id }],
      ];
    case "space":
      return [
        ["Rename", "space.rename", { id: tg.id }],
        ["Icon", "space.icon", { id: tg.id }],
        ...(git ? [["New worktree", "worktree", { space: tg.id, action: "new" }], ["Open worktree", "worktree", { space: tg.id, action: "open" }]] : []),
        ...(git === "linked" ? [["Remove worktree", "worktree", { space: tg.id, action: "remove" }]] : []),
        ["Close", "space.close", { id: tg.id }],
      ];
    default:
      return [
        ["New space", "space.new", {}],
        ["Keybinds", "app.help", {}],
        ["Theme: graphite", "app.theme", { name: "graphite" }],
        ["Theme: ink", "app.theme", { name: "ink" }],
        ["Theme: moss", "app.theme", { name: "moss" }],
        ["Theme: atom one dark", "app.theme", { name: "atom-one-dark" }],
      ];
  }
}

function menuIcon(command, args) {
  const name = command.endsWith(".close") ? "x" : command.endsWith(".rename") ? "square-pen" : command.endsWith(".new") ? "plus" : command === "worktree" ? "git-branch" : command === "app.help" ? "terminal" : command === "app.theme" ? "settings" : command === "pane.split" ? (args?.direction === "down" ? "panel-bottom" : "panel-right") : command === "pane.zoom" ? "square" : "terminal";
  return `mods/workspace-chrome/${name}.svg`;
}

function formatShortcut(keys, mac) {
  const labels = mac
    ? { control: "⌃", alt: "⌥", shift: "⇧", platform: "⌘", function: "Fn" }
    : { control: "Ctrl", alt: "Alt", shift: "⇧", platform: "Super", function: "Fn" };
  const modifier = new Map([
    ["ctrl", "control"], ["alt", "alt"], ["shift", "shift"], ["fn", "function"],
    ["cmd", "platform"], ["super", "platform"], ["win", "platform"],
    ["secondary", mac ? "platform" : "control"],
  ]);
  const keyLabels = new Map([...Object.entries(labels), ["escape", "Esc"], ["pageup", "Page Up"], ["pagedown", "Page Down"]]);
  const lowerAscii = text => text.replace(/[A-Z]/g, letter => letter.toLowerCase());

  return (keys ?? "").split(/\p{White_Space}+/u).filter(Boolean).map(stroke => {
    const parts = stroke.split("-");
    const held = new Set();
    let key;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const lower = lowerAscii(part);
      const mod = modifier.get(lower);
      if (mod) {
        held.add(mod);
      } else if (i === parts.length - 1) {
        if (/^[A-Z]$/.test(part)) held.add("shift");
        key = lower;
      } else if (parts[i + 1] === "" && stroke.endsWith("-")) {
        key = "-";
        break;
      } else if (parts[i + 1].length > 1 && parts[i + 1].startsWith(">")) {
        key = part;
        i++;
      } else {
        return stroke;
      }
    }
    // A modifier-only stroke presses the first held key in GPUI's priority order.
    if (key === undefined) {
      key = ["shift", "control", "alt", "platform", "function"].find(mod => held.has(mod));
      if (key === undefined) return stroke;
      held.delete(key);
    }
    const first = [...key][0] ?? "";
    const label = keyLabels.get(key) ?? first.toUpperCase() + key.slice(first.length);
    return [...Object.keys(labels).filter(mod => held.has(mod)).map(mod => labels[mod]), label].join(mac ? "" : " ");
  }).join(", ");
}

// The key bound to a command, for the hint on the right.
function shortcut(name, args) {
  // `pane.split:right` binds pane.split with { direction: "right" }.
  const value = args && Object.values(args)[0];
  const k = keys().find((b) => b.section === "global" && (b.action === name || b.action === `${name}:${value}`));
  return formatShortcut(k?.keys, window()?.platform === "macos");
}

export default class Menu extends View {
  init(_props, cx) {
    this.at = 0;
    const p = props();
    const hasGit = Boolean(p && Object.prototype.hasOwnProperty.call(p, "git"));
    this.git = hasGit ? p.git : null;
    this.pickingIcon = false;
    this.handle = cx.focus_handle();
    this.handle.focus();
    const space = !hasGit && p?.tab === "space" && spaces().find((s) => s.id === p.target?.id);
    const folder = space && place(space);
    if (folder)
      cx.spawn(async (cx) => {
        this.git = await checkout(folder, space.machine).catch(() => null);
        cx.notify();
      });
  }

  choose(i, cx) {
    const it = items(props(), this.git)[i];
    if (!it) return;
    if (it[1] === "space.icon") {
      this.pickingIcon = true;
      cx.notify();
      return;
    }
    closeOverlay(props()?.overlay);
    if (it[1] === "worktree") openOverlay({ mod: "my-worktree", kind: "dialog", ...(it[2].action === "open" ? { width: 560, height: 480 } : it[2].action === "remove" ? { width: 460, height: 270 } : { width: 460, height: 340 }), props: it[2] }); // LOCAL: my-worktree
    else run(it[1], it[2]);
  }

  renderIconPicker(t, spaceId) {
    const current = (shared("space.colors") ?? {})[spaceId] ?? "ansi6";
    const row = (slice, ri) =>
      h_flex()
        .gap(2)
        .children(
          slice.map(([key, label]) => {
            const active = current === key;
            return div()
              .id(`mark-${ri}-${key}`)
              .size(24)
              .flex()
              .items_center()
              .justify_center()
              .rounded(6)
              .cursor_pointer()
              .border_1()
              .border_color(active ? t.accent : "#00000000")
              .when(active, (s) => s.bg(t.selected))
              .hover((s) => s.bg(t.hover))
              .tooltip(label)
              .on_click((_e, cx) => {
                const colors = { ...(shared("space.colors") ?? {}), [spaceId]: key };
                setShared("space.colors", colors);
                cx.notify();
              })
              .child(image(`mods/my-spaces/marks/${key}.svg`).size(20).flex_none());
          }),
        );
    const rows = [];
    for (let i = 0; i < SPACE_MARKS.length; i += 8) rows.push(SPACE_MARKS.slice(i, i + 8));
    return v_flex()
      .id("menu-icons")
      .track_focus(this.handle)
      .w_full()
      .min_h(0)
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .on_key_down((e, cx) => {
        if (e.key === "left" || e.key === "backspace") {
          this.pickingIcon = false;
          cx.notify();
        } else if (e.key === "escape") {
          closeOverlay(props().overlay);
        }
      })
      .child(
        h_flex()
          .id("mark-back")
          .h(28)
          .px(6)
          .gap(6)
          .rounded(6)
          .items_center()
          .cursor_pointer()
          .text_color(t.muted)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => {
            this.pickingIcon = false;
            cx.notify();
          })
          .child(div().text_size(13).child("‹"))
          .child(div().text_size(12.2).font_medium().child("Icon")),
      )
      .child(div().mx(5).my(4).h(1).bg(t.border))
      .child(
        v_flex()
          .px(3)
          .pt(2)
          .pb(3)
          .gap(4)
          .children(rows.map((slice, ri) => row(slice, ri))),
      );
  }

  render(cx) {
    const t = theme();
    const p = props();
    if (this.pickingIcon && p?.tab === "space" && p?.target?.id) {
      return this.renderIconPicker(t, p.target.id);
    }
    const list = items(p, this.git);
    const spaceColor = p?.tab === "space" && p?.target?.id ? (shared("space.colors") ?? {})[p.target.id] ?? "ansi6" : null;
    return v_flex()
      .id("menu")
      .track_focus(this.handle)
      .w_full()
      .min_h(0)
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .on_key_down((e, cx) => {
        if (e.key === "down") this.at = (this.at + 1) % list.length;
        else if (e.key === "up") this.at = (this.at + list.length - 1) % list.length;
        else if (e.key === "enter" || (e.key === "right" && list[this.at]?.[1] === "space.icon")) this.choose(this.at, cx);
        else if (e.key === "escape") closeOverlay(props().overlay);
        else return;
        cx.notify();
      })
      .children(
        list.map((it, i) =>
          v_flex()
            .when(i > 0 && (it[1].endsWith(".close") || it[1] === "app.help" || (it[1] === "app.theme" && list[i - 1][1] !== "app.theme")), el => el.child(div().mx(7).my(4).h(1).bg(t.border)))
            .child(h_flex()
            .id(`mi-${i}`)
            .h(31)
            .px(8)
            .gap(9)
            .rounded(7)
            .items_center()
            .justify_between()
            .text_color(t.foreground)
            .when(i === this.at, (el) => el.bg(t.selected))
            .hover((s) => s.bg(t.hover))
            .on_click((_e, cx) => this.choose(i, cx))
            .child(
              it[1] === "space.icon" && spaceColor && !spaceColor.startsWith("#")
                ? image(`mods/my-spaces/marks/${spaceColor}.svg`).size(15).flex_none()
                : svg(menuIcon(it[1], it[2])).size(14).flex_none().text_color(t.muted),
            )
            .child(div().flex_1().child(it[0]))
            .child(
              it[1] === "space.icon"
                ? div().text_size(13).text_color(t.dim).child("›")
                : div().text_size(11).text_color(t.dim).child(shortcut(it[1], it[2])),
            )),
        ),
      );
  }
}
