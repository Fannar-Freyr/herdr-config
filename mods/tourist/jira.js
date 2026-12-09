// LOCAL: the Jira ticket a PR or branch names, read with Atlassian's acli. See AGENTS.local.md.
import { exec } from "herdr";

const KEY = /\b([A-Z][A-Z0-9]{1,9}-\d+)\b/;

/** The ticket key in a PR title (right after the gitmoji), else in the branch name. Null when neither has one. */
export function jiraKey(title, branch) {
  const t = KEY.exec(title ?? "");
  if (t) return t[1];
  const b = KEY.exec(String(branch ?? "").toUpperCase().replace(/[_/]/g, " "));
  return b ? b[1] : null;
}

/** Atlassian document format to plain text: paragraphs and list items on their own lines. */
function adfText(node) {
  if (!node || typeof node !== "object") return "";
  if (node.type === "text") return node.text ?? "";
  if (node.type === "hardBreak") return "\n";
  if (node.type === "mention") return node.attrs?.text ?? "";
  const inner = (node.content ?? []).map(adfText).join("");
  if (node.type === "listItem") return `- ${inner.trim()}\n`;
  if (["paragraph", "heading", "codeBlock", "blockquote"].includes(node.type)) return `${inner.trim()}\n`;
  return inner;
}

/** `{ key, title, status, url, text }` for a ticket, or null when acli is missing or can't read it. */
export async function loadJira(key, on) {
  if (!key) return null;
  const script = `acli jira auth status 2>/dev/null | sed -n 's/.*Site: *//p'; echo '---'; acli jira workitem view "$1" --json --fields summary,description,status`;
  let r;
  try { r = await exec("sh", ["-c", script, "sh", key], { on, timeout: 20_000 }); } catch { return null; }
  const cut = r.stdout.indexOf("---");
  if (r.code !== 0 || cut < 0) return null;
  try {
    const site = r.stdout.slice(0, cut).trim();
    const f = JSON.parse(r.stdout.slice(cut + 3)).fields ?? {};
    const text = (typeof f.description === "string" ? f.description : adfText(f.description)).replace(/\n{3,}/g, "\n\n").trim();
    return { key, title: f.summary ?? "", status: f.status?.name ?? "", url: site ? `https://${site}/browse/${key}` : null, text: text.slice(0, 4000) };
  } catch { return null; }
}
