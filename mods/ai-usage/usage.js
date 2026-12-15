// Reads Copilot CLI session logs (~/.copilot/session-state/*/events.jsonl) incrementally:
// a byte offset per file and hourly sums live in ~/.cache/herdr-ai-usage.json. Prints the
// sessions with usage since argv[1] (epoch seconds) as JSON.
export const SCRIPT = String.raw`import json, os, sys, glob
since = int(sys.argv[1])  # epoch seconds: local midnight
root = os.path.expanduser("~/.copilot/session-state")
cache_path = os.path.expanduser("~/.cache/herdr-ai-usage.json")
try:
    cache = json.load(open(cache_path))
    if cache.get("v") != 1: raise ValueError
except Exception:
    cache = {"v": 1, "files": {}}
files = cache["files"]
out = []
for path in glob.glob(os.path.join(root, "*", "events.jsonl")):
    try: st = os.stat(path)
    except OSError: continue
    sid = os.path.basename(os.path.dirname(path))
    f = files.get(sid)
    if f is None or st.st_size < f["off"]:
        f = files[sid] = {"off": 0, "hours": {}, "models": {}, "cwd": None, "name": None}
        # Untouched since before today: nothing in it counts, so start reading at its end.
        if st.st_mtime < since: f["off"] = st.st_size
    if st.st_mtime < since and f["off"] == st.st_size and not any(int(h) * 3600 >= since for h in f["hours"]):
        continue
    if st.st_size > f["off"]:
        with open(path, "rb") as fh:
            fh.seek(f["off"])
            for line in fh:
                if not line.endswith(b"\n"): break
                f["off"] += len(line)
                if b'"session.usage_record"' not in line and b'"session.start"' not in line: continue
                try: e = json.loads(line)
                except Exception: continue
                if e.get("type") == "session.start":
                    f["cwd"] = (e.get("data") or {}).get("context", {}).get("cwd") or f["cwd"]
                    continue
                if e.get("type") != "session.usage_record": continue
                u = e["data"]["usage"]
                ts = e.get("timestamp", "")
                try:
                    from datetime import datetime
                    h = str(int(datetime.fromisoformat(ts.replace("Z", "+00:00")).timestamp()) // 3600)
                except Exception: continue
                nano = (u.get("copilotUsage") or {}).get("totalNanoAiu") or 0
                b = f["hours"].setdefault(h, [0, 0, 0, 0, 0, 0])
                for i, v in enumerate([nano, u.get("inputTokens", 0), u.get("outputTokens", 0),
                                       u.get("cacheReadTokens", 0), u.get("cacheWriteTokens", 0), 1]):
                    b[i] += v or 0
                m = u.get("modelDisplayName") or u.get("model") or "?"
                mh = f["models"].setdefault(m, {})
                mh[h] = mh.get(h, 0) + nano
    # Old hours are never needed again; keep the cache small.
    keep = (since // 3600) - 24 * 7
    f["hours"] = {h: v for h, v in f["hours"].items() if int(h) >= keep}
    f["models"] = {m: {h: v for h, v in hs.items() if int(h) >= keep} for m, hs in f["models"].items()}
    today = {h: v for h, v in f["hours"].items() if int(h) * 3600 >= since}
    if not today: continue
    d = os.path.dirname(path)
    try:
        lines = open(os.path.join(d, "workspace.yaml")).read().split("\n")
        for i, l in enumerate(lines):
            if l.startswith("name: "):
                v = l[6:].strip()
                # A block scalar (|-, >): the name is on the indented line after.
                f["name"] = lines[i + 1].strip() if v[:1] in ("|", ">") and i + 1 < len(lines) else v.strip("'\"")
            elif l.startswith("cwd: ") and not f["cwd"]: f["cwd"] = l[5:].strip()
    except OSError: pass
    live = False
    for lock in glob.glob(os.path.join(d, "inuse.*.lock")):
        try:
            os.kill(int(lock.rsplit(".", 2)[-2]), 0); live = True
        except Exception: pass
    out.append({"id": sid, "cwd": f["cwd"], "name": f["name"], "live": live, "hours": today,
                "models": {m: sum(v for h, v in hs.items() if int(h) * 3600 >= since) for m, hs in f["models"].items()}})
files = {k: v for k, v in files.items() if os.path.exists(os.path.join(root, k))}
cache["files"] = files
os.makedirs(os.path.dirname(cache_path), exist_ok=True)
tmp = cache_path + ".tmp"
json.dump(cache, open(tmp, "w")); os.replace(tmp, cache_path)
print(json.dumps(out))
`;
