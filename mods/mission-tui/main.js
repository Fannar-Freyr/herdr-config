import * as fs from "fs/promises";
import { View, div } from "gpui-kit";
import { machine } from "./machine.js";
import {
  agents,
  appHome,
  checking,
  exec,
  hc,
  layout,
  notify,
  run,
  settings,
  shared,
  terminals,
  theme,
} from "herdr";

const WIDGET_LABEL = "herdr.widget";
const WIDGET_VALUE = "mission-tui";
const PARENT_BLOCK_ID = "mission-tui";
const TERM_BLOCK_ID = "mission-tui-term";

async function launch(node) {
  let dir = appHome();
  if (settings()?.wsl && /^[A-Za-z]:/.test(dir)) {
    const result = await exec("wslpath", ["-u", dir.replace(/\\/g, "/")], { timeout: 5000 });
    if (result.code || !result.stdout.trim()) throw Error("Cannot locate Mission TUI in WSL");
    dir = result.stdout.trim();
  }
  return hc([
    "run", "--json", "--label", `${WIDGET_LABEL}=${WIDGET_VALUE}`,
    "--", node, `${dir}/tools/mission-tui/app.ts`,
  ]);
}

function findBlock(node, id) {
  if (!node || typeof node !== "object") return null;
  if (node.id === id) return node;
  if (Array.isArray(node.children)) {
    for (const c of node.children) {
      const hit = findBlock(c, id);
      if (hit) return hit;
    }
  }
  return null;
}

function buildSnapshot(config) {
  const t = theme();
  const agList = agents() ?? [];
  let working = 0, blocked = 0, done = 0, idle = 0;
  const list = [];
  for (const a of agList) {
    const st = a.status ?? "idle";
    if (st === "working") working++;
    else if (st === "blocked") blocked++;
    else if (st === "done") done++;
    else idle++;
    list.push({ name: a.program?.name ?? a.app ?? a.address ?? "agent", status: st });
  }

  const prMap = shared("ci.prs") ?? {};
  let prTotal = 0, prFailing = 0, prRunning = 0;
  const prItems = [];
  if (prMap && typeof prMap === "object") {
    for (const [url, v] of Object.entries(prMap)) {
      if (!v || typeof v !== "object") continue;
      prTotal++;
      const ci = String(v.s ?? "none");
      if (ci === "fail") prFailing++;
      else if (ci === "pending") prRunning++;
      const m = /\/([^/]+)\/pull\/(\d+)/.exec(url);
      const label = m ? `${m[1]}#${m[2]} ${ci}` : `${url.slice(-18)} ${ci}`;
      prItems.push({ label, ci });
    }
  }

  const jiraRaw = config.jira ? shared("jira.summary") : null;
  const jira = jiraRaw && typeof jiraRaw === "object"
    ? {
        total: Number(jiraRaw.total) || 0,
        active: Number(jiraRaw.active) || 0,
        blocked: Number(jiraRaw.blocked) || 0,
        items: Array.isArray(jiraRaw.items) ? jiraRaw.items.slice(0, 6) : [],
      }
    : { total: 0, active: 0, blocked: 0, items: [] };

  const radioRaw = shared("radio.feed");
  const radio = {
    seq: Number(radioRaw?.seq) || 0,
    kind: radioRaw?.current?.kind ?? null,
    text: radioRaw?.current?.text ?? radioRaw?.current?.summary ?? "",
  };

  return {
    copilot: config.agent === "copilot",
    dark: settings()?.dark !== false,
    theme: {
      background: t.background,
      surface: t.surface,
      border: t.border,
      foreground: t.foreground,
      muted: t.muted,
      dim: t.dim,
      accent: t.accent,
      working: t.working,
      blocked: t.blocked,
      done: t.done,
      ansi1: t.ansi1,
      ansi2: t.ansi2,
      ansi3: t.ansi3,
      ansi4: t.ansi4,
      ansi5: t.ansi5,
      ansi6: t.ansi6,
    },
    agents: { working, blocked, done, idle, total: agList.length, list: list.slice(0, 12) },
    prs: { total: prTotal, failing: prFailing, running: prRunning, review: 0, items: prItems.slice(0, 6) },
    jira,
    radio,
  };
}

export default class MissionTui extends View {
  init(_props, cx) {
    this.spawning = false;
    this.binding = false;
    this.lastJson = "";
    this.lastWriteAt = 0;
    this.width = 262;
    this.addr = null;
    if (checking()) return;
    cx.spawn(async cx => {
      this.config = await machine();
      if (this.config.error) return notify({ title: "Mission TUI", body: this.config.error, level: "error" });
      this.ensureTerminal(cx);
      this.syncState(cx);
      cx.timer.every(1500, (cx) => {
        this.ensureTerminal(cx);
        this.syncState(cx);
      });
    });
  }

  findRunning() {
    const all = terminals() ?? [];
    for (const t of all) {
      if (t?.state === "live" && t.labels?.[WIDGET_LABEL] === WIDGET_VALUE && t.address && !t.address.includes("/")) return t.address;
    }
    return null;
  }

  bindBlock(addr) {
    if (!addr || this.binding) return;
    const tree = layout();
    const blk = findBlock(tree, TERM_BLOCK_ID);
    if (blk && blk.content?.terminal === addr) return;
    this.binding = true;
    try {
      const copy = JSON.parse(JSON.stringify(tree));
      const target = findBlock(copy, TERM_BLOCK_ID);
      if (target) {
        target.content = { terminal: addr };
        run("layout.set", { layout: copy });
      } else {
        const parent = findBlock(copy, PARENT_BLOCK_ID);
        if (parent && Array.isArray(parent.children)) {
          parent.children.push({ id: TERM_BLOCK_ID, type: "block", content: { terminal: addr } });
          run("layout.set", { layout: copy });
        }
      }
    } catch { /* retry next tick */ }
    finally { this.binding = false; }
  }

  spawnFresh(cx) {
    if (this.spawning) return;
    this.spawning = true;
    cx.spawn(async (cx) => {
      cx.notify();
      try {
        const res = await launch(this.config.node);
        const text = typeof res === "string" ? res : res?.stdout ?? "";
        const parsed = JSON.parse(text);
        const addr = parsed?.address ?? parsed?.id ?? null;
        if (addr) {
          this.addr = addr;
          this.bindBlock(addr);
        }
      } catch { /* user can click restart */ }
      finally {
        this.spawning = false;
        cx.notify();
      }
    });
  }

  ensureTerminal(cx) {
    const existing = this.findRunning();
    if (existing) {
      this.addr = existing;
      this.bindBlock(existing);
      return;
    }
    this.spawnFresh(cx);
  }

  restart(cx) {
    if (this.spawning) return;
    const old = this.findRunning();
    this.spawning = true;
    cx.spawn(async (cx) => {
      cx.notify();
      try {
        // Spawn and bind the replacement FIRST so Herdr never prunes mission-tui-term.
        const res = await launch(this.config.node);
        const text = typeof res === "string" ? res : res?.stdout ?? "";
        const parsed = JSON.parse(text);
        const addr = parsed?.address ?? parsed?.id ?? null;
        if (addr) {
          this.addr = addr;
          this.bindBlock(addr);
        }
        if (addr && old && old !== addr) await hc(["kill", old]).catch(() => {});
      } catch { /* user can click restart */ }
      finally {
        this.spawning = false;
        cx.notify();
      }
    });
  }

  syncState(cx) {
    if (checking() || !this.config?.node) return;
    const snap = buildSnapshot(this.config);
    const json = JSON.stringify(snap);
    const now = Date.now();
    if (json === this.lastJson || now - this.lastWriteAt < 250) return;
    this.lastJson = json;
    this.lastWriteAt = now;
    const home = appHome();
    if (!home) return;
    const payload = JSON.stringify({ ts: now, ...snap });
    cx.spawn(async () => {
      try { await fs.writeFile(`${home}/data/mission-tui.json`, payload, "utf8"); } catch {}
    });
  }

  render(cx) {
    if (!checking()) {
      this.syncState(cx);
    }
    return div().id("mission-tui-hdr").size_full();
  }
}
