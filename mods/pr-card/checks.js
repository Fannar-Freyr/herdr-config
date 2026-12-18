// Keep skipped and cancelled distinct: the graph ignores skips, the strip shows cancellations.
export function checkResult(status, conclusion) {
  const value = String(conclusion || status || "").toLowerCase();
  if (["failure", "error", "timed_out", "action_required", "startup_failure"].includes(value)) return "fail";
  if (value === "cancelled" || value === "stale") return "cancelled";
  if (value === "skipped" || value === "neutral") return "skipped";
  if (value === "success") return "pass";
  if (["in_progress", "queued", "pending", "waiting", "requested", "expected"].includes(value)) return "running";
  return null;
}

export function checkState(c) {
  const result = checkResult(c.status || c.state, c.conclusion);
  return result === "cancelled" ? "fail" : result === "skipped" ? "pass" : result ?? "running";
}
