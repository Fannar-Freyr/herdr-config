import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  createCanvas,
  drawCanvas,
  type Frame,
  matchesShortcut,
  runApp,
  text,
} from "tui";

// ---- State types ------------------------------------------------------------

interface ThemePalette {
  background: string;
  surface: string;
  border: string;
  foreground: string;
  muted: string;
  dim: string;
  accent: string;
  working: string;
  blocked: string;
  done: string;
  ansi1: string;
  ansi2: string;
  ansi3: string;
  ansi4: string;
  ansi5: string;
  ansi6: string;
}

interface AgentEntry {
  name: string;
  status: string;
}

interface BridgeState {
  ts: number;
  dark: boolean;
  theme: ThemePalette;
  agents: {
    working: number;
    blocked: number;
    done: number;
    idle: number;
    total: number;
    list: AgentEntry[];
  };
  radio: {
    seq: number;
    kind: string | null;
    text: string;
  };
}

const DEFAULT_THEME: ThemePalette = {
  background: "#071e35",
  surface: "#071e35",
  border: "#ffffff18",
  foreground: "#eeeeef",
  muted: "#929ba5",
  dim: "#5f6d7c",
  accent: "#81b9f2",
  working: "#f1c86b",
  blocked: "#ee798a",
  done: "#81b9f2",
  ansi1: "#ee798a",
  ansi2: "#83c7a3",
  ansi3: "#f1c86b",
  ansi4: "#81b9f2",
  ansi5: "#d49ee5",
  ansi6: "#79d0e0",
};

const STATE_PATH =
  process.env.HERDR_MISSION_STATE ||
  "/mnt/c/Users/fannar.kristinsson/.config/herdr-app/data/mission-tui.json";
const COPILOT_DIR = path.join(os.homedir(), ".copilot", "session-state");

// ---- Live data readers ------------------------------------------------------

let state: BridgeState = {
  ts: 0,
  dark: true,
  theme: { ...DEFAULT_THEME },
  agents: { working: 0, blocked: 0, done: 0, idle: 0, total: 0, list: [] },
  radio: { seq: 0, kind: null, text: "" },
};

let stateMtime = 0;
let lastRadioSeq = -1;
let burst = 0;      // 0..1 slowly decaying energy pulse from radio & Copilot events
let radioFlash = 0; // 0..1 decaying flash when agent radio fires
let smoothAct = 0;  // 0..1 gently slewed activity level (slow accel/decel)
let simTime = 0;    // integrated phase clock so speed changes never jump phase

function pollBridge() {
  try {
    const st = fs.statSync(STATE_PATH);
    if (st.mtimeMs === stateMtime) return;
    stateMtime = st.mtimeMs;
    const raw = JSON.parse(fs.readFileSync(STATE_PATH, "utf8"));
    const nextSeq = Number(raw?.radio?.seq) || 0;
    if (lastRadioSeq >= 0 && nextSeq !== lastRadioSeq) {
      burst = Math.min(1, burst + 0.35);
      radioFlash = 1;
    }
    lastRadioSeq = nextSeq;
    state = {
      ts: raw.ts ?? Date.now(),
      dark: raw.dark !== false,
      theme: { ...DEFAULT_THEME, ...(raw.theme ?? {}) },
      agents: raw.agents ?? state.agents,
      radio: {
        seq: nextSeq,
        kind: raw?.radio?.kind ?? null,
        text: raw?.radio?.text ?? "",
      },
    };
  } catch {
    // Bridge file not yet written or mid-write
  }
}

let tailFile = "";
let tailOffset = 0;
let lastScan = 0;

function pollCopilot() {
  const now = Date.now();
  try {
    if (now - lastScan > 3000 || !tailFile) {
      lastScan = now;
      const dirs = fs.readdirSync(COPILOT_DIR, { withFileTypes: true });
      let newestPath = "";
      let newestMtime = 0;
      for (const d of dirs) {
        if (!d.isDirectory()) continue;
        const f = path.join(COPILOT_DIR, d.name, "events.jsonl");
        try {
          const s = fs.statSync(f);
          if (s.mtimeMs > newestMtime) {
            newestMtime = s.mtimeMs;
            newestPath = f;
          }
        } catch {}
      }
      if (newestPath && newestPath !== tailFile) {
        tailFile = newestPath;
        tailOffset = fs.statSync(tailFile).size;
      }
    }
    if (!tailFile) return;
    const st = fs.statSync(tailFile);
    if (st.size < tailOffset) tailOffset = 0;
    if (st.size === tailOffset) return;
    const len = Math.min(st.size - tailOffset, 16384);
    const fd = fs.openSync(tailFile, "r");
    const buf = Buffer.allocUnsafe(len);
    fs.readSync(fd, buf, 0, len, tailOffset);
    fs.closeSync(fd);
    tailOffset += len;
    if (buf.toString("utf8").trim()) {
      burst = Math.min(1, burst + 0.22);
    }
  } catch {}
}

// ---- Color & canvas helpers -------------------------------------------------

const MODES = [
  "ECG", "EQ", "RADAR", "RAIN", "WARP",
  "LISSA", "HELIX", "ORBIT", "PEND", "KNOT", "CUBE", "HEX",
  "ORTHO", "ISO", "HIVE", "SNAKE", "TETRIS",
] as const;
let modeIndex = MODES.indexOf("TETRIS");
let pillText = "";
let pillUntil = 0;

const PALETTES: { name: string; colors: Partial<ThemeColors> | null }[] = [
  { name: "THEME", colors: null },
  {
    name: "SYNTH",
    colors: {
      accent: "#22e6ff",
      working: "#ff4fd8",
      blocked: "#ff4d6d",
      done: "#38f9d7",
      ansi2: "#38f9d7",
      ansi3: "#ffe047",
      ansi4: "#22e6ff",
      ansi5: "#ff4fd8",
      ansi6: "#b366ff",
    },
  },
  {
    name: "PRISM",
    colors: {
      accent: "#38bdf8",
      working: "#fbbf24",
      blocked: "#fb7185",
      done: "#34d399",
      ansi2: "#34d399",
      ansi3: "#fbbf24",
      ansi4: "#38bdf8",
      ansi5: "#e879f9",
      ansi6: "#2dd4bf",
    },
  },
  {
    name: "SUNSET",
    colors: {
      accent: "#ff7b54",
      working: "#ffd166",
      blocked: "#ff3d8b",
      done: "#2dd4bf",
      ansi2: "#2dd4bf",
      ansi3: "#ffd166",
      ansi4: "#ff7b54",
      ansi5: "#ff3d8b",
      ansi6: "#c084fc",
    },
  },
];
let paletteIndex = 0;

function activeTheme(): ThemeColors {
  const pal = PALETTES[paletteIndex]!;
  return pal.colors ? { ...state.theme, ...pal.colors } : state.theme;
}

const canvas = createCanvas("blocks");
let lastPoll = 0;

function hexToRgb(n: number): [number, number, number] {
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

function mixColor(a: number, b: number, t: number): number {
  const c = Math.max(0, Math.min(1, t));
  const [ar, ag, ab] = hexToRgb(a);
  const [br, bg, bb] = hexToRgb(b);
  const r = Math.round(ar + (br - ar) * c);
  const g = Math.round(ag + (bg - ag) * c);
  const bl = Math.round(ab + (bb - ab) * c);
  return (r << 16) | (g << 8) | bl;
}

function hexNum(hex: string | undefined, fallback: number, under?: number): number {
  if (!hex) return fallback;
  const s = hex.trim();
  const m8 = /^#([0-9a-fA-F]{6})([0-9a-fA-F]{2})$/.exec(s);
  if (m8 && under !== undefined) {
    return mixColor(under, parseInt(m8[1]!, 16), parseInt(m8[2]!, 16) / 255);
  }
  const m6 = /^#([0-9a-fA-F]{6})/.exec(s);
  return m6 ? parseInt(m6[1]!, 16) : fallback;
}

function statusColor(st: string): number {
  const th = activeTheme();
  if (st === "blocked") return hexNum(th.blocked, 0xee798a);
  if (st === "working") return hexNum(th.working, 0xf1c86b);
  if (st === "done") return hexNum(th.done, 0x81b9f2);
  return hexNum(th.dim, 0x5f6d7c);
}

function clearScanlines(w: number, h: number) {
  const bg = hexNum(state.theme.background, 0x071e35);
  canvas.rect(0, 0, w, h, bg);
}

// ---- Persistent view buffers ------------------------------------------------

const EQ_MAX = 16;
const eqLevels = new Float32Array(EQ_MAX);
const eqPeaks = new Float32Array(EQ_MAX);

const RAIN_MAX = 48;
const rainY = new Float32Array(RAIN_MAX);
const rainSpd = new Float32Array(RAIN_MAX);
const rainLen = new Uint8Array(RAIN_MAX);
let rainInit = false;

interface Star { x: number; y: number; z: number; }
const stars: Star[] = Array.from({ length: 36 }, (_, i) => ({
  x: Math.sin(i * 12.9898) * 1.4,
  y: Math.cos(i * 78.233) * 0.9,
  z: 0.15 + ((i * 0.618) % 1),
}));

// ---- 12 Agent-Reactive Views (8 tiles = 16px tall) --------------------------

// 1) ECG: Phosphor heartbeat monitor
function drawEcg(tSec: number, w: number, h: number) {
  clearScanlines(w, h);
  const th = activeTheme();
  const bg = hexNum(th.background, 0x071e35);
  const baseY = Math.floor(h * 0.62);

  const blocked = state.agents.blocked > 0;
  const working = state.agents.working;
  const primary = blocked
    ? hexNum(th.blocked, 0xee798a)
    : working > 0
      ? hexNum(th.working, 0xf1c86b)
      : state.agents.done > 0
        ? hexNum(th.done, 0x81b9f2)
        : hexNum(th.accent, 0x81b9f2);
  const headCol = mixColor(primary, hexNum(th.foreground, 0xffffff), 0.65);

  const sweep = Math.floor((tSec * 14) % Math.max(1, w));
  let prevY = baseY;
  for (let x = 0; x < w; x++) {
    const age = (sweep - x + w) % w;
    const fade = Math.max(0.15, 1 - age / Math.max(1, w));
    const phase = ((x / Math.max(1, w)) * 1.8 - tSec * 0.95) % 1;
    const p = phase < 0 ? phase + 1 : phase;
    let spike = 0;
    if (p > 0.12 && p < 0.18) spike = 0.22;
    else if (p >= 0.20 && p < 0.24) spike = -0.25;
    else if (p >= 0.24 && p < 0.30) spike = 0.92 + smoothAct * 0.15;
    else if (p >= 0.30 && p < 0.35) spike = -0.42;
    else if (p >= 0.42 && p < 0.50) spike = 0.28;
    if (blocked && p >= 0.54 && p < 0.60) spike = 0.85;
    if (working === 0 && !blocked && smoothAct < 0.12) spike *= 0.32;

    const y = Math.max(0, Math.min(h - 1, Math.round(baseY - spike * (h * 0.52))));
    const col = age < 2 ? headCol : mixColor(bg, primary, fade);
    if (x > 0 && age > 0) canvas.line(x - 1, prevY, x, y, col);
    else canvas.set(x, y, col);
    prevY = y;
  }
}

// 2) EQ: Chunky per-agent spectrum bars with peak caps
function drawEq(tSec: number, dtSec: number, w: number, h: number) {
  clearScanlines(w, h);
  const th = activeTheme();
  const fg = hexNum(th.foreground, 0xffffff);
  const list = state.agents.list;
  const bars = Math.min(EQ_MAX, Math.max(6, Math.floor((w + 1) / 3)));
  const gap = 1;
  const barW = Math.max(1, Math.floor((w - (bars - 1) * gap) / bars));
  const totalW = bars * barW + (bars - 1) * gap;
  const ox = Math.max(0, Math.floor((w - totalW) / 2));

  for (let i = 0; i < bars; i++) {
    const ag = list.length > 0 ? list[i % list.length]! : null;
    const st = ag?.status ?? "idle";
    const base = st === "blocked" ? 0.92 : st === "working" ? 0.68 : st === "done" ? 0.42 : 0.14;
    const osc = 0.52 + 0.48 * Math.sin(tSec * (2.6 + i * 0.55) + i * 1.4);
    const target = Math.min(1, base * osc + smoothAct * 0.25 * Math.abs(Math.cos(tSec * 4 + i)));
    const cur = eqLevels[i] ?? 0;
    eqLevels[i] = target > cur ? cur + (target - cur) * Math.min(1, dtSec * 8) : Math.max(0.06, cur - dtSec * 1.4);
    const pk = eqPeaks[i] ?? 0;
    eqPeaks[i] = eqLevels[i]! >= pk ? eqLevels[i]! : Math.max(eqLevels[i]!, pk - dtSec * 0.45);

    const fillH = Math.max(1, Math.round(eqLevels[i]! * (h - 1)));
    const peakY = Math.max(0, h - 1 - Math.round(eqPeaks[i]! * (h - 1)));
    const bx = ox + i * (barW + gap);
    const col = ag ? statusColor(st) : hexNum(th.accent, 0x81b9f2);
    const hi = mixColor(col, fg, 0.35);

    for (let dy = 0; dy < fillH; dy++) {
      const y = h - 1 - dy;
      const ratio = dy / Math.max(1, h - 1);
      canvas.rect(bx, y, barW, 1, ratio > 0.72 ? hi : col);
    }
    canvas.rect(bx, peakY, barW, 1, fg);
  }
}

// 3) RADAR: Sweeping phosphor radar with agent blips
function drawRadar(tSec: number, w: number, h: number) {
  clearScanlines(w, h);
  const th = activeTheme();
  const bg = hexNum(th.background, 0x071e35);
  const ringCol = hexNum(th.border, 0x1a3048, bg);
  const beamCol = state.agents.blocked > 0 ? hexNum(th.blocked, 0xee798a) : hexNum(th.working, 0xf1c86b);
  const fg = hexNum(th.foreground, 0xffffff);

  const cx = Math.floor(w / 2);
  const cy = Math.floor(h / 2);
  const r = Math.max(3, Math.min(cx - 1, cy - 1));

  for (const rad of [r, Math.max(2, Math.floor(r * 0.55))]) {
    for (let a = 0; a < 40; a++) {
      const ang = (a / 40) * Math.PI * 2;
      canvas.set(Math.round(cx + Math.cos(ang) * rad), Math.round(cy + Math.sin(ang) * rad), ringCol);
    }
  }

  const angle = (tSec * 1.55) % (Math.PI * 2);
  for (let tr = 5; tr >= 0; tr--) {
    const a = angle - tr * 0.14;
    const c = tr === 0 ? mixColor(beamCol, fg, 0.35) : mixColor(bg, beamCol, (6 - tr) / 7);
    canvas.line(cx, cy, Math.round(cx + Math.cos(a) * r), Math.round(cy + Math.sin(a) * r), c);
  }

  state.agents.list.forEach((a, i) => {
    const dist = a.status === "blocked" ? 0.35 : a.status === "working" ? 0.6 : a.status === "done" ? 0.78 : 0.92;
    const ang = (i * 2.399 + (a.status === "working" ? tSec * 0.35 : 0)) % (Math.PI * 2);
    const bx = Math.round(cx + Math.cos(ang) * r * dist);
    const by = Math.round(cy + Math.sin(ang) * r * dist);
    const col = a.status === "blocked" && Math.floor(tSec * 6) % 2 === 0 ? fg : statusColor(a.status);
    canvas.set(bx, by, col);
  });

  if (radioFlash > 0.05) {
    const pr = Math.round((1 - radioFlash) * r);
    for (let a = 0; a < 24; a++) {
      const ang = (a / 24) * Math.PI * 2;
      canvas.set(Math.round(cx + Math.cos(ang) * pr), Math.round(cy + Math.sin(ang) * pr), mixColor(bg, hexNum(th.accent, 0x81b9f2), radioFlash));
    }
  }
}

// 4) RAIN: Retro pixel rain reacting to agent speed & radio bursts
function drawRain(dtSec: number, w: number, h: number) {
  clearScanlines(w, h);
  const th = activeTheme();
  const bg = hexNum(th.background, 0x071e35);
  const fg = hexNum(th.foreground, 0xffffff);
  const cols = Math.min(RAIN_MAX, w);

  if (!rainInit) {
    rainInit = true;
    for (let i = 0; i < RAIN_MAX; i++) {
      rainY[i] = ((i * 7) % (h + 6)) - 3;
      rainSpd[i] = 4 + ((i * 13) % 9);
      rainLen[i] = 3 + (i % 5);
    }
  }

  const working = state.agents.working;
  const blocked = state.agents.blocked > 0;
  const speedMul = 0.45 + smoothAct * 0.65;
  const dropCol = blocked
    ? hexNum(th.blocked, 0xee798a)
    : working > 0
      ? hexNum(th.working, 0xf1c86b)
      : state.agents.done > 0
        ? hexNum(th.done, 0x81b9f2)
        : hexNum(th.accent, 0x81b9f2);
  const activeStep = working > 0 || blocked || burst > 0.2 ? 1 : 2;

  for (let x = 0; x < cols; x += activeStep) {
    rainY[x] = (rainY[x] ?? 0) + (rainSpd[x] ?? 6) * speedMul * dtSec;
    const len = rainLen[x] ?? 4;
    if (rainY[x]! - len > h) rainY[x] = -((x * 3) % 4);
    const head = Math.floor(rainY[x]!);
    for (let k = 0; k < len; k++) {
      const y = head - k;
      if (y < 0 || y >= h) continue;
      const c = k === 0 ? mixColor(dropCol, fg, 0.55) : mixColor(bg, dropCol, 1 - k / len);
      canvas.set(x, y, c);
    }
  }
}

// 5) WARP: Arcade hyperdrive starfield
function drawWarp(dtSec: number, w: number, h: number) {
  clearScanlines(w, h);
  const th = activeTheme();
  const bg = hexNum(th.background, 0x071e35);
  const fg = hexNum(th.foreground, 0xffffff);
  const working = state.agents.working;
  const blocked = state.agents.blocked > 0;
  const speed = 0.25 + smoothAct * 0.55;
  const tint = blocked
    ? hexNum(th.blocked, 0xee798a)
    : working > 0
      ? hexNum(th.working, 0xf1c86b)
      : hexNum(th.accent, 0x81b9f2);

  const cx = w / 2;
  const cy = h / 2;

  for (const s of stars) {
    const prevZ = s.z;
    s.z -= dtSec * speed;
    if (s.z <= 0.05) {
      s.z = 1;
      s.x = (Math.random() - 0.5) * 2.2;
      s.y = (Math.random() - 0.5) * 1.4;
      continue;
    }
    const sx = Math.round(cx + (s.x / s.z) * (w * 0.42));
    const sy = Math.round(cy + (s.y / s.z) * (h * 0.45));
    const px = Math.round(cx + (s.x / prevZ) * (w * 0.42));
    const py = Math.round(cy + (s.y / prevZ) * (h * 0.45));
    if (sx < 0 || sx >= w || sy < 0 || sy >= h) continue;
    const bright = 1 - s.z;
    const col = bright > 0.7 ? mixColor(tint, fg, 0.6) : mixColor(bg, tint, 0.25 + bright * 0.75);
    if (speed > 0.6 && px >= 0 && px < w && py >= 0 && py < h) {
      canvas.line(px, py, sx, sy, col);
    } else {
      canvas.set(sx, sy, col);
    }
  }
}

// 7) HELIX: Minimal slow 3D DNA double-helix with soft depth-faded rungs
function drawHelix(tSec: number, w: number, h: number) {
  clearScanlines(w, h);
  const th = activeTheme();
  const bg = hexNum(th.background, 0x071e35);
  const fg = hexNum(th.foreground, 0xffffff);
  const blocked = state.agents.blocked > 0;
  const working = state.agents.working;
  const col1 = blocked
    ? hexNum(th.blocked, 0xee798a)
    : working > 0
      ? hexNum(th.working, 0xf1c86b)
      : hexNum(th.accent, 0x81b9f2);
  const col2 = hexNum(th.ansi6, 0x79d0e0);
  const mid = (h - 1) / 2;
  const amp = Math.max(2, mid - 1.2);
  const phase = tSec * 0.65;

  // Sparse vertical rungs between the two strands
  for (let x = 2; x < w - 2; x += 4) {
    const u = (x / Math.max(1, w)) * Math.PI * 3.2 - phase;
    const y1 = Math.round(mid + Math.sin(u) * amp);
    const y2 = Math.round(mid - Math.sin(u) * amp);
    const depth = Math.abs(Math.sin(u));
    if (depth > 0.25 && Math.abs(y1 - y2) >= 2) {
      const rungCol = mixColor(bg, mixColor(col1, col2, 0.5), 0.22 + depth * 0.25);
      canvas.line(x, y1, x, y2, rungCol);
    }
  }

  // Two smooth sine strands with depth shading (front strand brighter)
  let py1 = Math.round(mid);
  let py2 = Math.round(mid);
  for (let x = 0; x < w; x++) {
    const u = (x / Math.max(1, w)) * Math.PI * 3.2 - phase;
    const s = Math.sin(u);
    const c = Math.cos(u);
    const y1 = Math.round(mid + s * amp);
    const y2 = Math.round(mid - s * amp);
    const b1 = 0.45 + 0.55 * (0.5 + 0.5 * c);
    const b2 = 0.45 + 0.55 * (0.5 - 0.5 * c);
    const c1 = b1 > 0.88 ? mixColor(col1, fg, (b1 - 0.88) / 0.12 * 0.5) : mixColor(bg, col1, b1);
    const c2 = b2 > 0.88 ? mixColor(col2, fg, (b2 - 0.88) / 0.12 * 0.5) : mixColor(bg, col2, b2);
    if (x > 0) {
      if (c >= 0) {
        canvas.line(x - 1, py2, x, y2, c2);
        canvas.line(x - 1, py1, x, y1, c1);
      } else {
        canvas.line(x - 1, py1, x, y1, c1);
        canvas.line(x - 1, py2, x, y2, c2);
      }
    }
    py1 = y1;
    py2 = y2;
  }
}

// 8) ORBIT: Minimal tilted orbital rings with calm gliding satellites
function drawOrbit(tSec: number, w: number, h: number) {
  clearScanlines(w, h);
  const th = activeTheme();
  const bg = hexNum(th.background, 0x071e35);
  const fg = hexNum(th.foreground, 0xffffff);
  const blocked = state.agents.blocked > 0;
  const working = state.agents.working;
  const col1 = blocked
    ? hexNum(th.blocked, 0xee798a)
    : working > 0
      ? hexNum(th.working, 0xf1c86b)
      : hexNum(th.accent, 0x81b9f2);
  const col2 = hexNum(th.ansi5, 0xd49ee5);
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const rx = Math.max(4, cx - 1.5);
  const ry = Math.max(2.5, cy - 1);

  const rings = [
    { tilt: 0.28 + Math.sin(tSec * 0.15) * 0.12, sx: rx, sy: ry * 0.85, col: col1, spd: 0.55 },
    { tilt: -0.32 - Math.cos(tSec * 0.12) * 0.12, sx: rx * 0.82, sy: ry, col: col2, spd: -0.42 },
  ];

  const steps = 120;
  for (const r of rings) {
    const ct = Math.cos(r.tilt);
    const st = Math.sin(r.tilt);
    const satAng = tSec * r.spd;
    let px = 0;
    let py = 0;
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const ex = Math.cos(a) * r.sx;
      const ey = Math.sin(a) * r.sy;
      const x = Math.round(cx + ex * ct - ey * st);
      const y = Math.round(cy + (ex * st + ey * ct) * 0.72);
      const glow = Math.pow(0.5 + 0.5 * Math.cos(a - satAng), 5);
      const c = mixColor(bg, r.col, 0.26 + glow * 0.65);
      if (i > 0) canvas.line(px, py, x, y, c);
      px = x;
      py = y;
    }
    // Bright satellite dot
    const sx = Math.cos(satAng) * r.sx;
    const sy = Math.sin(satAng) * r.sy;
    const dx = Math.round(cx + sx * ct - sy * st);
    const dy = Math.round(cy + (sx * st + sy * ct) * 0.72);
    canvas.set(dx, dy, mixColor(r.col, fg, 0.65));
  }

  // Quiet center star
  const core = mixColor(col1, fg, 0.4 + 0.2 * Math.sin(tSec * 1.4));
  canvas.set(Math.round(cx), Math.round(cy), core);
}

// 9) PEND: Minimalist pendulum wave — staggered harmonic dots & faint strings
function drawPend(tSec: number, w: number, h: number) {
  clearScanlines(w, h);
  const th = activeTheme();
  const bg = hexNum(th.background, 0x071e35);
  const fg = hexNum(th.foreground, 0xffffff);
  const blocked = state.agents.blocked > 0;
  const working = state.agents.working;
  const col1 = blocked
    ? hexNum(th.blocked, 0xee798a)
    : working > 0
      ? hexNum(th.working, 0xf1c86b)
      : hexNum(th.accent, 0x81b9f2);
  const col2 = hexNum(th.ansi6, 0x79d0e0);

  const count = Math.max(7, Math.min(13, Math.floor(w / 3)));
  const spanW = w - 4;
  const midY = (h - 1) / 2;
  const amp = Math.max(2, midY - 1.5);

  let prevX = 0;
  let prevY = 0;
  for (let i = 0; i < count; i++) {
    const frac = count > 1 ? i / (count - 1) : 0.5;
    const x = Math.round(2 + frac * spanW);
    const freq = 0.55 + i * 0.085;
    const s = Math.sin(tSec * freq);
    const y = Math.round(midY + s * amp);
    const c = mixColor(col2, col1, frac);

    // Faint vertical tether from center axis
    canvas.line(x, Math.round(midY), x, y, mixColor(bg, c, 0.28));
    // Soft connecting thread between adjacent bobs
    if (i > 0) canvas.line(prevX, prevY, x, y, mixColor(bg, c, 0.5));
    // Glowing bob
    canvas.set(x, y, mixColor(c, fg, 0.45));
    prevX = x;
    prevY = y;
  }
}

// 10) KNOT: Minimalist rotating 3-petal trefoil curve with gentle traveling glow
function drawKnot(tSec: number, w: number, h: number) {
  clearScanlines(w, h);
  const th = activeTheme();
  const bg = hexNum(th.background, 0x071e35);
  const fg = hexNum(th.foreground, 0xffffff);
  const blocked = state.agents.blocked > 0;
  const working = state.agents.working;
  const col1 = blocked
    ? hexNum(th.blocked, 0xee798a)
    : working > 0
      ? hexNum(th.working, 0xf1c86b)
      : hexNum(th.accent, 0x81b9f2);
  const col2 = hexNum(th.ansi5, 0xd49ee5);

  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const rx = Math.max(3, Math.min(cx - 1.5, (cy - 0.8) * 1.65));
  const ry = Math.max(2.5, cy - 0.8);
  const rot = tSec * 0.25;
  const head = tSec * 0.75;

  const steps = 160;
  let px = 0;
  let py = 0;
  for (let i = 0; i <= steps; i++) {
    const u = (i / steps) * Math.PI * 2;
    const r = 0.64 + 0.36 * Math.cos(3 * u);
    const a = u + rot;
    const x = Math.round(cx + Math.cos(a) * r * rx);
    const y = Math.round(cy + Math.sin(a) * r * ry);
    const glow = Math.pow(0.5 + 0.5 * Math.cos(u - head), 3);
    const base = mixColor(col2, col1, 0.5 + 0.5 * Math.sin(3 * u));
    const c = glow > 0.72
      ? mixColor(base, fg, (glow - 0.72) / 0.28 * 0.6)
      : mixColor(bg, base, 0.4 + glow * 0.6);
    if (i > 0) canvas.line(px, py, x, y, c);
    else canvas.set(x, y, c);
    px = x;
    py = y;
  }
}

// 6) LISSA: Mathematical — Lissajous harmonic attractor with phosphor trail
function drawLissa(tSec: number, w: number, h: number) {
  clearScanlines(w, h);
  const th = activeTheme();
  const bg = hexNum(th.background, 0x071e35);
  const fg = hexNum(th.foreground, 0xffffff);
  const blocked = state.agents.blocked > 0;
  const working = state.agents.working;
  const col = blocked
    ? hexNum(th.blocked, 0xee798a)
    : working > 0
      ? hexNum(th.working, 0xf1c86b)
      : hexNum(th.accent, 0x81b9f2);
  const col2 = hexNum(th.ansi6, 0x79d0e0);

  // Simple coprime 2:1 ratio (figure-8 ribbon) — clean on a narrow 8-row canvas
  const a = 2;
  const b = 1;
  const delta = tSec * 0.35;
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const rx = Math.max(2, cx - 1);
  const ry = Math.max(2, cy - 0.8);

  const steps = 160;
  const span = Math.PI * 2;
  const headPhase = tSec * 0.85;
  let px = 0;
  let py = 0;
  for (let i = 0; i <= steps; i++) {
    const u = (i / steps) * span;
    const jitter = blocked ? Math.sin(u * 9 + tSec * 4) * 0.04 : 0;
    const x = Math.round(cx + Math.sin(a * u + delta + jitter) * rx);
    const y = Math.round(cy + Math.sin(b * u) * ry);
    // Gentle traveling highlight around the full closed curve (no dark gap)
    const wave = 0.5 + 0.5 * Math.cos(u - headPhase);
    const glow = Math.pow(wave, 3);
    const baseCol = mixColor(col2, col, 0.5 + 0.5 * Math.sin(u + delta));
    const c = glow > 0.72
      ? mixColor(baseCol, fg, (glow - 0.72) / 0.28 * 0.65)
      : mixColor(bg, baseCol, 0.42 + glow * 0.58);
    if (i > 0) canvas.line(px, py, x, y, c);
    else canvas.set(x, y, c);
    px = x;
    py = y;
  }
}

// 11) CUBE: Geometric — 3D rotating wireframe cube + pulsing inner core
const CUBE_VERTS: [number, number, number][] = [
  [-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1],
  [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1],
];
const CUBE_EDGES: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 0],
  [4, 5], [5, 6], [6, 7], [7, 4],
  [0, 4], [1, 5], [2, 6], [3, 7],
];

function drawCubeCore(tSec: number, w: number, h: number, orthographic: boolean) {
  clearScanlines(w, h);
  const th = activeTheme();
  const bg = hexNum(th.background, 0x071e35);
  const fg = hexNum(th.foreground, 0xffffff);
  const blocked = state.agents.blocked > 0;
  const working = state.agents.working;
  const edgeCol = blocked
    ? hexNum(th.blocked, 0xee798a)
    : working > 0
      ? hexNum(th.working, 0xf1c86b)
      : hexNum(th.accent, 0x81b9f2);
  const sphereCol = hexNum(th.ansi5, 0xd49ee5);

  const ax = tSec * 0.56;
  const ay = tSec * 0.84;
  const az = tSec * 0.3;
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const scale = Math.min(w, h) * (orthographic ? 0.25 : 0.24);

  const project = (v: [number, number, number]): [number, number, number] => {
    let [x, y, z] = v;
    // Rotate X
    let ny = y * Math.cos(ax) - z * Math.sin(ax);
    let nz = y * Math.sin(ax) + z * Math.cos(ax);
    y = ny; z = nz;
    // Rotate Y
    let nx = x * Math.cos(ay) + z * Math.sin(ay);
    nz = -x * Math.sin(ay) + z * Math.cos(ay);
    x = nx; z = nz;
    // Rotate Z
    nx = x * Math.cos(az) - y * Math.sin(az);
    ny = x * Math.sin(az) + y * Math.cos(az);
    x = nx; y = ny;
    const persp = orthographic ? 1 : 4.2 / (4.2 - z);
    return [Math.round(cx + x * persp * scale), Math.round(cy + y * persp * scale), z];
  };

  const drawEdges = (edges: { a: number; b: number; z: number }[]) => {
    for (const { a, b, z } of edges) {
      const [x1, y1] = pts[a]!;
      const [x2, y2] = pts[b]!;
      const depth = Math.max(0, Math.min(1, (z + 1.5) / 3));
      const c = mixColor(bg, edgeCol, 0.35 + depth * 0.65);
      canvas.line(x1, y1, x2, y2, c);
    }
  };

  // Single wireframe cube sorted back-to-front with a shaded center sphere at z = 0
  const pts = CUBE_VERTS.map(project);
  const sortedEdges = CUBE_EDGES
    .map(([a, b]) => ({ a, b, z: (pts[a]![2] + pts[b]![2]) / 2 }))
    .sort((e1, e2) => e1.z - e2.z);

  drawEdges(sortedEdges.filter((e) => e.z < 0));

  // Small glowing 3D-shaded sphere sitting in the middle of the cube
  const baseR = Math.max(1.8, scale * 0.36);
  const breath = 0.5 + 0.5 * Math.sin(tSec * 2.4);
  const rSphere = orthographic ? baseR * (0.72 + 0.56 * breath) : baseR;
  const pulse = orthographic
    ? (0.68 + 0.62 * breath + radioFlash * 0.2)
    : (0.88 + 0.12 * Math.sin(tSec * 2.4) + radioFlash * 0.2);
  const rGlow = rSphere * 2.35 * pulse;
  const gXMin = Math.max(0, Math.floor(cx - rGlow));
  const gXMax = Math.min(w - 1, Math.ceil(cx + rGlow));
  const gYMin = Math.max(0, Math.floor(cy - rGlow));
  const gYMax = Math.min(h - 1, Math.ceil(cy + rGlow));
  for (let y = gYMin; y <= gYMax; y++) {
    for (let x = gXMin; x <= gXMax; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const d = Math.hypot(dx, dy);
      if (d > rGlow) continue;
      if (d <= rSphere) {
        const nx = dx / rSphere;
        const ny = dy / rSphere;
        const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
        const diffuse = Math.max(0, -0.4 * nx - 0.5 * ny + 0.75 * nz);
        const coreGlow = Math.pow(nz, 1.4) * 0.55 + Math.pow(diffuse, 3) * 0.55;
        const lift = orthographic ? 0.1 + 0.35 * breath : 0.25;
        const c = mixColor(sphereCol, fg, Math.min(0.96, lift + coreGlow));
        canvas.set(x, y, c);
      } else {
        const falloff = Math.pow(1 - (d - rSphere) / (rGlow - rSphere), 2.1);
        const halo = falloff * ((orthographic ? 0.24 + 0.46 * breath : 0.48) + radioFlash * 0.22);
        if (halo > 0.04) {
          canvas.set(x, y, mixColor(bg, sphereCol, Math.min(0.9, halo)));
        }
      }
    }
  }

  drawEdges(sortedEdges.filter((e) => e.z >= 0));
  for (const [vx, vy, vz] of pts) {
    if (vz > 0.2) canvas.set(vx, vy, mixColor(edgeCol, fg, 0.65));
  }
}

function drawCube(tSec: number, w: number, h: number) {
  drawCubeCore(tSec, w, h, false);
}

// 13) ORTHO: Single wireframe cube + center sphere in orthographic projection
function drawOrtho(tSec: number, w: number, h: number) {
  drawCubeCore(tSec, w, h, true);
}

function fillPoly(pts: [number, number][], color: number, w: number, h: number) {
  let minY = h - 1;
  let maxY = 0;
  for (const [, y] of pts) {
    if (y < minY) minY = Math.max(0, Math.floor(y));
    if (y > maxY) maxY = Math.min(h - 1, Math.ceil(y));
  }
  const n = pts.length;
  for (let y = minY; y <= maxY; y++) {
    const sy = y + 0.5;
    const xs: number[] = [];
    for (let i = 0; i < n; i++) {
      const [x1, y1] = pts[i]!;
      const [x2, y2] = pts[(i + 1) % n]!;
      if ((y1 <= sy && y2 > sy) || (y2 <= sy && y1 > sy)) {
        xs.push(x1 + ((sy - y1) * (x2 - x1)) / (y2 - y1));
      }
    }
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const x0 = Math.max(0, Math.ceil(xs[i]! - 0.5));
      const x1 = Math.min(w - 1, Math.floor(xs[i + 1]! + 0.5));
      for (let x = x0; x <= x1; x++) canvas.set(x, y, color);
    }
  }
}

// 14) ISO: Isometric 3D scene — Floating voxel island with waterfall, tower & orbiting crystal
function drawIso(tSec: number, w: number, h: number) {
  clearScanlines(w, h);
  const th = activeTheme();
  const bg = hexNum(th.background, 0x071e35);
  const fg = hexNum(th.foreground, 0xffffff);
  const grass = hexNum(th.ansi2, 0x73c991);
  const water = hexNum(th.ansi4, 0x81b9f2);
  const stone = hexNum(th.dim, 0x6b7a8c);
  const tower = state.agents.blocked > 0
    ? hexNum(th.blocked, 0xee798a)
    : state.agents.working > 0
      ? hexNum(th.working, 0xf1c86b)
      : hexNum(th.accent, 0x81b9f2);
  const crystal = hexNum(th.ansi5, 0xd49ee5);

  const bob = Math.sin(tSec * 0.9) * 0.9;
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2 + h * 0.08 + bob;
  const tw = Math.min(w, h) * 0.11;
  const thIso = tw * 0.5;
  const vz = tw * 0.95;

  const drawBlock = (gx: number, gy: number, gz: number, color: number, bright = 1) => {
    const bx = cx + (gx - gz) * tw;
    const by = cy + (gx + gz) * thIso - gy * vz;
    const ty = by - vz;
    const leftC = mixColor(bg, color, 0.42 * bright);
    const rightC = mixColor(bg, color, 0.68 * bright);
    const topC = mixColor(color, fg, Math.min(0.75, 0.18 * bright));

    fillPoly([[bx - tw, ty], [bx, ty + thIso], [bx, by + thIso], [bx - tw, by]], leftC, w, h);
    fillPoly([[bx, ty + thIso], [bx + tw, ty], [bx + tw, by], [bx, by + thIso]], rightC, w, h);
    fillPoly([[bx, ty - thIso], [bx + tw, ty], [bx, ty + thIso], [bx - tw, ty]], topC, w, h);
  };

  type Voxel = { x: number; y: number; z: number; col: number; bright?: number };
  const voxels: Voxel[] = [];

  // Tapered rocky underside of the floating island
  voxels.push({ x: 0, y: -2, z: 0, col: stone, bright: 0.75 });
  for (let gx = -1; gx <= 1; gx++) {
    for (let gz = -1; gz <= 1; gz++) {
      if (Math.abs(gx) + Math.abs(gz) <= 1) {
        voxels.push({ x: gx, y: -1, z: gz, col: stone, bright: 0.88 });
      }
    }
  }

  // Main 4x4 island deck (grass + river channel on z = 1)
  for (let gx = -1; gx <= 2; gx++) {
    for (let gz = -1; gz <= 2; gz++) {
      const isRiver = (gx === 1 && gz >= 0) || (gx === 2 && gz === 1);
      voxels.push({
        x: gx - 0.5,
        y: 0,
        z: gz - 0.5,
        col: isRiver ? water : grass,
        bright: isRiver ? 1.15 : 1.0,
      });
    }
  }

  // Small stepped lighthouse/tower on the back-left corner
  voxels.push({ x: -1.5, y: 1, z: -1.5, col: stone, bright: 1.05 });
  voxels.push({ x: -1.5, y: 2, z: -1.5, col: stone, bright: 1.1 });
  voxels.push({ x: -1.5, y: 3, z: -1.5, col: tower, bright: 1.25 });

  // Small pine/tree on the opposite ridge
  voxels.push({ x: -0.5, y: 1, z: 1.5, col: stone, bright: 0.8 });
  voxels.push({ x: -0.5, y: 2, z: 1.5, col: grass, bright: 1.25 });

  // Painter's order: back-to-front by (x + z), then bottom-to-top by y
  voxels.sort((a, b) => (a.x + a.z) - (b.x + b.z) || a.y - b.y);
  for (const v of voxels) {
    drawBlock(v.x, v.y, v.z, v.col, v.bright ?? 1);
  }

  // Animated waterfall pouring off the front-right edge of the river
  const wfX = cx + (1.5 - 0.5) * tw + tw * 0.55;
  const wfTopY = cy + (1.5 + 0.5) * thIso;
  for (let i = 0; i < 9; i++) {
    const wy = Math.round(wfTopY + i * 1.0);
    const shimmer = 0.5 + 0.5 * Math.sin(i * 0.9 - tSec * 4.5);
    const col = shimmer > 0.72
      ? mixColor(water, fg, 0.55)
      : mixColor(bg, water, Math.max(0.18, (1 - i / 10) * 0.85));
    const wx = Math.round(wfX);
    canvas.set(wx, wy, col);
    if (i < 7) canvas.set(wx + 1, wy, mixColor(bg, col, 0.65));
  }

  // Tiny glowing crystal orbiting slowly above the island
  const oa = tSec * 0.75;
  const ox = cx + Math.cos(oa) * tw * 2.1;
  const oy = cy - vz * 3.1 + Math.sin(oa * 2) * 1.4;
  const rx = Math.round(ox);
  const ry = Math.round(oy);
  canvas.set(rx, ry, mixColor(crystal, fg, 0.6));
  canvas.set(rx, ry - 1, crystal);
  canvas.set(rx, ry + 1, mixColor(bg, crystal, 0.6));
  canvas.set(rx - 1, ry, mixColor(bg, crystal, 0.55));
  canvas.set(rx + 1, ry, mixColor(bg, crystal, 0.55));
}

// 15) HIVE: Top-down hexagonal honeycomb with traveling energy ripples
function drawHive(tSec: number, w: number, h: number) {
  const th = activeTheme();
  const bg = hexNum(th.background, 0x071e35);
  const fg = hexNum(th.foreground, 0xffffff);
  const lineCol = hexNum(th.border, 0x1e3a5f, bg);
  const blocked = state.agents.blocked > 0;
  const working = state.agents.working;
  const c1 = blocked
    ? hexNum(th.blocked, 0xee798a)
    : working > 0
      ? hexNum(th.working, 0xf1c86b)
      : hexNum(th.accent, 0x81b9f2);
  const c2 = hexNum(th.ansi5, 0xd49ee5);

  const r = Math.max(2.6, Math.min(w, h) * 0.135);
  const sqrt3 = Math.sqrt(3);
  const cx = w / 2;
  const cy = h / 2;

  // Two drifting ripple origins
  const s1x = cx + Math.cos(tSec * 0.42) * w * 0.24;
  const s1y = cy + Math.sin(tSec * 0.55) * h * 0.24;
  const s2x = cx + Math.cos(tSec * 0.36 + 2.4) * w * 0.26;
  const s2y = cy + Math.sin(tSec * 0.48 + 1.2) * h * 0.26;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Pixel -> fractional axial hex coordinates (pointy-top)
      const px = x - cx;
      const py = y - cy;
      const qf = ((sqrt3 / 3) * px - (1 / 3) * py) / r;
      const rf = ((2 / 3) * py) / r;
      const sf = -qf - rf;

      // Cube-round to nearest hex center
      let q = Math.round(qf);
      let rr = Math.round(rf);
      let s = Math.round(sf);
      const dq = Math.abs(q - qf);
      const dr = Math.abs(rr - rf);
      const ds = Math.abs(s - sf);
      if (dq > dr && dq > ds) q = -rr - s;
      else if (dr > ds) rr = -q - s;

      // Center of this hex in pixel space
      const hx = cx + r * (sqrt3 * q + (sqrt3 / 2) * rr);
      const hy = cy + r * (1.5 * rr);
      const lx = Math.abs(x - hx);
      const ly = Math.abs(y - hy);
      // Pointy-top hex apothem distance (0 at center, 1 at border)
      const hexDist = Math.max(lx, lx * 0.5 + ly * (sqrt3 / 2)) / (r * (sqrt3 / 2));

      // Per-hex energy from expanding ripples + gentle cell sparkle
      const d1 = Math.hypot(hx - s1x, hy - s1y);
      const d2 = Math.hypot(hx - s2x, hy - s2y);
      const wave1 = 0.5 + 0.5 * Math.sin(d1 * 0.38 - tSec * 1.9);
      const wave2 = 0.5 + 0.5 * Math.sin(d2 * 0.32 - tSec * 1.45);
      const cellHash = Math.sin(q * 12.9898 + rr * 78.233) * 43758.5453;
      const phase = (cellHash - Math.floor(cellHash)) * Math.PI * 2;
      const pulse = Math.pow(0.5 + 0.5 * Math.sin(tSec * 1.3 + phase), 4) * 0.35;
      const energy = Math.min(1, wave1 * 0.55 + wave2 * 0.45 + pulse);

      if (hexDist > 0.84) {
        // Crisp hex lattice border
        canvas.set(x, y, mixColor(bg, lineCol, 0.75 + energy * 0.25));
      } else {
        const base = mixColor(c2, c1, wave1);
        const shade = energy > 0.82
          ? mixColor(base, fg, (energy - 0.82) / 0.18 * 0.55)
          : mixColor(bg, base, 0.1 + energy * 0.78);
        canvas.set(x, y, shade);
      }
    }
  }
}

// 16) SNAKE: Autonomous BFS/flood-fill Snake player
const SNAKE_DIRS: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
let snakeCols = 0;
let snakeRows = 0;
let snakeBody: [number, number][] = [];
let snakeFood: [number, number] = [0, 0];
let snakeAcc = 0;
let snakeResetPause = 0;

function spawnSnakeFood(gw: number, gh: number) {
  const occupied = new Set(snakeBody.map(([x, y]) => `${x},${y}`));
  const free: [number, number][] = [];
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      if (!occupied.has(`${x},${y}`)) free.push([x, y]);
    }
  }
  if (free.length === 0) {
    snakeResetPause = 0.8;
    return;
  }
  snakeFood = free[Math.floor(Math.random() * free.length)]!;
}

function initSnake(gw: number, gh: number) {
  snakeCols = gw;
  snakeRows = gh;
  const mx = Math.floor(gw / 2);
  const my = Math.floor(gh / 2);
  snakeBody = [[mx, my], [mx - 1, my], [mx - 2, my], [mx - 3, my]];
  snakeResetPause = 0;
  spawnSnakeFood(gw, gh);
}

function snakeFloodCount(start: [number, number], blocked: Set<string>, gw: number, gh: number): number {
  const vis = new Set<string>([`${start[0]},${start[1]}`]);
  const q: [number, number][] = [start];
  let head = 0;
  while (head < q.length) {
    const [cx, cy] = q[head++]!;
    for (const [dx, dy] of SNAKE_DIRS) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || nx >= gw || ny < 0 || ny >= gh) continue;
      const key = `${nx},${ny}`;
      if (vis.has(key) || blocked.has(key)) continue;
      vis.add(key);
      q.push([nx, ny]);
    }
  }
  return vis.size;
}

function stepSnake(gw: number, gh: number) {
  if (snakeBody.length === 0) initSnake(gw, gh);
  const head = snakeBody[0]!;
  // Tail vacates on a non-eating move
  const bodySet = new Set<string>();
  for (let i = 0; i < snakeBody.length - 1; i++) {
    bodySet.add(`${snakeBody[i]![0]},${snakeBody[i]![1]}`);
  }

  // BFS from head to food
  const prev = new Map<string, [number, number]>();
  const startKey = `${head[0]},${head[1]}`;
  const targetKey = `${snakeFood[0]},${snakeFood[1]}`;
  const q: [number, number][] = [head];
  prev.set(startKey, head);
  let qi = 0;
  let found = false;
  while (qi < q.length) {
    const cur = q[qi++]!;
    if (cur[0] === snakeFood[0] && cur[1] === snakeFood[1]) {
      found = true;
      break;
    }
    for (const [dx, dy] of SNAKE_DIRS) {
      const nx = cur[0] + dx;
      const ny = cur[1] + dy;
      if (nx < 0 || nx >= gw || ny < 0 || ny >= gh) continue;
      const k = `${nx},${ny}`;
      if (prev.has(k) || bodySet.has(k)) continue;
      prev.set(k, cur);
      q.push([nx, ny]);
    }
  }

  let next: [number, number] | null = null;
  if (found) {
    let cur: [number, number] = snakeFood;
    while (true) {
      const p = prev.get(`${cur[0]},${cur[1]}`);
      if (!p || (p[0] === head[0] && p[1] === head[1])) break;
      cur = p;
    }
    // Check that taking this step doesn't immediately trap us in a tiny pocket
    const afterSet = new Set(bodySet);
    afterSet.add(`${cur[0]},${cur[1]}`);
    const reach = snakeFloodCount(cur, afterSet, gw, gh);
    if (reach >= Math.min(snakeBody.length, Math.floor((gw * gh - snakeBody.length) * 0.45))) {
      next = cur;
    }
  }

  // Fallback: pick safe neighbor with largest reachable open space
  if (!next) {
    let bestScore = -1;
    for (const [dx, dy] of SNAKE_DIRS) {
      const nx = head[0] + dx;
      const ny = head[1] + dy;
      if (nx < 0 || nx >= gw || ny < 0 || ny >= gh) continue;
      if (bodySet.has(`${nx},${ny}`)) continue;
      const testSet = new Set(bodySet);
      testSet.add(`${nx},${ny}`);
      const score = snakeFloodCount([nx, ny], testSet, gw, gh);
      if (score > bestScore) {
        bestScore = score;
        next = [nx, ny];
      }
    }
  }

  if (!next) {
    snakeResetPause = 0.7;
    return;
  }

  snakeBody.unshift(next);
  if (next[0] === snakeFood[0] && next[1] === snakeFood[1]) {
    spawnSnakeFood(gw, gh);
  } else {
    snakeBody.pop();
  }
}

function drawSnake(tSec: number, dtSec: number, w: number, h: number) {
  clearScanlines(w, h);
  const th = activeTheme();
  const bg = hexNum(th.background, 0x071e35);
  const fg = hexNum(th.foreground, 0xffffff);
  const borderCol = hexNum(th.border, 0x1e3a5f, bg);
  const headCol = hexNum(th.done, 0x73c991);
  const tailCol = hexNum(th.accent, 0x81b9f2);
  const foodCol = state.agents.blocked > 0
    ? hexNum(th.blocked, 0xee798a)
    : hexNum(th.working, 0xf1c86b);

  const cell = w >= 20 && h >= 20 ? 2 : 1;
  const gw = Math.max(6, Math.floor((w - 2) / cell));
  const gh = Math.max(6, Math.floor((h - 2) / cell));
  const ox = Math.floor((w - gw * cell) / 2);
  const oy = Math.floor((h - gh * cell) / 2);

  if (gw !== snakeCols || gh !== snakeRows) initSnake(gw, gh);

  if (snakeResetPause > 0) {
    snakeResetPause -= dtSec;
    if (snakeResetPause <= 0) initSnake(gw, gh);
  } else {
    snakeAcc += dtSec * (5.8 + smoothAct * 2.4);
    while (snakeAcc >= 1) {
      snakeAcc -= 1;
      stepSnake(gw, gh);
      if (snakeResetPause > 0) break;
    }
  }

  // Subtle board frame
  const bx0 = ox - 1;
  const by0 = oy - 1;
  const bx1 = ox + gw * cell;
  const by1 = oy + gh * cell;
  for (let x = bx0; x <= bx1; x++) {
    canvas.set(x, by0, borderCol);
    canvas.set(x, by1, borderCol);
  }
  for (let y = by0; y <= by1; y++) {
    canvas.set(bx0, y, borderCol);
    canvas.set(bx1, y, borderCol);
  }

  const drawCell = (gx: number, gy: number, col: number) => {
    for (let dy = 0; dy < cell; dy++) {
      for (let dx = 0; dx < cell; dx++) {
        canvas.set(ox + gx * cell + dx, oy + gy * cell + dy, col);
      }
    }
  };

  // Pulsing food
  const foodGlow = 0.5 + 0.5 * Math.sin(tSec * 4.2);
  drawCell(snakeFood[0], snakeFood[1], mixColor(foodCol, fg, foodGlow * 0.45));

  // Snake body (bright head, smoothly fading down to tail)
  for (let i = snakeBody.length - 1; i >= 0; i--) {
    const [sx, sy] = snakeBody[i]!;
    const frac = i / Math.max(1, snakeBody.length - 1);
    const col = i === 0
      ? mixColor(headCol, fg, 0.35)
      : mixColor(headCol, mixColor(bg, tailCol, 0.65), frac);
    drawCell(sx, sy, col);
  }
}

// 17) TETRIS: Autonomous heuristic Tetris player using Herdr theme colors
type TetroShape = [number, number][];
const TETRO_SHAPES: TetroShape[][] = [
  // I
  [[[0, 1], [1, 1], [2, 1], [3, 1]], [[2, 0], [2, 1], [2, 2], [2, 3]]],
  // O
  [[[1, 0], [2, 0], [1, 1], [2, 1]]],
  // T
  [
    [[1, 0], [0, 1], [1, 1], [2, 1]],
    [[1, 0], [1, 1], [2, 1], [1, 2]],
    [[0, 1], [1, 1], [2, 1], [1, 2]],
    [[1, 0], [0, 1], [1, 1], [1, 2]],
  ],
  // S
  [[[1, 0], [2, 0], [0, 1], [1, 1]], [[1, 0], [1, 1], [2, 1], [2, 2]]],
  // Z
  [[[0, 0], [1, 0], [1, 1], [2, 1]], [[2, 0], [1, 1], [2, 1], [1, 2]]],
  // J
  [
    [[0, 0], [0, 1], [1, 1], [2, 1]],
    [[1, 0], [2, 0], [1, 1], [1, 2]],
    [[0, 1], [1, 1], [2, 1], [2, 2]],
    [[1, 0], [1, 1], [0, 2], [1, 2]],
  ],
  // L
  [
    [[2, 0], [0, 1], [1, 1], [2, 1]],
    [[1, 0], [1, 1], [1, 2], [2, 2]],
    [[0, 1], [1, 1], [2, 1], [0, 2]],
    [[0, 0], [1, 0], [1, 1], [1, 2]],
  ],
];

const TETRIS_W = 10;
let tetrisH = 13;
let tetrisBoard: number[][] = [];
let tetrisPiece: { kind: number; rot: number; x: number; y: number; targetRot: number; targetX: number } | null = null;
let tetrisAcc = 0;
let tetrisFlashRows: number[] = [];
let tetrisFlashTimer = 0;
let tetrisBag: number[] = [];

function nextTetroKind(): number {
  if (tetrisBag.length === 0) {
    tetrisBag = [0, 1, 2, 3, 4, 5, 6];
    for (let i = tetrisBag.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [tetrisBag[i], tetrisBag[j]] = [tetrisBag[j]!, tetrisBag[i]!];
    }
  }
  return tetrisBag.pop()!;
}

function initTetris(bh: number) {
  tetrisH = bh;
  tetrisBoard = Array.from({ length: bh }, () => new Array<number>(TETRIS_W).fill(0));
  tetrisPiece = null;
  tetrisFlashRows = [];
  tetrisFlashTimer = 0;
  tetrisBag = [];
}

function tetrisCollides(board: number[][], kind: number, rot: number, px: number, py: number): boolean {
  const shape = TETRO_SHAPES[kind]![rot]!;
  for (const [dx, dy] of shape) {
    const x = px + dx;
    const y = py + dy;
    if (x < 0 || x >= TETRIS_W || y >= tetrisH) return true;
    if (y >= 0 && board[y]![x]! !== 0) return true;
  }
  return false;
}

function chooseBestTetrisMove(kind: number): { rot: number; x: number } {
  const rots = TETRO_SHAPES[kind]!.length;
  let bestScore = -Infinity;
  let best = { rot: 0, x: 3 };

  for (let rot = 0; rot < rots; rot++) {
    for (let x = -2; x < TETRIS_W + 2; x++) {
      if (tetrisCollides(tetrisBoard, kind, rot, x, 0)) continue;
      let y = 0;
      while (!tetrisCollides(tetrisBoard, kind, rot, x, y + 1)) y++;

      // Simulate landing
      const sim = tetrisBoard.map((r) => r.slice());
      for (const [dx, dy] of TETRO_SHAPES[kind]![rot]!) {
        const yy = y + dy;
        if (yy >= 0 && yy < tetrisH) sim[yy]![x + dx] = kind + 1;
      }

      // Count completed lines and remove them for post-clear heuristics
      let lines = 0;
      const kept: number[][] = [];
      for (let r = 0; r < tetrisH; r++) {
        if (sim[r]!.every((v) => v !== 0)) lines++;
        else kept.push(sim[r]!);
      }
      while (kept.length < tetrisH) kept.unshift(new Array<number>(TETRIS_W).fill(0));

      const heights = new Array<number>(TETRIS_W).fill(0);
      let holes = 0;
      for (let c = 0; c < TETRIS_W; c++) {
        let seenBlock = false;
        for (let r = 0; r < tetrisH; r++) {
          if (kept[r]![c]! !== 0) {
            if (!seenBlock) {
              heights[c] = tetrisH - r;
              seenBlock = true;
            }
          } else if (seenBlock) {
            holes++;
          }
        }
      }
      let aggHeight = 0;
      let bumpiness = 0;
      for (let c = 0; c < TETRIS_W; c++) {
        aggHeight += heights[c]!;
        if (c > 0) bumpiness += Math.abs(heights[c]! - heights[c - 1]!);
      }

      const score = lines * 7.6 - aggHeight * 0.51 - holes * 3.6 - bumpiness * 0.18;
      if (score > bestScore) {
        bestScore = score;
        best = { rot, x };
      }
    }
  }
  return best;
}

function spawnTetrisPiece() {
  const kind = nextTetroKind();
  const target = chooseBestTetrisMove(kind);
  const startX = 3;
  if (tetrisCollides(tetrisBoard, kind, 0, startX, 0)) {
    initTetris(tetrisH);
    return;
  }
  tetrisPiece = { kind, rot: 0, x: startX, y: 0, targetRot: target.rot, targetX: target.x };
}

function stepTetris() {
  if (!tetrisPiece) {
    spawnTetrisPiece();
    return;
  }
  const p = tetrisPiece;

  // Gradually rotate and slide toward target column while descending
  if (p.rot !== p.targetRot) {
    const nextRot = (p.rot + 1) % TETRO_SHAPES[p.kind]!.length;
    if (!tetrisCollides(tetrisBoard, p.kind, nextRot, p.x, p.y)) {
      p.rot = nextRot;
    }
  }
  if (p.x < p.targetX && !tetrisCollides(tetrisBoard, p.kind, p.rot, p.x + 1, p.y)) {
    p.x += 1;
  } else if (p.x > p.targetX && !tetrisCollides(tetrisBoard, p.kind, p.rot, p.x - 1, p.y)) {
    p.x -= 1;
  }

  // Drop one row
  if (!tetrisCollides(tetrisBoard, p.kind, p.rot, p.x, p.y + 1)) {
    p.y += 1;
  } else {
    // Lock piece
    for (const [dx, dy] of TETRO_SHAPES[p.kind]![p.rot]!) {
      const yy = p.y + dy;
      if (yy >= 0 && yy < tetrisH) tetrisBoard[yy]![p.x + dx] = p.kind + 1;
    }
    tetrisPiece = null;
    const full: number[] = [];
    for (let r = 0; r < tetrisH; r++) {
      if (tetrisBoard[r]!.every((v) => v !== 0)) full.push(r);
    }
    if (full.length > 0) {
      tetrisFlashRows = full;
      tetrisFlashTimer = 0.28;
    }
  }
}

function drawTetris(dtSec: number, w: number, h: number) {
  clearScanlines(w, h);
  const th = state.theme; // Use Herdr's active theme colors directly
  const bg = hexNum(th.background, 0x071e35);
  const fg = hexNum(th.foreground, 0xffffff);
  const borderCol = hexNum(th.border, 0x1e3a5f, bg);

  const piecePalette = [
    hexNum(th.ansi6, 0x56d4dd), // I
    hexNum(th.working, 0xf1c86b), // O
    hexNum(th.ansi5, 0xd49ee5), // T
    hexNum(th.done, 0x73c991), // S
    hexNum(th.blocked, 0xee798a), // Z
    hexNum(th.accent, 0x81b9f2), // J
    mixColor(hexNum(th.working, 0xf1c86b), hexNum(th.blocked, 0xee798a), 0.45), // L
  ];

  const cell = w >= 22 && h >= 22 ? 2 : 1;
  const bh = Math.max(10, Math.floor((h - 1) / cell));
  if (bh !== tetrisH || tetrisBoard.length !== bh) initTetris(bh);

  if (tetrisFlashTimer > 0) {
    tetrisFlashTimer -= dtSec;
    if (tetrisFlashTimer <= 0) {
      const kept = tetrisBoard.filter((_, idx) => !tetrisFlashRows.includes(idx));
      while (kept.length < tetrisH) kept.unshift(new Array<number>(TETRIS_W).fill(0));
      tetrisBoard = kept;
      tetrisFlashRows = [];
    }
  } else {
    tetrisAcc += dtSec * (5.2 + smoothAct * 2.2);
    while (tetrisAcc >= 1) {
      tetrisAcc -= 1;
      stepTetris();
      if (tetrisFlashTimer > 0) break;
    }
  }

  const ox = Math.floor((w - TETRIS_W * cell) / 2);
  const oy = Math.floor((h - tetrisH * cell) / 2);

  // Well border (left, right, bottom)
  const leftWall = ox - 1;
  const rightWall = ox + TETRIS_W * cell;
  const floorY = Math.min(h - 1, oy + tetrisH * cell);
  for (let y = oy; y <= floorY; y++) {
    canvas.set(leftWall, y, borderCol);
    canvas.set(rightWall, y, borderCol);
  }
  for (let x = leftWall; x <= rightWall; x++) {
    canvas.set(x, floorY, borderCol);
  }

  const drawMino = (gx: number, gy: number, col: number) => {
    if (gy < 0 || gy >= tetrisH) return;
    for (let dy = 0; dy < cell; dy++) {
      for (let dx = 0; dx < cell; dx++) {
        // Subtle 2x2 bevel: brighter top-left pixel
        const c = cell === 2 && dx === 0 && dy === 0 ? mixColor(col, fg, 0.22) : col;
        canvas.set(ox + gx * cell + dx, oy + gy * cell + dy, c);
      }
    }
  };

  // Settled board
  for (let r = 0; r < tetrisH; r++) {
    const flashing = tetrisFlashRows.includes(r);
    for (let c = 0; c < TETRIS_W; c++) {
      const v = tetrisBoard[r]![c]!;
      if (v === 0) continue;
      const col = flashing ? fg : piecePalette[(v - 1) % piecePalette.length]!;
      drawMino(c, r, col);
    }
  }

  // Active falling piece
  if (tetrisPiece) {
    const col = piecePalette[tetrisPiece.kind % piecePalette.length]!;
    for (const [dx, dy] of TETRO_SHAPES[tetrisPiece.kind]![tetrisPiece.rot]!) {
      drawMino(tetrisPiece.x + dx, tetrisPiece.y + dy, col);
    }
  }
}

// 12) HEX: Geometric/Mathematical — Multi-source wave interference plasma
function drawHex(tSec: number, w: number, h: number) {
  const th = activeTheme();
  const bg = hexNum(th.background, 0x071e35);
  const blocked = state.agents.blocked > 0;
  const working = state.agents.working;
  const cA = blocked
    ? hexNum(th.blocked, 0xee798a)
    : working > 0
      ? hexNum(th.working, 0xf1c86b)
      : hexNum(th.accent, 0x81b9f2);
  const cB = hexNum(th.ansi5, 0xd49ee5);
  const fg = hexNum(th.foreground, 0xffffff);

  const s1x = w * (0.25 + 0.15 * Math.sin(tSec * 0.55));
  const s1y = h * (0.5 + 0.25 * Math.cos(tSec * 0.7));
  const s2x = w * (0.75 + 0.15 * Math.cos(tSec * 0.62));
  const s2y = h * (0.5 + 0.25 * Math.sin(tSec * 0.48));
  const cx = w / 2;
  const cy = h / 2;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Combine Manhattan/Chebyshev diamond metric with Euclidean ripple for crisp geometric interference
      const d1 = Math.hypot(x - s1x, (y - s1y) * 1.4);
      const d2 = Math.hypot(x - s2x, (y - s2y) * 1.4);
      const dm = Math.abs(x - cx) + Math.abs(y - cy) * 1.4;
      const v = (
        Math.sin(d1 * 0.75 - tSec * 1.9) +
        Math.sin(d2 * 0.75 - tSec * 2.2) +
        Math.sin(dm * 0.65 - tSec * 1.55)
      ) / 3;
      const norm = (v + 1) / 2;
      let col = bg;
      if (norm > 0.84) col = mixColor(cA, fg, (norm - 0.84) / 0.16);
      else if (norm > 0.56) col = mixColor(cB, cA, (norm - 0.56) / 0.28);
      else if (norm > 0.32) col = mixColor(bg, cB, (norm - 0.32) / 0.24);
      canvas.set(x, y, col);
    }
  }
}

// ---- Main render loop -------------------------------------------------------

function view(frame: Frame) {
  const now = Date.now();
  if (now - lastPoll >= 450) {
    lastPoll = now;
    pollBridge();
    pollCopilot();
  }

  const dtSec = Math.min(0.1, frame.delta / 1000);
  burst = Math.max(0, burst - dtSec * 0.25);
  radioFlash = Math.max(0, radioFlash - dtSec * 0.65);

  // Smoothly slew activity level (gentle accel, slower decel) & integrate phase clock
  const targetAct = Math.min(
    1,
    state.agents.working * 0.22 + (state.agents.blocked > 0 ? 0.28 : 0) + burst * 0.35
  );
  const slew = targetAct > smoothAct ? 0.85 : 0.4;
  smoothAct += (targetAct - smoothAct) * Math.min(1, dtSec * slew);
  simTime += dtSec * (0.75 + smoothAct * 0.65);
  const tSec = simTime;

  const rows = frame.rect.rows;
  const cols = frame.rect.columns;
  if (rows <= 0 || cols <= 0) return;

  const rect = { x: frame.rect.x, y: frame.rect.y, columns: cols, rows };

  canvas.resize(cols, rows);
  const w = canvas.width;
  const h = canvas.height;
  const mode = MODES[modeIndex]!;

  if (mode === "ECG") drawEcg(tSec, w, h);
  else if (mode === "EQ") drawEq(tSec, dtSec, w, h);
  else if (mode === "RADAR") drawRadar(tSec, w, h);
  else if (mode === "RAIN") drawRain(dtSec, w, h);
  else if (mode === "WARP") drawWarp(dtSec, w, h);
  else if (mode === "LISSA") drawLissa(tSec, w, h);
  else if (mode === "HELIX") drawHelix(tSec, w, h);
  else if (mode === "ORBIT") drawOrbit(tSec, w, h);
  else if (mode === "PEND") drawPend(tSec, w, h);
  else if (mode === "KNOT") drawKnot(tSec, w, h);
  else if (mode === "CUBE") drawCube(tSec, w, h);
  else if (mode === "HEX") drawHex(tSec, w, h);
  else if (mode === "ORTHO") drawOrtho(tSec, w, h);
  else if (mode === "ISO") drawIso(tSec, w, h);
  else if (mode === "HIVE") drawHive(tSec, w, h);
  else if (mode === "SNAKE") drawSnake(tSec, dtSec, w, h);
  else drawTetris(dtSec, w, h);

  drawCanvas(frame, rect, canvas);

  if (now < pillUntil && pillText) {
    if (cols >= pillText.length + 1) {
      text(frame, rect.x + cols - pillText.length, rect.y + rows - 1, pillText, {
        fg: activeTheme().accent,
        bg: state.theme.background,
        bold: true,
      });
    }
  }
}

function selectMode(idx: number) {
  modeIndex = ((idx % MODES.length) + MODES.length) % MODES.length;
  pillText = `${modeIndex + 1}/${MODES.length} ${MODES[modeIndex]!}`;
  pillUntil = Date.now() + 1100;
}

function cyclePalette() {
  paletteIndex = (paletteIndex + 1) % PALETTES.length;
  pillText = `PAL ${PALETTES[paletteIndex]!.name}`;
  pillUntil = Date.now() + 1100;
}

const MODE_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "-", "=", "[", "]", ";", "'", "/"];

runApp({
  fps: 30,
  mouse: true,
  view,
  keys: (key) => {
    if (key.mouse?.action === "press") {
      selectMode(modeIndex + 1);
      return true;
    }
    for (let i = 0; i < MODE_KEYS.length; i++) {
      if (matchesShortcut(key, MODE_KEYS[i]!)) {
        selectMode(i);
        return true;
      }
    }
    if (matchesShortcut(key, "p") || matchesShortcut(key, "shift+p")) {
      cyclePalette();
      return true;
    }
    if (matchesShortcut(key, " ") || matchesShortcut(key, "tab") || matchesShortcut(key, "right") || matchesShortcut(key, "l")) {
      selectMode(modeIndex + 1);
      return true;
    }
    if (matchesShortcut(key, "left") || matchesShortcut(key, "h")) {
      selectMode(modeIndex - 1);
      return true;
    }
    if (matchesShortcut(key, "q")) process.exit(0);
    return false;
  },
});
