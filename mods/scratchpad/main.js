import { continued } from "./lists.js";
import { View, div } from "gpui-kit";
import { EditorState, Editor } from "gpui-base";
import { focused, panes, theme, settings, checking, nextCommand, run, shared, setShared } from "herdr";

const KEY = (id) => `notes:${id || "_global"}`;

export default class Scratchpad extends View {
  init(_props, cx) {
    const f = focused();
    this.tab = f?.tab;
    this.spaceKey = f?.space ?? "_global";
    this.swapping = false;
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
      this.focusSoon(cx);
      cx.spawn(async (cx) => {
        for (;;) {
          const cmd = await nextCommand();
          if (cmd === "focus") this.focusSoon(cx);
        }
      });
    }
  }

  async close() {
    this.editor?.release();
  }

  focusSoon(cx) {
    cx.timer.after(30, () => {
      const f = focused();
      if (f?.tab === this.tab && panes().some(p => p.pane === f.pane && p.mod === "scratchpad")) this.editor.focus();
    });
  }

  closeEmpty() {
    if (this.text.trim()) return;
    const tab = panes().filter(p => p.tab === this.tab);
    const me = tab.find(p => p.mod === "scratchpad");
    if (me && tab.length > 1) run("pane.close", { pane: me.pane });
  }

  setText(saved) {
    if (saved === this.text) return;
    this.text = saved;
    this.prev = saved;
    this.swapping = true;
    try {
      this.editor.set_value(saved);
    } finally {
      this.swapping = false;
    }
  }

  sizeOnOpen(width) {
    if (checking() || !width || this.sized) return;
    this.sized = true;
    const split = shared("scratchpad.split");
    if (!split || split.tab !== this.tab) return;
    setShared("scratchpad.split", null);
    if (Date.now() - split.at > 5000 || focused()?.tab !== this.tab) return;
    // Grow the original pane once, leaving later divider drags alone.
    const px = Math.round(width / settings().zoom - 286);
    if (px > 0 && panes().some(p => p.tab === this.tab && p.pane === split.pane)) {
      run("pane.resize", { pane: split.pane, direction: "right", px });
    }
  }

  render(cx) {
    // Another tab in this space may have edited the same note.
    if (!checking() && focused()?.tab === this.tab) {
      this.setText(localStorage.getItem(KEY(this.spaceKey)) ?? "");
    }

    return div().id("scratchpad").size_full().min_h(0).p(6).bg(theme().background)
      .on_size_change(({ width }) => this.sizeOnOpen(width))
      .on_key_down((e, cx) => {
        if (e.key === "escape") {
          this.editor.blur();
          this.closeEmpty();
          cx.stop_propagation();
        }
      })
      .child(Editor.new(this.editor).size_full());
  }
}
