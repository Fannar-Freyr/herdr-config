// Kept in both panels because Herdr isolates mod imports. The actual watcher is shared.
import { appHome, exec, settings } from "herdr";
import * as fs from "fs/promises";

export const inDistro = (dir, on) => Boolean(settings()?.wsl && !on && dir?.startsWith("/") && !dir.startsWith("/mnt/"));
const guest = path => path.replace(/\\/g, "/").replace(/^([A-Za-z]):/, (_, d) => `/mnt/${d.toLowerCase()}`);

export function distroWatch(dir, cx, changed) {
  const cache = `${appHome()}/cache/watches`;
  let hash = 2166136261;
  for (const ch of `${settings().wsl}:${dir}`) hash = Math.imul(hash ^ ch.codePointAt(0), 16777619);
  const file = `${cache}/${hash >>> 0}.json`;
  const lease = `${cache}/${Date.now()}-${Math.random().toString(36).slice(2)}.live`;
  let cancelled = false;
  const stop = () => fs.unlink(lease).catch(() => {});
  const run = (async () => {
    await fs.mkdir(cache, { recursive: true });
    await fs.writeFile(lease, "", "utf8");
    if (cancelled) return;
    const helper = guest(`${appHome()}/tools/wsl-watch.py`);
    const call = arg => exec("python3", [helper, dir, guest(lease), arg], { timeout: 600000 });
    if (dir === "--activity") return call(JSON.stringify(changed));
    let done = false, previous, owner, seq;
    const task = call(guest(file)).catch(() => null).finally(() => { done = true; });
    while (!cancelled && !done) {
      await cx.sleep(600);
      if (cancelled) return;
      const raw = await fs.readFile(file, "utf8").catch(() => null);
      if (!raw || raw === previous || cancelled) continue;
      const [root, id, n, paths] = JSON.parse(raw);
      if (root !== dir) throw new Error("Watch root mismatch");
      previous = raw;
      changed(owner === id && n === seq + 1 ? paths : [dir]);
      owner = id; seq = n;
    }
    const r = await task;
    if (r?.code === 3) throw new Error("too many folders to watch");
    if (r?.code !== 0) throw new Error("WSL watch unavailable");
  })().finally(stop);
  run.cancel = () => { cancelled = true; stop(); };
  return run;
}
