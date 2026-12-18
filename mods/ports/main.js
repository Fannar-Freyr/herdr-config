// Dev servers for the shown space's repository: one row per space working in a worktree of it
// (the shown one first). ▶ starts the worktree's package.json script (start, else dev) in a
// hidden core terminal labelled `devserver=<worktree>`; ■ ends it; the port opens in the browser;
// ⧉ peeks at its output. The URL is read from the server's own output once.
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { spaces, panes, focused, terminals, exec, theme, run, checking, props, openOverlay, closeOverlay, shared, window } from "herdr";
import * as dev from "./dev.js";

const ICON = (name) => `mods/ports/${name}.svg`;
const alpha = (c, a) => (/^#[0-9a-f]{6}$/i.test(c ?? "") ? c + Math.round(a * 255).toString(16).padStart(2, "0") : c);
// Per folder: worktree top, git common dir and checked-out branch.
const REPO = `for d; do
  g=$(git -C "$d" rev-parse --path-format=absolute --show-toplevel --git-common-dir 2>/dev/null | tr '\\n' '\\t')
  top=$(printf '%s' "$g" | cut -f1); [ -n "$top" ] || { top=$d; g="$d\\t\\t"; }
  printf "%b%s\\n" "$g" "$(git -C "$top" branch --show-current 2>/dev/null)"
done`;

const base = (p) => (p ?? "").replace(/\/+$/, "").split("/").pop();
export default class DevServers extends View {
  init(p, cx) {
    this.repos = new Map();
    if (checking() || p?.bar) return;
    cx.timer.every(10000, cx => {
      if (window()?.visible === false) return;
      const tab = focused()?.tab;
      if (panes().some(p => p.mod === "ports" && p.tab === tab)) cx.notify();
    });
  }

  shown() { return spaces().find((s) => s.active) ?? null; }

  learn(on, folders, cx) {
    const repos = this.repos;
    const key = (f) => `${on ?? ""}|${f}`;
    const todo = folders.filter(f => !(repos.get(key(f))?.until > Date.now()));
    for (const f of todo.filter(f => f.startsWith("/mnt/"))) repos.set(key(f), { top: f, skipped: true, until: Infinity });
    const ask = todo.filter((f) => !f.startsWith("/mnt/"));
    if (!ask.length || checking()) return;
    for (const f of ask) repos.set(key(f), { ...repos.get(key(f)), until: Date.now() + 60000 });
    cx.spawn(async (cx) => {
      await cx.sleep(0);
      try {
        const r = await exec("sh", ["-c", REPO, "sh", ...ask], { on, timeout: 15000 });
        if (repos !== this.repos) return;
        const lines = r.stdout.split("\n").map(line => line.split("\t"));
        if (r.code !== 0 || ask.some((_, i) => lines[i]?.length !== 3)) throw new Error("Incomplete repository lookup");
        ask.forEach((f, i) => {
          const [top, common, branch] = lines[i], entry = repos.get(key(f));
          if (entry.top && entry.branch !== branch) dev.invalidate(top, on);
          Object.assign(entry, { top, common, branch, failed: false });
        });
      } catch {
        for (const f of ask) Object.assign(repos.get(key(f)), { failed: true, until: Date.now() + 10000 });
      }
      if (repos === this.repos) cx.notify();
    });
  }

  // [{top, space}] for the shown space's repository, shown space first, one row per worktree.
  rows(cx) {
    const shown = this.shown();
    if (!shown) return { repo: null, list: [] };
    const generation = shared("dev.refresh");
    if (generation !== this.generation) { this.generation = generation; this.repos = new Map(); }
    const on = shown.machine ?? null, ps = panes();
    const near = [shown, ...spaces().filter((s) => s.id !== shown.id && (s.machine ?? null) === on)]
      .map((s) => ({ s, folder: dev.place(s, ps) })).filter((n) => n.folder);
    if (!near.length || near[0].s.id !== shown.id) return { repo: null, list: [] };
    this.learn(on, [...new Set(near.map((n) => n.folder))], cx);
    const fact = (n) => this.repos.get(`${on ?? ""}|${n.folder}`);
    const own = fact(near[0]);
    if (!own?.top) return { repo: null, list: own?.failed ? [] : null, own };
    // Worktrees without a start/dev script stay out unless a server of ours still runs there.
    const keep = f => {
      f.script = dev.script(f.top, on, cx);
      return f.script || dev.server(f.top, on);
    };
    if (!own.common) return { repo: null, list: keep(own) ? [{ top: own.top, space: shown, script: own.script }] : [], own };
    const seen = new Map();
    for (const n of near) { const f = fact(n); if (f?.common === own.common && !seen.has(f.top) && keep(f)) seen.set(f.top, { top: f.top, space: n.s, script: f.script }); }
    // The primary checkout (normally on main) goes last, as its own row or as the space already in it.
    if (own.common.endsWith("/.git")) {
      const top = own.common.slice(0, -5);
      this.learn(on, [top], cx);
      const f = fact({ folder: top });
      const had = seen.get(top);
      seen.delete(top);
      if (f?.top && (had || keep(f))) seen.set(top, { top, space: had?.space ?? null, script: f.script, main: f.branch || "main" });
    }
    return { repo: base(own.common.replace(/\/\.git$/, "")), list: [...seen.values()], own };
  }

  // The server's output in an 800×350 window: this mod as its title bar (props.bar), then the terminal.
  output(addr, name) {
    openOverlay({ kind: "window", key: `dev-output-${addr}`, width: 800, height: 350, layout: { type: "column", children: [
      { type: "block", size: { px: 30 }, content: { mod: "ports", props: { bar: addr, title: name } } },
      { type: "block", content: { terminal: addr } }] } });
  }

  bar(t) {
    const { bar: addr, title, overlay } = props();
    const url = terminals().find((x) => x.address === addr)?.labels?.[`${dev.LABEL}.url`];
    return h_flex().id("dev-bar").size_full().pl(10).pr(4).gap(8).items_center().bg(t.chrome).border_b(1).border_color(t.border).text_size(12)
      .child(svg(ICON("output")).size(13).flex_none().text_color(t.dim))
      .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).font_medium().child(title))
      .when(Boolean(url), (e) => e.child(div().flex_none().text_color(t.ansi2).text_size(11).child(url)))
      .child(div().id("dev-bar-close").flex_none().size(22).flex().items_center().justify_center().rounded(6).cursor_pointer()
        .text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("Close")
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click(() => closeOverlay(overlay)).child("✕"));
  }

  button(t, id, icon, color, tip, act, size = 12, lit = false) {
    return div().id(id).flex_none().size(22).flex().items_center().justify_center().rounded(6).cursor_pointer()
      .text_color(lit ? color : t.dim).hover((s) => s.bg(alpha(color, 0.16)).text_color(color)).tooltip(tip)
      .on_click((_e, cx) => { cx.stop_propagation(); act(cx); })
      .child(svg(ICON(icon)).size(size).flex_none());
  }

  // Running: a green dot with a ring that breathes out. Starting: a spinner. Asking: a pulsing
  // yellow dot. Exited with an error: red. Stopped: a hollow ring.
  // Each layer is a 15 px SVG filling the same box, so they stay concentric at any zoom
  // (flex-centering a smaller div lands on half pixels).
  status(t, state) {
    const box = div().relative().size(15).flex_none();
    const layer = (name, color) => svg(ICON(name)).absolute().inset_0().size(15).text_color(color);
    if (state === "starting") return box.child(layer("spinner", t.accent).spin(900));
    if (state === "running") return box
      .child(layer("halo", t.ansi2).loop("opacity", { from: 0, to: 1, period: 2200 }))
      .child(layer("dot", t.ansi2));
    if (state === "asking") return box.child(layer("dot", t.ansi3).loop("opacity", { from: 0.3, to: 1, period: 900 }));
    if (state === "exited") return box.child(layer("dot", t.ansi1));
    return box.child(layer("ring", t.dim));
  }

  row(t, r, on, shownId, i, cx) {
    const { srv, url, question, yn, err, note, behind, state, port } = dev.look(r.top, on, cx);
    const live = srv?.state === "live";
    const here = r.space?.id === shownId;
    const name = r.main ?? r.space.name;
    const hint = (text, color) => div().flex_none().text_size(10.5).text_color(color).truncate().max_w(120).child(text);
    return h_flex().id(`dev-${i}`).h(30).pl(7).pr(3).gap(8).items_center().rounded(7)
      .when(here, (e) => e.bg(alpha(t.foreground, 0.04)))
      .hover((s) => s.bg(t.hover))
      .child(this.status(t, state))
      .child(div().id(`dev-name-${i}`).flex_1().min_w(0).truncate()
        .text_color(here ? t.foreground : t.muted).when(here, (e) => e.font_medium())
        .tooltip([r.space?.name ?? "Primary checkout", r.top, srv ? `${srv.address} · ${state}` : null].filter(Boolean).join("\n"))
        .when(Boolean(r.space) && !here, (e) => e.cursor_pointer().hover((s) => s.text_color(t.foreground)).on_click(() => run("space.select", { id: r.space.id })))
        .child(name))
      .when(state === "starting", (e) => e.child(hint(note, t.dim).loop("opacity", { from: 0.45, to: 1, period: 1400 })))
      .when(behind === "unknown", e => e.child(h_flex().flex_none().gap(3).items_center()
        .child(hint("Can't check · run?", t.ansi3))
        .child(this.chip(t, `dev-run-${i}`, "y", t.ansi2, "Start without checking upstream", cx => dev.skipPull(r.top, on, cx)))
        .child(this.chip(t, `dev-cancel-${i}`, "n", t.ansi1, "Cancel start", cx => dev.cancelStart(r.top, on, cx)))))
      .when(behind > 0, (e) => e.child(h_flex().id(`dev-pull-${i}`).flex_none().gap(3).items_center()
        .child(hint(`${behind} behind · pull?`, t.ansi3))
        .child(this.chip(t, `dev-pull-y-${i}`, "y", t.ansi2, `Pull ${behind} commit${behind === 1 ? "" : "s"}, then start`, (cx) => dev.pull(r.top, on, cx)))
        .child(this.chip(t, `dev-pull-n-${i}`, "n", t.ansi1, "Start without pulling", cx => dev.skipPull(r.top, on, cx)))))
      .when(Boolean(question), (e) => e.child(h_flex().id(`dev-ask-${i}`).flex_none().gap(3).items_center().tooltip(question)
        .child(hint(yn ? "asks" : "needs answer", t.ansi3))
        .when(yn, (e) => e
          .child(this.answerChip(t, `dev-yes-${i}`, "y", t.ansi2, question, srv.address))
          .child(this.answerChip(t, `dev-no-${i}`, "n", t.ansi1, question, srv.address)))))
      .when(state === "exited", (e) => e.child(hint(err, t.ansi1)))
      .when(state === "running", (e) => e.child(h_flex().id(`dev-url-${i}`).flex_none().h(20).pl(7).pr(5).gap(3).items_center().rounded(10)
        .cursor_pointer().bg(alpha(t.ansi2, 0.14)).text_color(t.ansi2).text_size(11).font_semibold()
        .hover((s) => s.bg(alpha(t.ansi2, 0.26))).tooltip(`Open ${url}`)
        .on_click((_e, cx) => cx.open_url(url))
        .child(port).child(svg(ICON("open")).size(10).flex_none())))
      .child(h_flex().flex_none().gap(1).items_center()
        .when(Boolean(srv), (e) => e.child(this.button(t, `dev-peek-${i}`, "output", t.accent, "Show its output", () => this.output(srv.address, name), 13)))
        .when(live || Boolean(r.script), el => el.child(live
          ? this.button(t, `dev-stop-${i}`, "stop", t.ansi1, "Stop the dev server", (cx) => dev.stop(srv.address, cx), 10, true)
          : this.button(t, `dev-start-${i}`, "play", t.ansi2, `Run "${r.script ?? "start"}" in ${base(r.top)}`,
            (cx) => (state === "starting" || behind ? null : r.main ? dev.startMain(r.top, on, cx) : dev.start(r.top, on, cx)), 11, true))));
  }

  chip(t, id, text, color, tip, act) {
    return div().id(id).flex_none().h(18).w(20).flex().items_center().justify_center().rounded(5).cursor_pointer()
      .text_size(10.5).font_semibold().text_color(color).bg(alpha(color, 0.14)).hover((s) => s.bg(alpha(color, 0.28)))
      .tooltip(tip).on_click((_e, cx) => { cx.stop_propagation(); act(cx); }).child(text);
  }

  answerChip(t, id, text, color, question, addr) {
    return this.chip(t, id, text, color, `Answer ${text}: ${question}`, (cx) => dev.answer(addr, text, cx));
  }

  render(cx) {
    const t = theme();
    if (props()?.bar) return this.bar(t);
    const shown = this.shown();
    const on = shown?.machine ?? null;
    const { repo, list, own } = this.rows(cx);
    const say = (text) => div().px(10).py(8).text_size(11.5).text_color(t.dim).child(text);
    const running = (list ?? []).filter((r) => dev.server(r.top, on)?.state === "live").length;
    const body = !shown ? [say("No space shown")]
      : list === null ? [say("Reading the repository…")]
      : !list.length ? [say(!own ? "No folder here" : own.failed ? "Repository lookup failed. Retrying…" : own.skipped ? "Windows folders (/mnt) aren't checked"
          : own.script === undefined ? "Checking package.json…"
          : `No start or dev script in ${own.common ? "this repository's" : "this folder's"} package.json`)]
      : [h_flex().flex_none().h(22).px(8).gap(6).items_center().text_size(10.5)
          .child(div().flex_1().min_w(0).truncate().font_semibold().text_color(t.dim).child((repo ?? base(list[0].top)).toUpperCase()))
          .when(running > 0, (e) => e.child(div().flex_none().text_color(t.ansi2).child(`${running} running`))),
         ...list.map((r, i) => this.row(t, r, on, shown.id, i, cx))];
    return v_flex().id("ports").size_full().bg(t.background).text_size(12)
      .child(div().id("refresh-dev").px(10).py(4).text_size(11).text_color(t.muted).cursor_pointer()
        .hover(s => s.text_color(t.accent)).on_click(() => dev.refresh()).child("Refresh dev scripts"))
      .child(v_flex().id("ports-list").flex_1().min_h(0).overflow_y_scroll().px(5).py(6).gap(2).children(body));
  }
}
