// The setup steps: what to tour, which pull request (PR tours only), then how deep.
// LOCAL: styled setup wizard with workspace bar, interactive horizontal stepper, selection summary card, and choice cards.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { settings } from "herdr";
import { SCOPES, PASSES, depthsFor } from "../constants.js";
import { ago } from "../since.js";
import { spinner, textInput } from "../kit/controls.js";
import { inkOn } from "../kit/pane.js";
import { legend } from "../kit/legend.js";
import { SIZE } from "../kit/theme.js";

const MAX_W = 740;
const ICON = (name) => `mods/workspace-chrome/${name}.svg`;
const STEP_LABELS = { scope: "Scope", pr: "Pull request", pass: "Review", depth: "Depth" };

function tint(color, alpha) {
  const hex = String(color ?? "");
  return /^#[0-9a-f]{6}$/i.test(hex) ? `${hex}${Math.round(alpha * 255).toString(16).padStart(2, "0")}` : color;
}

function splitPath(root) {
  const clean = String(root ?? "").replace(/[\\/]+$/, "");
  const short = clean.replace(/^\/(?:home|Users)\/[^/]+/, "~");
  const parts = short.split("/");
  const name = parts.pop() || short;
  return { name, parent: parts.join("/") };
}

function choiceCard(t, id, key, label, hint, on, click, { disabled = false } = {}) {
  return h_flex().id(id).w_full().flex_none().px(14).py(11).gap(12).items_center().rounded(10).border_1()
    .when(on, el => el.bg(t.selected).border_color(t.accent))
    .when(!on, el => el.bg(t.raised).border_color(t.border))
    .when(!disabled, el => el.cursor_pointer().hover(s => s.bg(on ? t.selected : t.hover).border_color(on ? t.accent : t.input)).on_click(click))
    .when(disabled, el => el.opacity(0.55))
    .child(h_flex().flex_none().size(24).items_center().justify_center().rounded(6).text_size(11.5).font_semibold()
      .when(on, el => el.bg(t.accent).text_color(inkOn(t.accent)))
      .when(!on, el => el.bg(t.background).border_1().border_color(t.border).text_color(t.muted))
      .child(key))
    .child(v_flex().flex_1().min_w(0).gap(3)
      .child(typeof label === "string" ? div().text_size(13.5).font_semibold().text_color(t.foreground).child(label) : label)
      .when(Boolean(hint), el => el.child(typeof hint === "string"
        ? div().text_size(12).text_color(t.muted).child(hint)
        : div().text_size(12).text_color(t.muted).child(hint))))
    .when(!disabled, el => el.child(svg(ICON("chevron-right")).size(13).flex_none().text_color(on ? t.accent : t.dim)));
}

function emptyCard(t, child, { error = false } = {}) {
  return h_flex().w_full().px(14).py(14).gap(10).items_center().rounded(10).border_1()
    .border_color(error ? tint(t.ansi1, 0.45) : t.border).bg(t.raised)
    .text_size(12.5).text_color(error ? t.ansi1 : t.muted)
    .child(child);
}

function stepper(v, steps, t) {
  const cur = steps.indexOf(v.step);
  const children = [];
  steps.forEach((st, idx) => {
    const done = idx < cur, active = idx === cur;
    const node = h_flex().id(`step-nav-${st}`).flex_none().gap(7).items_center().px(6).py(4).rounded(7)
      .when(done, el => el.cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => { v.leaveBox(); v.goStep(st); cx.notify(); }))
      .child(h_flex().size(20).flex_none().rounded_full().items_center().justify_center()
        .when(done, el => el.bg(tint(t.accent, 0.18)).child(svg(ICON("check")).size(11).text_color(t.accent)))
        .when(active, el => el.bg(t.accent).child(div().text_size(11).font_bold().text_color(inkOn(t.accent)).child(String(idx + 1))))
        .when(!done && !active, el => el.bg(t.raised).border_1().border_color(t.border)
          .child(div().text_size(11).font_medium().text_color(t.dim).child(String(idx + 1)))))
      .child(div().text_size(12)
        .when(active, el => el.font_semibold().text_color(t.foreground))
        .when(done, el => el.font_medium().text_color(t.muted))
        .when(!done && !active, el => el.text_color(t.dim))
        .child(STEP_LABELS[st] ?? st));
    children.push(node);
    if (idx < steps.length - 1) {
      children.push(div().flex_1().h(1).min_w(16).bg(done ? tint(t.accent, 0.45) : t.border));
    }
  });
  return h_flex().w_full().mt(20).mb(18).items_center().gap(4).children(children);
}

function contextCard(v, t, mono) {
  const s = SCOPES.find(x => x.id === v.scope);
  const pr = v.prs?.find(p => p.number === v.prNumber);
  const g = v.git;
  const showPass = v.step === "depth" && v.steps().includes("pass");
  const isPR = v.scope === "pr";
  const pill = (text, color, bg) => h_flex().flex_none().h(20).px(7).gap(4).items_center().rounded(5).bg(bg)
    .text_size(11).font_semibold().text_color(color).child(text);
  const card = v_flex().w_full().mb(14).px(14).py(11).gap(6).rounded(10)
    .bg(t.raised).border_1().border_color(t.border);
  const top = h_flex().gap(6).items_center().flex_wrap()
    .child(h_flex().flex_none().h(20).px(7).gap(5).items_center().rounded(5).bg(tint(t.accent, 0.14))
      .text_size(11).font_semibold().text_color(t.accent)
      .child(svg(ICON(isPR ? "git-compare" : "git-branch")).size(11).flex_none().text_color(t.accent))
      .child(s?.label ?? ""))
    .when(showPass, el => el.child(pill(v.pass === "since" ? "Since last review" : "Whole PR", t.muted, t.background)))
    .when(Boolean(pr?.isDraft), el => el.child(pill("Draft", t.ansi3, tint(t.ansi3, 0.14))));
  card.child(top);
  if (pr) {
    card.child(h_flex().gap(7).items_center().min_w(0)
      .child(div().flex_none().font_family(mono).text_size(12.5).font_semibold().text_color(t.accent).child(`#${pr.number}`))
      .child(div().flex_1().min_w(0).truncate().text_size(13).font_medium().text_color(t.foreground).child(pr.title)));
    card.child(h_flex().flex_wrap().gap_x(6).items_center().text_size(11.5).text_color(t.dim)
      .when(Boolean(pr.author?.login), el => el.child(pr.author.login).child("·"))
      .child(div().font_family(mono).child(`${pr.headRefName} → ${pr.baseRefName}`))
      .child("·")
      .child(`${pr.changedFiles} ${pr.changedFiles === 1 ? "file" : "files"}`)
      .child(div().font_family(mono).text_color(t.ansi2).child(`+${pr.additions}`))
      .child(div().font_family(mono).text_color(t.ansi1).child(`−${pr.deletions}`)));
  } else if (v.scope === "branch") {
    card.child(h_flex().gap(6).items_center().text_size(12.5)
      .child(div().font_family(mono).text_color(t.foreground).child(`${g.branch} → ${g.base || "base"}`))
      .child(div().text_color(t.dim).child(`· ${g.changed.length} changed ${g.changed.length === 1 ? "file" : "files"}`)));
  } else if (v.scope === "feature") {
    card.child(div().text_size(12.5).text_color(t.foreground).child(`"${v.featureInput.value().trim()}"`));
  }
  return card;
}

/** `v` is the Tourist view: its state is read here and its methods run on clicks. */
export function setupView(v, t) {
  const g = v.git;
  const mono = String(settings().font_family ?? "JetBrains Mono");
  const noChanges = g.changed.length === 0;
  const canSwitchAgent = v.agents.length > 1;
  const agentKey = v.keyOf("agent", "a");
  const path = g.root ? splitPath(g.root) : null;

  const head = v_flex().w_full().gap(10)
    .child(h_flex().items_center().gap(8)
      .child(div().flex_1().text_size(19).font_semibold().text_color(t.foreground).child("Tourist"))
      .when(Boolean(v.agent), el => el.child(h_flex().id("agent").flex_none().h(26).px(9).gap(6).items_center().rounded(8)
        .border_1().border_color(t.border).bg(t.raised).text_size(11.5)
        .when(canSwitchAgent, e => e.cursor_pointer().hover(s => s.border_color(t.accent))
          .on_click((_e, cx) => { v.switchAgent(); cx.notify(); }).tooltip("Switch agent"))
        .child(div().size(6).flex_none().rounded_full().bg(t.ansi2))
        .child(div().font_medium().text_color(t.foreground).child(v.agentName()))
        .when(canSwitchAgent && Boolean(agentKey), e => e.child(div().px(4).py(1).rounded(4).bg(t.background)
          .text_size(10).font_semibold().text_color(t.accent).child(agentKey)))))
      .child(v.shortcuts.button(t)))
    .when(Boolean(path), el => el.child(h_flex().w_full().px(11).py(7).gap(8).items_center().rounded(9)
      .bg(t.raised).border_1().border_color(t.border).tooltip(g.root)
      .child(svg(ICON("folder")).size(13).flex_none().text_color(t.dim))
      .child(h_flex().flex_1().min_w(0).gap(6).items_center()
        .child(div().flex_none().text_size(12.5).font_semibold().text_color(t.foreground).child(path.name))
        .when(Boolean(path.parent), e => e.child(div().min_w(0).truncate().text_size(11.5).font_family(mono).text_color(t.dim).child(path.parent))))
      .when(Boolean(g.branch), e => e.child(h_flex().flex_none().h(22).px(8).gap(5).items_center().rounded(6)
        .bg(t.background).border_1().border_color(t.border)
        .child(svg(ICON("git-branch")).size(11).flex_none().text_color(t.accent))
        .child(div().max_w(220).truncate().text_size(11.5).font_family(mono).text_color(t.muted).child(g.branch))))));

  // Nothing can be picked until the repo and the agents are found (a second or two).
  if (!g.root) return v_flex().id("setup").flex_1().min_h(0).p(SIZE.framePad).items_center()
    .child(v_flex().w_full().max_w(MAX_W).gap(16).child(head)
      .child(emptyCard(t, h_flex().gap(10).items_center().child(spinner(t).text_size(16)).child("Finding the repo and agents…"))));
  // LOCAL: opened on a PR with a depth (the status bar's Tour button): no list while it's found.
  if (v.autoOpening) return v_flex().id("setup").flex_1().min_h(0).p(SIZE.framePad).items_center()
    .child(v_flex().w_full().max_w(MAX_W).gap(16).child(head)
      .child(emptyCard(t, h_flex().gap(10).items_center().child(spinner(t).text_size(16)).child(`Opening a quick summary of PR #${v.autoOpening}…`))));

  // A click works like moving there and pressing enter.
  const click = (i) => (_e, cx) => { v.leaveBox(); v.cursor = i; v.pick(cx); cx.notify(); };
  // On the first step, the count follows the highlighted scope.
  const steps = v.steps(v.step === "scope" ? SCOPES[v.cursor]?.id : v.scope);
  /** @type {import("../kit/legend.js").Hint[]} */
  let help;
  let rows, heading, meta = null, summary = null;

  if (v.step === "scope") {
    heading = "What would you like to tour?";
    rows = SCOPES.map((s, i) => {
      const disabled = s.id === "branch" && noChanges;
      const hint = s.id === "branch"
        ? (g.base ? (noChanges ? `No changes vs ${g.base}` : `${g.changed.length} changed ${g.changed.length === 1 ? "file" : "files"} vs ${g.base}`) : "No base branch found")
        : s.id === "commit" ? (g.head || s.hint) : s.hint;
      return choiceCard(t, `scope-${s.id}`, s.key, s.label, hint, v.cursor === i, click(i), { disabled });
    });
    const onFeature = SCOPES[v.cursor]?.id === "feature";
    if (onFeature) rows.splice(v.cursor + 1, 0, div().pl(48).pr(14).pt(2).pb(4).child(textInput(t, v.featureInput, v.typing === "feature")));
    help = v.typing === "feature" ? [["enter", "next"], ["tab/esc", "back to the list"]]
      : onFeature ? [["j/k", "move"], ["tab", "type the feature"], ["enter", "next"]] : [["j/k", "move"], ["enter", "next"]];
  } else if (v.step === "pr") {
    heading = "Choose a pull request";
    const prs = v.prs ?? [];
    if (v.prs && prs.length > 0) meta = `${prs.length} open`;
    rows = prs.map((p, i) => {
      const label = h_flex().gap(7).items_center().min_w(0)
        .child(div().flex_none().font_family(mono).text_size(12.5).font_semibold().text_color(t.accent).child(`#${p.number}`))
        .child(div().flex_1().min_w(0).truncate().text_size(13.5).font_semibold().text_color(t.foreground).child(p.title))
        .when(p.isDraft, el => el.child(div().flex_none().px(6).py(1).rounded(5).bg(tint(t.ansi3, 0.14))
          .text_size(10.5).font_semibold().text_color(t.ansi3).child("Draft")));
      const hint = h_flex().flex_wrap().gap_x(6).items_center().text_size(11.5).text_color(t.dim)
        .when(Boolean(p.author?.login), el => el.child(p.author.login).child("·"))
        .child(div().font_family(mono).child(`${p.headRefName} → ${p.baseRefName}`))
        .child("·")
        .child(`${p.changedFiles} ${p.changedFiles === 1 ? "file" : "files"}`)
        .child(div().font_family(mono).text_color(t.ansi2).child(`+${p.additions}`))
        .child(div().font_family(mono).text_color(t.ansi1).child(`−${p.deletions}`));
      return choiceCard(t, `pr-${p.number}`, i < 9 ? String(i + 1) : "·", label, hint, v.cursor === i, click(i));
    });
    if (v.prsError) rows = [emptyCard(t, v.prsError, { error: true })];
    else if (!v.prs) rows = [emptyCard(t, h_flex().gap(10).items_center().child(spinner(t)).child("Loading open pull requests…"))];
    else if (prs.length === 0) rows = [emptyCard(t, "No open pull requests in this repo.")];
    if (v.sinceLoading) rows.push(emptyCard(t, h_flex().gap(10).items_center().child(spinner(t)).child(`Checking your last review of #${v.prNumber}…`)));
    help = [["j/k", "move"], ["1-9", "pick"], ["enter", "next"], ["esc", "back"]];
  } else if (v.step === "pass") {
    heading = "What to review";
    summary = contextCard(v, t, mono);
    const at = v.since?.at ? `, ${ago(v.since.at)}` : "";
    rows = PASSES.map((p, i) => choiceCard(t, `pass-${p.id}`, p.key, p.label,
      p.id === "since" ? `You reviewed it at ${v.since?.oid.slice(0, 7)}${at}. Only the PR's files that changed since.` : p.hint,
      v.cursor === i, click(i)));
    help = [["j/k", "move"], ["s/w", "pick"], ["enter", "next"], ["esc", "back"]];
  } else {
    heading = "How deep should the tour go?";
    summary = contextCard(v, t, mono);
    rows = depthsFor(v.scope).map((d, i) => choiceCard(t, `depth-${d.id}`, d.key, d.label, d.text.split(". ")[0], v.cursor === i, click(i)));
    help = [["j/k", "move"], ["enter", "start the tour"], ["esc", "back"]];
  }
  if (!v.typing) help.push([",", "settings"], ["q", "close"]);

  const headingRow = h_flex().w_full().mb(10).items_center().justify_between()
    .child(div().text_size(15).font_semibold().text_color(t.foreground).child(heading))
    .when(Boolean(meta), el => el.child(div().px(8).py(2).rounded(6).bg(t.raised).border_1().border_color(t.border)
      .text_size(11).font_medium().text_color(t.muted).child(meta)));

  // LOCAL: the steps sit in a centred column, so options don't stretch across a wide pane.
  return v_flex().id("setup").flex_1().min_h(0).overflow_y_scrollbar().p(SIZE.framePad).items_center()
    .child(v_flex().w_full().max_w(MAX_W)
      .child(head)
      .child(stepper(v, steps, t))
      .when(Boolean(summary), el => el.child(summary))
      .child(headingRow)
      .child(v_flex().w_full().gap(7).children(rows))
      .when(v.shortcuts.showHints, (el) => el.child(div().mt(18).pt(12).border_t_1().border_color(t.border).child(legend(t, help)))));
}
