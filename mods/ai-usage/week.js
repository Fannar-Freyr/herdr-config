// Windows supplies local midnight boundaries; the WSL process may use another timezone.
export const WEEK = String.raw`import glob, json, os, sys, tempfile
from datetime import datetime
from bisect import bisect_right

edges = list(map(int, sys.argv[1:7]))
past = edges[-1] <= datetime.now().timestamp()
cache = os.path.expanduser("~/.cache/herdr-ai-week.json")
if past:
    cache = os.path.expanduser(f"~/.cache/herdr-ai-weeks/v1-{edges[0]}.json")
    if "--refresh" not in sys.argv:
        try:
            with open(cache) as stream:
                snapshot = json.load(stream)
            if snapshot["edges"] == edges and isinstance(snapshot["report"]["sessions"], list):
                print(json.dumps(snapshot["report"]))
                sys.exit(0)
        except (OSError, ValueError, KeyError, TypeError):
            pass

root = os.path.expanduser("~/.copilot/session-state")
if not os.path.isdir(root):
    sys.exit("Copilot CLI session directory not found")
previous = {}
if not past:
    try:
        with open(cache) as stream:
            old = json.load(stream)
        if old["edges"] == edges:
            previous = old["files"]
    except (OSError, ValueError, KeyError, TypeError):
        pass

def tool(name):
    if name in ("bash", "read_bash", "stop_bash", "list_bash", "powershell"):
        return "Shell"
    if name in ("view", "rg", "grep", "glob", "web_fetch", "search", "semantic_code_search", "lexical_code_search"):
        return "Read & search"
    if name in ("edit", "create", "apply_patch", "write"):
        return "Edits"
    return "Other tools"

def add(counts, key, value=1):
    counts[key] = counts.get(key, 0) + value

def record(f, e):
    kind = e.get("type")
    data = e.get("data") or {}
    if kind == "session.start":
        ctx = data.get("context") or {}
        f["repo"] = ctx.get("repository") or ctx.get("gitRoot") or ctx.get("cwd")
        return
    if kind not in ("session.usage_record", "tool.execution_start"):
        return
    ts = datetime.fromisoformat(e["timestamp"].replace("Z", "+00:00")).timestamp()
    i = bisect_right(edges, ts) - 1
    if not 0 <= i < 5:
        return
    day = f["days"].setdefault(str(i), {"models": {}, "tools": {}, "first": ts, "last": ts})
    day["first"] = min(day["first"], ts)
    day["last"] = max(day["last"], ts)
    if kind == "tool.execution_start":
        add(day["tools"], tool(data.get("toolName")))
        return
    u = data["usage"]
    name = u.get("modelDisplayName") or u.get("model") or "Unknown model"
    model = day["models"].setdefault(name, {"calls": 0, "nano": 0, "missing": 0, "costs": {}})
    model["calls"] += 1
    usage = u.get("copilotUsage") or {}
    nano = usage.get("totalNanoAiu")
    if nano is None:
        model["missing"] += 1
        return
    model["nano"] += nano
    # Only attribute token costs when the rounded components reconcile with the recorded total.
    parts = {}
    for d in usage.get("tokenDetails") or []:
        if not d.get("batchSize") or d.get("costPerBatch") is None or d.get("tokenCount") is None:
            continue
        add(parts, d.get("tokenType") or "other", d["tokenCount"] * d["costPerBatch"] / d["batchSize"])
    if not parts or abs(sum(parts.values()) - nano) > len(parts):
        parts = {"unclassified": nano}
    for key, cost in parts.items():
        add(model["costs"], key, cost)

files = {}
skipped = 0
for path in glob.glob(os.path.join(root, "*", "events.jsonl")):
    folder = os.path.dirname(path)
    sid = os.path.basename(folder)
    try:
        st = os.stat(path)
        if st.st_mtime < edges[0]:
            continue
        f = previous.get(sid)
        if not f or f["inode"] != st.st_ino or st.st_size < f["off"] or (st.st_size == f["off"] and st.st_mtime_ns != f["mtime"]):
            f = {"inode": st.st_ino, "off": 0, "days": {}, "repo": None, "bad": 0}
        f["mtime"] = st.st_mtime_ns
        if st.st_size > f["off"]:
            with open(path, "rb") as stream:
                stream.seek(f["off"])
                for line in stream:
                    if not line.endswith(b"\n"):
                        break
                    f["off"] += len(line)
                    if not any(tag in line for tag in (b'"session.start"', b'"session.usage_record"', b'"tool.execution_start"')):
                        continue
                    try:
                        record(f, json.loads(line))
                    except (ValueError, KeyError, TypeError, AttributeError):
                        f["bad"] += 1
    except OSError:
        skipped += 1
        continue
    files[sid] = f
    skipped += f["bad"]
    if not f["days"]:
        continue
    try:
        with open(os.path.join(folder, "workspace.yaml")) as stream:
            for line in stream:
                key, _, val = line.partition(": ")
                if key not in ("repository", "name", "git_root", "cwd"):
                    continue
                val = val.strip()
                if val.startswith(("|", ">")):
                    val = next(stream, "").strip()
                if val and val != "null":
                    f[key] = val.strip("'\"")
    except OSError:
        pass

report = {"skipped": skipped, "sessions": [
    {"id": sid, "name": f.get("name") or sid[:8], "days": f["days"],
     "repo": f.get("repository") or f["repo"] or f.get("git_root") or f.get("cwd") or "No repository"}
    for sid, f in files.items() if f["days"]]}
if not past or not skipped:
    os.makedirs(os.path.dirname(cache), exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", dir=os.path.dirname(cache), delete=False) as tmp:
        payload = {"report": report} if past else {"files": files}
        json.dump({"edges": edges, **payload}, tmp)
    os.replace(tmp.name, cache)
print(json.dumps(report))
`;
