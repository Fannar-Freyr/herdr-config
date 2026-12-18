// One local index for every view. Only numeric usage, tool categories and session
// metadata are retained, never prompts, tool arguments or responses.
export const COLLECT = String.raw`import glob, hashlib, json, math, os, sqlite3, sys, tempfile
from datetime import datetime
from bisect import bisect_right

request = json.loads(sys.argv[1])
now = request["now"]
daily = request.get("daily", False)
root = os.path.expanduser("~/.copilot/session-state")
base = os.path.expanduser("~/.cache")
archive = os.path.join(base, "herdr-ai-weeks")
if not os.path.isdir(root):
    sys.exit("Copilot CLI session directory not found")
os.makedirs(base, exist_ok=True)
os.umask(0o077)
db = sqlite3.connect(os.path.join(base, "herdr-ai-usage-v2.sqlite"), timeout=90)
db.executescript("""
CREATE TABLE IF NOT EXISTS files(
 id TEXT PRIMARY KEY, inode INTEGER, off INTEGER, mtime INTEGER, boundary BLOB,
 yaml_time INTEGER, info TEXT, bad INTEGER);
CREATE TABLE IF NOT EXISTS events(id TEXT, ts REAL, payload TEXT);
CREATE INDEX IF NOT EXISTS by_file ON events(id,ts);
CREATE INDEX IF NOT EXISTS by_time ON events(ts);
""")

def tool(name):
    if name in ("bash", "read_bash", "stop_bash", "list_bash", "powershell"): return "Shell"
    if name in ("view", "rg", "grep", "glob", "web_fetch", "search", "semantic_code_search", "lexical_code_search"): return "Read & search"
    if name in ("edit", "create", "apply_patch", "write"): return "Edits"
    return "Other tools"

def number(n):
    if type(n) not in (float, int) or not math.isfinite(n) or n < 0: raise ValueError
    return n

def record(line, info):
    e = json.loads(line)
    kind, data = e["type"], e.get("data") or {}
    if kind == "session.start":
        ctx = data.get("context") or {}
        info.update(start=ctx.get("cwd"), repo=ctx.get("repository") or ctx.get("gitRoot"))
        return
    if kind not in ("session.usage_record", "tool.execution_start"): return
    ts = datetime.fromisoformat(e["timestamp"].replace("Z", "+00:00")).timestamp()
    if kind == "tool.execution_start": return ts, tool(data.get("toolName"))
    u = data["usage"]
    usage = u.get("copilotUsage") or {}
    nano = usage.get("totalNanoAiu")
    tokens = [number(u.get(k) or 0) for k in ("inputTokens","outputTokens","cacheReadTokens","cacheWriteTokens")]
    parts = {}
    if nano is not None:
        number(nano)
        try:
            for d in usage.get("tokenDetails") or []:
                key = str(d.get("tokenType") or "other")
                parts[key] = parts.get(key, 0) + number(d["tokenCount"]) * number(d["costPerBatch"]) / number(d["batchSize"])
        except (KeyError, TypeError, ValueError, ZeroDivisionError, AttributeError):
            parts = {}
        if not parts or abs(sum(parts.values()) - nano) > len(parts): parts = {"unclassified": nano}
    return ts, [str(u.get("modelDisplayName") or u.get("model") or "Unknown model"), nano, tokens, parts, str(u.get("reasoningEffort") or "")]

def boundary(stream, off):
    stream.seek(max(0, off - 256))
    return hashlib.sha256(stream.read(min(off, 256))).digest()

def index(sid, folder, st, old):
    path = os.path.join(folder, "events.jsonl")
    yaml = os.path.join(folder, "workspace.yaml")
    try: stamp = os.stat(yaml).st_mtime_ns
    except OSError: stamp = 0
    inode, off, mtime, digest, prior, raw, bad = old or (None, 0, None, None, None, "{}", 0)
    info = json.loads(raw)
    reset = inode != st.st_ino or st.st_size < off or (st.st_size == off and mtime != st.st_mtime_ns)
    if request.get("refresh") and st.st_mtime >= start:
        reset = True
    if reset or st.st_size > off:
        with open(path, "rb") as stream:
            if reset or boundary(stream, off) != digest:
                db.execute("DELETE FROM events WHERE id=?", (sid,))
                off, bad, info, prior = 0, 0, {}, None
            stream.seek(off)
            for line in stream:
                if not line.endswith(b"\n"): break
                off += len(line)
                if b'"session.usage_record"' not in line and b'"session.start"' not in line and b'"tool.execution_start"' not in line: continue
                try:
                    item = record(line, info)
                    if item: db.execute("INSERT INTO events VALUES(?,?,?)", (sid, item[0], json.dumps(item[1])))
                except (ValueError, TypeError, KeyError, AttributeError, OverflowError):
                    bad += 1
            digest = boundary(stream, off)
    if stamp != prior:
        fields = {}
        if stamp:
            with open(yaml, encoding="utf8", errors="replace") as stream:
                for line in stream:
                    k, _, v = line.partition(": ")
                    if k not in ("repository", "git_root", "name", "cwd"): continue
                    v = v.strip()
                    if v.startswith(("|", ">")): v = next(stream, "").strip()
                    if v and v != "null": fields[k] = v.strip("'\"")
        info["workspace"] = fields
    row = (st.st_ino, off, st.st_mtime_ns, digest, stamp, json.dumps(info), bad)
    if old != row: db.execute("INSERT OR REPLACE INTO files VALUES(?,?,?,?,?,?,?,?)", (sid, *row))
    return bad

edges, previous = request["edges"], request["previous"]
start = min(previous[0], now - 3600) if daily else previous[0]
skipped = 0
# Serialize updates, including concurrent cold starts of the sidebar and a report.
with db:
    db.execute("BEGIN IMMEDIATE")
    known = {row[0]: row[1:] for row in db.execute("SELECT * FROM files")}
    for entry in os.scandir(root):
        sid = entry.name
        path = os.path.join(entry.path, "events.jsonl")
        try: st = os.stat(path)
        except FileNotFoundError: continue
        except OSError:
            skipped += 1
            known.pop(sid, None)
            continue
        old = known.pop(sid, None)
        if st.st_mtime < start and (not old or (old[0] == st.st_ino and old[2] == st.st_mtime_ns)): continue
        db.execute("SAVEPOINT file")
        try:
            bad = index(sid, entry.path, st, old)
            if st.st_mtime >= start: skipped += bad
        except OSError:
            db.execute("ROLLBACK TO file")
            skipped += 1
        db.execute("RELEASE file")
    for sid in known:
        db.execute("DELETE FROM events WHERE id=?", (sid,))
        db.execute("DELETE FROM files WHERE id=?", (sid,))

def live(sid):
    for lock in glob.glob(os.path.join(root, sid, "inuse.*.lock")):
        try:
            pid = int(lock.rsplit(".", 2)[-2])
            if pid > 0:
                os.kill(pid, 0)
                return True
        except (ValueError, OSError, OverflowError): pass
    return False

meta = {sid: json.loads(raw) for sid, raw in db.execute("SELECT id,info FROM files")}
def session(sid):
    info = meta.get(sid, {})
    w = info.get("workspace", {})
    cwd = w.get("cwd") or info.get("start")
    return dict(id=sid, name=w.get("name") or sid[:8], cwd=cwd, live=live(sid),
        repo=w.get("repository") or info.get("repo") or w.get("git_root") or cwd or "No repository", days={})

def add(counts, key, n=1):
    counts[key] = counts.get(key, 0) + n

def events(a, b):
    for sid, ts, payload in db.execute("SELECT id,ts,payload FROM events WHERE ts>=? AND ts<? ORDER BY ts", (a, b)):
        yield sid, ts, json.loads(payload)

def hour(ts, midnight):
    # Offsets come from the window, not the distro's possibly different timezone.
    return int((ts - midnight + sum(delta for at, delta in request["shifts"] if midnight < at <= ts)) // 3600)

def collect(bounds, stop, selected=None):
    rows = {}
    for sid, ts, item in events(bounds[0], min(stop, bounds[-1])):
        i = bisect_right(bounds, ts) - 1
        h = hour(ts, bounds[i])
        if selected is not None and h != selected: continue
        if sid not in rows: rows[sid] = session(sid)
        day = rows[sid]["days"].setdefault(str(i), dict(models={}, tools={}, first=ts, last=ts, active=0))
        gap = ts - day["last"]
        if gap <= 300: day["active"] += gap
        day["last"] = ts
        if isinstance(item, str):
            add(day["tools"], item)
            continue
        name, nano, tokens, costs, effort = item
        m = day["models"].setdefault(name, dict(calls=0, nano=0, missing=0, costs={}, tokens=[0]*4, hours={}, top=[], efforts={}, charges=[]))
        m["calls"] += 1
        for j, n in enumerate(tokens): m["tokens"][j] += n
        if nano is None:
            m["missing"] += 1
            continue
        m["nano"] += nano
        m["charges"].append(nano)
        add(m["hours"], str(h), nano)
        if effort: add(m["efforts"], effort, nano)
        for k, n in costs.items(): add(m["costs"], k, n)
        m["top"] = sorted(m["top"] + [[nano, ts]], reverse=True)[:3]
    return rows

def compact():
    rows, rolling, prior, missing = {}, 0, 0, 0
    for sid, ts, item in events(start, now + 0.001):
        if isinstance(item, str): continue
        name, nano, tokens, _, _ = item
        if ts >= now - 3600: rolling += nano or 0
        if ts < edges[0]:
            if ts < request["cutoff"]:
                prior += nano or 0
                missing += nano is None
            continue
        if sid not in rows: rows[sid] = dict(session(sid), hours={}, models={}, missing=0)
        s = rows[sid]
        s["missing"] += nano is None
        b = s["hours"].setdefault(str(hour(ts, edges[0])), [0]*6)
        for i, n in enumerate([nano or 0, *tokens, 1]): b[i] += n
        add(s["models"], name, nano or 0)
    return dict(sessions=list(rows.values()), rolling=rolling, previous=prior, priorMissing=missing, skipped=skipped)

def totals(rows):
    groups = {}
    for s in rows.values():
        for day, d in s["days"].items():
            for name, m in d["models"].items():
                g = groups.setdefault((day, s["repo"], name), dict(day=int(day), repo=s["repo"], model=name))
                for k in ("nano", "calls", "missing"): add(g, k, m[k])
    return list(groups.values())

def archived(bounds, rows, stop):
    restored = 0
    for monday in request["mondays"]:
        first = monday[0]
        if first >= stop or monday[-1] <= bounds[0]: continue
        for version in ("v2", "v1"):
            try:
                with open(os.path.join(archive, f"{version}-{first}.json")) as f: saved = json.load(f)
                if saved["edges"] != monday: continue
                for s in saved["report"]["sessions"]:
                    for k, day in s["days"].items():
                        a, b = monday[int(k):int(k)+2]
                        if a not in bounds[:-1] or b > stop: continue
                        i = str(bounds.index(a))
                        current = rows.get(s["id"], {}).get("days", {}).get(i)
                        if current and all(name in current["models"] and current["models"][name]["calls"] >= m["calls"]
                            and current["models"][name]["nano"] >= m["nano"] for name,m in day["models"].items()) and all(
                            current["tools"].get(name, 0) >= n for name,n in day["tools"].items()): continue
                        rows.setdefault(s["id"], dict(s, live=False, days={}))["days"][i] = day
                        restored += 1
                break
            except (OSError, ValueError, TypeError, KeyError, IndexError): pass
    return restored

def report():
    selected = request.get("hour")
    rows = collect(edges, now + 0.001, selected)
    before = collect(previous, request["cutoff"], selected)
    restored = 0
    if selected is None:
        restored = archived(edges, rows, now)
        archived(previous, before, request["cutoff"])
    result = dict(sessions=list(rows.values()), previous=totals(before), skipped=skipped, restored=restored)
    if not skipped and not restored and edges in request["mondays"] and now >= edges[-1] and selected is None:
        os.makedirs(archive, exist_ok=True)
        path = os.path.join(archive, f"v2-{edges[0]}.json")
        if not os.path.exists(path) or request.get("refresh"):
            with tempfile.NamedTemporaryFile(mode="w", dir=archive, delete=False) as tmp:
                json.dump(dict(edges=edges, report=result), tmp)
            os.replace(tmp.name, path)
    return result

print(json.dumps(compact() if daily else report(), separators=(",",":")))
`;
