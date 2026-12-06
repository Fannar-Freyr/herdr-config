import { View, div } from "gpui-kit";
import {
  Editor, EditorState, TextView, h_resizable, resizable_panel, Input, InputState,
} from "gpui-base";
import { checking, notify, settings, theme } from "herdr";

const MOD = "gpui-editor";
const STORAGE = "gpui-editor-document";

const MARKDOWN = `# Native Markdown playground

This page is rendered by **GPUI**, not by a browser or a terminal.

## What you can try

- Edit this source in the native editor.
- Select text in the rendered preview.
- Switch between **split**, **source**, and **preview** layouts.
- Change the syntax theme and soft-wrap behavior.
- Try the templates in the toolbar.

> The editor and preview retain their own state. The source persists while the
> workspace is open, and the preview redraws as the document changes.

### Rich links and lists

1. Visit [GPUI](https://zed.dev/blog/gpui).
2. Mark a task complete.
3. Use code such as \`cx.notify()\`.

| Capability | Native surface |
| --- | --- |
| Source editing | Syntax editor |
| Preview | Rich Markdown |
| Selection | Range callbacks |
| Layout | Resizable panels |

\`\`\`js
const message = "Rendered with GPUI";
console.log(message);
\`\`\`

---

## Inspiration

This is a useful pattern for documentation, notes, release pages, review
comments, and small authoring tools that should feel native to Herdr.
`;

const CODE = `import { View, div } from "gpui-kit";
import { Editor, EditorState } from "gpui-base";

export default class Note extends View {
  init() {
    this.editor = EditorState.new({
      language: "markdown",
      value: "# A native note",
      soft_wrap: true,
      tab_size: 2,
    });
  }

  render() {
    return div().size_full().p(16)
      .child(Editor.new(this.editor).size_full());
  }
}`;

const OUTLINE = `# Release checklist

- [x] Implement the feature
- [x] Add focused tests
- [ ] Review accessibility
- [ ] Write release notes

## Highlights

1. Native editing
2. Live preview
3. Persistent document state
`;

const TABLE = `# Project status

| Area | Owner | State |
| --- | --- | --- |
| Docking | Ada | Complete |
| Preview | Grace | In review |
| Search | Linus | Planned |

## Notes

Use **strong text**, *emphasis*, \`inline code\`, and [links](https://example.com).
`;

function alpha(color, amount) {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(color ?? "");
  if (!match) return color;
  const raw = match[1].length === 3 ? [...match[1]].map((x) => x + x).join("") : match[1];
  return `#${raw}${Math.round(amount * 255).toString(16).padStart(2, "0")}`;
}

export default class GpuiEditor extends View {
  init(_props, cx) {
    let saved = null;
    if (!checking()) {
      try { saved = localStorage.getItem(STORAGE); } catch {}
    }
    this.mode = "split";
    this.language = "markdown";
    this.wrap = true;
    this.readonly = false;
    this.selection = null;
    this.document = saved || MARKDOWN;
    this.cursor = { line: 1, column: 1, chars: 0 };
    this.command = InputState.new({ placeholder: "Search document…" });
    this.editor = this.createEditor(this.document, false);
    this.command.on("submit", (_event, eventCx) => {
      const query = this.command.value().trim();
      if (query) this.highlight(query, eventCx);
    });
  }

  createEditor(value, readonly) {
    const editor = EditorState.new({
      language: "markdown",
      value,
      readonly,
      font_family: settings().font_family,
      font_size: Number(settings().font_size) || 14,
      line_numbers: true,
      folding: true,
      soft_wrap: true,
      tab_size: 2,
      syntax: {
        heading: theme().accent,
        strong: theme().ansi11 ?? theme().accent,
        emphasis: theme().ansi13 ?? theme().accent,
        code: theme().ansi2,
        quote: theme().muted,
        list: theme().ansi14 ?? theme().accent,
        link: theme().accent,
      },
    });
    editor.on("change", (_event, eventCx) => {
      this.document = editor.value();
      this.updateCursor();
      try { localStorage.setItem(STORAGE, this.document); } catch {}
      eventCx.notify();
    });
    return editor;
  }

  close() {
    this.editor?.release();
    this.command?.release();
  }

  updateCursor() {
    const value = this.editor.value();
    const selection = this.editor.selected_range();
    const start = Math.max(0, Math.min(value.length, selection.start));
    const before = value.slice(0, start);
    const line = before.split("\n").length;
    const lastBreak = before.lastIndexOf("\n");
    this.cursor = { line, column: start - lastBreak, chars: Math.abs(selection.end - selection.start) };
  }

  highlight(query, cx) {
    const start = this.editor.value().toLowerCase().indexOf(query.toLowerCase());
    if (start < 0) {
      notify({ title: "No match", body: `Could not find “${query}”`, level: "info" });
      return;
    }
    this.editor.set_selected_range({ start, end: start + query.length });
    this.editor.focus();
    this.updateCursor();
    cx.notify();
  }

  replace(value, name, cx) {
    this.editor.set_value(value);
    this.document = value;
    this.updateCursor();
    try { localStorage.setItem(STORAGE, value); } catch {}
    notify({ title: "Template loaded", body: name, level: "success" });
    cx.notify();
  }

  insert(before, after, cx) {
    const range = this.editor.selected_range();
    const value = this.editor.value();
    const selected = value.slice(range.start, range.end);
    this.editor.replace(`${before}${selected}${after}`);
    this.editor.focus();
    this.updateCursor();
    cx.notify();
  }

  render() {
    const t = theme();
    const editor = this.editorPanel(t);
    const preview = this.previewPanel(t);
    let content;
    if (this.mode === "source") content = editor;
    else if (this.mode === "preview") content = preview;
    else {
      content = h_resizable("gpui-editor-split").size_full()
        .child(resizable_panel().size(510).size_range(300).child(editor))
        .child(resizable_panel().size_range(320).child(preview));
    }
    return div().id(MOD).size_full().min_h(0).flex().flex_col().bg(t.background)
      .text_color(t.foreground)
      .child(this.header(t))
      .child(this.toolbar(t))
      .child(div().flex_1().min_h(0).overflow_hidden().child(content))
      .child(this.status(t));
  }

  header(t) {
    return div().h(58).px(16).flex().items_center().gap(12).bg(t.surface ?? t.background)
      .border_b(1).border_color(t.border)
      .child(div().w(32).h(32).rounded(9).bg(t.accent).text_color(t.accent_foreground ?? "#ffffff")
        .flex().items_center().justify_center().font_bold().text_xs().child("M↓"))
      .child(div().flex().flex_col().gap(2)
        .child(div().text_lg().font_bold().child("Editor & Markdown playground"))
        .child(div().text_xs().text_color(t.dim).child("Retained native editing, syntax, selection, rich text and resizable layout")))
      .child(div().flex_1())
      .child(Input.new(this.command).w(220).h(30).px(9).rounded(7).border(1).border_color(t.input)
        .bg(t.background).text_sm().text_color(t.foreground))
      .child(this.button(t, "search-document", "Find", (cx) => this.highlight(this.command.value(), cx), "secondary"));
  }

  toolbar(t) {
    const modes = [["split", "Split"], ["source", "Source"], ["preview", "Preview"]];
    return div().h(42).px(12).gap(8).flex().items_center().border_b(1).border_color(t.border)
      .bg(t.background)
      .child(div().flex().p(2).rounded(7).bg(alpha(t.foreground, 0.06)).children(modes.map(([value, label]) =>
        div().id(`editor-mode-${value}`).h(26).px(10).rounded(5).flex().items_center().justify_center()
          .cursor_pointer().text_xs().font_medium()
          .bg(this.mode === value ? t.surface : "#00000000")
          .text_color(this.mode === value ? t.foreground : t.dim)
          .hover((style) => style.text_color(t.foreground))
          .on_click((_event, cx) => { this.mode = value; cx.notify(); }).child(label))))
      .child(this.divider(t))
      .child(this.button(t, "format-bold", "B", (cx) => this.insert("**", "**", cx), "icon"))
      .child(this.button(t, "format-italic", "I", (cx) => this.insert("*", "*", cx), "icon"))
      .child(this.button(t, "format-code", "<>", (cx) => this.insert("`", "`", cx), "icon"))
      .child(this.button(t, "format-link", "Link", (cx) => this.insert("[", "](https://example.com)", cx), "secondary"))
      .child(this.button(t, "insert-heading", "H2", (cx) => this.insert("## ", "", cx), "secondary"))
      .child(this.divider(t))
      .child(this.button(t, "template-doc", "Document", (cx) => this.replace(MARKDOWN, "Full document", cx), "secondary"))
      .child(this.button(t, "template-code", "Code", (cx) => this.replace(CODE, "Code sample", cx), "secondary"))
      .child(this.button(t, "template-list", "Checklist", (cx) => this.replace(OUTLINE, "Checklist", cx), "secondary"))
      .child(this.button(t, "template-table", "Table", (cx) => this.replace(TABLE, "Table", cx), "secondary"))
      .child(div().flex_1())
      .child(this.toggle(t, "wrap", "Wrap", this.wrap, (on, cx) => {
        this.wrap = on; this.editor.set_soft_wrap(on); cx.notify();
      }))
      .child(this.toggle(t, "readonly", "Read only", this.readonly, (on, cx) => {
        const value = this.currentSource();
        this.readonly = on;
        this.editor.release();
        this.editor = this.createEditor(value, on);
        cx.notify();
      }));
  }

  currentSource() {
    return this.document;
  }

  editorPanel(t) {
    return div().size_full().min_h(0).flex().flex_col().bg(t.background)
      .child(div().h(30).px(10).flex_none().flex().items_center().justify_between()
        .border_b(1).border_color(t.border)
        .child(div().text_xs().font_semibold().text_color(t.muted).child("MARKDOWN SOURCE"))
        .child(div().text_xs().text_color(t.dim).child(this.readonly ? "read only" : "editable")))
      .child(Editor.new(this.editor).flex_1().min_h(0).bg(t.background));
  }

  previewPanel(t) {
    const body = this.currentSource();
    return div().size_full().min_h(0).flex().flex_col().bg(t.surface ?? t.background)
      .child(div().h(30).px(10).flex_none().flex().items_center().justify_between()
        .border_b(1).border_color(t.border)
        .child(div().text_xs().font_semibold().text_color(t.muted).child("RENDERED PREVIEW"))
        .child(div().text_xs().text_color(t.dim).child(`${body.split("\\n").length} lines`)))
      .child(div().flex_1().min_h(0).overflow_y_scrollbar().p(24)
        .child(TextView.markdown("gpui-markdown-preview", body)
          .raw_html(false).selectable(true).scrollable(false).w_full()
          .on_selection_change((selection, cx) => {
            this.selection = selection ? { text: selection.text, range: selection.range ?? null } : null;
            cx.notify();
          })));
  }

  status(t) {
    return div().h(26).px(12).flex().items_center().gap(12).border_t(1).border_color(t.border)
      .bg(t.surface ?? t.background).text_xs().text_color(t.dim)
      .child(`Ln ${this.cursor.line}, Col ${this.cursor.column}`)
      .child(this.cursor.chars ? `${this.cursor.chars} source chars selected` : "No source selection")
      .child(div().flex_1())
      .child(this.selection
        ? `Preview selection: ${this.selection.text.slice(0, 48)}${this.selection.text.length > 48 ? "…" : ""}`
        : "Select preview text to inspect it")
      .child("Markdown")
      .child("UTF-8");
  }

  button(t, id, label, action, variant) {
    const icon = variant === "icon";
    return div().id(`editor-${id}`).h(28).px(icon ? 8 : 9).min_w(icon ? 28 : 0)
      .rounded(6).border(1).border_color(t.border).bg(t.surface ?? t.background)
      .text_xs().font_medium().text_color(t.muted).cursor_pointer()
      .flex().items_center().justify_center()
      .hover((style) => style.bg(t.hover).text_color(t.foreground))
      .on_click((_event, cx) => action(cx))
      .tooltip(id.startsWith("format-") ? `Formatting action: ${id.slice(7)}` : label)
      .child(label);
  }

  toggle(t, id, label, on, action) {
    return div().id(`editor-toggle-${id}`).h(28).px(8).gap(6).rounded(6).flex().items_center().cursor_pointer()
      .text_xs().text_color(t.muted)
      .on_click((_event, cx) => action(!on, cx))
      .child(div().w(26).h(15).p(2).rounded_full().bg(on ? t.accent : alpha(t.foreground, 0.12))
        .child(div().w(11).h(11).rounded_full().bg("#ffffff").left(on ? 11 : 0)
          .spring("left", { response: 260, damping: 0.7 })))
      .child(label);
  }

  divider(t) {
    return div().w(1).h(20).bg(t.border);
  }
}
