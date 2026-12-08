// One python3 run on the space's machine: every listening TCP port with its process (ss -p
// sees the user's own), the process's folder and that folder's git worktree, branch and repository;
// the same git facts for the folders passed in (the spaces' terminals). JSON on stdout.
export const PROBE = String.raw`
import json, os, re, subprocess, sys
def git(d):
    # Windows drives (/mnt/c...) are slow to read from WSL, and no dev server worth listing runs there.
    if d.startswith("/mnt/"): return {"top": None, "common": None, "branch": None}
    try:
        out = subprocess.run(["git", "-C", d, "rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir", "--abbrev-ref", "HEAD"],
                             capture_output=True, text=True, timeout=3).stdout.split("\n")
        if len(out) < 2 or not out[0]: return {"top": None, "common": None, "branch": None}
        b = out[2] if len(out) > 2 else ""
        return {"top": out[0], "common": out[1] or None, "branch": None if b in ("", "HEAD") else b}
    except Exception:
        return {"top": None, "common": None, "branch": None}
cache = {}
def facts(d):
    if d not in cache: cache[d] = git(d)
    return cache[d]
try:
    ss = subprocess.run(["ss", "-ltnpH"], capture_output=True, text=True, timeout=3).stdout
except Exception:
    ss = ""
ticks = os.sysconf("SC_CLK_TCK")
with open("/proc/uptime") as f: up = float(f.read().split()[0])
seen, out = set(), []
for line in ss.splitlines():
    cols = line.split()
    if len(cols) < 4: continue
    addr = cols[3]
    port = addr.rsplit(":", 1)[-1]
    for pid in re.findall(r"pid=(\d+)", line):
        if (port, pid) in seen: continue
        seen.add((port, pid))
        try:
            cwd = os.readlink("/proc/%s/cwd" % pid)
            with open("/proc/%s/cmdline" % pid, "rb") as f: argv = [a.decode(errors="replace") for a in f.read().split(b"\0") if a]
            with open("/proc/%s/stat" % pid) as f: start = int(f.read().rsplit(")", 1)[1].split()[19]) / ticks
        except Exception:
            continue
        out.append({"port": int(port), "addr": addr.rsplit(":", 1)[0], "pid": int(pid), "cwd": cwd, "argv": argv[:6],
                    "age": int(up - start), **facts(cwd)})
print(json.dumps({"listeners": out, "folders": {d: facts(d) for d in sys.argv[1:]}}))
`;
