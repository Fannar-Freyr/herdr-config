// Dev servers for the shown space's repository: one row per space working in a worktree of it
// (the shown one first). ▶ starts the worktree's package.json script (start, else dev) in a
// hidden core terminal labelled `devserver=<worktree>`; ■ ends it; the port opens in the browser;
// ⧉ peeks at its output. Nothing polls: the URL is read from the server's own output once.
import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { spaces, terminals, exec, hc, theme, run, checking } from "herdr";

const LABEL = "devserver";
const SPIN = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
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
const REPO = `for d; do printf '%s\\n' "$(git -C "$d" rev-parse --path-format=absolute --show-toplevel --git-common-dir 2>/dev/null | tr '\\n' '\\t')"; done`;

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
  init() { this.starting = new Set(); this.errors = new Map(); }

  shown() { return spaces().find((s) => s.active) ?? null; }

  // Asks git once per new folder; render reads the answers from `repos`.
  learn(on, folders, cx) {
    const key = (f) => `${on ?? ""}|${f}`;
    const todo = folders.filter((f) => !repos.has(key(f)) && !asking.has(key(f)));
    for (const f of todo.filter((f) => f.startsWith("/mnt/"))) repos.set(key(f), null);
    const ask = todo.filter((f) => !f.startsWith("/mnt/"));
    if (!ask.length || checking()) return;
    ask.forEach((f) => asking.add(key(f)));
    cx.spawn(async (cx) => {
      try {
        const r = await exec("sh", ["-c", REPO, "sh", ...ask], { on, timeout: 15000 });
        const lines = r.stdout.split("\n");
        ask.forEach((f, i) => { const [top, common] = (lines[i] ?? "").split("\t"); repos.set(key(f), top && common ? { top, common } : null); });
      } catch { ask.forEach((f) => repos.set(key(f), null)); }
      ask.forEach((f) => asking.delete(key(f)));
      cx.notify();
    });
  }

  // [{top, space}] for the shown space's repository, shown space first, one row per worktree.
  rows(cx) {
    const shown = this.shown();
    if (!shown) return { repo: null, list: [] };
    const on = shown.machine ?? null;
    const near = [shown, ...spaces().filter((s) => s.id !== shown.id && (s.machine ?? null) === on)].filter((s) => s.folder);
    this.learn(on, [...new Set(near.map((s) => s.folder))], cx);
    const fact = (s) => repos.get(`${on ?? ""}|${s.folder}`);
    const own = fact(shown);
    if (own === undefined) return { repo: null, list: null };
    if (!own) return { repo: null, list: shown.folder ? [{ top: shown.folder, space: shown }] : [] };
    const seen = new Map();
    for (const s of near) { const f = fact(s); if (f?.common === own.common && !seen.has(f.top)) seen.set(f.top, { top: f.top, space: s }); }
    return { repo: base(own.common.replace(/\/\.git$/, "")), list: [...seen.values()] };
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

  stop(addr, cx) {
    cx.spawn(async (cx) => {
      await hc(["kill", addr]).catch(() => {});
      await hc(["rm", addr]).catch(() => {});
      cx.notify();
    });
  }

  button(t, id, glyph, color, tip, act) {
    return div().id(id).flex_none().w(20).h(20).flex().items_center().justify_center().rounded(4).cursor_pointer()
      .text_color(color).hover((s) => s.bg(t.raised)).tooltip(tip)
      .on_click((_e, cx) => { cx.stop_propagation(); act(cx); }).child(glyph);
  }

  row(t, r, on, shownId, i, cx) {
    const srv = this.server(r.top, on);
    const live = srv?.state === "live";
    const url = live ? srv.labels?.[`${LABEL}.url`] : null;
    if (live && !url) this.seek(srv.address, on, cx);
    const question = live && !url ? asking_user.get(srv.address) ?? null : null;
    const yn = Boolean(question && /\(y\/n\)/i.test(question));
    const busy = !question && (this.starting.has(r.top) || (live && !url));
    const err = this.errors.get(r.top) ?? (srv && !live ? `exited${srv.exit_code != null ? ` (${srv.exit_code})` : ""}` : null);
    const here = r.space.id === shownId;
    return h_flex().id(`dev-${i}`).h(26).px(4).gap(4).items_center().rounded(5).hover((s) => s.bg(t.hover))
      .child(live
        ? this.button(t, `dev-stop-${i}`, "■", t.ansi1, "Stop the dev server", (cx) => this.stop(srv.address, cx))
        : this.button(t, `dev-start-${i}`, "▶", t.ansi2, `Start the dev server in ${base(r.top)}`, (cx) => this.start(r.top, on, cx)))
      .child(div().id(`dev-name-${i}`).flex_1().min_w(0).truncate().text_color(here ? t.foreground : t.muted)
        .tooltip([r.space.name, r.top].join("\n"))
        .when(!here, (e) => e.cursor_pointer().on_click(() => run("space.select", { id: r.space.id })))
        .child(r.space.name))
      .when(busy, (e) => e.child(div().flex_none().text_color(t.dim).frames(SPIN, 90)))
      .when(Boolean(question), (e) => e.child(h_flex().id(`dev-ask-${i}`).flex_none().gap(2).items_center().tooltip(question)
        .child(div().text_size(10.5).text_color(t.ansi3).px(2).child(yn ? "asks" : "needs answer"))
        .when(yn, (e) => e
          .child(this.button(t, `dev-yes-${i}`, "y", t.ansi2, `Answer y: ${question}`, (cx) => this.answer(srv.address, "y", cx)))
          .child(this.button(t, `dev-no-${i}`, "n", t.ansi1, `Answer n: ${question}`, (cx) => this.answer(srv.address, "n", cx))))))
      .when(Boolean(url), (e) => e.child(div().id(`dev-url-${i}`).flex_none().px(4).rounded(4).cursor_pointer()
        .text_color(t.accent).font_semibold().hover((s) => s.bg(t.raised)).tooltip(`Open ${url}`)
        .on_click((_e, cx) => cx.open_url(url)).child(`:${url.match(/:(\d+)$/)?.[1] ?? "?"} ↗`)))
      .when(Boolean(err) && !busy, (e) => e.child(div().flex_none().text_size(10.5).text_color(t.ansi1).truncate().max_w(110).child(err)))
      .when(Boolean(srv), (e) => e.child(this.button(t, `dev-peek-${i}`, "⧉", t.dim, "Show its output", () => run("terminal.peek", { terminal: srv.address }))));
  }

  render(cx) {
    const t = theme();
    const shown = this.shown();
    const on = shown?.machine ?? null;
    const { repo, list } = this.rows(cx);
    const say = (text) => div().px(10).py(6).text_size(11.5).text_color(t.dim).child(text);
    const body = !shown ? [say("No space shown")]
      : list === null ? [say("Reading the repository…")]
      : !list.length ? [say("No folder here")]
      : [div().px(8).h(20).flex().items_center().text_size(10.5).text_color(t.dim).child(repo ?? base(shown.folder)),
         ...list.map((r, i) => this.row(t, r, on, shown.id, i, cx))];
    return v_flex().id("ports").size_full().bg(t.background).text_size(12)
      .child(v_flex().id("ports-list").flex_1().min_h(0).overflow_y_scroll().px(4).py(6).gap(1).children(body));
  }
}
