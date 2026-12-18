const COSTS = { input: "Input", output: "Output", cache_read: "Cache reads", cache_write: "Cache writes", unclassified: "Unclassified" };
const sum = items => items.reduce((a, b) => a + b, 0);
const hours = () => Array(24).fill(0);
const ranked = map => [...map.values()].sort((a, b) => b.nano - a.nano || b.calls - a.calls);

function add(map, name, nano, calls) {
  if (!map.has(name)) map.set(name, { name, nano: 0, calls: 0 });
  const entry = map.get(name);
  entry.nano += nano;
  entry.calls += calls;
  return entry;
}

export function report(data, dates, filter) {
  const models = new Map(), repos = new Map(), costs = new Map();
  const activity = { "Model calls": 0, Shell: 0, "Read & search": 0, Edits: 0, "Other tools": 0 };
  const days = Array(dates.length - 1).fill(0), heat = days.map(hours), rows = [];
  let missing = 0, incomplete = false;
  for (const s of data.sessions) {
    if (filter.repo && filter.repo !== s.repo) continue;
    const split = new Map(), timeline = hours(), top = [], tools = {}, tokens = [0, 0, 0, 0];
    let first = Infinity, last = 0, active = 0, unpriced = 0, detailed = true;
    for (const [i, day] of Object.entries(s.days)) {
      if (filter.model && !day.models[filter.model]) continue;
      const entries = Object.entries(day.models).filter(([name]) => !filter.model || name === filter.model);
      days[i] += sum(entries.map(([, m]) => m.nano));
      if (filter.day !== null && Number(i) !== filter.day) continue;
      first = Math.min(day.first, first);
      last = Math.max(day.last, last);
      if (day.active === undefined) detailed = false;
      active += day.active ?? 0;
      for (const [name, count] of Object.entries(day.tools)) {
        activity[name] += count;
        tools[name] = (tools[name] ?? 0) + count;
      }
      for (const [name, m] of entries) {
        const model = add(models, name, m.nano, m.calls);
        model.tokens ??= [0, 0, 0, 0];
        model.charges ??= [];
        model.efforts ??= new Map();
        model.missing = (model.missing ?? 0) + m.missing;
        if (!m.tokens) model.partial = true;
        else m.tokens.forEach((n, j) => { model.tokens[j] += n; tokens[j] += n; });
        for (const n of m.charges ?? []) model.charges.push(n);
        for (const [effort, cost] of Object.entries(m.efforts ?? {})) add(model.efforts, effort, cost, 0);
        add(split, name, m.nano, m.calls);
        activity["Model calls"] += m.calls;
        unpriced += m.missing;
        for (const [key, n] of Object.entries(m.costs)) add(costs, COSTS[key] ?? key, n, 0);
        for (const [h, n] of Object.entries(m.hours ?? {})) {
          heat[i][h] += n;
          timeline[h] += n;
        }
        for (const [nano, ts] of m.top ?? []) top.push({ nano, ts, name });
      }
    }
    if (!last) continue;
    const nano = sum([...split.values()].map(m => m.nano));
    const calls = sum([...split.values()].map(m => m.calls));
    const repo = add(repos, s.repo, nano, calls);
    repo.missing = (repo.missing ?? 0) + unpriced;
    missing += unpriced;
    incomplete ||= !detailed;
    rows.push({ ...s, split: ranked(split), nano, calls, tools, timeline, tokens, last,
      top: top.sort((a, b) => b.nano - a.nano).slice(0, 3),
      active: detailed ? Math.round(active / 60) : null, minutes: Math.ceil((last - first) / 60) });
  }
  for (const m of models.values()) {
    const a = m.charges.sort((x, y) => x - y), mid = Math.floor(a.length / 2);
    if (!m.partial && a.length) m.median = (a[mid] + a[Math.floor((a.length - 1) / 2)]) / 2;
  }
  const previous = { nano: 0, calls: 0, missing: 0 };
  for (const p of data.previous) {
    if (filter.repo && filter.repo !== p.repo || filter.model && filter.model !== p.model ||
        filter.day !== null && filter.day !== p.day) continue;
    for (const k of Object.keys(previous)) previous[k] += p[k];
  }
  const total = sum(rows.map(r => r.nano));
  return { total, days, heat, activity, missing, incomplete, rows, previous,
    models: ranked(models), repos: ranked(repos), costs: ranked(costs) };
}
