import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, theme, run, window, keys, focused, panes, agents, exec, nextCommand, settings, shared, setShared, layout, checking } from "herdr";
import { AgentDirs } from "./agent-dirs.js";
import { AgentAlerts } from "./notify.js";
import { SpaceLayouts } from "./space-layouts.js";
import { PullRequest } from "./pr.js";
import { openPrompt } from "./prompt.js";
import { Snail } from "./snail.js";

// What a machine is called on screen; its real name (for hc and addresses) stays.
const machineLabel = (m) => ({ localhost: "WSL" })[m] ?? m;
// In WSL mode this computer is the distro.
const localLabel = () => (settings()?.wsl ? "WSL" : "This computer");

// The custom palette mod, else Herdr's own.
const PALETTE = "mod.open:palette";

export default class WorkspaceStatus extends View {
  init(_props, cx) {
    this.git = null;
    this.key = null;
    // Each folder's last git read, so switching spaces shows it at once (not the last space's).
    this.reads = new Map();
    this.agentDirs = new AgentDirs();
    this.pr = new PullRequest();
    this.snail = new Snail();
    // The PR the chips show (kept while they slide out) and one-shot effects on its parts.
    this.chip = null; this.chipSeq = 0;
    this.fx = {}; this.fxSeq = 0;
    this.syncQueued = false;
    // Lives here because the status bar is always on screen.
    this.alerts = new AgentAlerts();
    // Space layout profiles: asked for by the palette, the sidebar and my-worktree.
    this.layouts = new SpaceLayouts();
    if (checking()) return;
    cx.timer.every(6000, (cx) => { if (window()?.visible !== false) { this.refresh(cx); this.pr.tick(this.where(), this.branch(), cx); } });
    this.layouts.start(cx);
    cx.timer.every(1000, (cx) => { this.alerts.tick(cx); this.layouts.take(cx); });
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "prompt") openPrompt(cx);
        else if (c === "notes") {
          setShared("scratchpad.focus", Date.now());
          run("layout.show", { id: "scratchpad" });
        }
        else this.layouts.command(c, cx);
      }
    });
  }

  syncTabs(cx) {
    if (this.tabsQueued || checking()) return;
    const find = (node, id) => {
      if (node?.id === id) return node;
      for (const c of node?.children ?? []) { const f = find(c, id); if (f) return f; }
      return null;
    };
    const tabsNode = find(layout(), "tabs");
    if (!tabsNode) return;
    const space = spaces().find(s => s.active);
    const wantHidden = (space?.tabs.filter(t => !t.settled).length ?? 0) <= 1;
    if (Boolean(tabsNode.hidden) === wantHidden) return;
    this.tabsQueued = true;
    cx.timer.after(0, () => {
      this.tabsQueued = false;
      const node = find(layout(), "tabs");
      if (!node) return;
      const cur = spaces().find(s => s.active);
      const hide = (cur?.tabs.filter(t => !t.settled).length ?? 0) <= 1;
      if (Boolean(node.hidden) !== hide) run(hide ? "layout.hide" : "layout.show", { id: "tabs" });
    });
  }

  scheduleSync(cx) {
    if (this.syncQueued || checking()) return;
    this.syncQueued = true;
    cx.timer.after(0, (cx) => {
      this.syncQueued = false;
      const at = this.where(cx);
      if ((at ? JSON.stringify(at) : null) !== this.key) this.refresh(cx);
      this.pr.tick(at, this.branch(), cx);
    });
  }

  // The focused terminal's folder in the shown space. A focused mod pane (files, changes)
  // has none: then the terminal last focused in that tab, any terminal in the tab, any in
  // the space, and last the space's own folder. A Copilot agent's own folder wins over its
  // terminal's when it has moved (agent-dirs.js); with a `cx`, that is checked again.
  where(cx = null) {
    const space = spaces().find(s => s.active);
    if (!space) return null;
    const f = focused();
    this.lastTerm ??= {};
    if (f?.space === space.id && f.cwd && f.tab && f.terminal) this.lastTerm[f.tab] = f.terminal;
    let cwd = null, term = null;
    if (f?.space === space.id && f.cwd) { cwd = f.cwd; term = f.terminal; }
    else {
      const tabs = new Set(space.tabs.map(t => t.id));
      const tab = f?.space === space.id ? f.tab : space.tabs.find(t => t.active)?.id;
      const terms = panes().filter(p => tabs.has(p.tab) && p.terminal && p.cwd);
      const p = terms.find(p => p.tab === tab && p.terminal === this.lastTerm[tab]) ?? terms.find(p => p.tab === tab) ?? terms[0];
      cwd = p?.cwd ?? space.folder; term = p?.terminal ?? null;
    }
    if (term && agents().find(a => a.address === term)?.app === "copilot") {
      if (cx) this.agentDirs.tick(term, space.machine ?? null, cx);
      cwd = this.agentDirs.get(term) ?? cwd;
    }
    return cwd ? { cwd, on: space.machine ?? null } : null;
  }

  // Herdr's space branch is the first shown terminal's: none while a mod pane has focus.
  // The bar's own git read of where() knows it then.
  branch() {
    return this.current()?.branch ?? spaces().find(s => s.active)?.branch ?? null;
  }

  // The git read for where() now: the latest if it's for this folder, else the one kept for it
  // (null until it is read, then branch() uses Herdr's).
  current() {
    const at = this.where();
    const key = at ? JSON.stringify(at) : null;
    return key === this.key ? this.git : this.reads.get(key) ?? null;
  }

  refresh(cx) {
    const at = this.where(cx);
    const key = at ? JSON.stringify(at) : null;
    if (this.busy) { this.again = true; return; }
    if (!at) { this.git = null; this.key = null; return; }
    this.busy = true;
    cx.spawn(async (cx) => {
      let git = null;
      try {
        const r = await exec("git", ["--no-optional-locks", "status", "--porcelain", "--branch"], { cwd: at.cwd, on: at.on, timeout: 5000 });
        if (r.code === 0) {
          const [head = "", ...rest] = r.stdout.split("\n");
          // "## main...origin/main [ahead 1]", "## No commits yet on main", "## HEAD (no branch)".
          const branch = /^## (?:No commits yet on |Initial commit on )?(.+?)(?:\.\.\.|$| \[)/.exec(head)?.[1];
          git = {
            branch: branch && !branch.startsWith("HEAD (") ? branch : null,
            changed: rest.filter(Boolean).length,
            ahead: Number(/ahead (\d+)/.exec(head)?.[1] ?? 0),
            behind: Number(/behind (\d+)/.exec(head)?.[1] ?? 0),
          };
        }
      } catch {}
      this.busy = false;
      const same = JSON.stringify(this.git) === JSON.stringify(git) && this.key === key;
      this.git = git; this.key = key;
      if (key) { this.reads.delete(key); this.reads.set(key, git); if (this.reads.size > 40) this.reads.delete(this.reads.keys().next().value); }
      if (this.again) { this.again = false; this.refresh(cx); }
      if (!same) cx.notify();
    });
  }

  // The palette key as actually bound, not a hardcoded one; without a
  // binding the hint stays useful ("commands") instead of lying.
  hint() {
    const mac = window()?.platform === "macos";
    const mod = { cmd: mac ? "⌘" : "Ctrl+", ctrl: mac ? "⌃" : "Ctrl+", shift: mac ? "⇧" : "Shift+", alt: mac ? "⌥" : "Alt+", option: mac ? "⌥" : "Alt+" };
    const b = keys().find((k) => k.section === "global" && k.action === PALETTE)
      ?? keys().find((k) => k.section === "global" && k.action === "app.palette");
    const parts = b && b.keys.endsWith("--") ? [...b.keys.slice(0, -2).split("-"), "-"] : b?.keys.split("-");
    const key = parts && parts.map((p) => mod[p.toLowerCase()] ?? p.toUpperCase()).join("");
    return key ? `${key}  commands` : "commands";
  }

  // Runs `fn` after `ms`, then redraws.
  later(cx, ms, fn) { cx.timer.after(ms, (cx) => { fn(); cx.notify(); }); }

  // A one-shot effect on a part of the chips. Its stage goes 0 (drawn at rest, so the native
  // transition has a start), 1 (moved: the transition runs), 2 (back: a spring settles), then
  // it's dropped. Each effect has its own element ids, so a new one starts fresh.
  effect(cx, name, extra = {}) {
    const e = { n: ++this.fxSeq, stage: 0, ...extra };
    this.fx[name] = e;
    this.later(cx, 34, () => { if (this.fx[name] === e) e.stage = 1; });
    this.later(cx, 190, () => { if (this.fx[name] === e) e.stage = 2; });
    this.later(cx, 1000, () => { if (this.fx[name] === e) delete this.fx[name]; });
  }

  // Compares the PR with what the chips show and starts the motion for what changed: a new
  // PR slides in, a gone one slides out (its chips are kept until then), and a changed part
  // hops, or, for CI, cross-fades and sends out a ring.
  motion(cx) {
    const p = this.pr.data?.url ? this.pr.data : null, c = this.chip;
    if (p && (!c || c.data.url !== p.url)) {
      const chip = { data: p, id: ++this.chipSeq, shown: false };
      this.chip = chip; this.fx = {};
      this.later(cx, 34, () => { chip.shown = true; });
    } else if (p) {
      const old = c.data, ci = (d) => (d.state === "OPEN" ? d.ci?.state ?? null : null);
      c.leaving = false;
      if (old.state !== p.state || old.draft !== p.draft) this.effect(cx, "state");
      if (ci(old) !== ci(p)) this.effect(cx, "ci", { from: ci(old) });
      if ((p.unresolved ?? 0) > (old.unresolved ?? 0)) this.effect(cx, "threads");
      if (p.reviewing && !old.reviewing) this.effect(cx, "copilot");
      c.data = p;
    } else if (c && !c.leaving) {
      c.leaving = true;
      this.later(cx, 320, () => { if (this.chip === c && c.leaving) this.chip = null; });
    }
  }

  // Wraps a part that hops when its effect runs.
  hop(name, el) {
    const e = this.fx[name];
    return div().id(`${name}-hop-${e?.n ?? 0}`).relative().flex_none().top(e?.stage === 1 ? -5 : 0)
      .spring("top", { response: 260, damping: 0.5 }).child(el);
  }

  // Local patch: the branch's PR (pr.js). Draft/ready (merged/closed: only that), the CI dot,
  // Copilot while it reviews, unresolved review threads. A click opens the PR. Animated by
  // `motion` (above).
  prChips(t) {
    const c = this.chip, p = c.data, open = p.state === "OPEN";
    const look = !open ? (p.state === "MERGED" ? ["pr-merged", t.ansi5, "merged"] : ["pr-closed", t.ansi1, "closed"])
      : p.draft ? ["pr-draft", t.dim, "draft"] : ["pr-open", t.ansi2, "ready for review"];
    const ci = open ? p.ci : null;
    const tint = { passed: t.ansi2, running: t.ansi3, failed: t.ansi1 };
    const dot = ci && tint[ci.state];
    // The state is GitHub's rollup and the counts are pr.js's: when they don't agree, no count.
    const ciTip = ci && (ci.state === "failed" ? (ci.failed ? `${ci.failed} of ${ci.total} checks failed` : "Checks failed")
      : ci.state === "running" ? (ci.running ? `${ci.running} of ${ci.total} checks running` : "Checks running") : `All ${ci.total} checks passed or skipped`);
    const icon = (name) => svg(`mods/my-status/icons/${name}.svg`).size(13).flex_none();
    // CI: the new color under a dot of the old one that fades out, and a ring that grows
    // from the dot and fades.
    const fx = this.fx.ci, went = fx && fx.stage > 0, was = fx?.from && tint[fx.from];
    const ring = 26, out = (ring - 8) / 2;
    const ciDot = dot && div().id("pr-ci").relative().size(8).flex_none().tooltip(ciTip)
      .child(div().id(`pr-ci-dot-${ci.state}`).absolute().top(0).left(0).size(8).rounded(4).bg(dot)
        .when(ci.state === "running", (d) => d.loop("opacity", { from: 0.35, to: 1, period: 1100 })))
      .when(Boolean(was), (el) => el.child(div().id(`pr-ci-was-${fx.n}`).absolute().top(0).left(0).size(8).rounded(4).bg(was)
        .opacity(went ? 0 : 1).transition("opacity", { duration: 650, easing: "ease-out" })))
      .when(Boolean(fx), (el) => el.child(div().id(`pr-ci-ring-${fx.n}`).absolute().rounded_full().border(1.5).border_color(dot)
        .w(went ? ring : 8).h(went ? ring : 8).left(went ? -out : 0).top(went ? -out : 0).opacity(went ? 0 : 0.9)
        .transition("width", { duration: 750, easing: "ease-out" }).transition("height", { duration: 750, easing: "ease-out" })
        .transition("left", { duration: 750, easing: "ease-out" }).transition("top", { duration: 750, easing: "ease-out" })
        .transition("opacity", { duration: 750, easing: "ease-in" })));
    // The whole group rises in on arrival and sinks out when the PR goes.
    const up = c.shown && !c.leaving;
    return h_flex().id(`pr-${c.id}`).relative().top(up ? 0 : 9).opacity(up ? 1 : 0)
      .spring("top", { response: 420, damping: 0.62 }).transition("opacity", { duration: c.leaving ? 220 : 320, easing: "ease-out" })
      .gap(8).items_center().cursor_pointer().hover((s) => s.text_color(t.foreground))
      .on_click((_e, cx) => cx.open_url(p.url))
      .child(this.hop("pr-state", h_flex().id("pr-state").gap(4).items_center().text_color(look[1]).tooltip(`PR #${p.number}: ${look[2]}`).child(icon(look[0])).child(div().text_color(t.muted).child(`#${p.number}`))))
      .when(Boolean(ciDot), (el) => el.child(ciDot))
      .when(open && p.reviewing, (el) => el.child(this.hop("pr-copilot", div().id("pr-copilot").flex_none().tooltip("Copilot is reviewing")
        .child(icon("copilot").text_color(t.foreground).loop("opacity", { from: 0.35, to: 1, period: 1100 })))))
      .when(open && p.unresolved > 0, (el) => el.child(this.hop("pr-threads", h_flex().id("pr-threads").gap(4).items_center().text_color(t.foreground)
        .tooltip(`${p.unresolved} unresolved review ${p.unresolved === 1 ? "thread" : "threads"}`)
        .child(icon("comment")).child(String(p.unresolved)))))
      // Its own button: the chips' click still opens GitHub.
      .when(open, (el) => el.child(div().id("pr-tour").flex_none().text_color(t.muted).hover((s) => s.text_color(t.accent))
        .tooltip("Tour this PR: a quick summary in Tourist")
        .on_click((_e, cx) => { cx.stop_propagation(); this.tour(p, cx); })
        .child(icon("tour"))));
  }

  // Opens Tourist beside the focused pane on a quick summary of this PR (replacing a Tourist already in the tab),
  // zoomed when Tourist's "Open in full screen" is on, as its own key does.
  tour(p, cx) {
    const at = this.where(), tab = focused()?.tab;
    if (!at || !tab) return;
    const open = panes().find((x) => x.mod === "tourist" && x.tab === tab);
    if (open) run("pane.close", { pane: open.pane });
    run("pane.split", { direction: "right", mod: "tourist", props: { folder: at.cwd, pr: p.number, depth: "quick" } });
    if (shared("tourist.full") !== true) return;
    cx.spawn(async (cx) => {
      for (let i = 0; i < 30; i++) {
        const made = panes().find((x) => x.mod === "tourist" && x.tab === tab && x.pane !== open?.pane);
        if (made) { if (!made.zoomed) run("pane.zoom", { pane: made.pane }); return; }
        await new Promise((done) => cx.timer.after(16, done));
      }
    });
  }

  render(cx) {
    const t = theme();
    const space = spaces().find(s => s.active);
    const at = this.where();
    const branch = this.branch();
    const prChanged = this.pr.syncKey(at, branch);
    if (!checking() && ((at ? JSON.stringify(at) : null) !== this.key || prChanged || this.pr.at === 0)) {
      this.scheduleSync(cx);
    }
    if (!checking()) { this.syncTabs(cx); this.motion(cx); }
    const g = this.current();
    const label = (icon, text) => h_flex().gap(6).items_center().child(svg(`mods/workspace-chrome/${icon}.svg`).size(13)).child(text);
    return h_flex().relative().size_full().px(14).gap(16).items_center().bg(t.background).border_t(1).border_color(t.border).text_size(11.8).text_color(t.muted)
      // Measured so the snail's speech can be drawn over the whole bar (see the last child).
      .child(h_flex().id("status-left").flex_none().gap(16).items_center()
        .on_size_change((size, cx) => this.snail.place(14 + 16 + size.width / (settings()?.zoom ?? 1), cx))
        .child(label(space?.machine ? "server" : "monitor", space?.machine ? machineLabel(space.machine) : localLabel()))
        .when(Boolean(branch), el => el.child(h_flex().gap(10).items_center()
          .child(label("branch", branch))
          .when(Boolean(g?.ahead || g?.behind), el => el.child(div().child([g.ahead ? `↑${g.ahead}` : "", g.behind ? `↓${g.behind}` : ""].filter(Boolean).join(" "))))
          .when(Boolean(this.chip), el => el.child(this.prChips(t))))))
      .child(this.snail.view(t, cx, agents()))
      .child(div().id("palette").text_color(t.dim).cursor_pointer().hover(s => s.text_color(t.muted))
        .on_click(() => (keys().some((k) => k.action === PALETTE) ? run("mod.open", { name: "palette" }) : run("app.palette")))
        .child(this.hint()))
      .child(this.snail.speechLayer(t));
  }
}
