import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { COLLECT } from "../mods/ai-usage/collector.js";
import { customDates, period } from "../mods/ai-usage/period.js";
import { report } from "../mods/ai-usage/report.js";

process.env.TZ = "Europe/Oslo";
const now = new Date(2026, 11, 18, 0, 30);
const daily = period("today", 0, null, now);
const usage = (at, nano, model = "A") => JSON.stringify({
  timestamp: new Date(at * 1000).toISOString(), type: "session.usage_record",
  data: { usage: { model, inputTokens: 10, copilotUsage: { totalNanoAiu: nano } } },
}) + "\n";

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), "herdr-usage-"));
  t.after(() => rmSync(home, { recursive: true }));
  const dir = join(home, ".copilot/session-state/one");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "events.jsonl");
  const read = (p = daily, options = { daily: true }) => JSON.parse(execFileSync("python3",
    ["-c", COLLECT, JSON.stringify({ ...p, ...options })], { env: { ...process.env, HOME: home, TZ: "UTC" } }));
  return { file, home, read };
}

test("incremental reads retry partial lines, isolate malformed records and notice replaced logs", t => {
  const { file, read } = fixture(t);
  const hit = usage(daily.now - 100, 21);
  writeFileSync(file, hit + hit.slice(0, -1));
  assert.equal(read().sessions[0].hours[0][0], 21);
  appendFileSync(file, '\n{"type":"session.usage_record","data":{}}\n' + usage(daily.now - 1));
  const result = read();
  assert.equal(result.skipped, 1);
  assert.equal(result.sessions[0].missing, 1);
  assert.equal(result.sessions[0].hours[0][0], 42);
  assert.deepEqual(read(), result);
  writeFileSync(file + ".new", usage(daily.now - 1, 12).repeat(5));
  renameSync(file + ".new", file);
  assert.equal(read().sessions[0].hours[0][0], 60);
  writeFileSync(file, usage(daily.now - 1, 17).repeat(6));
  assert.equal(read().sessions[0].hours[0][0], 102);
});

test("rolling spend crosses midnight without charging yesterday twice", t => {
  const { file, read } = fixture(t);
  writeFileSync(file, usage(daily.cutoff - 1, 5) + usage(daily.cutoff + 1, 10) +
    usage(daily.now - 2400, 20) + usage(daily.now - 5, 40));
  const result = read();
  assert.equal(result.rolling, 60);
  assert.equal(result.previous, 5);
  assert.equal(result.sessions[0].hours[0][0], 40);
  const hour = read(daily, { hour: 0 });
  assert.equal(report(hour, daily.dates, { day: null }).total, 40);
});

test("refresh retains a completed workweek after local logs disappear", t => {
  const { file, read, home } = fixture(t);
  const p = period("work", -1, null, now);
  writeFileSync(file, usage(p.edges[0], 8) + usage(p.edges[1], 12));
  read(p, {});
  const archive = join(home, `.cache/herdr-ai-weeks/v2-${p.edges[0]}.json`);
  const saved = readFileSync(archive, "utf8");
  rmSync(file);
  const data = read(p, { refresh: true });
  assert.equal(report(data, p.dates, { day: null }).total, 20);
  assert.equal(data.restored, 2);
  assert.equal(readFileSync(archive, "utf8"), saved);
});

test("filters, active time, cost statistics and hourly totals agree", t => {
  const { file, read } = fixture(t);
  const p = period("work", 0, null, now);
  writeFileSync(file, usage(p.edges[0], 10) + usage(p.edges[0] + 120, 20) +
    usage(p.edges[1], 60, "B") + usage(p.previous[0], 5));
  const data = read(p, {});
  const all = report(data, p.dates, { day: null });
  assert.equal(all.rows[0].active, 2);
  assert.equal(all.rows[0].minutes, 1440);
  assert.equal(all.heat.flat().reduce((a, b) => a + b), all.total);
  const filtered = report(data, p.dates, { model: "A", day: 0 });
  assert.equal(filtered.total, 30);
  assert.equal(filtered.models[0].median, 15);
  assert.equal(filtered.previous.nano, 5);
  assert.equal(filtered.rows[0].top[0].nano, 20);
});

test("local calendar cutoffs handle short days, leap months and invalid ranges", t => {
  const { file, read } = fixture(t);
  const spring = period("today", 0, null, new Date(2026, 2, 29, 10));
  assert.equal(spring.edges[1] - spring.edges[0], 23 * 3600);
  writeFileSync(file, usage(spring.edges[0] + 2 * 3600, 7));
  assert.equal(read(spring, { daily: true }).sessions[0].hours[3][0], 7);
  assert.equal(period("month", 0, null, new Date(2024, 1, 25)).edges.length, 30);
  assert.equal(customDates("2024-02-30", "2024-03-01"), null);
});
