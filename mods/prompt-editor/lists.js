// Markdown list continuation, copied from file-editor/edit.js (`continued`).
// Enter was pressed in a list: `before` is the text it was pressed in, `text` what it left, with
// the cursor at `cursor`. Returns the edit that goes on with the list (the next number, an empty
// box), or that ends it when the item was empty; null when the line was not a list item.
export function continued(before, text, cursor) {
  const typed = text.length - before.length;
  if (typed < 1 || cursor < typed) return null;
  const at = cursor - typed;
  const broke = /^(\r?\n)([ \t]*)$/.exec(text.slice(at, cursor));
  if (!broke || text.slice(cursor) !== before.slice(at)) return null;
  const start = text.lastIndexOf("\n", at - 1) + 1;
  const m = /^([ \t]*)([-*+]|\d+[.)])( \[[ xX]\])?(?: (.*)|)$/.exec(text.slice(start, at));
  if (!m) return null;
  const [, indent, marker, box, rest = ""] = m;
  const after = text[cursor];
  if (!rest.trim() && (after === undefined || after === "\n" || after === "\r")) {
    return { range: { start, end: cursor }, insert: "", select: { start, end: start } };
  }
  const number = /^(\d+)([.)])$/.exec(marker);
  const from = at + broke[1].length;
  const item = (label, rest) => `${indent}${label}${box ? " [ ]" : ""} ${rest}`;
  const done = (label, end, tail) => {
    const lead = item(label, "");
    return { range: { start: from, end }, insert: lead + tail, select: { start: from + lead.length, end: from + lead.length } };
  };
  if (!number) return done(marker, cursor, "");
  // A numbered list counts on: the items under the new one each get the next number. They are
  // the lines that follow with the same indent and a number, with what belongs to them (deeper
  // lines, and a blank line when an item comes after it). A list numbered "1." all the way
  // down is left like that.
  const n = Number(number[1]), sibling = /^(\d+)([.)])( .*|)$/;
  const lineEnd = i => { const e = text.indexOf("\n", i); return e < 0 ? text.length : e; };
  const body = i => { const row = text.slice(i, lineEnd(i)); return row.endsWith("\r") ? row.slice(0, -1) : row; };
  const own = row => row.startsWith(indent) ? row.slice(indent.length) : null;
  const first = lineEnd(cursor);
  let out = "", kept = "", upTo = first, count = n + 1, same = false;
  for (let i = first + 1, seen = 0; i <= text.length; i = lineEnd(i) + 1) {
    const row = body(i), rest = own(row), m = rest === null ? null : sibling.exec(rest);
    if (m) {
      if (!seen++ && Number(m[1]) === n) { same = true; break; }
      kept += `\n${indent}${++count}${m[2]}${m[3]}${text[lineEnd(i) - 1] === "\r" ? "\r" : ""}`;
      out += kept; kept = ""; upTo = lineEnd(i);
    } else if (!row.trim() || (rest !== null && /^[ \t]/.test(rest))) kept += "\n" + text.slice(i, lineEnd(i));
    else break;
  }
  return done(`${same ? n : n + 1}${number[2]}`, upTo, text.slice(cursor, first) + out);
}
