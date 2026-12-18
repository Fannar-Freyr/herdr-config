// The screens shown while the agent plans, and when a tour stops on an error.
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { button } from "../ui.js";
import { SCOPES } from "../constants.js";
import { spinner } from "../kit/controls.js";
import { legend } from "../kit/legend.js";
import { SIZE } from "../kit/theme.js";
import { ago } from "../since.js";

export function planningView(v, t) {
  const scope = SCOPES.find(s => s.id === v.scope)?.label ?? "";
  if (v.jiraAsk) return v_flex().flex_1().items_center().justify_center().gap(10).p(24)
    .child(div().font_semibold().text_color(t.ansi3).child(`Could not read ${v.jiraAsk.key} from Jira`))
    .child(div().text_size(12).text_color(t.muted).child("Without the ticket, Tourist cannot assess how well the changes meet its requirements."))
    .child(h_flex().gap(8)
      .child(button(t, "jira-retry", "Retry Jira", "r", true, (_e, cx) => { v.answerJira(true); cx.notify(); }))
      .child(button(t, "jira-skip", "Continue without Jira", "n", true, (_e, cx) => { v.answerJira(false); cx.notify(); })))
    .child(legend(t, [["esc", "cancel"], ["q", "close"]]));
  // LOCAL: a saved tour of the same commit and depth: open it or plan a new one.
  if (v.savedAsk) return v_flex().flex_1().items_center().justify_center().gap(8).p(24)
    .child(div().font_medium().child("Open the saved tour?"))
    .child(div().text_size(11.5).text_color(t.dim).child(`${scope} · ${v.depth}, saved ${ago(v.savedAsk.at)}.`))
    .child(div().pt(6).child(legend(t, [["y", "yes, open saved tour"], ["n", "no, generate a new one"], ["esc", "back"], ["q", "close"]])));
  return v_flex().flex_1().items_center().justify_center().gap(8).p(24)
    .child(spinner(t).text_size(22))
    .child(div().font_medium().child(`${v.planNote || "Preparing tour"}…`))
    .child(div().text_size(11.5).text_color(t.dim).child(`${scope} · ${v.depth}`))
    .child(div().pt(6).child(legend(t, [["esc", "cancel"], ["q", "close"]])));
}

export function errorView(v, t) {
  return v_flex().flex_1().p(SIZE.framePad).gap(10)
    .child(div().font_semibold().text_color(t.ansi1).child("Tour stopped"))
    .child(div().text_size(12).text_color(t.muted).child(v.error ?? ""))
    .child(legend(t, [["enter/esc", "start over"], ["q", "close"]]));
}
