// Shared with Ports via tools/sync-mods.mjs. Core labels survive closing either view.
import { terminals, exec, hc, checking, readTextFile, shared, setShared, window } from "herdr";

export const LABEL = "devserver";
const WATCH = `PATH="$HOME/.local/bin:$PATH"; a=$1; prev=$2
for i in $(seq 1 200); do
  out=$(hc read "$a" --lines 400 2>/dev/null) || exit 0
  if printf '%s' "$out" | grep -qE 'Local:[[:space:]]+https?://|https?://(localhost|127\\.0\\.0\\.1|0\\.0\\.0\\.0|\\[::1?\\]):[0-9]+'; then printf '%s' "$out"; exit 0; fi
  last=$(printf '%s\\n' "$out" | sed 's/[[:space:]]*$//' | grep -v '^$' | tail -n 1)
  if [ "$last" != "$prev" ] && { [ -n "$prev" ] || printf '%s' "$last" | grep -qiE '(\\(y/n\\)|\\?)[[:space:]]*:?$'; }; then printf '%s' "$out"; exit 0; fi
  sleep 0.3
done`;
const BEHIND = `git fetch -q && git rev-list --count HEAD..@{u}`;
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
const scripts = new Map();
const starting = new Set(); // keys
const errors = new Map(); // key → text
const busy = new Map(); // key → "fetching" | "pulling"
const behind = new Map(); // key → commits behind upstream (asking to pull)
const seeking = new Set(); // addrs
const question = new Map(); // addr → the question its start script stopped on

export function place(s, ps) {
  const tabs = new Set((s.tabs ?? []).map(t => t.id));
  return ps.find(p => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}

export function refresh() { setShared("dev.refresh", Date.now()); }

export function invalidate(top, on) { scripts.delete(key(top, on)); }

async function detect(top, on) {
  const text = await readTextFile(`${top}/package.json`, { on });
  if (text == null) return null;
  const scripts = JSON.parse(text)?.scripts;
  return ["start", "dev"].find(name => typeof scripts?.[name] === "string" && scripts[name].trim()) ?? null;
}

// A short lease also recovers when a pane closes mid-read. Only visible rows revalidate.
export function script(top, on, cx) {
  if (top.startsWith("/mnt/")) return null;
  const k = key(top, on), old = scripts.get(k), generation = shared("dev.refresh");
  if (checking() || window()?.visible === false || (old && old.generation === generation && old.until > Date.now())) return old?.value;
  const entry = { generation, value: old?.value, until: Date.now() + 30000 };
  scripts.set(k, entry);
  cx.spawn(async cx => {
    await cx.sleep(0);
    try { entry.value = await detect(top, on); }
    catch (e) {
      if (e instanceof SyntaxError) entry.value = null;
      entry.until = Date.now() + 10000;
    }
    if (scripts.get(k) === entry && entry.value !== old?.value) cx.notify();
  });
  return entry.value;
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
    try {
      // A pull or checkout may have changed scripts since the button was drawn.
      invalidate(top, on);
      const name = await detect(top, on);
      if (!name) throw new Error("No start or dev script");
      for (const t of terminals()) if (t.labels?.[LABEL] === top && mine(t.address, on) && t.state !== "live") await hc(["rm", t.address]).catch(() => {});
      const r = await hc(["run", "--bg", "--no-parent", "--outlive-parent", "--json", ...(on ? ["--on", on] : []),
        "--cwd", top, "--label", `${LABEL}=${top}`, "--", "bash", "-ic", `exec bun run ${name}`]);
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
    let n = "unknown";
    try {
      const r = await exec("sh", ["-c", BEHIND], { cwd: top, on, timeout: 30000 });
      if (r.code === 0 && /^\d+$/.test(r.stdout.trim())) n = Number(r.stdout.trim());
    } catch { /* ask before starting offline */ }
    busy.delete(k);
    if (n !== 0) { behind.set(k, n); cx.notify(); } else start(top, on, cx);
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
export function cancelStart(top, on, cx) { behind.delete(key(top, on)); cx.notify(); }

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
