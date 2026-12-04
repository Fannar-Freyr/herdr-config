// Live data for the showcase: CPU and memory of the space's machine (/proc), commit activity
// of the space's repository (git log) and its recent GitHub Actions runs (gh). Each reader
// keeps its last result, and falls back to clearly labelled sample data where a reader
// has nothing (no repository, no remote, no gh).
import { exec } from "herdr";

export const HISTORY = 60;
export const WEEKS = 26;

// Deterministic noise, so sample data doesn't jump around between renders.
function noise(seed) { let s = seed % 2147483647 || 1; return () => (s = (s * 16807) % 2147483647) / 2147483647; }

// CPU per core and in total from /proc/stat deltas, memory from /proc/meminfo.
export class System {
  constructor() { this.total = []; this.cores = []; this.mem = null; this.prev = null; this.busy = false; this.error = null; }

  read(at, cx, done) {
    if (this.busy || !at) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        const r = await exec("cat", ["/proc/stat", "/proc/meminfo"], { on: at.on, timeout: 5000 });
        if (r.code !== 0) throw new Error(r.stderr || "cat failed");
        this.take(r.stdout);
        this.error = null;
      } catch (e) { this.error = String(e?.message ?? e); }
      this.busy = false;
      done(cx);
    });
  }

  take(text) {
    const cpus = [...text.matchAll(/^cpu(\d*)\s+(.+)$/gm)].map((m) => {
      const v = m[2].trim().split(/\s+/).map(Number);
      const idle = v[3] + (v[4] || 0);
      return { idle, all: v.reduce((a, b) => a + b, 0) };
    });
    if (this.prev && this.prev.length === cpus.length) {
      const use = cpus.map((c, i) => {
        const all = c.all - this.prev[i].all, idle = c.idle - this.prev[i].idle;
        return all > 0 ? Math.max(0, Math.min(1, 1 - idle / all)) : 0;
      });
      this.total.push(use[0]);
      // One more than is shown: the chart slides in each new sample from off its right edge.
      if (this.total.length > HISTORY + 1) this.total.shift();
      this.cores = use.slice(1);
    }
    this.prev = cpus;
    const kb = (name) => Number(new RegExp(`^${name}:\\s+(\\d+)`, "m").exec(text)?.[1] ?? 0);
    const total = kb("MemTotal"), avail = kb("MemAvailable");
    if (total) this.mem = { total: total * 1024, used: (total - avail) * 1024 };
  }
}

// Commits per day over the last WEEKS weeks, ending today.
export class Activity {
  constructor() { this.days = null; this.sample = false; this.key = null; this.busy = false; this.at = 0; }

  read(at, cx, done) {
    const key = at ? JSON.stringify(at) : null;
    if (this.busy || (key === this.key && Date.now() - this.at < 60000)) return;
    this.busy = true; this.key = key; this.at = Date.now();
    cx.spawn(async (cx) => {
      let stamps = null;
      try {
        if (at?.cwd) {
          const r = await exec("git", ["--no-optional-locks", "log", "--all", `--since=${WEEKS} weeks ago`, "--format=%ct"], { cwd: at.cwd, on: at.on, timeout: 10000 });
          if (r.code === 0) stamps = r.stdout.split("\n").filter(Boolean).map((s) => Number(s) * 1000);
        }
      } catch {}
      this.sample = !stamps || stamps.length < 12;
      this.days = this.sample ? sampleDays() : bucket(stamps);
      this.busy = false;
      done(cx);
    });
  }
}

// The grid starts on the Monday WEEKS-1 weeks before this week's.
export function gridStart() {
  const d = new Date(); d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7) - (WEEKS - 1) * 7);
  return d;
}

function bucket(stamps) {
  const start = gridStart().getTime(), days = new Array(WEEKS * 7).fill(0);
  for (const t of stamps) {
    const i = Math.floor((t - start) / 86400000);
    if (i >= 0 && i < days.length) days[i]++;
  }
  return days;
}

function sampleDays() {
  const r = noise(42), today = Math.floor((Date.now() - gridStart().getTime()) / 86400000);
  return Array.from({ length: WEEKS * 7 }, (_v, i) => {
    if (i > today) return 0;
    const weekday = i % 7 < 5, ramp = 0.4 + (i / (WEEKS * 7)) * 1.2;
    return r() < (weekday ? 0.75 : 0.2) ? Math.round(r() * 6 * ramp) : 0;
  });
}

// Recent workflow runs: duration (created → last update) and result.
export class Runs {
  constructor() { this.runs = null; this.sample = false; this.key = null; this.busy = false; this.at = 0; }

  read(at, cx, done) {
    const key = at ? JSON.stringify(at) : null;
    if (this.busy || (key === this.key && Date.now() - this.at < 120000)) return;
    this.busy = true; this.key = key; this.at = Date.now();
    cx.spawn(async (cx) => {
      let runs = null;
      try {
        if (at?.cwd) {
          const r = await exec("gh", ["run", "list", "--limit", "60", "--json", "conclusion,status,createdAt,updatedAt,workflowName,displayTitle,url"], { cwd: at.cwd, on: at.on, timeout: 20000 });
          if (r.code === 0) {
            runs = JSON.parse(r.stdout).filter((x) => x.status === "completed").map((x) => ({
              at: Date.parse(x.createdAt), minutes: (Date.parse(x.updatedAt) - Date.parse(x.createdAt)) / 60000,
              result: x.conclusion === "success" ? "passed" : x.conclusion === "failure" ? "failed" : "other",
              name: x.workflowName, title: x.displayTitle, url: x.url,
            })).filter((x) => x.minutes > 0).sort((a, b) => a.at - b.at);
          }
        }
      } catch {}
      this.sample = !runs || runs.length < 5;
      this.runs = this.sample ? sampleRuns() : runs;
      this.busy = false;
      done(cx);
    });
  }
}

function sampleRuns() {
  const r = noise(7), now = Date.now();
  return Array.from({ length: 45 }, (_v, i) => {
    const minutes = 6 + i * 0.12 + r() * 4 + (r() < 0.08 ? 8 : 0);
    const roll = r();
    return { at: now - (45 - i) * 3.2 * 3600000, minutes, result: roll < 0.14 ? "failed" : roll < 0.2 ? "other" : "passed", name: "CI", title: `Sample run ${i + 1}`, url: null };
  });
}

// Least-squares line through (x, y) points: y = a + b·x.
export function fit(points) {
  const n = points.length;
  if (n < 2) return null;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const [x, y] of points) { sx += x; sy += y; sxx += x * x; sxy += x * y; }
  const d = n * sxx - sx * sx;
  if (!d) return null;
  const b = (n * sxy - sx * sy) / d;
  return { a: (sy - b * sx) / n, b };
}

export function quantile(sorted, q) {
  if (!sorted.length) return 0;
  const i = (sorted.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}
