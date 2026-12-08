// Dev servers for the shown space's repository: one row per space working in a worktree of it
// (the shown one first). ▶ starts the worktree's package.json script (start, else dev) in a
// hidden core terminal labelled `devserver=<worktree>`; ■ ends it; the port opens in the browser;
// ⧉ peeks at its output. Nothing polls: the URL is read from the server's own output once.
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { spaces, panes, terminals, exec, hc, theme, run, checking, props, openOverlay, closeOverlay } from "herdr";

const LABEL = "devserver";
const ICON = (name) => `mods/ports/${name}.svg`;
const alpha = (c, a) => (/^#[0-9a-f]{6}$/i.test(c ?? "") ? c + Math.round(a * 255).toString(16).padStart(2, "0") : c);
const START = `if grep -q '"start"[[:space:]]*:' package.json 2>/dev/null; then exec bun run start; else exec bun run dev; fi`;
// Watches a starting server's output in one process: prints it once it has a URL, a new question,
// or the question it was given ($2) is gone (answered). About a minute per call.
const WATCH = `PATH="$HOME/.local/bin:$PATH"; a=$1; prev=$2
for i in $(seq 1 200); do
  out=$(hc read "$a" --lines 400 2>/dev/null) || exit 0
  if printf '%s' "$out" | grep -qE 'Local:[[:space:]]+https?://|https?://(localhost|127\\.0\\.0\\.1|0\\.0\\.0\\.0|\\[::1?\\]):[0-9]+'; then printf '%s' "$out"; exit 0; fi
  last=$(printf '%s\\n' "$out" | sed 's/[[:space:]]*$//' | grep -v '^$' | tail -n 1)
  if [ "$last" != "$prev" ] && { [ -n "$prev" ] || printf '%s' "$last" | grep -qiE '(\\(y/n\\)|\\?)[[:space:]]*:?$'; }; then printf '%s' "$out"; exit 0; fi
  sleep 0.3
done`;
// Per folder: worktree top, git common dir (both empty outside git), the package.json script
// ▶ would run there (start, else dev, else empty), and the checked-out branch.
const REPO = `for d; do
  g=$(git -C "$d" rev-parse --path-format=absolute --show-toplevel --git-common-dir 2>/dev/null | tr '\\n' '\\t')
  top=$(printf '%s' "$g" | cut -f1); [ -n "$top" ] || { top=$d; g="$d\\t\\t"; }
  s=; for k in start dev; do grep -q "\\"$k\\"[[:space:]]*:" "$top/package.json" 2>/dev/null && { s=$k; break; }; done
  printf "%b%s\\t%s\\n" "$g" "$s" "$(git -C "$top" branch --show-current 2>/dev/null)"
done`;

// Before ▶ on the primary checkout: fetch, then print how many commits it is behind upstream.
const BEHIND = `git fetch -q 2>/dev/null; git rev-list --count HEAD..@{u} 2>/dev/null || echo 0`;
// Fast-forward, then bun install when the lockfile moved. Prints the error's last line on failure.
const PULL = `export PATH="$HOME/.bun/bin:$HOME/.local/bin:$PATH"
old=$(git rev-parse HEAD) || exit 1
git pull --ff-only -q 2>&1 || exit 1
git diff --quiet "$old" HEAD -- bun.lock bun.lockb || bun install 2>&1 || exit 1`;

const base = (p) => (p ?? "").replace(/\/+$/, "").split("/").pop();
const mine = (addr, on) => (on ? addr.startsWith(`${on}/`) : !addr.includes("/"));

// Shared by every copy: folder facts ({top, common} or null), lookups running, URL searches running.
const repos = new Map();
const asking = new Set();
const seeking = new Set();
// addr → the question its start script stopped on (acquire's swagger y/n), shared by copies.
const asking_user = new Map();
const lastLine = (text) => text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").trim().split("\n").pop()?.trim() ?? "";
const asks = (line) => /(\(y\/n\)|\?)\s*:?$/i.test(line);

function pick(text) {
  const clean = text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
  const m = clean.match(/Local:\s+(https?:\/\/[^\s/]+)/) ?? clean.match(/(https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):\d+)/);
  return m ? m[1].replace("0.0.0.0", "localhost") : null;
}

export default class DevServers extends View {
  init() {
    this.starting = new Set(); this.errors = new Map();
    // Primary checkout only: top → "fetching" | "pulling", and top → commits behind (asking to pull).
    this.busy = new Map(); this.behind = new Map();
  }

  shown() { return spaces().find((s) => s.active) ?? null; }

  // A space's folder, else where its first terminal is now (a space made without a folder has "").
  where(s) {
    if (s.folder) return s.folder;
    const tabs = s.tabs.map((t) => t.id);
    return panes().filter((p) => p.terminal && p.cwd && tabs.includes(p.tab))
      .sort((a, b) => tabs.indexOf(a.tab) - tabs.indexOf(b.tab))[0]?.cwd ?? "";
  }

  // Asks git once per new folder; render reads the answers from `repos`.
  learn(on, folders, cx) {
    const key = (f) => `${on ?? ""}|${f}`;
    const todo = folders.filter((f) => !repos.has(key(f)) && !asking.has(key(f)));
    for (const f of todo.filter((f) => f.startsWith("/mnt/"))) repos.set(key(f), { top: f, common: null, script: null, skipped: true });
    const ask = todo.filter((f) => !f.startsWith("/mnt/"));
    if (!ask.length || checking()) return;
    ask.forEach((f) => asking.add(key(f)));
    cx.spawn(async (cx) => {
      try {
        const r = await exec("sh", ["-c", REPO, "sh", ...ask], { on, timeout: 15000 });
        const lines = r.stdout.split("\n");
        ask.forEach((f, i) => {
          const [top, common, script, branch] = (lines[i] ?? "").split("\t");
          repos.set(key(f), { top: top || f, common: common || null, script: script || null, branch: branch || null });
        });
      } catch { ask.forEach((f) => repos.set(key(f), { top: f, common: null, script: null })); }
      ask.forEach((f) => asking.delete(key(f)));
      cx.notify();
    });
  }

  // [{top, space}] for the shown space's repository, shown space first, one row per worktree.
  rows(cx) {
    const shown = this.shown();
    if (!shown) return { repo: null, list: [] };
    const on = shown.machine ?? null;
    const near = [shown, ...spaces().filter((s) => s.id !== shown.id && (s.machine ?? null) === on)]
      .map((s) => ({ s, folder: this.where(s) })).filter((n) => n.folder);
    if (!near.length || near[0].s.id !== shown.id) return { repo: null, list: [] };
    this.learn(on, [...new Set(near.map((n) => n.folder))], cx);
    const fact = (n) => repos.get(`${on ?? ""}|${n.folder}`);
    const own = fact(near[0]);
    if (own === undefined) return { repo: null, list: null };
    // Worktrees without a start/dev script stay out unless a server of ours still runs there.
    const keep = (f) => f.script || this.server(f.top, on);
    if (!own.common) return { repo: null, list: keep(own) ? [{ top: own.top, space: shown, script: own.script }] : [], own };
    const seen = new Map();
    for (const n of near) { const f = fact(n); if (f?.common === own.common && !seen.has(f.top) && keep(f)) seen.set(f.top, { top: f.top, space: n.s, script: f.script }); }
    // The primary checkout (normally on main) goes last, as its own row or as the space already in it.
    if (own.common.endsWith("/.git")) {
      const top = own.common.slice(0, -5);
      this.learn(on, [top], cx);
      const f = repos.get(`${on ?? ""}|${top}`);
      const had = seen.get(top);
      seen.delete(top);
      if (f && (had || keep(f))) seen.set(top, { top, space: had?.space ?? null, script: f.script, main: f.branch || "main" });
    }
    return { repo: base(own.common.replace(/\/\.git$/, "")), list: [...seen.values()], own };
  }

  server(top, on) {
    const all = terminals().filter((t) => t.labels?.[LABEL] === top && mine(t.address, on));
    return all.find((t) => t.state === "live") ?? all[all.length - 1] ?? null;
  }

  start(top, on, cx) {
    this.starting.add(top); this.errors.delete(top); cx.notify();
    cx.spawn(async (cx) => {
      for (const t of terminals()) if (t.labels?.[LABEL] === top && mine(t.address, on) && t.state !== "live") await hc(["rm", t.address]).catch(() => {});
      try {
        const r = await hc(["run", "--bg", "--no-parent", "--outlive-parent", "--json", ...(on ? ["--on", on] : []),
          "--cwd", top, "--label", `${LABEL}=${top}`, "--", "bash", "-ic", START]);
        const addr = r.code === 0 ? JSON.parse(r.stdout).address : null;
        if (!addr) this.errors.set(top, (r.stderr || r.stdout).trim().split("\n").pop() || "could not start");
        else this.seek(addr, on, cx);
      } catch (e) { this.errors.set(top, String(e?.message ?? e)); }
      this.starting.delete(top); cx.notify();
    });
  }

  // Watches the server's output for its URL (then labels it) or a question (shown with y/n).
  seek(addr, on, cx) {
    if (seeking.has(addr) || checking()) return;
    seeking.add(addr);
    const local = on ? addr.slice(on.length + 1) : addr;
    cx.spawn(async (cx) => {
      try {
        let prev = "";
        for (let i = 0; i < 10; i++) {
          const r = await exec("bash", ["-c", WATCH, "watch", local, prev], { on, timeout: 90000 });
          const url = pick(r.stdout);
          if (url) { await hc(["label", addr, `${LABEL}.url=${url}`]); break; }
          const line = lastLine(r.stdout);
          const q = r.stdout && asks(line) ? line : null;
          if (q !== (asking_user.get(addr) ?? null)) { q ? asking_user.set(addr, q) : asking_user.delete(addr); cx.notify(); }
          prev = q ?? "";
          if (terminals().find((t) => t.address === addr)?.state !== "live") break;
        }
      } catch {}
      seeking.delete(addr); asking_user.delete(addr);
      cx.notify();
    });
  }

  answer(addr, text, cx) {
    asking_user.delete(addr); cx.notify();
    cx.spawn(async () => { await hc(["send", addr, text]).catch(() => {}); });
  }

  // The server's output in an 800×350 window: this mod as its title bar (props.bar), then the terminal.
  output(addr, name) {
    openOverlay({ kind: "window", key: `dev-output-${addr}`, width: 800, height: 350, layout: { type: "column", children: [
      { type: "block", size: { px: 30 }, content: { mod: "ports", props: { bar: addr, title: name } } },
      { type: "block", content: { terminal: addr } }] } });
  }

  bar(t) {
    const { bar: addr, title, overlay } = props();
    const url = terminals().find((x) => x.address === addr)?.labels?.[`${LABEL}.url`];
    return h_flex().id("dev-bar").size_full().pl(10).pr(4).gap(8).items_center().bg(t.chrome).border_b(1).border_color(t.border).text_size(12)
      .child(svg(ICON("output")).size(13).flex_none().text_color(t.dim))
      .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).font_medium().child(title))
      .when(Boolean(url), (e) => e.child(div().flex_none().text_color(t.ansi2).text_size(11).child(url)))
      .child(div().id("dev-bar-close").flex_none().size(22).flex().items_center().justify_center().rounded(6).cursor_pointer()
        .text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("Close")
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click(() => closeOverlay(overlay)).child("✕"));
  }

  stop(addr, cx) {
    cx.spawn(async (cx) => {
      await hc(["kill", addr]).catch(() => {});
      await hc(["rm", addr]).catch(() => {});
      cx.notify();
    });
  }

  // A square icon button: dim at rest (or its color when `lit`), its own color on hover.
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
    const srv = this.server(r.top, on);
    const live = srv?.state === "live";
    const url = live ? srv.labels?.[`${LABEL}.url`] : null;
    if (live && !url) this.seek(srv.address, on, cx);
    const question = live && !url ? asking_user.get(srv.address) ?? null : null;
    const yn = Boolean(question && /\(y\/n\)/i.test(question));
    const err = this.errors.get(r.top) ?? (srv && !live ? `exited${srv.exit_code != null ? ` ${srv.exit_code}` : ""}` : null);
    const busy = this.busy.get(r.top);
    const behind = !live && !busy ? this.behind.get(r.top) : undefined;
    const state = question || behind ? "asking" : busy || this.starting.has(r.top) || (live && !url) ? "starting" : url ? "running" : err ? "exited" : "stopped";
    const here = r.space?.id === shownId;
    const name = r.main ?? r.space.name;
    const port = url?.match(/:(\d+)$/)?.[1] ?? "";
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
      .when(state === "starting", (e) => e.child(hint(busy ?? "starting", t.dim).loop("opacity", { from: 0.45, to: 1, period: 1400 })))
      .when(Boolean(behind), (e) => e.child(h_flex().id(`dev-pull-${i}`).flex_none().gap(3).items_center()
        .child(hint(`${behind} behind · pull?`, t.ansi3))
        .child(this.chip(t, `dev-pull-y-${i}`, "y", t.ansi2, `Pull ${behind} commit${behind === 1 ? "" : "s"}, then start`, (cx) => this.pull(r.top, on, cx)))
        .child(this.chip(t, `dev-pull-n-${i}`, "n", t.ansi1, "Start without pulling", (cx) => { this.behind.delete(r.top); this.start(r.top, on, cx); }))))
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
        .child(live
          ? this.button(t, `dev-stop-${i}`, "stop", t.ansi1, "Stop the dev server", (cx) => this.stop(srv.address, cx), 10, true)
          : this.button(t, `dev-start-${i}`, "play", t.ansi2, `Run "${r.script ?? "start"}" in ${base(r.top)}`,
            (cx) => (busy || behind ? null : r.main ? this.check(r.top, on, cx) : this.start(r.top, on, cx)), 11, true)));
  }

  // ▶ on the primary checkout: fetch and count; start at once when up to date, else ask inline.
  check(top, on, cx) {
    this.busy.set(top, "fetching"); this.errors.delete(top); cx.notify();
    cx.spawn(async (cx) => {
      let n = 0;
      try { n = parseInt((await exec("sh", ["-c", BEHIND], { cwd: top, on, timeout: 30000 })).stdout.trim(), 10) || 0; } catch {}
      this.busy.delete(top);
      if (n > 0) { this.behind.set(top, n); cx.notify(); } else this.start(top, on, cx);
    });
  }

  pull(top, on, cx) {
    this.behind.delete(top); this.busy.set(top, "pulling"); cx.notify();
    cx.spawn(async (cx) => {
      let fail = null;
      try {
        const r = await exec("bash", ["-c", PULL], { cwd: top, on, timeout: 300000 });
        if (r.code !== 0) fail = (r.stdout + r.stderr).trim().split("\n").pop() || "pull failed";
      } catch (e) { fail = String(e?.message ?? e); }
      this.busy.delete(top);
      if (fail) { this.errors.set(top, fail); cx.notify(); } else this.start(top, on, cx);
    });
  }

  chip(t, id, text, color, tip, act) {
    return div().id(id).flex_none().h(18).w(20).flex().items_center().justify_center().rounded(5).cursor_pointer()
      .text_size(10.5).font_semibold().text_color(color).bg(alpha(color, 0.14)).hover((s) => s.bg(alpha(color, 0.28)))
      .tooltip(tip).on_click((_e, cx) => { cx.stop_propagation(); act(cx); }).child(text);
  }

  answerChip(t, id, text, color, question, addr) {
    return this.chip(t, id, text, color, `Answer ${text}: ${question}`, (cx) => this.answer(addr, text, cx));
  }

  render(cx) {
    const t = theme();
    if (props()?.bar) return this.bar(t);
    const shown = this.shown();
    const on = shown?.machine ?? null;
    const { repo, list, own } = this.rows(cx);
    const say = (text) => div().px(10).py(8).text_size(11.5).text_color(t.dim).child(text);
    const running = (list ?? []).filter((r) => this.server(r.top, on)?.state === "live").length;
    const body = !shown ? [say("No space shown")]
      : list === null ? [say("Reading the repository…")]
      : !list.length ? [say(!own ? "No folder here" : own.skipped ? "Windows folders (/mnt) aren't checked"
          : `No start or dev script in ${own.common ? "this repository's" : "this folder's"} package.json`)]
      : [h_flex().flex_none().h(22).px(8).gap(6).items_center().text_size(10.5)
          .child(div().flex_1().min_w(0).truncate().font_semibold().text_color(t.dim).child((repo ?? base(list[0].top)).toUpperCase()))
          .when(running > 0, (e) => e.child(div().flex_none().text_color(t.ansi2).child(`${running} running`))),
         ...list.map((r, i) => this.row(t, r, on, shown.id, i, cx))];
    return v_flex().id("ports").size_full().bg(t.background).text_size(12)
      .child(v_flex().id("ports-list").flex_1().min_h(0).overflow_y_scroll().px(5).py(6).gap(2).children(body));
  }
}
