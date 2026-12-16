import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, EditorState, Editor } from "gpui-base";
import { spaces, theme, settings, checking, nextCommand, run, shared } from "herdr";

const CHROME = (name) => `mods/workspace-chrome/${name}.svg`;
const KEY = (id) => `notes:${id || "_global"}`;

// Obsidian-style Markdown list continuation on Enter:
// continues "- ", "* ", "+ ", "- [ ] ", and "1. " when the line has text;
// clears the marker and exits the list when Enter is pressed on an empty list item.
function continued(before, text, cursor) {
  const typed = text.length - before.length;
  if (typed < 1 || cursor < typed) return null;
  const at = cursor - typed;
  const broke = /^(\r?\n)([ \t]*)$/.exec(text.slice(at, cursor));
  if (!broke || text.slice(cursor) !== before.slice(at)) return null;
  const start = text.lastIndexOf("\n", at - 1) + 1;
  const m = /^([ \t]*)([-*+]|\d+[.)])( \[[ xX]\])?(?: (.*)|)$/.exec(text.slice(start, at));
  if (!m) return null;
  const [, indent, marker, box, rest = ""] = m;
  const after = text[cursor];
  if (!rest.trim() && (after === undefined || after === "\n" || after === "\r")) {
    return { range: { start, end: cursor }, insert: "", select: { start, end: start } };
  }
  const number = /^(\d+)([.)])$/.exec(marker);
  const nextMarker = number ? `${Number(number[1]) + 1}${number[2]}` : marker;
  const lead = `${indent}${nextMarker}${box ? " [ ]" : ""} `;
  const from = at + broke[1].length;
  return { range: { start: from, end: cursor }, insert: lead, select: { start: from + lead.length, end: from + lead.length } };
}

export default class Scratchpad extends View {
  init(_props, cx) {
    const sp = this.activeSpace();
    this.spaceKey = sp?.id ?? "_global";
    this.swapping = false;
    this.seenFocus = 0;
    this.text = checking() ? "" : (localStorage.getItem(KEY(this.spaceKey)) ?? "");
    this.prev = this.text;

    const t = theme();
    const font = settings().ui_font ?? settings().font_family ?? "Geist";
    this.editor = EditorState.new({
      language: "markdown",
      value: this.text,
      font_family: font,
      font_size: 12.5,
      line_numbers: false,
      folding: false,
      soft_wrap: true,
      tab_size: 2,
      syntax: {
        heading: t.accent,
        strong: t.foreground,
        emphasis: t.ansi6,
        code: t.ansi2,
        quote: t.dim,
        list: t.ansi4,
        link: t.ansi5,
      },
    });

    this.editor.on("change", (_e, cx) => {
      if (this.swapping) return;
      const val = this.editor.value();
      this.prev = this.text;
      this.text = val;
      if (!checking()) {
        if (val) localStorage.setItem(KEY(this.spaceKey), val);
        else localStorage.removeItem(KEY(this.spaceKey));
      }
      cx.notify();
    });

    this.editor.on("submit", (e, cx) => {
      if (e?.shift || e?.secondary) return;
      const sel = this.editor.selected_range();
      if (sel.start !== sel.end) return;
      const edit = continued(this.prev, this.text, sel.start);
      if (!edit) return;
      this.editor.set_selected_range(edit.range);
      this.editor.replace(edit.insert);
      this.editor.set_selected_range(edit.select);
      cx.notify();
    });

    if (!checking()) {
      cx.spawn(async (cx) => {
        for (;;) {
          const cmd = await nextCommand();
          if (cmd === "focus") {
            this.editor.focus();
            cx.notify();
          }
        }
      });
    }
  }

  async close() {
    this.editor?.release();
  }

  activeSpace() {
    return spaces().find((s) => s.active) ?? null;
  }

  syncSpace() {
    const sp = this.activeSpace();
    const nextKey = sp?.id ?? "_global";
    if (nextKey === this.spaceKey) return sp;
    this.spaceKey = nextKey;
    const saved = checking() ? "" : (localStorage.getItem(KEY(nextKey)) ?? "");
    this.text = saved;
    this.prev = saved;
    this.swapping = true;
    try {
      this.editor.set_value(saved);
    } finally {
      this.swapping = false;
    }
    return sp;
  }

  clear(cx) {
    this.text = "";
    this.prev = "";
    this.swapping = true;
    try {
      this.editor.set_value("");
    } finally {
      this.swapping = false;
    }
    if (!checking()) localStorage.removeItem(KEY(this.spaceKey));
    cx.notify();
  }

  render(cx) {
    this.syncSpace();
    const focusReq = Number(shared("scratchpad.focus")) || 0;
    if (!checking() && focusReq > this.seenFocus) {
      this.seenFocus = focusReq;
      cx.timer.after(0, () => this.editor.focus());
    }

    const t = theme();
    const hasText = this.text.length > 0;

    return v_flex().id("scratchpad").size_full().min_h(0).bg(t.background).text_color(t.foreground)
      .on_key_down((e, cx) => {
        if (e.key === "escape") {
          this.editor.blur();
          if (!this.text.trim()) run("layout.hide", { id: "scratchpad" });
          cx.stop_propagation();
        }
      })
      .child(h_flex().h(24).flex_none().px(10).gap(8).items_center().border_b(1).border_color(t.border).text_size(11)
        .child(div().flex_none().font_medium().text_color(t.foreground).child("Notes"))
        .child(div().flex_1())
        .when(hasText, (e) => e.child(h_flex().id("scratchpad-clear").flex_none().p(3).items_center().rounded(4).cursor_pointer()
          .text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("Clear note")
          .on_click((_e, cx) => this.clear(cx))
          .child(svg(CHROME("x")).size(11)))))
      .child(div().id("scratchpad-body").flex_1().min_h(0).w_full().p(6)
        .child(Editor.new(this.editor).size_full()));
  }
}
