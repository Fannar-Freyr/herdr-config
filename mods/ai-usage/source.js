import { agents, exec, shared } from "herdr";
import { COLLECT } from "./collector.js";

const reads = new Map();

export function releaseReads(owner) {
  for (const [key, entry] of reads) {
    if (entry.owner === owner) reads.delete(key);
  }
}

// The task owning an exec may disappear with its pane. Wait on a bounded
// marker rather than a promise owned by another view's context.
export async function readUsage(cx, period, options, owner) {
  const { dates, ...request } = period;
  const key = JSON.stringify([request.edges, request.previous, options.hour, !!options.daily]);
  let entry = reads.get(key);
  while (entry?.started && Date.now() - entry.started < (options.daily ? 5000 : 121000)) {
    await cx.sleep(80);
    entry = reads.get(key);
  }
  if (!options.refresh && entry?.data && Date.now() - entry.at < 8000) return entry.data;
  const next = { started: Date.now(), owner };
  reads.set(key, next);
  try {
    const r = await exec("python3", ["-c", COLLECT, JSON.stringify({ ...request, ...options })], { timeout: 120000 });
    if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim().split("\n").pop() || `Exit ${r.code}`);
    next.raw = r.stdout;
    next.data = next.raw === entry?.raw ? entry.data : JSON.parse(next.raw);
    next.at = Date.now();
    return next.data;
  } finally {
    next.started = 0;
    next.owner = null;
    for (const [id, value] of reads) {
      if (reads.size <= 6) break;
      if (!value.started && id !== key) reads.delete(id);
    }
  }
}

export function sessionAgents() {
  const sessions = shared("filetree.sessions") ?? {};
  const result = new Map();
  for (const a of agents()) {
    const id = sessions[a.address];
    if (id && a.app === "copilot" && !a.address.includes("/")) result.set(id, a);
  }
  return result;
}
