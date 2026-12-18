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
  copilot: boolean;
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
  path.resolve(import.meta.dirname, "../../data/mission-tui.json");
const COPILOT_DIR = path.join(os.homedir(), ".copilot", "session-state");

// ---- Live data readers ------------------------------------------------------

let state: BridgeState = {
  ts: 0,
  copilot: false,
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
      copilot: raw.copilot === true,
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
  "LISSA", "CUBE", "HEX", "ORTHO", "ISO",
  "SNAKE", "TETRIS",
  "HILBERT", "MAZE", "FLOW", "BSP", "PRIM",
  "TESS", "GYRO", "LAVA", "GEM", "GRID", "SWARM", "QUAD", "TRACES", "SPROUT", "SNAP", "KNOT",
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

// ---- Views ------------------------------------------------------------------

// LISSA wraps a cylinder; KNOT weaves a trefoil. Both paint near strands last.
function drawStrand(mode: "LISSA" | "KNOT", t: number, w: number, h: number) {
  const knot = mode === "KNOT";
  const { bg, cool, violet, hot, light } = screenColors();
  canvas.clear(bg);
  const cx = (w - 1) / 2, cy = (h - 1) / 2;
  const scale = Math.max(1, Math.min(cx, cy) - 1.5);
  const roll = knot ? -t * 0.31 : t * 0.24;
  const tilt = knot ? 0.95 * Math.sin(t * 0.47) : 0.62 * Math.sin(t * 0.53);
  const cr = Math.cos(roll), sr = Math.sin(roll);
  const ct = Math.cos(tilt), st = Math.sin(tilt);
  const steps = Math.max(100, Math.ceil(scale * (knot ? 26 : 18)));
  const phase = t * (knot ? 1.32 : 1.85);
  const bend = 0.7 * Math.sin(t * 0.72);
  const strand = [];
  for (let i = 0; i < steps; i++) {
    const lag = i / steps, u = phase - lag * Math.PI * 2;
    const x = knot ? 0.36 * (Math.sin(u) + 2 * Math.sin(2 * u)) : 0.76 * Math.sin(2 * u + bend);
    const y = knot ? 0.36 * (Math.cos(u) - 2 * Math.cos(2 * u)) : 0.83 * Math.sin(u);
    const z = knot ? -0.56 * Math.sin(3 * u) : 0.72 * Math.cos(u);
    const v = y * ct - z * st, depth = y * st + z * ct;
    const k = scale * 0.83 / (1 - depth * 0.18);
    strand.push({ x: cx + k * (x * cr - v * sr), y: cy + k * (x * sr + v * cr), depth, lag });
  }
  const head = strand[0]!;
  const glow = 1.85 + radioFlash * 0.6;
  // Give the bead some depth so its own strand doesn't slice through its center.
  const front = head.depth + glow / scale;
  const drawHead = () => {
    canvas.circle(head.x + 0.5, head.y + 0.5, glow, hot);
    canvas.circle(head.x + 0.5, head.y + 0.5, 1.05, light);
  };
  let painted = false;
  strand.sort((a, b) => a.depth - b.depth);
  for (const p of strand) {
    if (!painted && p.depth > front) {
      drawHead();
      painted = true;
    }
    const near = 0.5 + p.depth * 0.6;
    const tail = Math.max(0, 1 - p.lag * 4) ** 2;
    const body = mixColor(bg, mixColor(violet, cool, near), 0.28 + near * 0.72);
    const color = mixColor(body, hot, tail);
    const radius = 0.46 + near * 0.52 + tail * 0.42;
    canvas.circle(p.x + 0.5, p.y + 0.5, radius, color);
  }
  if (!painted) drawHead();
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

function drawCubeCore(tSec: number, w: number, h: number, orthographic: boolean,
  ax = tSec * 0.56, ay = tSec * 0.84, az = tSec * 0.3,
  snap = false) {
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

  const cx = snap ? Math.floor(w / 2) : (w - 1) / 2;
  const cy = snap ? Math.floor(h / 2) : (h - 1) / 2;
  const scale = Math.min(w, h) * (orthographic ? 0.25 : 0.24);
  // Round half-pixel offsets symmetrically so opposite endpoints straddle the same pixel.
  const pixel = (center: number, offset: number) => snap
    ? center + Math.sign(offset) * Math.round(Math.abs(offset) + 1e-9)
    : Math.round(center + offset);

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
    return [pixel(cx, x * persp * scale), pixel(cy, y * persp * scale), z];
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
  const rSphere = baseR * (0.72 + 0.56 * breath);
  const pulse = 0.68 + 0.62 * breath + radioFlash * 0.2;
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
        const lift = 0.1 + 0.35 * breath;
        const c = mixColor(sphereCol, fg, Math.min(0.96, lift + coreGlow));
        canvas.set(x, y, c);
      } else {
        const falloff = Math.pow(1 - (d - rSphere) / (rGlow - rSphere), 2.1);
        const halo = falloff * (0.24 + 0.46 * breath + radioFlash * 0.22);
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

// SNAP: hold each orthographic pose, then ease through a quick turn to the next.
// After a 45-degree X turn, a corner sits at (±1, 0, √2). Roll preserves the center.
const CORNER_TILT = Math.atan(1 / Math.SQRT2) * 180 / Math.PI;
const SNAP_ANGLES = [
  [45, -CORNER_TILT, 30], [0, 45, 0],
  [-45, CORNER_TILT, -15], [-45, 0, 45],
  [-45, -CORNER_TILT, 0], [0, -45, -22.5],
  [45, CORNER_TILT, 15], [45, 0, 22.5],
] as const;
let snapTime = 0, snapPose = 0, snapSpinAxis = -1, turnsUntilSpin = 3;

function drawSnap(t: number, dt: number, w: number, h: number) {
  const hold = 0.72, turn = snapSpinAxis < 0 ? 0.44 : 0.95;
  snapTime += dt;
  if (snapTime >= hold + turn) {
    snapTime -= hold + turn;
    snapPose = (snapPose + 1) % SNAP_ANGLES.length;
    snapSpinAxis = -1;
    if (--turnsUntilSpin === 0) {
      snapSpinAxis = Math.floor(Math.random() * 3);
      turnsUntilSpin = 3 + Math.floor(Math.random() * 3);
    }
  }
  const from = SNAP_ANGLES[snapPose]!, to = SNAP_ANGLES[(snapPose + 1) % SNAP_ANGLES.length]!;
  const u = Math.max(0, (snapTime - hold) / turn);
  const ease = u * u * (3 - 2 * u);
  const angle = (axis: 0 | 1 | 2) => {
    let delta = to[axis] - from[axis];
    if (axis === snapSpinAxis) delta += delta > 0 ? -360 : 360;
    return (from[axis] + delta * ease) * Math.PI / 180;
  };
  drawCubeCore(t, w, h, true, angle(0), angle(1), angle(2), true);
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

// 5) ISO: Isometric 3D scene — Floating voxel island with waterfall, mossy knoll, blossom tree & firefly
function drawIso(tSec: number, w: number, h: number) {
  clearScanlines(w, h);
  const th = activeTheme();
  const bg = hexNum(th.background, 0x071e35);
  const fg = hexNum(th.foreground, 0xffffff);
  const grass = hexNum(th.ansi2, 0x73c991);
  const water = hexNum(th.ansi4, 0x81b9f2);
  const stone = hexNum(th.dim, 0x6b7a8c);
  const blossom = hexNum(th.ansi5, 0xd49ee5);
  const firefly = state.agents.blocked > 0
    ? hexNum(th.blocked, 0xee798a)
    : state.agents.working > 0
      ? hexNum(th.working, 0xf1c86b)
      : hexNum(th.ansi6, 0x73daca);

  const bob = Math.sin(tSec * 0.9) * 0.75;
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2 + h * 0.14 + bob;
  const tw = Math.min(w, h) * 0.105;
  const thIso = tw * 0.5;
  const vz = tw * 0.9;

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

  // Natural mossy boulder + flowering tree on the back-left knoll (max y = 2 so it never clips)
  voxels.push({ x: -1.5, y: 1, z: -1.5, col: stone, bright: 0.92 });
  voxels.push({ x: -1.5, y: 2, z: -1.5, col: blossom, bright: 1.15 });
  voxels.push({ x: -1.5, y: 1, z: -0.5, col: grass, bright: 1.12 });
  voxels.push({ x: -0.5, y: 1, z: -1.5, col: grass, bright: 1.05 });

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
  for (let i = 0; i < 8; i++) {
    const wy = Math.round(wfTopY + i * 1.0);
    const shimmer = 0.5 + 0.5 * Math.sin(i * 0.9 - tSec * 4.5);
    const col = shimmer > 0.72
      ? mixColor(water, fg, 0.55)
      : mixColor(bg, water, Math.max(0.18, (1 - i / 9) * 0.85));
    const wx = Math.round(wfX);
    canvas.set(wx, wy, col);
    if (i < 6) canvas.set(wx + 1, wy, mixColor(bg, col, 0.65));
  }

  // Gentle glowing firefly drifting above the canopy (kept well inside top edge)
  const oa = tSec * 0.72;
  const ox = cx + Math.cos(oa) * tw * 1.9;
  const oy = Math.max(2, cy - vz * 2.15 + Math.sin(oa * 2) * 1.1);
  const rx = Math.round(ox);
  const ry = Math.round(oy);
  canvas.set(rx, ry, mixColor(firefly, fg, 0.6));
  canvas.set(rx, ry - 1, mixColor(bg, firefly, 0.65));
  canvas.set(rx, ry + 1, mixColor(bg, firefly, 0.55));
  canvas.set(rx - 1, ry, mixColor(bg, firefly, 0.5));
  canvas.set(rx + 1, ry, mixColor(bg, firefly, 0.5));
}

// 6) SNAKE: Autonomous BFS/flood-fill Snake player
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
    snakeAcc += dtSec * (10.2 + smoothAct * 4.2);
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

// 8) HILBERT: Space-filling Hilbert curve drawing with increasing depth
function hilbertD2XY(n: number, d: number): [number, number] {
  let x = 0, y = 0, t = d;
  for (let s = 1; s < n; s <<= 1) {
    const rx = 1 & (t >> 1);
    const ry = 1 & (t ^ rx);
    if (ry === 0) {
      if (rx === 1) { x = s - 1 - x; y = s - 1 - y; }
      const tmp = x; x = y; y = tmp;
    }
    x += s * rx;
    y += s * ry;
    t >>= 2;
  }
  return [x, y];
}

let hilbertOrder = 1;
let hilbertProg = 0;
let hilbertHold = 0;

function drawHilbert(dtSec: number, w: number, h: number) {
  clearScanlines(w, h);
  const th = activeTheme();
  const bg = hexNum(th.background, 0x071e35);
  const fg = hexNum(th.foreground, 0xffffff);
  const c1 = hexNum(th.accent, 0x81b9f2);
  const c2 = hexNum(th.ansi5, 0xd49ee5);
  const c3 = hexNum(th.done, 0x73c991);

  const side = Math.max(6, Math.min(w, h) - 2);
  const maxOrder = Math.max(3, Math.min(5, Math.floor(Math.log2(side))));
  if (hilbertOrder > maxOrder) { hilbertOrder = 1; hilbertProg = 0; hilbertHold = 0; }

  const n = 1 << hilbertOrder;
  const total = n * n;
  const segs = total - 1;
  const duration = 0.7 + hilbertOrder * 0.85;

  if (hilbertProg < segs) {
    hilbertProg = Math.min(segs, hilbertProg + (segs / duration) * dtSec);
  } else {
    hilbertHold += dtSec;
    if (hilbertHold >= 0.9) {
      hilbertHold = 0;
      hilbertProg = 0;
      hilbertOrder = hilbertOrder >= maxOrder ? 1 : hilbertOrder + 1;
    }
  }

  const ox = (w - 1 - side) / 2;
  const oy = (h - 1 - side) / 2;
  const toScreen = (d: number): [number, number] => {
    const [gx, gy] = hilbertD2XY(n, d);
    const sx = ox + ((gx + 0.5) / n) * side;
    const sy = oy + ((gy + 0.5) / n) * side;
    return [Math.round(sx), Math.round(sy)];
  };

  const whole = Math.floor(hilbertProg);
  const frac = hilbertProg - whole;
  let [px, py] = toScreen(0);
  let headX = px, headY = py;

  for (let i = 1; i <= whole; i++) {
    const [nx, ny] = toScreen(i);
    const u = i / Math.max(1, segs);
    const col = u < 0.5 ? mixColor(c1, c2, u * 2) : mixColor(c2, c3, (u - 0.5) * 2);
    canvas.line(px, py, nx, ny, col);
    px = nx; py = ny;
    headX = nx; headY = ny;
  }

  if (whole < segs && frac > 0) {
    const [nx, ny] = toScreen(whole + 1);
    const ix = Math.round(px + (nx - px) * frac);
    const iy = Math.round(py + (ny - py) * frac);
    canvas.line(px, py, ix, iy, mixColor(c2, fg, 0.45));
    headX = ix; headY = iy;
  }

  canvas.set(headX, headY, fg);
}

// 9) MAZE: Generate -> Solve -> Fun erase -> Repeat
type MazePhase = "gen" | "solve" | "trace" | "hold" | "erase";
let mazeW = 0, mazeH = 0, mazeCols = 0, mazeRows = 0;
let mazeOx = 0, mazeOy = 0;
let mazeGrid = new Uint8Array(0);
let mazePhase: MazePhase = "gen";
let mazeStack: [number, number][] = [];
let mazeVisited = new Uint8Array(0);
let mazeQueue: number[] = [];
let mazeParent = new Int32Array(0);
let mazePath: [number, number][] = [];
let mazeTraceIdx = 0;
let mazeTimer = 0;
let mazeAcc = 0;
let mazeEraseKind = 0;
let mazeSpiralOrder: number[] = [];
let mazeShuffleOrder: number[] = [];
let mazeEraseIdx = 0;

function buildShuffleOrder(n: number): number[] {
  const out = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = out[i]!; out[i] = out[j]!; out[j] = tmp;
  }
  return out;
}

function buildSpiralOrder(mw: number, mh: number): number[] {
  const out: number[] = [];
  let top = 0, bottom = mh - 1, left = 0, right = mw - 1;
  while (top <= bottom && left <= right) {
    for (let x = left; x <= right; x++) out.push(top * mw + x);
    top++;
    for (let y = top; y <= bottom; y++) out.push(y * mw + right);
    right--;
    if (top <= bottom) {
      for (let x = right; x >= left; x--) out.push(bottom * mw + x);
      bottom--;
    }
    if (left <= right) {
      for (let y = bottom; y >= top; y--) out.push(y * mw + left);
      left++;
    }
  }
  return out;
}

function initMaze(w: number, h: number) {
  mazeCols = Math.max(4, Math.floor((w - 1) / 2));
  mazeRows = Math.max(4, Math.floor((h - 1) / 2));
  mazeW = mazeCols * 2 + 1;
  mazeH = mazeRows * 2 + 1;
  mazeOx = Math.floor((w - mazeW) / 2);
  mazeOy = Math.floor((h - mazeH) / 2);
  mazeGrid = new Uint8Array(mazeW * mazeH);
  mazeVisited = new Uint8Array(mazeCols * mazeRows);
  mazeVisited[0] = 1;
  mazeGrid[1 * mazeW + 1] = 1;
  mazeStack = [[0, 0]];
  mazeQueue = [];
  mazeParent = new Int32Array(mazeCols * mazeRows).fill(-1);
  mazePath = [];
  mazeTraceIdx = 0;
  mazeTimer = 0;
  mazeAcc = 0;
  mazePhase = "gen";
  mazeSpiralOrder = buildSpiralOrder(mazeW, mazeH);
  mazeShuffleOrder = buildShuffleOrder(mazeW * mazeH);
  mazeEraseIdx = 0;
}

function drawMaze(dtSec: number, w: number, h: number) {
  clearScanlines(w, h);
  const th = activeTheme();
  const bg = hexNum(th.background, 0x071e35);
  const fg = hexNum(th.foreground, 0xffffff);
  const wallCol = mixColor(bg, hexNum(th.border, 0x2b3e55, bg), 0.9);
  const passCol = mixColor(bg, hexNum(th.accent, 0x81b9f2), 0.24);
  const exploreCol = mixColor(bg, hexNum(th.ansi5, 0xd49ee5), 0.48);
  const solveCol = hexNum(th.done, 0x73c991);
  const headCol = hexNum(th.working, 0xf1c86b);

  const wantCols = Math.max(4, Math.floor((w - 1) / 2));
  const wantRows = Math.max(4, Math.floor((h - 1) / 2));
  if (mazeCols !== wantCols || mazeRows !== wantRows || mazeGrid.length === 0) {
    initMaze(w, h);
  }

  const dirs: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  let headPx = -1, headPy = -1;

  if (mazePhase === "gen") {
    const rate = Math.max(24, (mazeCols * mazeRows) / 2.2);
    mazeAcc += dtSec * rate;
    const steps = Math.floor(mazeAcc);
    mazeAcc -= steps;
    for (let s = 0; s < steps && mazeStack.length > 0; s++) {
      const [cx, cy] = mazeStack[mazeStack.length - 1]!;
      const nbrs: [number, number][] = [];
      for (const [dx, dy] of dirs) {
        const nx = cx + dx, ny = cy + dy;
        if (nx >= 0 && nx < mazeCols && ny >= 0 && ny < mazeRows && !mazeVisited[ny * mazeCols + nx]) {
          nbrs.push([nx, ny]);
        }
      }
      if (nbrs.length > 0) {
        const [nx, ny] = nbrs[Math.floor(Math.random() * nbrs.length)]!;
        mazeVisited[ny * mazeCols + nx] = 1;
        const px = cx * 2 + 1, py = cy * 2 + 1;
        const qx = nx * 2 + 1, qy = ny * 2 + 1;
        mazeGrid[((py + qy) >> 1) * mazeW + ((px + qx) >> 1)] = 1;
        mazeGrid[qy * mazeW + qx] = 1;
        mazeStack.push([nx, ny]);
      } else {
        mazeStack.pop();
      }
    }
    if (mazeStack.length > 0) {
      const [cx, cy] = mazeStack[mazeStack.length - 1]!;
      headPx = cx * 2 + 1; headPy = cy * 2 + 1;
    } else {
      mazePhase = "solve";
      mazeVisited.fill(0);
      mazeParent.fill(-1);
      mazeVisited[0] = 1;
      mazeQueue = [0];
      mazeAcc = 0;
    }
  } else if (mazePhase === "solve") {
    const rate = Math.max(26, (mazeCols * mazeRows) / 1.8);
    mazeAcc += dtSec * rate;
    const steps = Math.floor(mazeAcc);
    mazeAcc -= steps;
    const goal = (mazeRows - 1) * mazeCols + (mazeCols - 1);
    let found = false;
    for (let s = 0; s < steps && mazeQueue.length > 0; s++) {
      const idx = mazeQueue.shift()!;
      const cx = idx % mazeCols, cy = Math.floor(idx / mazeCols);
      const px = cx * 2 + 1, py = cy * 2 + 1;
      mazeGrid[py * mazeW + px] = 2;
      headPx = px; headPy = py;
      if (idx === goal) { found = true; break; }
      for (const [dx, dy] of dirs) {
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || nx >= mazeCols || ny < 0 || ny >= mazeRows) continue;
        const nIdx = ny * mazeCols + nx;
        if (mazeVisited[nIdx]) continue;
        const mx = px + dx, my = py + dy;
        if (mazeGrid[my * mazeW + mx] === 0) continue;
        mazeVisited[nIdx] = 1;
        mazeParent[nIdx] = idx;
        mazeGrid[my * mazeW + mx] = 2;
        mazeQueue.push(nIdx);
      }
    }
    if (found || mazeQueue.length === 0) {
      // Reconstruct pixel path from start to goal
      const cells: number[] = [];
      let cur = goal;
      while (cur !== -1) { cells.push(cur); cur = mazeParent[cur]!; }
      cells.reverse();
      mazePath = [];
      for (let i = 0; i < cells.length; i++) {
        const c = cells[i]!;
        const px = (c % mazeCols) * 2 + 1, py = Math.floor(c / mazeCols) * 2 + 1;
        if (i > 0) {
          const prev = cells[i - 1]!;
          const ox0 = (prev % mazeCols) * 2 + 1, oy0 = Math.floor(prev / mazeCols) * 2 + 1;
          mazePath.push([(px + ox0) >> 1, (py + oy0) >> 1]);
        }
        mazePath.push([px, py]);
      }
      mazeTraceIdx = 0;
      mazeAcc = 0;
      mazePhase = "trace";
    }
  } else if (mazePhase === "trace") {
    const rate = Math.max(30, mazePath.length / 0.85);
    mazeAcc += dtSec * rate;
    const steps = Math.floor(mazeAcc);
    mazeAcc -= steps;
    for (let s = 0; s < steps && mazeTraceIdx < mazePath.length; s++) {
      const [px, py] = mazePath[mazeTraceIdx++]!;
      mazeGrid[py * mazeW + px] = 3;
      headPx = px; headPy = py;
    }
    if (mazeTraceIdx >= mazePath.length) {
      mazeTimer = 0;
      mazePhase = "hold";
    }
  } else if (mazePhase === "hold") {
    mazeTimer += dtSec;
    if (mazeTimer >= 1.1) {
      mazeTimer = 0;
      mazeEraseIdx = 0;
      mazeShuffleOrder = buildShuffleOrder(mazeW * mazeH);
      mazeEraseKind = (mazeEraseKind + 1) % 4;
      mazePhase = "erase";
    }
  } else if (mazePhase === "erase") {
    mazeTimer += dtSec;
    if (mazeEraseKind === 0) {
      // Gravity column collapse
      let anyVisible = false;
      for (let x = 0; x < mazeW; x++) {
        const delay = ((x * 7) % 11) * 0.035;
        const t = Math.max(0, mazeTimer - delay);
        const drop = Math.floor(t * t * 38);
        for (let y = 0; y < mazeH; y++) {
          const sy = mazeOy + y + drop;
          if (sy >= h) continue;
          anyVisible = true;
          const v = mazeGrid[y * mazeW + x]!;
          const col = v === 3 ? solveCol : v === 2 ? exploreCol : v === 1 ? passCol : wallCol;
          canvas.set(mazeOx + x, sy, col);
        }
      }
      if (!anyVisible) initMaze(w, h);
      return;
    } else if (mazeEraseKind === 1) {
      // Spiral wipe inward
      const rate = Math.max(120, mazeSpiralOrder.length / 0.95);
      mazeEraseIdx = Math.min(mazeSpiralOrder.length, mazeEraseIdx + Math.ceil(dtSec * rate));
      for (let i = mazeEraseIdx; i < mazeSpiralOrder.length; i++) {
        const flat = mazeSpiralOrder[i]!;
        const x = flat % mazeW, y = Math.floor(flat / mazeW);
        const v = mazeGrid[flat]!;
        const col = v === 3 ? solveCol : v === 2 ? exploreCol : v === 1 ? passCol : wallCol;
        canvas.set(mazeOx + x, mazeOy + y, col);
      }
      if (mazeEraseIdx >= mazeSpiralOrder.length) initMaze(w, h);
      return;
    } else if (mazeEraseKind === 2) {
      // Alternating row slide-out (even rows slide left, odd rows slide right)
      let anyVisible = false;
      for (let y = 0; y < mazeH; y++) {
        const dir = (y & 1) === 0 ? -1 : 1;
        const delay = ((y * 5) % 9) * 0.03;
        const t = Math.max(0, mazeTimer - delay);
        const shift = Math.floor(t * t * 52) * dir;
        for (let x = 0; x < mazeW; x++) {
          const sx = mazeOx + x + shift;
          if (sx < 0 || sx >= w) continue;
          anyVisible = true;
          const v = mazeGrid[y * mazeW + x]!;
          const col = v === 3 ? solveCol : v === 2 ? exploreCol : v === 1 ? passCol : wallCol;
          canvas.set(sx, mazeOy + y, col);
        }
      }
      if (!anyVisible) initMaze(w, h);
      return;
    } else {
      // Random pixel dissolve
      const rate = Math.max(120, mazeShuffleOrder.length / 0.9);
      mazeEraseIdx = Math.min(mazeShuffleOrder.length, mazeEraseIdx + Math.ceil(dtSec * rate));
      for (let i = mazeEraseIdx; i < mazeShuffleOrder.length; i++) {
        const flat = mazeShuffleOrder[i]!;
        const x = flat % mazeW, y = Math.floor(flat / mazeW);
        const v = mazeGrid[flat]!;
        const col = v === 3 ? solveCol : v === 2 ? exploreCol : v === 1 ? passCol : wallCol;
        canvas.set(mazeOx + x, mazeOy + y, col);
      }
      if (mazeEraseIdx >= mazeShuffleOrder.length) initMaze(w, h);
      return;
    }
  }

  for (let y = 0; y < mazeH; y++) {
    for (let x = 0; x < mazeW; x++) {
      const v = mazeGrid[y * mazeW + x]!;
      const col = v === 3 ? solveCol : v === 2 ? exploreCol : v === 1 ? passCol : wallCol;
      canvas.set(mazeOx + x, mazeOy + y, col);
    }
  }
  // Entrance & exit markers
  canvas.set(mazeOx + 1, mazeOy + 1, mixColor(solveCol, fg, 0.5));
  canvas.set(mazeOx + mazeW - 2, mazeOy + mazeH - 2, mixColor(headCol, fg, 0.4));
  if (headPx >= 0) canvas.set(mazeOx + headPx, mazeOy + headPy, fg);
}

// 10) FLOW: Perlin noise flowlines
const PERM = new Uint8Array(512);
(() => {
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  let seed = 1337;
  for (let i = 255; i > 0; i--) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const j = seed % (i + 1);
    const tmp = p[i]!; p[i] = p[j]!; p[j] = tmp;
  }
  for (let i = 0; i < 512; i++) PERM[i] = p[i & 255]!;
})();

const GRADS: [number, number][] = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [0.7071, 0.7071], [-0.7071, 0.7071], [0.7071, -0.7071], [-0.7071, -0.7071],
];

function fade(t: number): number { return t * t * t * (t * (t * 6 - 15) + 10); }

function perlin2(x: number, y: number): number {
  const xi = Math.floor(x) & 255;
  const yi = Math.floor(y) & 255;
  const xf = x - Math.floor(x);
  const yf = y - Math.floor(y);
  const u = fade(xf), v = fade(yf);
  const aa = PERM[PERM[xi]! + yi]! & 7;
  const ab = PERM[PERM[xi]! + yi + 1]! & 7;
  const ba = PERM[PERM[xi + 1]! + yi]! & 7;
  const bb = PERM[PERM[xi + 1]! + yi + 1]! & 7;
  const dot = (g: number, dx: number, dy: number) => GRADS[g]![0] * dx + GRADS[g]![1] * dy;
  const x1 = dot(aa, xf, yf) + u * (dot(ba, xf - 1, yf) - dot(aa, xf, yf));
  const x2 = dot(ab, xf, yf - 1) + u * (dot(bb, xf - 1, yf - 1) - dot(ab, xf, yf - 1));
  return x1 + v * (x2 - x1);
}

interface FlowParticle {
  x: number;
  y: number;
  life: number;
  maxLife: number;
  trail: [number, number][];
}

let flowW = 0, flowH = 0;
let flowParticles: FlowParticle[] = [];

function spawnFlowParticle(w: number, h: number): FlowParticle {
  const x = Math.random() * w;
  const y = Math.random() * h;
  return { x, y, life: 0, maxLife: 1.8 + Math.random() * 2.4, trail: [[x, y]] };
}

function drawFlow(tSec: number, dtSec: number, w: number, h: number) {
  clearScanlines(w, h);
  const th = activeTheme();
  const bg = hexNum(th.background, 0x071e35);
  const fg = hexNum(th.foreground, 0xffffff);
  const c1 = hexNum(th.accent, 0x81b9f2);
  const c2 = hexNum(th.ansi5, 0xd49ee5);
  const c3 = hexNum(th.ansi6, 0x73daca);

  if (flowW !== w || flowH !== h || flowParticles.length === 0) {
    flowW = w; flowH = h;
    flowParticles = Array.from({ length: 44 }, () => {
      const p = spawnFlowParticle(w, h);
      p.life = Math.random() * p.maxLife;
      return p;
    });
  }

  const freq = 0.085;
  const driftX = tSec * 0.14;
  const driftY = tSec * 0.09;
  const speed = 13.5;

  for (let i = 0; i < flowParticles.length; i++) {
    const p = flowParticles[i]!;
    p.life += dtSec;
    const n = perlin2(p.x * freq + driftX, p.y * freq + driftY);
    const angle = n * Math.PI * 2.6;
    p.x += Math.cos(angle) * speed * dtSec;
    p.y += Math.sin(angle) * speed * dtSec;
    p.trail.push([p.x, p.y]);
    if (p.trail.length > 8) p.trail.shift();

    if (p.life >= p.maxLife || p.x < -1 || p.x > w + 1 || p.y < -1 || p.y > h + 1) {
      flowParticles[i] = spawnFlowParticle(w, h);
      continue;
    }

    const fadeLife = Math.min(1, p.life * 3, (p.maxLife - p.life) * 2.5);
    const u = (Math.sin(angle) + 1) * 0.5;
    const base = u < 0.5 ? mixColor(c1, c2, u * 2) : mixColor(c2, c3, (u - 0.5) * 2);

    for (let k = 1; k < p.trail.length; k++) {
      const [x0, y0] = p.trail[k - 1]!;
      const [x1, y1] = p.trail[k]!;
      const tFade = (k / p.trail.length) * fadeLife;
      const col = k === p.trail.length - 1
        ? mixColor(base, fg, 0.45 * fadeLife)
        : mixColor(bg, base, 0.18 + tFade * 0.78);
      canvas.line(Math.round(x0), Math.round(y0), Math.round(x1), Math.round(y1), col);
    }
  }
}

// 11) BSP: Recursive binary splitting of a square (1px shared dividers)
interface BspRect { x: number; y: number; w: number; h: number; c: number; }
interface BspLine { x0: number; y0: number; x1: number; y1: number; }
interface BspCut extends BspLine { prog: number; }
let bspSide = 0, bspOx = 0, bspOy = 0;
let bspRects: BspRect[] = [];
let bspLines: BspLine[] = [];
let bspPhase: "split" | "hold" | "fall" = "split";
let bspTimer = 0;
let bspCut: BspCut | null = null;
let bspPending: { idx: number; a: BspRect; b: BspRect; line: BspLine } | null = null;

function initBsp(w: number, h: number) {
  bspSide = Math.max(10, Math.min(w, h) - 2);
  bspOx = Math.floor((w - bspSide) / 2);
  bspOy = Math.floor((h - bspSide) / 2);
  bspRects = [{ x: bspOx + 1, y: bspOy + 1, w: bspSide - 2, h: bspSide - 2, c: 0 }];
  bspLines = [];
  bspPhase = "split";
  bspTimer = 0;
  bspCut = null;
  bspPending = null;
}

function drawBsp(dtSec: number, w: number, h: number) {
  clearScanlines(w, h);
  const th = activeTheme();
  const bg = hexNum(th.background, 0x071e35);
  const fg = hexNum(th.foreground, 0xffffff);
  const lineCol = hexNum(th.accent, 0x81b9f2);
  const cutCol = hexNum(th.working, 0xf1c86b);
  const fills = [
    hexNum(th.accent, 0x81b9f2),
    hexNum(th.ansi5, 0xd49ee5),
    hexNum(th.ansi2, 0x73c991),
    hexNum(th.ansi3, 0xf1c86b),
    hexNum(th.ansi6, 0x73daca),
    hexNum(th.ansi4, 0x61afef),
  ];

  const wantSide = Math.max(10, Math.min(w, h) - 2);
  if (bspSide !== wantSide || bspOx !== Math.floor((w - wantSide) / 2) || bspOy !== Math.floor((h - wantSide) / 2)) initBsp(w, h);

  if (bspPhase === "split") {
    if (bspCut && bspPending) {
      bspCut.prog += dtSec * 4.5;
      if (bspCut.prog >= 1) {
        bspRects.splice(bspPending.idx, 1, bspPending.a, bspPending.b);
        bspLines.push(bspPending.line);
        bspCut = null;
        bspPending = null;
        bspTimer = 0;
      }
    } else {
      bspTimer += dtSec;
      if (bspTimer >= 0.14) {
        bspTimer = 0;
        const candidates = bspRects
          .map((r, idx) => ({ r, idx, area: r.w * r.h }))
          .filter(({ r }) => (r.w >= 5 && r.h >= 2) || (r.h >= 5 && r.w >= 2))
          .sort((a, b) => b.area - a.area);
        if (candidates.length === 0 || bspRects.length >= 24) {
          bspPhase = "hold";
          bspTimer = 0;
        } else {
          const pick = candidates[Math.floor(Math.random() * Math.min(3, candidates.length))]!;
          const { r, idx } = pick;
          const canV = r.w >= 5, canH = r.h >= 5;
          const vertical = canV && (!canH || r.w > r.h * 1.15 || (r.h <= r.w * 1.15 && Math.random() < 0.5));
          const frac = 0.35 + Math.random() * 0.3;
          const cA = (r.c + 1 + Math.floor(Math.random() * (fills.length - 1))) % fills.length;
          const cB = (cA + 1 + Math.floor(Math.random() * (fills.length - 1))) % fills.length;
          if (vertical) {
            const cut = Math.max(2, Math.min(r.w - 3, Math.round(r.w * frac)));
            const line: BspLine = { x0: r.x + cut, y0: r.y, x1: r.x + cut, y1: r.y + r.h - 1 };
            bspCut = { ...line, prog: 0 };
            bspPending = {
              idx,
              line,
              a: { x: r.x, y: r.y, w: cut, h: r.h, c: cA },
              b: { x: r.x + cut + 1, y: r.y, w: r.w - cut - 1, h: r.h, c: cB },
            };
          } else {
            const cut = Math.max(2, Math.min(r.h - 3, Math.round(r.h * frac)));
            const line: BspLine = { x0: r.x, y0: r.y + cut, x1: r.x + r.w - 1, y1: r.y + cut };
            bspCut = { ...line, prog: 0 };
            bspPending = {
              idx,
              line,
              a: { x: r.x, y: r.y, w: r.w, h: cut, c: cA },
              b: { x: r.x, y: r.y + cut + 1, w: r.w, h: r.h - cut - 1, c: cB },
            };
          }
        }
      }
    }
  } else if (bspPhase === "hold") {
    bspTimer += dtSec;
    if (bspTimer >= 1.4) { bspPhase = "fall"; bspTimer = 0; }
  } else {
    bspTimer += dtSec;
  }

  const falling = bspPhase === "fall";
  const release = falling ? Math.min(1, bspTimer / 0.18) : 0;
  const border = mixColor(bg, lineCol, 0.72 * (1 - release));
  let remaining = 0;
  for (const r of bspRects) {
    // Release lower pieces first, sweeping diagonally across the board.
    const delay = 0.18 + (0.74 * (bspOy + bspSide - r.y - r.h) + 0.24 * (r.x - bspOx)) / bspSide;
    const age = falling ? Math.max(0, bspTimer - delay) : 0;
    const y = r.y + Math.floor(2 * h * age * age);
    if (y >= h) continue;
    remaining++;
    const color = fills[r.c % fills.length]!;
    canvas.rect(r.x, y, r.w, r.h, mixColor(bg, color, 0.22 + release * 0.38));
    if (age > 0) canvas.rect(r.x, y, r.w, 1, mixColor(color, fg, 0.18));
  }
  if (release === 1) {
    if (!remaining) initBsp(w, h);
    return;
  }

  // Single 1px outer border
  const xMax = bspOx + bspSide - 1, yMax = bspOy + bspSide - 1;
  canvas.line(bspOx, bspOy, xMax, bspOy, border);
  canvas.line(bspOx, yMax, xMax, yMax, border);
  canvas.line(bspOx, bspOy, bspOx, yMax, border);
  canvas.line(xMax, bspOy, xMax, yMax, border);

  // Single 1px internal dividers
  for (const l of bspLines) {
    canvas.line(l.x0, l.y0, l.x1, l.y1, border);
  }

  if (bspCut) {
    const ex = Math.round(bspCut.x0 + (bspCut.x1 - bspCut.x0) * Math.min(1, bspCut.prog));
    const ey = Math.round(bspCut.y0 + (bspCut.y1 - bspCut.y0) * Math.min(1, bspCut.prog));
    canvas.line(bspCut.x0, bspCut.y0, ex, ey, mixColor(cutCol, fg, 0.55));
    canvas.set(ex, ey, fg);
  }
}

// 12) PRIM: Randomized Prim's color-walk frontier growth
let primW = 0, primH = 0;
let primState = new Uint8Array(0); // 0 = unvisited, 1 = in frontier, 2 = filled
let primU = new Float32Array(0);   // 0..1 cyclic palette coordinate
let primV = new Float32Array(0);   // -1..1 local brightness drift
let primFrontier: number[] = [];
let primParent = new Int32Array(0);
let primAcc = 0;
let primHold = 0;

function initPrim(w: number, h: number) {
  primW = w;
  primH = h;
  const n = w * h;
  primState = new Uint8Array(n);
  primU = new Float32Array(n);
  primV = new Float32Array(n);
  primParent = new Int32Array(n).fill(-1);
  primFrontier = [];
  primAcc = 0;
  primHold = 0;

  const sx = Math.floor(Math.random() * w);
  const sy = Math.floor(Math.random() * h);
  const sIdx = sy * w + sx;
  primState[sIdx] = 2;
  primU[sIdx] = Math.random();
  primV[sIdx] = 0;

  const dirs: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (const [dx, dy] of dirs) {
    const nx = sx + dx, ny = sy + dy;
    if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
    const nIdx = ny * w + nx;
    primState[nIdx] = 1;
    primParent[nIdx] = sIdx;
    primFrontier.push(nIdx);
  }
}

function drawPrim(dtSec: number, w: number, h: number) {
  clearScanlines(w, h);
  const th = activeTheme();
  const bg = hexNum(th.background, 0x071e35);
  const fg = hexNum(th.foreground, 0xffffff);
  const stops = [
    hexNum(th.accent, 0x81b9f2),
    hexNum(th.ansi6, 0x79d0e0),
    hexNum(th.ansi2, 0x83c7a3),
    hexNum(th.working, 0xf1c86b),
    hexNum(th.ansi1, 0xee798a),
    hexNum(th.ansi5, 0xd49ee5),
  ];

  if (primW !== w || primH !== h || primState.length === 0) initPrim(w, h);

  const dirs: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  if (primFrontier.length > 0) {
    const rate = Math.max(90, (w * h) / 6.5);
    primAcc += dtSec * rate;
    const steps = Math.floor(primAcc);
    primAcc -= steps;

    for (let s = 0; s < steps && primFrontier.length > 0; s++) {
      // O(1) random pop from frontier
      const fi = Math.floor(Math.random() * primFrontier.length);
      const idx = primFrontier[fi]!;
      const last = primFrontier.pop()!;
      if (fi < primFrontier.length) primFrontier[fi] = last;

      const pIdx = primParent[idx]!;
      const du = (Math.random() - 0.5) * 0.085;
      let u = primU[pIdx]! + du;
      u = u - Math.floor(u);
      const v = Math.max(-1, Math.min(1, primV[pIdx]! * 0.88 + (Math.random() - 0.5) * 0.35));

      primState[idx] = 2;
      primU[idx] = u;
      primV[idx] = v;

      const cx = idx % w, cy = Math.floor(idx / w);
      for (const [dx, dy] of dirs) {
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
        const nIdx = ny * w + nx;
        if (primState[nIdx] === 0) {
          primState[nIdx] = 1;
          primParent[nIdx] = idx;
          primFrontier.push(nIdx);
        }
      }
    }
  } else {
    primHold += dtSec;
    if (primHold >= 1.6) {
      initPrim(w, h);
    }
  }

  const kLen = stops.length;
  for (let y = 0; y < h; y++) {
    const rowOff = y * w;
    for (let x = 0; x < w; x++) {
      const idx = rowOff + x;
      if (primState[idx] !== 2) continue;
      const pos = primU[idx]! * kLen;
      const i0 = Math.floor(pos) % kLen;
      const i1 = (i0 + 1) % kLen;
      const f = pos - Math.floor(pos);
      let col = mixColor(stops[i0]!, stops[i1]!, f);
      const v = primV[idx]!;
      if (v > 0) col = mixColor(col, fg, v * 0.22);
      else if (v < 0) col = mixColor(col, bg, -v * 0.35);
      canvas.set(x, y, col);
    }
  }
}

function screenColors() {
  const th = activeTheme();
  const signal = state.agents.blocked ? th.blocked : state.agents.working ? th.working : th.accent;
  return {
    bg: hexNum(th.background, 0x071e35),
    light: hexNum(th.foreground, 0xffffff),
    hot: hexNum(signal, 0x81b9f2),
    cool: hexNum(th.ansi6, 0x79d0e0),
    violet: hexNum(th.ansi5, 0xd49ee5),
  };
}

// TESS: rotate a tesseract through the fourth dimension before projecting into 3D.
function drawTess(t: number, w: number, h: number) {
  const { bg, hot, cool, violet, light } = screenColors();
  canvas.clear(bg);
  const cx = (w - 1) / 2, cy = (h - 1) / 2;
  const scale = Math.min(cx, cy) * 0.42;
  const a = t * 0.52, b = t * 0.31, tilt = 0.55 + 0.33 * Math.sin(t * 0.43);
  const vertices = [-1, 1].flatMap(side => CUBE_VERTS.map(([x, y, z]) => {
    const u = x * Math.cos(a) - side * Math.sin(a);
    const fourth = x * Math.sin(a) + side * Math.cos(a);
    const v = y * Math.cos(b) - z * Math.sin(b);
    const depth = y * Math.sin(b) + z * Math.cos(b);
    const k = scale * 4 / (4 - fourth);
    return {
      x: cx + k * (u * Math.cos(tilt) + depth * Math.sin(tilt)),
      y: cy + k * v,
      z: (depth * Math.cos(tilt) - u * Math.sin(tilt)) * k,
    };
  }));
  const edges = CUBE_EDGES.flatMap(([i, j]) => [[i, j, cool], [i + 8, j + 8, hot]] as const);
  for (let i = 0; i < 8; i++) edges.push([i, i + 8, violet]);
  const lines = edges.map(([i, j, color]) => {
    const p = vertices[i]!, q = vertices[j]!;
    return { p, q, color, depth: (p.z + q.z) / Math.max(1, 4 * scale) };
  }).sort((a, b) => a.depth - b.depth);
  for (const { p, q, color, depth } of lines) {
    canvas.line(p.x, p.y, q.x, q.y, mixColor(bg, color, 0.58 + depth * 0.55));
  }
  for (const p of vertices) {
    if (p.z > 0) canvas.set(Math.round(p.x), Math.round(p.y), mixColor(cool, light, 0.5 + radioFlash * 0.5));
  }
}

// GYRO: three independently precessing hoops around a pulsing nucleus.
function drawGyro(t: number, w: number, h: number) {
  const { bg, hot, cool, violet, light } = screenColors();
  canvas.clear(bg);
  const cx = (w - 1) / 2, cy = (h - 1) / 2;
  const radius = Math.min(cx, cy);
  const steps = Math.max(24, Math.ceil(radius * 8));
  const dots = [];
  for (const [i, color] of [cool, violet, hot].entries()) {
    const r = radius * (0.94 - 0.2 * i);
    const tilt = t * (0.61 + 0.17 * i) + i * 1.1;
    const yaw = t * (i === 1 ? -0.38 : 0.27) + i * 2;
    for (let j = 0; j < steps; j++) {
      const a = j * Math.PI * 2 / steps;
      const u = r * Math.cos(a), v = r * Math.sin(a) * Math.cos(tilt);
      const x = Math.round(cx + u * Math.cos(yaw) - v * Math.sin(yaw));
      const y = Math.round(cy + u * Math.sin(yaw) + v * Math.cos(yaw));
      const z = Math.sin(a) * Math.sin(tilt);
      const glint = ((1 + Math.cos(a - t * (1.8 + i * 0.5))) / 2) ** 24;
      dots.push({ x, y, z, color: mixColor(mixColor(bg, color, 0.6 + 0.4 * z), light, glint) });
    }
  }
  dots.sort((a, b) => a.z - b.z);
  for (const p of dots) if (p.z < 0) canvas.set(p.x, p.y, p.color);
  const core = radius * (0.17 + 0.045 * Math.sin(t * 2.7) + radioFlash * 0.05);
  for (let r = Math.ceil(core * 2); r > 0; r--) {
    canvas.circle(w / 2, h / 2, r, r > core
      ? mixColor(bg, hot, 0.45 * (2 - r / core))
      : mixColor(hot, light, 1 - (r - 1) / core));
  }
  for (const p of dots) if (p.z >= 0) canvas.set(p.x, p.y, p.color);
}

// LAVA: inverse-square fields join and pinch apart at a common contour.
function drawLava(t: number, w: number, h: number) {
  const { bg, hot, violet, light } = screenColors();
  const size = Math.min(w, h);
  const drops = Array.from({ length: 5 }, (_, i) => ({
    x: w * (0.5 + 0.39 * Math.cos(t * (0.47 + i * 0.06) + i * 2.4)),
    y: h * (0.5 + 0.38 * Math.sin(t * (0.65 - i * 0.04) + i * 3.7)),
    mass: (size * (0.085 + i * 0.012)) ** 2,
  }));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let field = 0;
      for (const p of drops) field += p.mass / ((x - p.x) ** 2 + (y - p.y) ** 2 + 0.25);
      const rim = Math.max(0, 1 - Math.abs(field - 1) * 3);
      const body = mixColor(violet, hot, 1 - 1 / (1 + field * 0.55));
      canvas.set(x, y, mixColor(bg, mixColor(body, light, rim * 0.8), Math.min(1, field ** 3)));
    }
  }
}

// GEM: clip a rotating cube's eight corners until only an octahedron remains.
const GEM_NORMALS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1], ...CUBE_VERTS] as const;
function drawGem(t: number, w: number, h: number) {
  const { bg, cool, violet, hot, light } = screenColors();
  const cut = 2 + Math.cos(t * 0.85);
  const radius = 0.46 * Math.min(w, h) / Math.sqrt(cut);
  const a = t * 0.54, b = t * 0.73;
  const faces = GEM_NORMALS.map(([x, y, z], i) => {
    const u = x * Math.cos(a) - z * Math.sin(a);
    const v = x * Math.sin(a) + z * Math.cos(a);
    const ny = y * Math.cos(b) - v * Math.sin(b);
    const nz = y * Math.sin(b) + v * Math.cos(b);
    const diffuse = Math.max(0, (0.62 * nz - 0.48 * u - 0.62 * ny) / Math.hypot(x, y, z));
    const hue = i < 6 ? cool : mixColor(violet, hot, diffuse);
    const color = mixColor(mixColor(bg, hue, 0.32 + 0.68 * diffuse), light, diffuse ** 14);
    return { u, ny, nz, limit: radius * (i < 6 ? 1 : cut), color };
  });
  canvas.clear(bg);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Each face bounds the interval of depths inside the solid at this pixel.
      let front = Infinity, back = -Infinity, color = bg;
      for (const face of faces) {
        const d = face.limit - face.u * (x - (w - 1) / 2) - face.ny * (y - (h - 1) / 2);
        if (Math.abs(face.nz) < 1e-8) {
          if (d < 0) { front = -Infinity; break; }
        } else if (face.nz < 0) back = Math.max(back, d / face.nz);
        else if (d / face.nz < front) { front = d / face.nz; color = face.color; }
        if (front < back) break;
      }
      if (front > back) canvas.set(x, y, color);
    }
  }
}

// GRID: draw the back rows first so rising columns hide their neighbours.
function drawGrid(t: number, w: number, h: number) {
  const { bg, cool, violet, hot, light } = screenColors();
  canvas.clear(bg);
  const size = Math.min(w, h);
  const unit = Math.max(1, Math.round(size / 32));
  const n = Math.max(1, Math.floor(size / (4 * unit)));
  const lift = Math.max(1, Math.floor(size * 0.38));
  const base = Math.floor((h + lift) / 2) - n * unit;
  const angle = t * 0.32;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const u = i - (n - 1) / 2, v = j - (n - 1) / 2;
      const sweep = u * Math.cos(angle) + v * Math.sin(angle);
      const wave = 0.5 + 0.32 * Math.sin(sweep * 1.2 - t * 2.5)
        + 0.18 * Math.cos(Math.hypot(u, v) * 1.7 - t * 1.8);
      const x = Math.floor(w / 2) + (i - j) * 2 * unit;
      const bottom = base + (i + j) * unit;
      const y = bottom - Math.round(lift * wave);
      const hue = wave < 0.5 ? mixColor(violet, cool, wave * 2) : mixColor(cool, hot, wave * 2 - 1);
      const top = mixColor(hue, light, wave ** 5);
      const left = mixColor(bg, hue, 0.26), right = mixColor(bg, hue, 0.54);
      for (let k = 0; k < 2 * unit; k++) {
        const inset = Math.ceil(k / 2);
        const cap = 2 * unit + 1 - 2 * inset;
        for (const dx of [-k - 1, k]) {
          canvas.rect(x + dx, y + inset, 1, cap, top);
          canvas.rect(x + dx, y + inset + cap, 1, bottom - y, dx < 0 ? left : right);
        }
      }
    }
  }
}

// SWARM: sample the recent paths of two interwoven schools of fireflies.
function drawSwarm(t: number, w: number, h: number) {
  const { bg, cool, violet, hot, light } = screenColors();
  canvas.clear(bg);
  const cx = (w - 1) / 2, cy = (h - 1) / 2;
  for (let j = 20; j >= 0; j--) {
    const time = t - j * 0.025;
    for (let i = 0; i < 16; i++) {
      const side = i % 2 ? 1 : -1;
      const a = time * 1.13 - (i >> 1) * 0.12;
      const spin = time * 2.4 + i * 2.4;
      const spread = 0.19 + 0.12 * Math.sin(time * 0.81 + side);
      const x = side * 0.65 * Math.cos(a) + spread * Math.sin(spin);
      const y = 0.6 * Math.sin(a * 1.47 + side * time * 0.34) + spread * Math.cos(spin);
      const hue = mixColor(side > 0 ? cool : hot, violet, j / 20);
      const color = j ? mixColor(bg, hue, (1 - j / 21) ** 2) : mixColor(hue, light, 0.78);
      canvas.set(Math.round(cx * (1 + x)), Math.round(cy * (1 + y)), color);
    }
  }
}

// QUAD: a square grid subdivides in waves, then folds back along the other diagonal.
function drawQuad(t: number, w: number, h: number) {
  const { bg, cool, light } = screenColors();
  const fill = mixColor(bg, cool, 0.58);
  canvas.clear(bg);
  const levels = Math.max(1, Math.min(5, Math.floor(Math.log2(Math.min(w, h) / 4))));
  const cells = 1 << levels;
  const side = cells * Math.max(1, Math.floor(Math.min(w, h) / cells));
  const step = 1.1, stagger = 1.35, hold = 0.18;
  const duration = levels * step + stagger * (1 - 2 / cells);
  const period = 2 * (duration + hold);
  const cycle = t % period;
  const merging = cycle > duration + hold;
  const phase = merging ? 2 * duration + hold - cycle : cycle;

  function tile(x: number, y: number, size: number, depth: number) {
    const n = 1 << depth;
    const col = x / size, row = y / size;
    const wave = (row + (merging ? n - col - 1 : col)) / (2 * n);
    // Child waves start as soon as their parent opens, while neighbouring tiles are still splitting.
    const progress = depth === levels ? 0 : Math.max(0, Math.min(1, (phase - depth * step - wave * stagger) / step));
    const px = Math.floor((w - side) / 2) + x, py = Math.floor((h - side) / 2) + y;
    const half = size / 2;
    if (progress === 1) {
      for (let i = 0; i < 4; i++) {
        tile(x + (i % 2) * half, y + (i >> 1) * half, half, depth + 1);
      }
      return;
    }
    canvas.rect(px, py, size - 1, size - 1, fill);
    if (progress <= 0) return;

    // Interpolate the leading pixel of each cut, leaving a dark seam behind it.
    const reach = progress * (half + 2);
    const midX = px + half - 1, midY = py + half - 1;
    for (let d = 0; d < half && d < reach; d++) {
      const age = reach - d;
      const edge = mixColor(light, bg, (age - 1) / 2);
      const ink = mixColor(fill, edge, age);
      canvas.set(midX - d, midY, ink);
      canvas.set(midX + d, midY, ink);
      canvas.set(midX, midY - d, ink);
      canvas.set(midX, midY + d, ink);
    }
  }
  tile(0, 0, side, 0);
}

// TRACES: route several wires at once. Each grid point belongs to exactly one wire.
let traceW = 0, traceH = 0, traceTime = 0, traceSteps = 0;
let traces: { start: number; path: number[] }[] = [];

function initTraces(w: number, h: number) {
  traceW = w; traceH = h; traceTime = 0; traceSteps = 0;
  traces = [];
  const used = new Uint8Array(w * h);
  const seeds = Array.from(used.keys());
  for (let i = seeds.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [seeds[i], seeds[j]] = [seeds[j]!, seeds[i]!];
  }
  const lanes = [0, 0, 0, 0];
  for (const seed of seeds) {
    if (used[seed]) continue;
    const path = [seed];
    used[seed] = 1;
    let at = seed, direction = 0;
    while (path.length < 24) {
      const options = [];
      if (at % w > 0 && !used[at - 1]) options.push(-1);
      if (at % w < w - 1 && !used[at + 1]) options.push(1);
      if (at >= w && !used[at - w]) options.push(-w);
      if (at + w < used.length && !used[at + w]) options.push(w);
      if (!options.length) break;
      if (!options.includes(direction) || Math.random() < 0.55) {
        direction = options[Math.floor(Math.random() * options.length)]!;
      }
      at += direction;
      used[at] = 1;
      path.push(at);
    }
    const lane = lanes.indexOf(Math.min(...lanes));
    const start = lanes[lane]!;
    traces.push({ start, path });
    lanes[lane] = start + path.length;
  }
  traceSteps = Math.max(...lanes);
}

function drawTraces(dt: number, w: number, h: number) {
  const { bg, cool, light } = screenColors();
  canvas.clear(bg);
  const pitch = Math.max(2, Math.round(Math.min(w, h) / 11));
  const cols = Math.max(1, Math.floor(w / pitch)), rows = Math.max(1, Math.floor(h / pitch));
  if (cols !== traceW || rows !== traceH || traceTime >= 10) initTraces(cols, rows);
  traceTime += dt;
  const ox = Math.floor((w - 1 - (cols - 1) * pitch) / 2);
  const oy = Math.floor((h - 1 - (rows - 1) * pitch) / 2);
  const head = Math.min(1, traceTime / 6) * traceSteps;
  const tail = Math.max(0, (traceTime - 7) / 3) * traceSteps;
  const wire = mixColor(bg, cool, 0.72);
  for (const { start, path } of traces) {
    if (start > head || start + path.length <= tail) continue;
    for (let i = 0; i < path.length; i++) {
      const point = path[i]!, next = path[i + 1] ?? point;
      const x = ox + (point % cols) * pitch, y = oy + Math.floor(point / cols) * pitch;
      const dx = Math.sign(next % cols - point % cols), dy = Math.sign(next - point - dx);
      const length = next === point ? 1 : pitch;
      for (let k = 0; k < length; k++) {
        const pos = start + i + k / length;
        if (pos < tail || pos > head) continue;
        const glow = Math.max(0, 1 - (head - pos) / 2);
        const color = i === 0 && k === 0 || next === point ? cool : wire;
        canvas.set(x + dx * k, y + dy * k, mixColor(color, light, glow));
      }
    }
  }
}

// SPROUT: scatter Poisson-disc seeds, then grow curved branches through them.
interface SproutPoint {
  x: number; y: number; radius: number; reveal: number;
  parent: number; distance: number; children: number;
}
let sproutW = 0, sproutH = 0, sproutTime = 0, sproutLength = 0;
let sprouts: SproutPoint[] = [];

function initSprout(w: number, h: number) {
  sproutW = w; sproutH = h; sproutTime = 0; sproutLength = 0;
  const cx = Math.floor(w / 2), cy = Math.floor(h / 2);
  const gap = Math.max(3, Math.sqrt(w * h) / 9);
  sprouts = [{ x: cx, y: cy, radius: 0, reveal: 0, parent: 0, distance: 0, children: 0 }];
  const active = [sprouts[0]!];
  // Bridson sampling on integer pixels. The area-scaled gap keeps the point count small.
  while (active.length) {
    const i = Math.floor(Math.random() * active.length);
    const origin = active[i]!;
    let placed = false;
    for (let attempt = 0; attempt < 24; attempt++) {
      const angle = Math.random() * Math.PI * 2;
      const r = gap * Math.sqrt(1 + 3 * Math.random());
      const x = Math.round(origin.x + r * Math.cos(angle));
      const y = Math.round(origin.y + r * Math.sin(angle));
      if (x < 1 || x >= w - 1 || y < 1 || y >= h - 1) continue;
      if (sprouts.some(p => (p.x - x) ** 2 + (p.y - y) ** 2 < gap * gap)) continue;
      const seed = { x, y, radius: Math.hypot(x - cx, y - cy), reveal: Math.random() * 0.75,
        parent: 0, distance: 0, children: 0 };
      sprouts.push(seed);
      active.push(seed);
      placed = true;
      break;
    }
    if (!placed) active.splice(i, 1);
  }

  // Prefer short outward steps over sideways ones. Parents always grow before their tips.
  sprouts.sort((a, b) => a.radius - b.radius);
  for (let i = 1; i < sprouts.length; i++) {
    const p = sprouts[i]!;
    let best = Infinity;
    for (let j = 0; j < i; j++) {
      const q = sprouts[j]!;
      const length = Math.hypot(p.x - q.x, p.y - q.y);
      const score = length - 0.45 * (p.radius - q.radius) + q.children * gap * 0.09;
      if (score >= best) continue;
      best = score;
      p.parent = j;
      p.distance = q.distance + length;
    }
    sprouts[p.parent]!.children++;
    sproutLength = Math.max(sproutLength, p.distance);
  }
}

function drawSprout(dt: number, w: number, h: number) {
  if (w !== sproutW || h !== sproutH || sproutTime >= 9) initSprout(w, h);
  sproutTime += dt;
  const { bg, cool, light, hot } = screenColors();
  const leaf = hexNum(activeTheme().ansi2, 0x83c7a3);
  canvas.clear(bg);
  const growth = Math.min(1, (sproutTime - 1) / 5.5);
  const front = growth * sproutLength;
  const fade = Math.min(1, (9 - sproutTime) / 1.3);
  for (const p of sprouts) {
    if (sproutTime < p.reveal) continue;
    const flash = Math.max(0, 1 - (sproutTime - p.reveal) * 3);
    canvas.set(p.x, p.y, mixColor(bg, cool, fade * (0.35 + 0.65 * flash)));
  }
  if (growth < 0) return;
  for (let i = 1; i < sprouts.length; i++) {
    const p = sprouts[i]!, q = sprouts[p.parent]!;
    if (front <= q.distance) continue;
    const length = p.distance - q.distance;
    const progress = Math.min(1, (front - q.distance) / length);
    const parent = sprouts[q.parent]!;
    // Carry the incoming branch's tangent into the new shoot.
    const bend = 0.4 * length / Math.max(1, q.distance - parent.distance);
    const bx = q.x + (q.x - parent.x) * bend, by = q.y + (q.y - parent.y) * bend;
    const color = mixColor(bg, mixColor(cool, leaf, p.distance / sproutLength), fade * 0.8);
    let x = q.x, y = q.y;
    const steps = Math.ceil(length * progress);
    for (let k = 1; k <= steps; k++) {
      const u = progress * k / steps, v = 1 - u;
      const nx = Math.round(v * v * q.x + 2 * u * v * bx + u * u * p.x);
      const ny = Math.round(v * v * q.y + 2 * u * v * by + u * u * p.y);
      canvas.line(x, y, nx, ny, color);
      x = nx; y = ny;
    }
    if (progress < 1) canvas.set(x, y, light);
    else if (!p.children) {
      const glow = 0.5 + 0.5 * Math.sin(sproutTime * 4 - p.distance);
      canvas.set(x, y, mixColor(bg, mixColor(leaf, hot, glow), fade));
    }
  }
  canvas.set(sprouts[0]!.x, sprouts[0]!.y, mixColor(bg, hot, fade));
}

// ---- Main render loop -------------------------------------------------------

function view(frame: Frame) {
  const now = Date.now();
  if (now - lastPoll >= 450) {
    lastPoll = now;
    pollBridge();
    if (state.copilot) pollCopilot();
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

  if (mode === "LISSA" || mode === "KNOT") drawStrand(mode, tSec, w, h);
  else if (mode === "CUBE") drawCube(tSec, w, h);
  else if (mode === "HEX") drawHex(tSec, w, h);
  else if (mode === "ORTHO") drawOrtho(tSec, w, h);
  else if (mode === "ISO") drawIso(tSec, w, h);
  else if (mode === "SNAKE") drawSnake(tSec, dtSec, w, h);
  else if (mode === "TETRIS") drawTetris(dtSec, w, h);
  else if (mode === "HILBERT") drawHilbert(dtSec, w, h);
  else if (mode === "MAZE") drawMaze(dtSec, w, h);
  else if (mode === "FLOW") drawFlow(tSec, dtSec, w, h);
  else if (mode === "BSP") drawBsp(dtSec, w, h);
  else if (mode === "PRIM") drawPrim(dtSec, w, h);
  else if (mode === "TESS") drawTess(tSec * 1.25, w, h);
  else if (mode === "GYRO") drawGyro(tSec, w, h);
  else if (mode === "LAVA") drawLava(tSec, w, h);
  else if (mode === "GEM") drawGem(tSec, w, h);
  else if (mode === "GRID") drawGrid(tSec, w, h);
  else if (mode === "SWARM") drawSwarm(tSec, w, h);
  else if (mode === "QUAD") drawQuad(tSec, w, h);
  else if (mode === "TRACES") drawTraces(dtSec, w, h);
  else if (mode === "SPROUT") drawSprout(dtSec, w, h);
  else drawSnap(tSec, dtSec, w, h);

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

const MODE_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "-", "=", "a", "s", "d", "f", "g", "j", "k", "t", "b", "n", "m"];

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
