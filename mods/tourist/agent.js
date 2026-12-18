// Finding the installed agent CLIs and talking to one of them.
// LOCAL: adds GitHub Copilot CLI (askCopilot) and runs in WSL mode (wsl.js); see AGENTS.local.md.
import { exec, hc, readTextFile, writeTextFile, appHome } from "herdr";
import * as fs from "fs/promises";
import { AGENTS, TOOLS, FIX_TOOLS, COPILOT_TOOLS, COPILOT_FIX_TOOLS, COPILOT_MODEL, COPILOT_QUICK } from "./constants.js";
import { guest, winHost } from "./wsl.js";
import { utf8Size } from "./quick.js";

let jobs = 0; // numbers each call's temp files
// Where each agent was found (sh only). Herdr's PATH can miss nvm's bin, where copilot lives.
const paths = {};
// A prompt longer than this goes in a file Copilot reads, not on its command line
// (Linux caps one argument at 128 KB).
const ARG_MAX = 100_000;

export function agentName(id) { return AGENTS.find(a => a.id === id)?.name ?? "The agent"; }

const PS_ARGS = ["-NoLogo", "-NoProfile", "-Command"]; // -NoProfile: a user profile can take seconds to load
let psExe = null; // "pwsh" or "powershell.exe" once one has run; asked once per load of the mod
// Herdr's PATH on Windows can miss the folders the claude and codex installers use.
const PS_PATH = `$env:Path = "$env:USERPROFILE\\.local\\bin;$env:APPDATA\\npm;$env:Path"; `;

/**
 * Runs a PowerShell script, preferring PowerShell 7 (pwsh) and falling back to Windows
 * PowerShell. The first call finds out which exists, so later calls start only one process.
 */
async function runPs(script, on) {
  for (const exe of psExe ? [psExe] : ["pwsh", "powershell.exe"]) {
    let r;
    try { r = await exec(exe, [...PS_ARGS, script], { on }); } catch { continue; }
    psExe = exe;
    return r;
  }
  throw new Error("Tourist needs PowerShell (pwsh or powershell.exe).");
}

/** The shell that runs an agent job: [argv..., script]. */
export async function shell() {
  if (!winHost()) return { argv: ["sh", "-c"], ps: false };
  if (!psExe) await runPs("exit 0");
  return { argv: [psExe, ...PS_ARGS], ps: true };
}

const shq = s => `'${s.replace(/'/g, `'\\''`)}'`;

/** The installed agent ids, and the one to use: the last one picked, else the first found. */
export async function findAgents(on) {
  // One lookup for every agent, in the same shell the jobs run in, so PATH matches.
  const ids = AGENTS.map(a => a.id);
  let names = [];
  if (winHost()) {
    const r = await runPs(`${PS_PATH}Get-Command ${ids.join(",")} -ErrorAction SilentlyContinue | ForEach-Object { $_.Name }`, on).catch(() => null);
    // Windows names come back with an extension (claude.exe, codex.cmd).
    names = (r?.stdout ?? "").split(/\r?\n/).map(n => n.trim().toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, ""));
  } else {
    // Prints "<id> <path>". One sh can't see is looked up in an interactive bash (nvm in ~/.bashrc).
    const script = `for a in ${ids.join(" ")}; do p=$(command -v "$a" 2>/dev/null); case "$p" in /*) ;; *) p=$(bash -lic "type -P $a" </dev/null 2>/dev/null | tail -n 1);; esac; case "$p" in /*) echo "$a $p";; esac; done`;
    const r = await exec("sh", ["-c", script], { on, timeout: 20_000 }).catch(() => null);
    for (const line of (r?.stdout ?? "").split(/\r?\n/)) {
      const m = /^(\S+) (\/.+)$/.exec(line.trim());
      if (m) { paths[m[1]] = m[2]; names.push(m[1]); }
    }
  }
  const agents = ids.filter(id => names.includes(id));
  let saved = null;
  try { saved = localStorage.getItem("agent"); } catch {}
  return { agents, agent: agents.includes(saved) ? saved : agents[0] ?? null };
}

/** Remembers the picked agent for the next time Tourist opens. */
export function rememberAgent(id) { try { localStorage.setItem("agent", id); } catch {} }

/** A random version 4 UUID, for a new Copilot session. */
function uuid() {
  const h = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16));
  h[12] = "4"; h[16] = "89ab"[Math.floor(Math.random() * 4)];
  const x = h.join("");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

/**
 * One conversation with Copilot, Claude or Codex in a folder. Each `ask` after the first
 * resumes the same session, so the agent keeps what it already read. Read-only
 * unless `write` is set, which lets it edit files in `cwd` (a fix's worktree).
 */
export class AgentSession {
  constructor(agent, cwd, { write = false, quick = false } = {}) { this.agent = agent; this.cwd = cwd; this.write = write; this.quick = quick; this.id = null; this.job = null; }

  /** Stops the call in progress, if any. */
  async stop() {
    const job = this.job;
    this.job = null;
    if (job) await hc(["kill", job]).catch(() => {});
  }

  /** Runs `script` in a hidden herdr-core terminal in this session's folder, until it ends. */
  async runJob(argv, script) {
    const started = await hc(["run", "--bg", "--no-parent", "--outlive-parent", "--cwd", this.cwd ?? "", "--json", "--", ...argv, script]);
    if (started.code !== 0) throw new Error(started.stderr || `Could not start ${agentName(this.agent)}.`);
    const address = JSON.parse(started.stdout).address;
    this.job = address;
    try {
      for (;;) {
        const w = await hc(["wait", address, "--timeout", "20", "--json"]);
        if (w.code !== 0 || JSON.parse(w.stdout).ended) break;
      }
    } finally {
      this.job = null;
      await hc(["rm", address]).catch(() => {});
    }
  }

  /**
   * exec stops anything over 30 s, so the agent runs as a hidden herdr-core terminal
   * that reads the prompt from a file and writes its reply to another.
   * Claude: `claude -p`, one JSON reply. Codex: `codex exec` in its sandbox (read-only,
   * or workspace-write for a fix), JSONL events on stdout (the session id) and its last
   * message in a file. Copilot: see askCopilot.
   */
  async ask(prompt) {
    const sandbox = this.write ? "workspace-write" : "read-only";
    const agent = this.agent, name = agentName(agent);
    const dir = `${appHome()}/data/tourist`.replace(/\\/g, "/");
    await fs.mkdir(dir, { recursive: true });
    const id = `${Date.now()}-${++jobs}`;
    const files = { dir, inFile: `${dir}/${id}.in.txt`, outFile: `${dir}/${id}.out.json`, errFile: `${dir}/${id}.err.txt`, lastFile: `${dir}/${id}.last.txt` };
    const { inFile, outFile, errFile, lastFile } = files;
    await writeTextFile(inFile, prompt, null);
    if (agent === "copilot") return this.askCopilot(prompt, files);
    const flags = agent === "codex"
      ? ["exec", ...(this.id ? ["resume", this.id, "-c", `sandbox_mode="${sandbox}"`] : ["--sandbox", sandbox]), "--json", "-o", guest(lastFile), "-"]
      : ["-p", "--output-format", "json", ...(this.id ? ["--resume", this.id] : []), ...(this.write ? FIX_TOOLS : TOOLS)];
    const { argv, ps } = await shell();
    const q = ps ? (s => `'${s.replace(/'/g, "''")}'`) : shq;
    const script = ps
      ? `${PS_PATH}$OutputEncoding =[Console]::InputEncoding = [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); Get-Content -Raw -Encoding utf8 -LiteralPath ${q(inFile)} | ${agent} ${flags.map(q).join(" ")} 2> ${q(errFile)} | Set-Content -NoNewline -Encoding utf8 -LiteralPath ${q(outFile)}`
      : `${q(paths[agent] ?? agent)} ${flags.map(q).join(" ")} < ${q(guest(inFile))} > ${q(guest(outFile))} 2> ${q(guest(errFile))}`;
    await this.runJob(argv, script);
    const text = ((await readTextFile(outFile)) ?? "").replace(/^\uFEFF/, "");
    const err = (await readTextFile(errFile)) ?? "";
    const last = agent === "codex" ? ((await readTextFile(lastFile).catch(() => null)) ?? "").replace(/^\uFEFF/, "") : "";
    for (const f of [inFile, outFile, errFile, lastFile]) await fs.unlink(f).catch(() => {});
    if (agent === "codex") {
      let failure = null;
      for (const line of text.split(/\r?\n/)) {
        let ev; try { ev = JSON.parse(line); } catch { continue; }
        if (ev.type === "thread.started" && ev.thread_id) this.id = ev.thread_id;
        if (ev.type === "turn.failed" || ev.type === "error") failure = ev.error?.message ?? ev.message ?? failure;
      }
      if (failure || !last.trim()) throw new Error(String(failure || err || text || `${name} returned nothing.`).trim().slice(-600));
      return last;
    }
    let out;
    try { out = JSON.parse(text); }
    catch { throw new Error((err || text || `${name} returned nothing.`).trim().slice(-600)); }
    if (out.session_id) this.id = out.session_id;
    if (out.is_error) throw new Error(String(out.result || `${name} reported an error.`));
    return String(out.result ?? "");
  }

  /**
   * GitHub Copilot CLI (sh only). `copilot -p` ignores stdin, so the prompt is its argument, or,
   * when long, a file it's told to read. `-s` prints only the reply. The first call names the
   * session with --session-id, and the same flag resumes it. Read-only: read tools and read-only
   * git commands only, writes denied; a fix may also write files in its worktree.
   */
  async askCopilot(prompt, { dir, inFile, outFile, errFile, lastFile }) {
    if (winHost()) throw new Error("Tourist runs Copilot through sh (WSL, Linux or macOS), not PowerShell.");
    const name = agentName("copilot");
    if (!this.id) this.id = uuid();
    const exe = paths.copilot ?? "copilot";
    const long = utf8Size(prompt, ARG_MAX) > ARG_MAX;
    const ask = long
      ? shq(`Read the file ${guest(inFile)} and follow the instructions in it exactly. Reply only as it asks.`)
      : `"$(cat ${shq(guest(inFile))})"`;
    // LOCAL: JSONL events instead of -s, so the reply comes with the session's AI credits;
    // only replies and usage are kept (the deltas can pass readTextFile's 1 MiB limit).
    const flags = ["--output-format=json", "--no-ask-user", "--no-color", `--session-id=${this.id}`,
      // LOCAL: a Quick summary's first ask runs without tools (a long prompt still needs to read its file).
      ...(this.quick && !long ? COPILOT_QUICK : [...COPILOT_MODEL, ...(this.write ? COPILOT_FIX_TOOLS : COPILOT_TOOLS)]), ...(long ? ["--add-dir", guest(dir)] : [])];
    // copilot is a node script: its own bin folder (nvm) has the node it needs.
    const bin = exe.includes("/") ? `PATH=${shq(exe.replace(/\/[^/]+$/, ""))}:"$PATH" ` : "";
    const script = `${bin}${shq(exe)} -p ${ask} ${flags.map(shq).join(" ")} < /dev/null 2> ${shq(guest(errFile))} | grep -E '"type":"(assistant\\.message|session\\.usage_checkpoint)"' > ${shq(guest(outFile))} 2>> ${shq(guest(errFile))}`;
    const { argv } = await shell();
    await this.runJob(argv, script);
    const raw = ((await readTextFile(outFile)) ?? "").replace(/^\uFEFF/, "");
    const err = ((await readTextFile(errFile)) ?? "").trim();
    for (const f of [inFile, outFile, errFile, lastFile]) await fs.unlink(f).catch(() => {});
    let text = "";
    for (const line of raw.split(/\r?\n/)) {
      let ev; try { ev = JSON.parse(line); } catch { continue; }
      // A tool-using run can end on a short sign-off after the plan; keep the last reply that holds JSON.
      const c = ev.type === "assistant.message" ? ev.data?.content?.trim() : "";
      if (c && (c.includes("{") || !text.includes("{"))) text = c;
      if (ev.type === "session.usage_checkpoint" && typeof ev.data?.totalNanoAiu === "number") this.credits = ev.data.totalNanoAiu / 1e9;
    }
    if (!text && raw.trim() && !raw.trimStart().startsWith("{")) text = raw.trim();
    if (!text) throw new Error((err || `${name} returned nothing.`).slice(-600));
    return text;
  }
}
