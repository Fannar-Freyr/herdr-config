"""One inotify tree per WSL root. Herdr starts bounded, cancellable subscribers."""
import ctypes
from contextlib import suppress
import fcntl
import json
import os
import select
import struct
import subprocess
import sys
import time

libc = ctypes.CDLL(None, use_errno=True)
CREATE = 0x100
MOVED_TO = 0x80
MOVED_FROM = 0x40
DELETE = 0x200
IGNORED = 0x8000
OVERFLOW = 0x4000
IS_DIR = 0x40000000
MASK = 0x2 | 0x8 | MOVED_FROM | MOVED_TO | CREATE | DELETE | 0x400 | 0x800 | 0x01000000


def events(fd):
    buf = os.read(fd, 65536)
    pos = 0
    while pos < len(buf):
        wd, mask, _, size = struct.unpack_from("iIII", buf, pos)
        pos += 16
        name = os.fsdecode(buf[pos:pos + size].rstrip(b"\0"))
        pos += size
        yield wd, mask, name


def activity(fd, lease, end, previous):
    directory = os.path.expanduser("~/.local/state/herdr-filetree")
    os.makedirs(directory, exist_ok=True)
    if libc.inotify_add_watch(fd, os.fsencode(directory), MASK) < 0:
        raise OSError(ctypes.get_errno(), directory)
    while time.monotonic() < end and os.path.exists(lease):
        try:
            with open(os.path.join(directory, "activity.jsonl"), "rb") as stream:
                st = os.fstat(stream.fileno())
                offset = previous.get("offset", 0)
                # The bridge compacts in place. Check the previous boundary even if
                # the new file has already grown past the old offset.
                stream.seek(max(0, offset - 64))
                if str(st.st_ino) != previous.get("inode") or stream.read(min(offset, 64)).hex() != previous.get("tail"):
                    stream.seek(0)
                start = stream.tell()
                data = stream.read(1024 * 1024)
                data = data[:data.rfind(b"\n") + 1]
                if data:
                    offset = start + len(data)
                    stream.seek(max(0, offset - 64))
                    print(json.dumps({"cursor": {"inode": str(st.st_ino), "offset": offset,
                                                 "tail": stream.read(min(offset, 64)).hex()},
                                      "text": data.decode(errors="replace")}, ensure_ascii=False))
                    return
        except FileNotFoundError:
            pass
        while time.monotonic() < end and os.path.exists(lease):
            if select.select([fd], [], [], 2)[0]:
                if any(name in ("", "activity.jsonl") for _, _, name in events(fd)):
                    break


class Tree:
    def __init__(self, fd, root):
        self.fd = fd
        self.root = root
        self.dirs = {}
        self.git = os.path.basename(root) == ".git" or os.path.isfile(os.path.join(root, "HEAD"))
        self.skip = set()
        if not self.git:
            result = subprocess.run(["git", "-C", root, "ls-files", "-oi", "--exclude-standard",
                                     "--directory", "-z"], capture_output=True)
            self.skip = {os.path.join(root, os.fsdecode(p[:-1])) for p in result.stdout.split(b"\0") if p.endswith(b"/")}
        self.walk(root)
        if not self.dirs:
            raise OSError("Cannot watch root")

    def walk(self, top):
        for path, dirs, _ in os.walk(top):
            if len(self.dirs) >= 8000:
                sys.exit(3)
            wd = libc.inotify_add_watch(self.fd, os.fsencode(path), MASK)
            if wd < 0:
                if os.path.isdir(path):
                    raise OSError(ctypes.get_errno(), path)
                continue
            self.dirs[wd] = path
            if (path == self.root and self.git) or os.path.basename(path) == ".git":
                dirs[:] = [d for d in dirs if d in ("refs", "worktrees")]
            else:
                dirs[:] = [d for d in dirs if os.path.join(path, d) not in self.skip and
                           (d != ".git" or path == self.root)]

    def changes(self):
        paths = set()
        for wd, mask, name in events(self.fd):
            if mask & OVERFLOW:
                return None
            if mask & IGNORED:
                self.dirs.pop(wd, None)
                continue
            parent = self.dirs.get(wd)
            if not parent or (name.endswith(".lock") and (self.git or "/.git/" in parent + "/")):
                continue
            path = os.path.join(parent, name) if name else parent
            if name == ".gitignore" or path == self.root or (name == "exclude" and parent.endswith("/info")):
                return None
            if mask & IS_DIR:
                if mask & (MOVED_FROM | DELETE):
                    for key, old in list(self.dirs.items()):
                        if old == path or old.startswith(path + "/"):
                            libc.inotify_rm_watch(self.fd, key)
                            self.dirs.pop(key, None)
                if mask & (CREATE | MOVED_TO) and not os.path.islink(path):
                    if (self.git and parent == self.root) or os.path.basename(parent) == ".git":
                        if name not in ("refs", "worktrees"):
                            continue
                    elif not self.git and name != ".git" and subprocess.run(
                        ["git", "-C", self.root, "check-ignore", "-q", "--", os.path.relpath(path, self.root) + "/"],
                        capture_output=True
                    ).returncode == 0:
                        continue
                    self.walk(path)
            paths.add(path)
        return paths


def watch(fd, root, lease, end, target):
    # A second panel waits for ownership, using the same mailbox throughout.
    locks = os.path.expanduser("~/.cache/herdr-watches")
    os.makedirs(locks, mode=0o700, exist_ok=True)
    with open(os.path.join(locks, os.path.basename(target)), "a") as lock:
        while time.monotonic() < end and os.path.exists(lease):
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                time.sleep(1)
        else:
            return
        try:
            publish(fd, root, lease, end, target)
        finally:
            with suppress(OSError):
                os.unlink(target)


def publish(fd, root, lease, end, target):
    tree = Tree(fd, root)
    seq = 0
    paths = {root}
    while time.monotonic() < end and os.path.exists(lease):
        if paths:
            seq += 1
            tmp = lease + ".tmp"
            with open(tmp, "w") as stream:
                json.dump([root, os.path.basename(lease), seq, list(paths) if len(paths) <= 64 else [root]], stream)
            os.replace(tmp, target)
        if not select.select([fd], [], [], 1)[0]:
            paths = set()
            continue
        time.sleep(0.15)
        paths = tree.changes()
        if paths is None:
            return


if __name__ == "__main__":
    root, lease, arg = sys.argv[1:]
    end = time.monotonic() + 540
    fd = libc.inotify_init1(os.O_NONBLOCK | os.O_CLOEXEC)
    if fd < 0:
        raise OSError(ctypes.get_errno(), "inotify")
    try:
        if root == "--activity":
            activity(fd, lease, end, json.loads(arg))
        else:
            watch(fd, root, lease, end, arg)
    finally:
        # A hot reload can discard the JS task before its cleanup runs.
        for path in (lease, lease + ".tmp"):
            with suppress(OSError):
                os.unlink(path)
