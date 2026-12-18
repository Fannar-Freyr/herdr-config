// Calendar arithmetic belongs to the window. A WSL guest may have a different
// timezone, and moving a local date by one day isn't always 86,400 seconds.
export const RANGES = { today: "Today", yesterday: "Yesterday", work: "Workweek", week: "Week", month: "Month", rolling: "30 days", custom: "Custom" };
export const day = (d, n = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const monday = d => day(d, -(d.getDay() + 6) % 7);
const seconds = d => +d / 1000;
const list = (start, count) => Array.from({ length: count + 1 }, (_, i) => seconds(day(start, i)));
const length = (start, end) => Math.round((end - start) / 86400000);
export const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function customDates(from, to) {
  const parse = text => {
    const [y, m, d] = text.split("-").map(Number);
    const date = new Date(y, m - 1, d);
    return iso(date) === text ? date : null;
  };
  const start = parse(from), end = parse(to);
  if (!start || !end || end < start || end > new Date() || length(start, end) >= 92) return null;
  return [start, day(end, 1)];
}

export function period(range, offset = 0, custom = null, now = new Date()) {
  let start, prior, count, before;
  if (range === "month") {
    start = new Date(now.getFullYear(), now.getMonth() + offset, 1);
    prior = new Date(start.getFullYear(), start.getMonth() - 1, 1);
    count = new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate();
    before = length(prior, start);
  } else if (range === "work" || range === "week") {
    start = day(monday(now), offset * 7);
    prior = day(start, -7);
    count = range === "work" ? 5 : 7;
  } else {
    count = range === "rolling" ? 30 : range === "custom" ? length(...custom) : 1;
    start = range === "custom" ? day(custom[0], offset * count)
      : day(now, offset * count - count + 1 - Number(range === "yesterday"));
    prior = day(start, -count);
  }
  const edges = list(start, count), previous = list(prior, before ?? count);
  const dates = edges.map(s => new Date(s * 1000));
  const elapsed = length(start, day(now));
  const cutoff = elapsed >= count || elapsed >= previous.length - 1 ? previous.at(-1)
    : seconds(new Date(prior.getFullYear(), prior.getMonth(), prior.getDate() + elapsed,
      now.getHours(), now.getMinutes(), now.getSeconds(), now.getMilliseconds()));
  const mondays = [], shifts = [];
  for (let d = monday(prior); seconds(d) < edges.at(-1); d = day(d, 7)) mondays.push(list(d, 5));
  for (let d = prior; seconds(d) < edges.at(-1); d = day(d, 1)) {
    const delta = (d.getTimezoneOffset() - day(d, 1).getTimezoneOffset()) * 60;
    if (!delta) continue;
    let at = seconds(d);
    while (new Date(at * 1000).getTimezoneOffset() === d.getTimezoneOffset()) at += 60;
    shifts.push([at, delta]);
  }
  return { dates, edges, previous, cutoff, mondays, shifts, now: seconds(now) };
}
