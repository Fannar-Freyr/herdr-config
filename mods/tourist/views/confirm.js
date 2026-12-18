// The dialogs over a screen. Before a review is posted, a PR merged or a ticket's comments sent, a card a
// little above the middle of the pane says what will happen: y goes ahead, n or esc cancels.
// After a merge, a card says it's done and offers what's next. The pane behind is dimmed and
// takes no clicks while one is open.
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { button } from "../ui.js";
import { SIZE } from "../kit/theme.js";
import { eventsFor } from "../review.js";

/** `{ title, text, go, cancel }` for the action waiting on a yes, or null when none is. */
export function pendingConfirm(v) {
  const pr = v.pr;
  if (!pr) return null;
  if (v.phase === "review" && v.review?.confirm && v.review.phase === "editing") {
    const event = eventsFor(pr)[v.review.cursor] ?? eventsFor(pr)[0], n = v.comments.length;
    const head = v.review.changedHead;
    if (head) return {
      title: "This PR changed since your tour",
      text: `You reviewed ${pr.headOid.slice(0, 7)}. The PR is now at ${head.slice(0, 7)}. Post "${event.label}" on the older commit anyway?`,
      compare: `${pr.url.replace(/\/pull\/\d+\/?$/, "")}/compare/${pr.headOid}...${head}`,
      go: cx => v.postReview(cx), cancel: () => { v.review.confirm = false; v.review.changedHead = null; },
    };
    return {
      title: `Post "${event.label}"?`,
      text: `Posts to PR #${pr.number} as ${pr.me || "the gh account"}${n ? `, with ${n} comment${n === 1 ? "" : "s"}` : ""}. Everyone on the PR will see it.`,
      go: cx => v.postReview(cx), cancel: () => { v.review.confirm = false; },
    };
  }
  const ticket = v.ticketTour();
  if (v.phase === "tour" && v.handBack?.confirm && ticket) {
    const n = v.comments.length, error = v.handBack.error;
    return {
      title: error ? "Send the comments again?" : `Send ${n} comment${n === 1 ? "" : "s"} to ticket #${ticket.number}?`,
      text: error ? `They were not sent: ${error}`
        : `Saves them on ticket #${ticket.number} as changes to make and sends them to its agent if it is running. This review stays open and refreshes when the agent submits again. Nothing is posted on GitHub.`,
      go: cx => v.requestChanges(cx), cancel: () => { v.handBack = null; },
    };
  }
  const m = v.merge, method = m?.methods?.[m.cursor];
  if (v.phase === "merge" && m?.confirm && m.phase === "picking" && method) return {
    title: `${method.label}?`,
    text: `Merges PR #${pr.number} into ${pr.base}, only if its head is still ${pr.headOid.slice(0, 7)}.`,
    go: cx => v.doMerge(cx), cancel: () => { m.confirm = false; },
  };
  return null;
}

/** The dialog over the whole pane, or null. */
export function confirmDialog(v, t) {
  const m = v.merge;
  if (v.phase === "merge" && m?.phase === "merged") {
    const method = m.methods?.[m.cursor], ticket = v.ticketTour(), a = m.approve;
    // On a ticket's tour the merge also approves the ticket.
    const approval = !ticket || !a ? ""
      : a.phase === "approving" ? ` Approving ticket #${ticket.number}…`
      : a.phase === "approved" ? ` Ticket #${ticket.number} is approved and done.${a.error ? ` ${a.error}` : ""}`
      : ` Ticket #${ticket.number} was not approved: ${a.error}`;
    return card(t, `Merged into ${v.pr.base}`, `PR #${v.pr.number}, ${method ? method.label.toLowerCase() : "merged"}.${approval}`, [
      button(t, "merged-back", "Back to tour", "b", true, (_e, cx) => { v.closeMerge(); cx.notify(); }),
      button(t, "merged-new", "Close", "q", true, () => v.closePane()),
      button(t, "merged-open", "Open PR", v.keyOf("open", "o"), true, (_e, cx) => { v.openPR(); cx.notify(); }),
      ...(ticket ? [button(t, "merged-close", "Close tab", "c", a?.phase !== "approving", (_e, cx) => { v.closeTab(cx); cx.notify(); })] : []),
    ]);
  }
  const c = pendingConfirm(v);
  if (!c) return null;
  return card(t, c.title, c.text, [
    ...(c.compare ? [button(t, "compare", "Review changes", "", true, (_e, cx) => cx.open_url(c.compare))] : []),
    button(t, "confirm-no", c.compare ? "Cancel" : "No", "n", true, (_e, cx) => { c.cancel(); cx.notify(); }),
    button(t, "confirm-yes", c.compare ? "Post anyway" : "Yes", "y", true, (_e, cx) => { c.go(cx); cx.notify(); }),
  ]);
}

/** A card a little above the middle of the pane: a title, a line of text and buttons on the right. */
function card(t, title, text, buttons) {
  // Clicks stop at the backdrop, so the screen behind can't be used while the dialog is open.
  // The dialog's buttons sit in front of it and get their clicks first.
  const dim = /^#[0-9a-f]{6}/i.test(t.background) ? `${t.background.slice(0, 7)}b3` : t.background;
  // pb pushes the card above the middle of the pane.
  return div().id("confirm-backdrop").absolute().inset_0().flex().items_center().justify_center().p(16).pb(160)
    .bg(dim).on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_scroll_wheel((_e, cx) => cx.stop_propagation())
    .child(v_flex().id("confirm").w(440).max_w_full().p(SIZE.framePad).gap(10).rounded(SIZE.frameRadius)
      .border_1().border_color(t.accent).bg(t.popover) // the theme's color for floating surfaces
      .child(div().text_size(SIZE.title).font_semibold().child(title))
      .child(div().text_size(12.5).text_color(t.muted).child(text))
      .child(h_flex().pt(6).gap(8).justify_end().children(buttons)));
}
