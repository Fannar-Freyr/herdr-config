export function threads(connection) {
  const rows = connection?.nodes ?? [];
  const incomplete = !Array.isArray(connection?.nodes) || connection.totalCount !== rows.length ||
    rows.some(row => typeof row?.isResolved !== "boolean");
  return { unresolved: rows.filter(row => row?.isResolved === false).length, incomplete };
}

export function threadCount(pr) {
  return pr.incomplete ? (pr.unresolved ? `${pr.unresolved}+` : "?") : String(pr.unresolved);
}

export function threadTip(pr) {
  if (pr.incomplete) return `${pr.unresolved} unresolved in the available results (incomplete thread count)`;
  return `${pr.unresolved} unresolved review ${pr.unresolved === 1 ? "thread" : "threads"}`;
}

export function freshness(at, failed) {
  const stale = Boolean(failed || (at && Date.now() - at > 120000));
  const time = at ? new Date(at).toTimeString().slice(0, 8) : "never";
  const tip = `Last successful refresh: ${time}${failed ? " (refresh failed)" : stale ? " (stale)" : ""}`;
  return { stale, time, tip };
}
