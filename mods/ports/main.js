// Dev servers of the shown space's repository: every listening TCP port whose process runs in
// one of its worktrees, grouped by the space working there (the shown one first). A click
// opens it in the browser, × ends the process. Reads the space's machine every 3 s (probe.js).
import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { spaces, panes, exec, theme, run, window, checking } from "herdr";
import { PROBE } from "./probe.js";

const EVERY = 3000;
// One probe for every copy (each dev tab has its own pane, alive while hidden): a copy asking
// for the same machine and folders within EVERY gets the last answer, or waits on the one running.
const probes = new Map();
function probe(on, all) {
  const key = JSON.stringify([on ?? null, all]), last = probes.get(key);
  if (last && (last.running || Date.now() - last.at < EVERY - 250)) return last.promise;
  const entry = { at: Date.now(), running: true };
  entry.promise = exec("python3", ["-c", PROBE, ...all], { on, timeout: 10000 }).finally(() => { entry.running = false; entry.at = Date.now(); });
  probes.clear(); probes.set(key, entry);
  return entry.promise;
}
const RUNNERS = new Set(["node", "bun", "deno", "python", "python3", "ruby", "php", "java", "dotnet"]);
const WRAPPERS = new Set(["npm", "npx", "pnpm", "yarn", "bunx", "exec"]);

const base = (p) => (p ?? "").replace(/\/+$/, "").split("/").pop();

// What runs there: vite, next, storybook…, not node.
function label(argv) {
  let i = 0;
  if (RUNNERS.has(base(argv[0]))) i = 1;
  while (argv[i] && (WRAPPERS.has(base(argv[i])) || argv[i].startsWith("-"))) i++;
  const name = base(argv[i] ?? argv[0]).replace(/\.(c|m)?js$/, "");
  return name === "MainThread" || !name ? base(argv[0]) : name;
}

function ago(s) {
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

const host = (addr) => (/^(0\.0\.0\.0|\[::\]|\*|127\.|\[::1\]|::1|localhost)/.test(addr) || !addr ? "localhost" : addr.replace(/^\[|\]$/g, ""));

export default class Ports extends View {
  init(_props, cx) {
    this.data = null; this.busy = false; this.hover = null; this.at = 0;
    if (checking()) return;
    cx.timer.every(EVERY, (cx) => { if (window()?.visible !== false) this.read(cx); });
    this.read(cx);
  }

  space() { return spaces().find((s) => s.active) ?? null; }

  // Each space on the shown space's machine with its terminals' folders.
  folders() {
    const shown = this.space();
    const on = shown?.machine ?? null;
    const byTab = new Map();
    for (const s of spaces()) for (const t of s.tabs) byTab.set(t.id, s.id);
    const out = new Map();
    for (const s of spaces()) if ((s.machine ?? null) === on) out.set(s.id, new Set(s.folder ? [s.folder] : []));
    for (const p of panes()) {
      const id = byTab.get(p.tab);
      if (p.terminal && p.cwd && out.has(id)) out.get(id).add(p.cwd);
    }
    return { on, spaces: out };
  }

  read(cx) {
    if (this.busy) return;
    const { on, spaces: map } = this.folders();
    const all = [...new Set([...map.values()].flatMap((s) => [...s]))];
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        const r = await probe(on, all);
        if (r.code === 0) {
          const d = JSON.parse(r.stdout);
          const text = JSON.stringify(d);
          if (text !== this.text) { this.text = text; this.data = { ...d, on }; this.error = null; cx.notify(); }
        } else if (!this.data) { this.error = r.stderr.trim().split("\n").pop() || "probe failed"; cx.notify(); }
      } catch (e) { if (!this.data) { this.error = String(e?.message ?? e); cx.notify(); } }
      this.busy = false;
    });
  }

  // The listeners in the shown space's repository, grouped: [{space | null, top, items}].
  groups() {
    const d = this.data, shown = this.space();
    if (!d || !shown) return { repo: null, list: [] };
    const { spaces: map } = this.folders();
    const facts = (f) => d.folders[f] ?? { top: null, common: null };
    const commons = [...(map.get(shown.id) ?? [])].map((f) => facts(f).common).filter(Boolean);
    const common = commons[0] ?? null;
    // A worktree's space: the shown one if it works there, else the first in sidebar order.
    const owner = new Map();
    for (const s of [shown, ...spaces().filter((s) => s.id !== shown.id)]) {
      for (const f of map.get(s.id) ?? []) { const top = facts(f).top; if (top && !owner.has(top)) owner.set(top, s); }
    }
    const groups = new Map();
    for (const l of d.listeners) {
      if (common ? l.common !== common : !owner.has(l.top)) continue;
      const key = l.top ?? l.cwd;
      if (!groups.has(key)) groups.set(key, { space: owner.get(l.top) ?? null, top: key, items: [] });
      groups.get(key).items.push(l);
    }
    const order = spaces().map((s) => s.id);
    const rank = (g) => (g.space?.id === shown.id ? -1 : g.space ? order.indexOf(g.space.id) : 1e6);
    const list = [...groups.values()].sort((a, b) => rank(a) - rank(b) || a.top.localeCompare(b.top));
    for (const g of list) g.items.sort((a, b) => a.port - b.port);
    return { repo: common ? base(common.replace(/\/\.git$/, "")) : null, list };
  }

  kill(l, cx) {
    const on = this.data?.on ?? null;
    cx.spawn(async (cx) => {
      try { await exec("kill", [String(l.pid)], { on, timeout: 5000 }); } catch {}
      this.text = null; this.busy = false; this.read(cx);
    });
  }

  row(t, l) {
    const id = `${l.pid}-${l.port}`, hot = this.hover === id;
    const url = `http://${host(l.addr)}:${l.port}`;
    return h_flex().id(`port-${id}`).h(24).px(8).gap(7).items_center().rounded(5).cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_hover((on, cx) => { this.hover = on ? id : this.hover === id ? null : this.hover; cx.notify(); })
      .tooltip([url, l.top ? `Worktree: ${base(l.top)}` : null, l.top ? `Branch: ${l.branch ?? "detached"}` : null,
        l.argv.join(" "), l.cwd].filter(Boolean).join("\n"))
      .on_click((_e, cx) => cx.open_url(url))
      .child(div().flex_none().size(6).rounded(3).bg(t.ansi2))
      .child(div().flex_none().text_color(t.accent).font_semibold().child(`:${l.port}`))
      .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(label(l.argv)))
      .child(hot
        ? div().id(`port-kill-${id}`).flex_none().w(16).h(16).flex().items_center().justify_center().rounded(4).text_color(t.dim)
          .hover((s) => s.bg(t.raised).text_color(t.ansi1)).tooltip(`End ${label(l.argv)} (pid ${l.pid})`)
          .on_click((_e, cx) => { cx.stop_propagation(); this.kill(l, cx); }).child("×")
        : div().flex_none().text_size(10.5).text_color(t.dim).child(ago(l.age)));
  }

  render() {
    const t = theme();
    const { repo, list } = this.groups();
    const shown = this.space();
    const say = (text) => div().px(10).py(6).text_size(11.5).text_color(t.dim).child(text);
    const body = this.error && !this.data ? [say(`Could not read ports: ${this.error}`)]
      : !this.data ? [say("Looking for servers…")]
      : !list.length ? [say(repo ? `No dev servers in ${repo}` : "No dev servers here")]
      : list.map((g, i) => v_flex().flex_none().gap(1)
          .child(h_flex().id(`port-group-${i}`).h(20).px(8).gap(5).items_center().text_size(10.5).rounded(4)
            .text_color(g.space?.id === shown?.id ? t.foreground : t.dim)
            .when(Boolean(g.space && g.space.id !== shown?.id), (e) => e.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
              .tooltip(`Go to ${g.space.name}`).on_click(() => run("space.select", { id: g.space.id })))
            .child(div().truncate().child(g.space?.name ?? base(g.top))))
          .children(g.items.map((l) => this.row(t, l))));
    return v_flex().id("ports").size_full().bg(t.background).text_size(12)
      .child(v_flex().id("ports-list").flex_1().min_h(0).overflow_y_scroll().px(4).py(6).gap(6).children(body));
  }
}
