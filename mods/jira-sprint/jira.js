// Jira sprint data via Atlassian CLI (`acli`) and ADF-to-Markdown conversion.
import { exec } from "herdr";

const JQL = {
  mine: "assignee = currentUser() AND sprint in openSprints() ORDER BY status ASC, priority ASC, updated DESC",
  all: "sprint in openSprints() ORDER BY status ASC, priority ASC, updated DESC",
};

const SITE_RETRY_MS = 300000;
let cachedSite = null;
let siteFailedAt = 0;
let sitePending = null;

export async function fetchSite(on) {
  if (cachedSite) return cachedSite;
  if (siteFailedAt && Date.now() - siteFailedAt < SITE_RETRY_MS) return null;
  if (sitePending) return sitePending;
  sitePending = (async () => {
    try {
      const r = await exec("acli", ["jira", "auth", "status"], { on, timeout: 15000 });
      const m = /Site:\s*([^\s]+)/i.exec(r.stdout || "");
      if (m) {
        cachedSite = m[1].startsWith("http") ? m[1].replace(/\/+$/, "") : `https://${m[1].replace(/\/+$/, "")}`;
        siteFailedAt = 0;
        return cachedSite;
      }
    } catch {}
    siteFailedAt = Date.now();
    return null;
  })();
  try { return await sitePending; }
  finally { sitePending = null; }
}

export async function fetchActiveSprintName(boardUrl, on) {
  const m = /\/boards\/(\d+)/.exec(boardUrl ?? "");
  if (!m) return null;
  try {
    const r = await exec("acli", ["jira", "board", "list-sprints", "--id", m[1], "--state", "active", "--json"], { on, timeout: 15000 });
    if (r.code !== 0) return null;
    const data = JSON.parse(r.stdout || "{}");
    const active = (data.sprints ?? []).find((s) => s.state === "active") ?? data.sprints?.[0];
    return active?.name ? String(active.name).trim() : null;
  } catch {
    return null;
  }
}

export async function fetchSprint(scope = "mine", on) {
  const jql = JQL[scope] ?? JQL.mine;
  const r = await exec("acli", ["jira", "workitem", "search", "--jql", jql, "--json", "--limit", "50"], { on, timeout: 30000 });
  if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim().split("\n")[0] || `acli exited ${r.code}`);
  const raw = JSON.parse(r.stdout || "[]");
  return (Array.isArray(raw) ? raw : []).map((it) => {
    const f = it.fields ?? {};
    const st = f.status ?? {};
    return {
      key: it.key,
      summary: (f.summary ?? "").trim(),
      status: st.name ?? "Unknown",
      category: st.statusCategory?.key ?? "undefined",
      type: f.issuetype?.name ?? "Task",
      subtask: Boolean(f.issuetype?.subtask),
      priority: f.priority?.name ?? "Medium",
      assignee: f.assignee?.displayName ?? null,
    };
  });
}

export async function fetchDetail(key, on) {
  const fields = "summary,description,comment,priority,labels,status,issuetype,updated,assignee";
  const r = await exec("acli", ["jira", "workitem", "view", key, "--fields", fields, "--json"], { on, timeout: 30000 });
  if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim().split("\n")[0] || `acli exited ${r.code}`);
  const d = JSON.parse(r.stdout || "{}");
  const f = d.fields ?? {};
  const comments = (f.comment?.comments ?? []).slice(-6).reverse().map((c) => ({
    author: c.author?.displayName ?? "Unknown",
    created: c.created ?? "",
    body: adfToMarkdown(c.body),
  }));
  return {
    key: d.key ?? key,
    summary: (f.summary ?? "").trim(),
    status: f.status?.name ?? "Unknown",
    category: f.status?.statusCategory?.key ?? "undefined",
    type: f.issuetype?.name ?? "Task",
    priority: f.priority?.name ?? "Medium",
    assignee: f.assignee?.displayName ?? null,
    labels: f.labels ?? [],
    updated: f.updated ?? "",
    description: adfToMarkdown(f.description),
    comments,
  };
}

// Convert Atlassian Document Format (ADF) JSON into clean Markdown for TextView.markdown().
export function adfToMarkdown(node) {
  if (!node) return "";
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(adfToMarkdown).join("");

  const kids = (sep = "") => (node.content ?? []).map(adfToMarkdown).join(sep);

  switch (node.type) {
    case "doc":
      return kids("\n\n").replace(/\n{3,}/g, "\n\n").trim();
    case "paragraph":
      return kids();
    case "heading": {
      const lvl = Math.max(1, Math.min(6, Number(node.attrs?.level) || 3));
      return `${"#".repeat(lvl)} ${kids()}`;
    }
    case "text": {
      let s = node.text ?? "";
      for (const mk of node.marks ?? []) {
        if (mk.type === "code") s = `\`${s}\``;
        else if (mk.type === "strong") s = `**${s}**`;
        else if (mk.type === "em") s = `*${s}*`;
        else if (mk.type === "strike") s = `~~${s}~~`;
        else if (mk.type === "link" && mk.attrs?.href) s = `[${s}](${mk.attrs.href})`;
      }
      return s;
    }
    case "hardBreak":
      return "  \n";
    case "rule":
      return "---";
    case "bulletList":
      return (node.content ?? []).map((li) => `- ${adfToMarkdown(li).replace(/\n/g, "\n  ")}`).join("\n");
    case "orderedList":
      return (node.content ?? []).map((li, i) => `${i + 1}. ${adfToMarkdown(li).replace(/\n/g, "\n   ")}`).join("\n");
    case "listItem":
      return kids("\n");
    case "taskList":
      return (node.content ?? []).map((ti) => {
        const mark = ti.attrs?.state === "DONE" ? "x" : " ";
        return `- [${mark}] ${adfToMarkdown(ti).replace(/\n/g, "\n  ")}`;
      }).join("\n");
    case "taskItem":
      return kids(" ");
    case "blockquote":
      return kids("\n").split("\n").map((l) => `> ${l}`).join("\n");
    case "codeBlock": {
      const lang = node.attrs?.language ?? "";
      return `\`\`\`${lang}\n${kids()}\n\`\`\``;
    }
    case "panel":
      return kids("\n").split("\n").map((l) => `> ${l}`).join("\n");
    case "mention":
      return `**${node.attrs?.text ?? "@user"}**`;
    case "inlineCard":
    case "blockCard": {
      const url = node.attrs?.url ?? "";
      return url ? `[${url}](${url})` : "";
    }
    case "emoji":
      return node.attrs?.text ?? node.attrs?.shortName ?? "";
    case "status":
      return `\`${node.attrs?.text ?? ""}\``;
    case "table": {
      const rows = (node.content ?? []).map((r) =>
        (r.content ?? []).map((cell) => adfToMarkdown(cell).replace(/\n+/g, " ").trim()));
      if (!rows.length) return "";
      const head = `| ${rows[0].join(" | ")} |`;
      const sep = `| ${rows[0].map(() => "---").join(" | ")} |`;
      const body = rows.slice(1).map((r) => `| ${r.join(" | ")} |`).join("\n");
      return body ? `${head}\n${sep}\n${body}` : `${head}\n${sep}`;
    }
    case "tableRow":
    case "tableHeader":
    case "tableCell":
      return kids(" ");
    default:
      return kids();
  }
}

export function relativeTime(iso) {
  if (!iso) return "";
  const diff = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}
