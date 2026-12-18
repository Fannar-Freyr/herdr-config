// A prompt editor for an agent's terminal: opened to its right by Ctrl+G (my-status/prompt.js).
// Lists go on as in file-editor: Enter after "- " or "1. " starts the next item, Enter on an
// empty item ends the list. Ctrl+Enter pastes the text into the agent and submits it (hc send);
// Esc closes it and keeps the draft for next time. props: { terminal }.
import { View, div } from "gpui-kit";
import { v_flex, h_flex, EditorState, Editor } from "gpui-base";
import { continued } from "./lists.js";
import { props, theme, settings, run, exec, focused, panes, agents, shared, notify, nextCommand, checking } from "herdr";

const local = (t) => t.split("/").pop();
const machineOf = (t) => (t.includes("/") ? t.split("/")[0] : null);

export default class PromptEditor extends View {
  init(_props, cx) {
    const t = theme();
    this.target = props()?.terminal ?? null;
    this.sending = false;
    this.state = EditorState.new({
      language: "markdown", value: localStorage.getItem("draft") ?? "", soft_wrap: true,
      line_numbers: false, folding: false, font_family: settings().font_family, font_size: Number(settings().font_size) || 14,
      syntax: {
        keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6,
        heading: t.ansi5, list: t.ansi5, code: t.ansi2, quote: t.dim, link: t.ansi4, strong: t.ansi3, emphasis: t.ansi6,
      },
    });
    this.text = this.prev = this.state.value();
    this.state.on("change", () => {
      const text = this.state.value();
      if (text === this.text) return;
      this.prev = this.text;
      this.text = text;
      localStorage.setItem("draft", text);
    });
    // Ctrl+Enter: the editor takes the key (keys.json never sees it), adds a line break and
    // reports a submit with `secondary`. Drop that line break, then send.
    this.state.on("submit", (e, cx) => {
      if (!e?.secondary) {
        // Enter in a list: the next "- " or number, or the list ends on an empty item.
        const sel = this.state.selected_range();
        if (e?.shift || sel.start !== sel.end) return;
        const r = continued(this.prev, this.text, sel.start);
        if (!r) return;
        this.state.set_selected_range(r.range);
        this.state.replace(r.insert);
        this.state.set_selected_range(r.select);
        return;
      }
      cx.timer.after(0, (cx) => {
        const at = this.state.selected_range().start, v = this.state.value();
        if (at > 0 && v[at - 1] === "\n") this.state.set_value(v.slice(0, at - 1) + v.slice(at));
        this.send(cx);
      });
    });
    const end = this.text.length; // a draft goes on where it stopped
    this.state.set_selected_range({ start: end, end });
    if (checking()) return;
    this.focusSoon(cx);
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (!this.ownsFocus()) continue;
        if (c === "focus") this.focusSoon(cx);
        else if (c === "send") this.send(cx);
        else if (c === "cancel") this.leave();
      }
    });
  }

  close() {
    this.state?.release();
  }

  // After the pane itself has taken the keyboard.
  focusSoon(cx) {
    cx.timer.after(30, () => { if (this.ownsFocus()) this.state.focus(); });
  }

  pane() {
    const all = panes(), targets = shared("prompt.targets") ?? {};
    const tab = all.find(p => p.terminal === this.target)?.tab;
    const editors = all.filter(p => p.mod === "prompt-editor" && (!tab || p.tab === tab));
    const mine = editors.filter(p => targets[p.pane]?.terminal === this.target);
    if (mine.length === 1) return mine[0].pane;
    // An editor restored from before target tracking can be identified only if unambiguous.
    return tab && editors.length === 1 && !targets[editors[0].pane] ? editors[0].pane : null;
  }

  ownsFocus() {
    const pane = this.pane();
    return Boolean(pane && pane === focused()?.pane);
  }

  leave() {
    const pane = this.pane();
    if (!pane) return;
    if (pane === focused()?.pane && this.target) run("pane.focus", { terminal: this.target });
    run("pane.close", { pane });
  }

  send(cx) {
    const text = this.state.value().replace(/\s+$/, "");
    if (!text.trim() || this.sending || !this.target) return;
    const f = focused();
    const app = shared("prompt.targets")?.[f?.pane]?.app ?? "copilot";
    const agent = agents().find(a => a.address === this.target && a.tab === f?.tab && a.app === app);
    if (!this.ownsFocus() || !agent) {
      notify({ title: "Prompt not sent", body: `Cannot verify ${this.target}. Draft kept.`, level: "warning" });
      return;
    }
    this.sending = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const r = await exec("sh", ["-c", 'h="$HOME/.local/bin/hc"; [ -x "$h" ] || h=hc; exec "$h" send "$0" -- "$1"', local(this.target), text],
          { on: machineOf(this.target), timeout: 20_000 });
        if (r.code) throw new Error(r.stderr.trim() || `exit ${r.code}`);
        if (this.state.value().replace(/\s+$/, "") !== text) {
          this.sending = false;
          cx.notify();
          return;
        }
        localStorage.removeItem("draft");
        this.leave();
      } catch (e) {
        notify({ title: "Couldn't send the prompt", body: String(e?.message ?? e), level: "error" });
        this.sending = false;
        cx.notify();
      }
    });
  }

  // Text as the terminal draws it: its font, size, weight (500 unless set) and the theme's
  // terminal_foreground (theme().foreground is the UI's, not the terminal's).
  editor(t) {
    const s = settings();
    return Editor.new(this.state).size_full().font_family(s.font_family).text_size(Number(s.font_size) || 14)
      .font_weight(Number(s.font_weight) || 500).text_color(t.terminal_foreground ?? t.foreground);
  }

  render() {
    const t = theme();
    const hint = (k, what) => h_flex().gap(4).child(div().text_color(t.muted).child(k)).child(div().child(what));
    return v_flex().id("prompt").size_full().bg(t.background)
      .child(div().flex_1().min_h(0).px(6).pt(4).child(this.editor(t)))
      .child(h_flex().h(22).flex_none().px(10).gap(14).items_center().text_size(11).text_color(t.dim)
        .child(div().text_color(t.accent).child(`To: ${this.target ?? "no agent"}`))
        .child(this.sending ? div().text_color(t.accent).child("Sending…") : hint("Ctrl+Enter", "send"))
        .child(hint("Esc", "close, keep draft")));
  }
}
