// watchFolder() for folders inside the WSL distro, where Herdr's own never fires in WSL mode.
// A python3 inotify watcher runs there until the first change (or 9 minutes) and prints what
// changed. Like Herdr's Linux watch it skips git-ignored folders and git's objects; of `.git`
// it watches HEAD, the index, refs and worktrees. `cancel()` writes the stop file it checks.
import { exec, settings } from "herdr";

const SCRIPT = String.raw`
import ctypes, os, select, struct, subprocess, sys, time
root, token, most = sys.argv[1], sys.argv[2], 8000
libc = ctypes.CDLL(None, use_errno=True)
fd = libc.inotify_init1(os.O_NONBLOCK | 0o2000000)
MASK = 0x2 | 0x8 | 0x40 | 0x80 | 0x100 | 0x200 | 0x400 | 0x800 | 0x01000000
wd = {}
def add(d):
    if len(wd) >= most: sys.exit(3)
    w = libc.inotify_add_watch(fd, d.encode(), MASK)
    if w >= 0: wd[w] = d
def tree(top, skip=()):
    for d, subs, _ in os.walk(top):
        add(d)
        subs[:] = [s for s in subs if s != ".git" and os.path.join(d, s) not in skip]
def gitdir(g):
    add(g)
    for sub in ("refs", "worktrees"):
        if os.path.isdir(os.path.join(g, sub)): tree(os.path.join(g, sub))
if os.path.basename(root.rstrip("/")) == ".git" or os.path.isfile(os.path.join(root, "HEAD")):
    gitdir(root)
else:
    r = subprocess.run(["git", "-C", root, "ls-files", "-oi", "--exclude-standard", "--directory", "-z"], capture_output=True)
    skip = {os.path.join(root, p.decode().rstrip("/")) for p in r.stdout.split(b"\0") if p.endswith(b"/")}
    tree(root, skip)
    if os.path.isdir(os.path.join(root, ".git")): gitdir(os.path.join(root, ".git"))
end, seen = time.time() + 540, []
while time.time() < end and not os.path.exists(token):
    if not select.select([fd], [], [], 2)[0]: continue
    while True:
        try: buf = os.read(fd, 65536)
        except BlockingIOError: break
        i = 0
        while i < len(buf):
            w, m, _, n = struct.unpack_from("iIII", buf, i)
            name = buf[i + 16:i + 16 + n].rstrip(b"\0").decode(errors="replace")
            i += 16 + n
            if name.endswith(".lock") or w not in wd: continue
            seen.append(os.path.join(wd[w], name) if name else wd[w])
        if seen: time.sleep(0.1)
    if seen: break
try: os.remove(token)
except OSError: pass
print("\n".join(dict.fromkeys(seen)))
`;

// A folder in the distro (not a Windows drive under /mnt), in WSL mode, on this machine.
export const inDistro = (dir, on) => Boolean(settings()?.wsl && !on && dir?.startsWith("/") && !dir.startsWith("/mnt/"));

export function distroWatch(dir) {
  const token = `/tmp/herdr-git-panel-stop-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const run = exec("python3", ["-c", SCRIPT, dir, token], { timeout: 600_000 }).then((r) => {
    if (r.code === 3) throw new Error("too many folders to watch");
    if (r.code !== 0) throw new Error(r.stderr.trim() || `exit ${r.code}`);
    return r.stdout.split("\n").filter(Boolean);
  });
  run.cancel = () => { exec("touch", [token]).catch(() => {}); };
  return run;
}
