// Dev servers on space rows: the same servers as mods/ports (a hidden core terminal labelled
// devserver=<worktree top>, devserver.url once its URL is found), started and stopped from the
// sidebar. Mods can't import across folders, so this is a copy of ports' logic; keep the two
// in step (labels, START, WATCH, BEHIND, PULL).
import { terminals, exec, hc, checking } from "herdr";

export const LABEL = "devserver";
const START = `if grep -q '"start"[[:space:]]*:' package.json 2>/dev/null; then exec bun run start; else exec bun run dev; fi`;
const WATCH = `PATH="$HOME/.local/bin:$PATH"; a=$1; prev=$2
for i in $(seq 1 200); do
  out=$(hc read "$a" --lines 400 2>/dev/null) || exit 0
  if printf '%s' "$out" | grep -qE 'Local:[[:space:]]+https?://|https?://(localhost|127\\.0\\.0\\.1|0\\.0\\.0\\.0|\\[::1?\\]):[0-9]+'; then printf '%s' "$out"; exit 0; fi
  last=$(printf '%s\\n' "$out" | sed 's/[[:space:]]*$//' | grep -v '^$' | tail -n 1)
  if [ "$last" != "$prev" ] && { [ -n "$prev" ] || printf '%s' "$last" | grep -qiE '(\\(y/n\\)|\\?)[[:space:]]*:?$'; }; then printf '%s' "$out"; exit 0; fi
  sleep 0.3
done`;
// Per worktree top: the package.json script ▶ would run there (start, else dev, else empty).
const SCRIPT = `for d; do s=; for k in start dev; do grep -q "\\"$k\\"[[:space:]]*:" "$d/package.json" 2>/dev/null && { s=$k; break; }; done; printf '%s\\n' "$s"; done`;
const BEHIND = `git fetch -q 2>/dev/null; git rev-list --count HEAD..@{u} 2>/dev/null || echo 0`;
const PULL = `export PATH="$HOME/.bun/bin:$HOME/.local/bin:$PATH"
old=$(git rev-parse HEAD) || exit 1
git pull --ff-only -q 2>&1 || exit 1
git diff --quiet "$old" HEAD -- bun.lock bun.lockb || bun install 2>&1 || exit 1`;

const key = (top, on) => `${on ?? ""}|${top}`;
const mine = (addr, on) => (on ? addr.startsWith(`${on}/`) : !addr.includes("/"));
const lastLine = (text) => text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").trim().split("\n").pop()?.trim() ?? "";
const asks = (line) => /(\(y\/n\)|\?)\s*:?$/i.test(line);
function pick(text) {
  const clean = text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
  const m = clean.match(/Local:\s+(https?:\/\/[^\s/]+)/) ?? clean.match(/(https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):\d+)/);
  return m ? m[1].replace("0.0.0.0", "localhost") : null;
}

// Shared by every copy of the module.
const scripts = new Map(); // key → "start" | "dev" | null
const learning = new Set();
const retryAt = new Map(); // key → when a failed check may run again
const starting = new Set(); // keys
const errors = new Map(); // key → text
const busy = new Map(); // key → "fetching" | "pulling"
const behind = new Map(); // key → commits behind upstream (asking to pull)
const seeking = new Set(); // addrs
const question = new Map(); // addr → the question its start script stopped on

// Which script ▶ runs in `top`; undefined while unknown (asked once per top).
export function script(top, on, cx) {
  const k = key(top, on);
  if (scripts.has(k)) return scripts.get(k);
  if (top.startsWith("/mnt/")) { scripts.set(k, null); return null; }
  if (!learning.has(k) && !checking() && Date.now() >= (retryAt.get(k) ?? 0)) {
    learning.add(k);
    cx.spawn(async (cx) => {
      // Only a clean answer is kept: a failed check (timeout, busy machine) asks again later
      // instead of hiding ▶ for good.
      try {
        const r = await exec("sh", ["-c", SCRIPT, "sh", top], { on, timeout: 15000 });
        if (r.code === 0) { scripts.set(k, r.stdout.trim() || null); retryAt.delete(k); }
        else retryAt.set(k, Date.now() + 10000);
      } catch { retryAt.set(k, Date.now() + 10000); }
      learning.delete(k);
      cx.notify();
    });
  }
  return undefined;
}

export function server(top, on) {
  const all = terminals().filter((t) => t.labels?.[LABEL] === top && mine(t.address, on));
  return all.find((t) => t.state === "live") ?? all[all.length - 1] ?? null;
}

// Everything a row needs: { state, srv, url, port, script, note, question, yn, behind }.
// state: none (no script), stopped, starting, asking, running, exited.
export function look(top, on, cx) {
  const k = key(top, on), srv = server(top, on), live = srv?.state === "live";
  const url = live ? srv.labels?.[`${LABEL}.url`] ?? null : null;
  if (live && !url) seek(srv.address, on, cx);
  const s = script(top, on, cx);
  const q = live && !url ? question.get(srv.address) ?? null : null;
  const b = !live && !busy.has(k) ? behind.get(k) : undefined;
  const err = errors.get(k) ?? (srv && !live ? `exited${srv.exit_code != null ? ` ${srv.exit_code}` : ""}` : null);
  const state = q || b ? "asking" : busy.has(k) || starting.has(k) || (live && !url) ? "starting"
    : url ? "running" : err ? "exited" : s ? "stopped" : "none";
  return { state, srv, url, port: url?.match(/:(\d+)$/)?.[1] ?? "", script: s, err, note: busy.get(k) ?? "starting",
    question: q, yn: Boolean(q && /\(y\/n\)/i.test(q)), behind: b };
}

export function start(top, on, cx) {
  const k = key(top, on);
  starting.add(k); errors.delete(k); cx.notify();
  cx.spawn(async (cx) => {
    for (const t of terminals()) if (t.labels?.[LABEL] === top && mine(t.address, on) && t.state !== "live") await hc(["rm", t.address]).catch(() => {});
    try {
      const r = await hc(["run", "--bg", "--no-parent", "--outlive-parent", "--json", ...(on ? ["--on", on] : []),
        "--cwd", top, "--label", `${LABEL}=${top}`, "--", "bash", "-ic", START]);
      const addr = r.code === 0 ? JSON.parse(r.stdout).address : null;
      if (!addr) errors.set(k, (r.stderr || r.stdout).trim().split("\n").pop() || "could not start");
      else seek(addr, on, cx);
    } catch (e) { errors.set(k, String(e?.message ?? e)); }
    starting.delete(k); cx.notify();
  });
}

// ▶ on a repo's primary checkout: fetch and count; start at once when up to date, else ask.
export function startMain(top, on, cx) {
  const k = key(top, on);
  busy.set(k, "fetching"); errors.delete(k); cx.notify();
  cx.spawn(async (cx) => {
    let n = 0;
    try { n = parseInt((await exec("sh", ["-c", BEHIND], { cwd: top, on, timeout: 30000 })).stdout.trim(), 10) || 0; } catch {}
    busy.delete(k);
    if (n > 0) { behind.set(k, n); cx.notify(); } else start(top, on, cx);
  });
}

export function pull(top, on, cx) {
  const k = key(top, on);
  behind.delete(k); busy.set(k, "pulling"); cx.notify();
  cx.spawn(async (cx) => {
    let fail = null;
    try {
      const r = await exec("bash", ["-c", PULL], { cwd: top, on, timeout: 300000 });
      if (r.code !== 0) fail = (r.stdout + r.stderr).trim().split("\n").pop() || "pull failed";
    } catch (e) { fail = String(e?.message ?? e); }
    busy.delete(k);
    if (fail) { errors.set(k, fail); cx.notify(); } else start(top, on, cx);
  });
}

export function skipPull(top, on, cx) { behind.delete(key(top, on)); start(top, on, cx); }

export function stop(addr, cx) {
  cx.spawn(async (cx) => {
    await hc(["kill", addr]).catch(() => {});
    await hc(["rm", addr]).catch(() => {});
    cx.notify();
  });
}

export function answer(addr, text, cx) {
  question.delete(addr); cx.notify();
  cx.spawn(async () => { await hc(["send", addr, text]).catch(() => {}); });
}

// Watches a starting server's output for its URL (then labels it) or a question.
function seek(addr, on, cx) {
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
        if (q !== (question.get(addr) ?? null)) { q ? question.set(addr, q) : question.delete(addr); cx.notify(); }
        prev = q ?? "";
        if (terminals().find((t) => t.address === addr)?.state !== "live") break;
      }
    } catch {}
    seeking.delete(addr); question.delete(addr);
    cx.notify();
  });
}
