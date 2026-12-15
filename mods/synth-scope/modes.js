import { PathBuilder, Background } from "gpui-kit";

export const alpha = (hex, a) =>
  `${String(hex).slice(0, 7)}${Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, "0")}`;

export function grad(angle, c1, c2, opacity = 1) {
  return Background.linear_gradient(
    angle,
    Background.stop(alpha(c1, opacity), 0),
    Background.stop(alpha(c2, opacity), 1),
  ).color_space("oklab");
}

// Single-FFI-call polyline & filled-under-curve builders via add_polygon.
const polyStroke = (pts, w) => PathBuilder.stroke(w).add_polygon(pts, false).build();
const polyFillUnder = (pts, baseY) =>
  PathBuilder.fill().add_polygon([[pts[0][0], baseY], ...pts, [pts[pts.length - 1][0], baseY]], true).build();

function circlePath(cx, cy, r, strokeWidth = null) {
  const pb = strokeWidth == null ? PathBuilder.fill() : PathBuilder.stroke(strokeWidth);
  pb.move_to(cx + r, cy)
    .arc_to(r, r, 0, true, true, cx - r, cy)
    .arc_to(r, r, 0, true, true, cx + r, cy);
  if (strokeWidth == null) pb.close();
  return pb.build();
}

const paint = (path, bg) => window.paint_path(path, bg).absolute().inset_0().size_full();

// Cache immutable static Paths per (w, h) to keep render() FFI calls tiny.
const staticCache = new Map();
export function cached(key, build) {
  let v = staticCache.get(key);
  if (!v) {
    if (staticCache.size > 32) staticCache.clear();
    v = build();
    staticCache.set(key, v);
  }
  return v;
}

// CRT graticule grid with dashed center axes and fine tick marks (cached per size).
function graticule(w, h, pal) {
  const { grid, axes, ticks } = cached(`grat:${w | 0}x${h | 0}`, () => {
    const cols = 10, rows = 6;
    const pb = PathBuilder.stroke(0.75);
    for (let i = 1; i < cols; i++) {
      const x = (w / cols) * i;
      pb.move_to(x, 0).line_to(x, h);
    }
    for (let j = 1; j < rows; j++) {
      const y = (h / rows) * j;
      pb.move_to(0, y).line_to(w, y);
    }
    const ax = PathBuilder.stroke(1).dash_array([4, 4]);
    ax.move_to(0, h * 0.5).line_to(w, h * 0.5);
    ax.move_to(w * 0.5, 0).line_to(w * 0.5, h);
    const tk = PathBuilder.stroke(1);
    for (let i = 1; i < 40; i++) {
      const x = (w / 40) * i;
      const len = i % 4 === 0 ? 4.5 : 2;
      tk.move_to(x, h * 0.5 - len).line_to(x, h * 0.5 + len);
    }
    return { grid: pb.build(), axes: ax.build(), ticks: tk.build() };
  });
  return [
    paint(grid, alpha(pal.grid, 0.075)),
    paint(axes, alpha(pal.grid, 0.16)),
    paint(ticks, alpha(pal.grid, 0.14)),
  ];
}

export function specLevel(i, count, t, energy) {
  const u = i / (count - 1);
  const bell = 0.35 + 0.65 * Math.sin(u * Math.PI);
  const raw =
    0.42 +
    0.28 * Math.sin(u * 9.0 - t * 3.1) +
    0.19 * Math.sin(u * 17.0 + t * 2.2) +
    0.14 * Math.cos(u * 5.0 - t * 1.4) +
    0.11 * Math.sin(u * 29.0 + t * 4.5);
  return Math.max(0.08, Math.min(0.96, raw * bell * (0.68 + 0.32 * energy)));
}

// 1. Wave — Multi-harmonic lo-fi analog oscilloscope (6 add_polygon calls total)
export function paintWave(s, w, h, pal) {
  const { t, energy } = s;
  const mid = h * 0.52;
  const amp = h * 0.28 * energy;
  const steps = 64;
  const primary = [], ghost = [], sub = [];
  const drift = Math.sin(t * 0.45) * 0.6;

  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const x = u * w;
    const env = 0.28 + 0.72 * Math.sin(u * Math.PI);
    const y1 =
      Math.sin(u * Math.PI * 4.0 - t * 2.3) * 0.55 +
      Math.sin(u * Math.PI * 7.0 + t * 1.55 + drift) * 0.26 +
      Math.sin(u * Math.PI * 13.0 - t * 3.8) * 0.13 +
      Math.cos(u * Math.PI * 2.0 + t * 0.9) * 0.18;
    primary.push([x, mid - y1 * amp * env]);

    const gt = t - 0.18;
    const y2 =
      Math.sin(u * Math.PI * 4.0 - gt * 2.3) * 0.52 +
      Math.sin(u * Math.PI * 7.0 + gt * 1.55 + drift) * 0.24 +
      Math.cos(u * Math.PI * 2.0 + gt * 0.9) * 0.20;
    ghost.push([x, mid - y2 * amp * env * 0.88]);

    const y3 =
      Math.sin(u * Math.PI * 3.0 + t * 1.2) * 0.45 +
      Math.sin(u * Math.PI * 5.0 - t * 1.9) * 0.30;
    sub.push([x, mid - y3 * amp * env * 0.52]);
  }

  const fillGrad = Background.linear_gradient(
    180,
    Background.stop(alpha(pal.b, 0.16), 0),
    Background.stop(alpha(pal.a, 0.0), 1),
  ).color_space("oklab");

  return [
    ...graticule(w, h, pal),
    paint(polyFillUnder(primary, h), fillGrad),
    paint(polyStroke(sub, 1.2), alpha(pal.c, 0.24)),
    paint(polyStroke(ghost, 1.5), grad(90, pal.b, pal.c, 0.36)),
    paint(polyStroke(primary, 10), grad(90, pal.a, pal.b, 0.12)),
    paint(polyStroke(primary, 4.2), grad(90, pal.a, pal.b, 0.32)),
    paint(polyStroke(primary, 1.9), grad(90, pal.a, pal.b, 0.98)),
  ];
}

// 2. X-Y — Analog Lissajous phase portrait (4 add_polygon calls total)
export function paintLissajous(s, w, h, pal) {
  const { t, energy } = s;
  const cx = w * 0.5, cy = h * 0.52;
  const rx = Math.min(w * 0.34, h * 0.72) * (0.85 + 0.15 * energy);
  const ry = h * 0.36 * (0.85 + 0.15 * energy);
  const fx = 3;
  const fy = 2 + 0.5 * (1 + Math.sin(t * 0.14));
  const phase = t * 0.75;
  const steps = 96;
  const pts = [], trail = [];

  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    pts.push([cx + Math.sin(fx * a + phase) * rx, cy + Math.sin(fy * a) * ry]);
    trail.push([cx + Math.sin(fx * a + phase - 0.16) * rx * 0.94, cy + Math.sin(fy * a - 0.08) * ry * 0.94]);
  }

  const ba = (t * 2.2) % (Math.PI * 2);
  const bx = cx + Math.sin(fx * ba + phase) * rx;
  const by = cy + Math.sin(fy * ba) * ry;

  return [
    ...graticule(w, h, pal),
    paint(polyStroke(trail, 1.3), grad(45, pal.c, pal.b, 0.28)),
    paint(polyStroke(pts, 9.5), grad(45, pal.a, pal.b, 0.12)),
    paint(polyStroke(pts, 4), grad(45, pal.a, pal.b, 0.34)),
    paint(polyStroke(pts, 1.8), grad(45, pal.a, pal.b, 0.98)),
    paint(circlePath(bx, by, 7.5), alpha(pal.a, 0.32)),
    paint(circlePath(bx, by, 2.8), pal.core),
  ];
}

// 3. Outrun — Retrowave striped sun + scrolling perspective grid + horizon wave
export function paintOutrun(s, w, h, pal) {
  const { t, energy } = s;
  const horizon = h * 0.56;
  const cx = w * 0.5;

  const bg = cached(`outrun:${w | 0}x${h | 0}`, () => {
    const sunR = Math.min(w * 0.16, h * 0.32);
    const sunCy = horizon - sunR * 0.18;
    const slices = PathBuilder.fill();
    for (let i = 0; i < 5; i++) {
      const sy = sunCy + sunR * (0.12 + i * 0.17);
      const sh = 1.6 + i * 1.1;
      slices.move_to(cx - sunR - 2, sy).line_to(cx + sunR + 2, sy)
        .line_to(cx + sunR + 2, sy + sh).line_to(cx - sunR - 2, sy + sh).close();
    }
    const ground = PathBuilder.fill();
    ground.move_to(0, horizon).line_to(w, horizon).line_to(w, h).line_to(0, h).close();
    const vGrid = PathBuilder.stroke(1);
    for (let i = -8; i <= 8; i++) {
      vGrid.move_to(cx + i * (w * 0.045), horizon).line_to(cx + i * (w * 0.19), h);
    }
    return {
      sun: circlePath(cx, sunCy, sunR),
      slices: slices.build(),
      ground: ground.build(),
      vGrid: vGrid.build(),
    };
  });

  const hGrid = PathBuilder.stroke(1);
  const speed = (t * 0.55) % 1;
  for (let i = 0; i < 8; i++) {
    const y = horizon + Math.pow((i + speed) / 8, 2.2) * (h - horizon);
    hGrid.move_to(0, y).line_to(w, y);
  }

  const wave = [];
  for (let i = 0; i <= 60; i++) {
    const u = i / 60;
    const env = Math.sin(u * Math.PI);
    const y = horizon - Math.abs(
      Math.sin(u * Math.PI * 5 - t * 2.1) * 0.55 +
      Math.sin(u * Math.PI * 11 + t * 1.4) * 0.30
    ) * (h * 0.14 * energy) * env;
    wave.push([u * w, y]);
  }

  const gridGrad = Background.linear_gradient(
    180,
    Background.stop(alpha(pal.b, 0.48), 0),
    Background.stop(alpha(pal.a, 0.16), 1),
  ).color_space("oklab");

  return [
    paint(bg.sun, grad(180, pal.c, pal.b, 1)),
    paint(bg.slices, pal.bgBot),
    paint(bg.ground, Background.linear_gradient(
      180,
      Background.stop(alpha(pal.bgBot, 0.96), 0),
      Background.stop(pal.bgTop, 1),
    ).color_space("oklab")),
    paint(bg.vGrid, gridGrad),
    paint(hGrid.build(), gridGrad),
    paint(polyStroke(wave, 8.5), grad(90, pal.a, pal.b, 0.16)),
    paint(polyStroke(wave, 3.4), grad(90, pal.a, pal.b, 0.45)),
    paint(polyStroke(wave, 1.7), grad(90, pal.a, pal.c, 0.98)),
  ];
}

// 4. Spec — 80s Hi-Fi VFD segmented spectrum analyzer (dashed strokes = ~48 FFI calls)
export function paintSpec(s, w, h, pal) {
  const { t, energy, peaks } = s;
  const count = peaks.length;
  const padX = 18, topY = 34, baseY = h * 0.78;
  const maxH = baseY - topY;
  const stepW = (w - padX * 2) / count;
  const barW = Math.max(4, stepW - 5);
  const segH = 4.2, segGap = 2.4, segStep = segH + segGap;
  const maxSegs = Math.max(4, Math.floor(maxH / segStep));
  const fullH = maxSegs * segStep;

  const bg = cached(`spec:${w | 0}x${h | 0}:${count}`, () => {
    const grid = PathBuilder.stroke(0.75).dash_array([3, 4]);
    for (let k = 0; k <= 3; k++) {
      const gy = topY + (maxH / 3) * k;
      grid.move_to(padX, gy).line_to(w - padX, gy);
    }
    const baseLine = PathBuilder.stroke(1);
    baseLine.move_to(padX, baseY + 1).line_to(w - padX, baseY + 1);
    const ghost = PathBuilder.stroke(barW).dash_array([segH, segGap]);
    for (let i = 0; i < count; i++) {
      const cx = padX + (i + 0.5) * stepW;
      ghost.move_to(cx, baseY).line_to(cx, baseY - fullH);
    }
    return { grid: grid.build(), baseLine: baseLine.build(), ghost: ghost.build() };
  });

  const lit = PathBuilder.stroke(barW).dash_array([segH, segGap]);
  const refl = PathBuilder.stroke(barW).dash_array([segH * 0.75, segGap + segH * 0.25]);
  const caps = PathBuilder.stroke(2.4);

  for (let i = 0; i < count; i++) {
    const cx = padX + (i + 0.5) * stepW;
    const lvl = specLevel(i, count, t, energy);
    const nLit = Math.max(1, Math.round(lvl * maxSegs));
    lit.move_to(cx, baseY).line_to(cx, baseY - nLit * segStep);
    refl.move_to(cx, baseY + 4).line_to(cx, baseY + 4 + Math.min(3, nLit) * segStep);
    const pk = Math.min(maxSegs, Math.max(nLit, Math.round(peaks[i] * maxSegs)));
    const py = baseY - pk * segStep - 1.5;
    caps.move_to(cx - barW * 0.5, py).line_to(cx + barW * 0.5, py);
  }

  return [
    paint(bg.grid, alpha(pal.grid, 0.1)),
    paint(bg.ghost, alpha(pal.grid, 0.06)),
    paint(lit.build(), grad(0, pal.a, pal.b, 1)),
    paint(refl.build(), Background.linear_gradient(
      180,
      Background.stop(alpha(pal.a, 0.22), 0),
      Background.stop(alpha(pal.a, 0.0), 1),
    ).color_space("oklab")),
    paint(bg.baseLine, alpha(pal.a, 0.3)),
    paint(caps.build(), pal.c),
  ];
}

// 5. Life — Fast phosphor Conway's Game of Life (36×16, 2-call stroke cells, ~12.5 gen/sec)
export const LIFE_COLS = 36;
export const LIFE_ROWS = 16;

export function createLife() {
  const n = LIFE_COLS * LIFE_ROWS;
  const cells = new Uint8Array(n);
  const trail = new Uint8Array(n); // 0..3 discrete CRT decay steps
  seedLife(cells, trail);
  return { cells, trail, history: [], stuck: 0, accum: 0 };
}

function seedLife(cells, trail) {
  for (let i = 0; i < cells.length; i++) {
    const on = Math.random() < 0.31 ? 1 : 0;
    cells[i] = on;
    trail[i] = on ? 3 : 0;
  }
}

function hashGrid(cells) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < cells.length; i++) {
    h ^= cells[i] ? 1 : 0;
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

const LIFE_STEP = 1 / 8.5; // 8.5 generations / sec at 100%

export function tickLife(life, dt, speed = 1) {
  const step = LIFE_STEP / (speed || 1);
  life.accum += dt;
  if (life.accum < step) return false;
  life.accum = Math.min(life.accum - step, step);

  const { cells, trail } = life;
  const next = new Uint8Array(cells.length);
  for (let r = 0; r < LIFE_ROWS; r++) {
    const rUp = ((r - 1 + LIFE_ROWS) % LIFE_ROWS) * LIFE_COLS;
    const rMid = r * LIFE_COLS;
    const rDn = ((r + 1) % LIFE_ROWS) * LIFE_COLS;
    for (let c = 0; c < LIFE_COLS; c++) {
      const cL = (c - 1 + LIFE_COLS) % LIFE_COLS;
      const cR = (c + 1) % LIFE_COLS;
      const n =
        (cells[rUp + cL] ? 1 : 0) + (cells[rUp + c] ? 1 : 0) + (cells[rUp + cR] ? 1 : 0) +
        (cells[rMid + cL] ? 1 : 0) + (cells[rMid + cR] ? 1 : 0) +
        (cells[rDn + cL] ? 1 : 0) + (cells[rDn + c] ? 1 : 0) + (cells[rDn + cR] ? 1 : 0);
      const idx = rMid + c;
      const alive = cells[idx];
      if (alive) {
        next[idx] = (n === 2 || n === 3) ? Math.min(255, alive + 1) : 0;
      } else {
        next[idx] = n === 3 ? 1 : 0;
      }
      trail[idx] = next[idx] ? 3 : (trail[idx] > 0 ? trail[idx] - 1 : 0);
    }
  }
  life.cells = next;

  // Detect extinction, still lifes, or oscillators up to period 16
  const h = hashGrid(next);
  if (life.history.includes(h)) life.stuck += step;
  else life.stuck = 0;
  life.history.push(h);
  if (life.history.length > 16) life.history.shift();

  // Reseed after ~10 seconds stuck in a repeating pattern (at any speed)
  if (life.stuck >= 10) {
    seedLife(life.cells, life.trail);
    life.history = [];
    life.stuck = 0;
  }
  return true;
}

export function lifeLayout(w, h) {
  const padX = 14, padTop = 32, padBot = 20;
  const availW = w - padX * 2;
  const availH = h - padTop - padBot;
  const cell = Math.min(availW / LIFE_COLS, availH / LIFE_ROWS);
  const gridW = cell * LIFE_COLS;
  const gridH = cell * LIFE_ROWS;
  return { ox: (w - gridW) * 0.5, oy: padTop + (availH - gridH) * 0.5, cell, gridW, gridH };
}

export function paintLifeCell(life, x, y, w, h) {
  const { ox, oy, cell } = lifeLayout(w, h);
  const c = Math.floor((x - ox) / cell);
  const r = Math.floor((y - oy) / cell);
  if (c < 0 || c >= LIFE_COLS || r < 0 || r >= LIFE_ROWS) return false;
  const idx = r * LIFE_COLS + c;
  if (life.cells[idx] === 1) return false;
  life.cells[idx] = 1;
  life.trail[idx] = 3;
  life.stuck = 0;
  return true;
}

export function paintLife(s, w, h, pal) {
  const { life } = s;
  const { ox, oy, cell, gridW, gridH } = lifeLayout(w, h);
  const gap = Math.max(1.4, cell * 0.18);
  const sz = Math.max(2, cell - gap);
  const halfCell = cell * 0.5;
  const step = LIFE_STEP / (s.lifeSpeed || 1);
  const p = Math.max(0, Math.min(1, life.accum / step));
  const easeIn = 1 - (1 - p) * (1 - p);

  const gridPath = cached(`life-grid:${w | 0}x${h | 0}`, () => {
    const pb = PathBuilder.stroke(0.6);
    for (let c = 0; c <= LIFE_COLS; c++) {
      const x = ox + c * cell;
      pb.move_to(x, oy).line_to(x, oy + gridH);
    }
    for (let r = 0; r <= LIFE_ROWS; r++) {
      const y = oy + r * cell;
      pb.move_to(ox, y).line_to(ox + gridW, y);
    }
    return pb.build();
  });

  // Newborn cells grow & brighten in; dying trail cells shrink & dim out (when lifeScale is on)
  const scale = s.lifeScale !== false;
  const newSz = scale ? Math.max(1.2, sz * (0.32 + 0.68 * easeIn)) : sz;
  const fade2Sz = scale ? Math.max(1.2, sz * (0.82 - 0.32 * p)) : sz;
  const fade1Sz = scale ? Math.max(1.0, sz * (0.50 - 0.34 * p)) : sz;

  const fade1 = PathBuilder.stroke(fade1Sz);
  const fade2 = PathBuilder.stroke(fade2Sz);
  const mature = PathBuilder.stroke(sz);
  const newborn = PathBuilder.stroke(newSz);
  let hasFade1 = false, hasFade2 = false, hasMature = false, hasNewborn = false;

  for (let r = 0; r < LIFE_ROWS; r++) {
    const cy = oy + r * cell + halfCell;
    const rowOff = r * LIFE_COLS;
    for (let c = 0; c < LIFE_COLS; c++) {
      const idx = rowOff + c;
      const age = life.cells[idx];
      const cx = ox + c * cell + halfCell;
      if (age === 1) {
        hasNewborn = true;
        newborn.move_to(cx - newSz * 0.5, cy).line_to(cx + newSz * 0.5, cy);
      } else if (age > 1) {
        hasMature = true;
        mature.move_to(cx - sz * 0.5, cy).line_to(cx + sz * 0.5, cy);
      } else if (life.trail[idx] === 2) {
        hasFade2 = true;
        fade2.move_to(cx - fade2Sz * 0.5, cy).line_to(cx + fade2Sz * 0.5, cy);
      } else if (life.trail[idx] === 1) {
        hasFade1 = true;
        fade1.move_to(cx - fade1Sz * 0.5, cy).line_to(cx + fade1Sz * 0.5, cy);
      }
    }
  }

  const out = [paint(gridPath, alpha(pal.grid, 0.07))];
  if (hasFade1) out.push(paint(fade1.build(), alpha(pal.b, 0.22 * (1 - p))));
  if (hasFade2) out.push(paint(fade2.build(), alpha(pal.b, 0.38 - 0.16 * p)));
  if (hasMature) out.push(paint(mature.build(), grad(120, pal.a, pal.b, 0.92)));
  if (hasNewborn) out.push(paint(newborn.build(), alpha(pal.c, 0.32 + 0.68 * easeIn)));
  return out;
}

// 6. Wireframe — Vectrex-style tumbling nested 3D cube + octahedron
const CUBE_V = [
  [-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1],
  [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1],
];
const CUBE_E = [
  [0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4],
  [0, 4], [1, 5], [2, 6], [3, 7],
];
const OCT_V = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const OCT_E = [
  [0, 2], [0, 3], [0, 4], [0, 5], [1, 2], [1, 3], [1, 4], [1, 5],
  [2, 4], [4, 3], [3, 5], [5, 2],
];

export function paintWireframe(s, w, h, pal) {
  const { t, energy } = s;
  const cx = w * 0.5, cy = h * 0.52;
  const sc = Math.min(w, h) * 0.34 * (0.9 + 0.1 * energy);
  const ax = t * 0.55, ay = t * 0.82, az = t * 0.28;
  const cax = Math.cos(ax), sax = Math.sin(ax);
  const cay = Math.cos(ay), say = Math.sin(ay);
  const caz = Math.cos(az), saz = Math.sin(az);
  const project = ([x, y, z], scale) => {
    const x1 = x * cay - z * say, z1 = x * say + z * cay;
    const y2 = y * cax - z1 * sax, z2 = y * sax + z1 * cax;
    const x3 = x1 * caz - y2 * saz, y3 = x1 * saz + y2 * caz;
    const p = 3.2 / (3.8 - z2);
    return [cx + x3 * scale * p, cy + y3 * scale * p];
  };

  const cPts = CUBE_V.map((v) => project(v, sc));
  const oPts = OCT_V.map((v) => project(v, sc * 0.68));
  const cubeHalo = PathBuilder.stroke(5), cubeCore = PathBuilder.stroke(1.7);
  for (const [a, b] of CUBE_E) {
    cubeHalo.move_to(cPts[a][0], cPts[a][1]).line_to(cPts[b][0], cPts[b][1]);
    cubeCore.move_to(cPts[a][0], cPts[a][1]).line_to(cPts[b][0], cPts[b][1]);
  }
  const octPath = PathBuilder.stroke(1.4);
  for (const [a, b] of OCT_E) {
    octPath.move_to(oPts[a][0], oPts[a][1]).line_to(oPts[b][0], oPts[b][1]);
  }
  const verts = PathBuilder.fill();
  for (const [vx, vy] of cPts) {
    verts.move_to(vx + 2.4, vy).arc_to(2.4, 2.4, 0, true, true, vx - 2.4, vy).arc_to(2.4, 2.4, 0, true, true, vx + 2.4, vy).close();
  }

  return [
    ...graticule(w, h, pal),
    paint(octPath.build(), grad(135, pal.c, pal.b, 0.72)),
    paint(cubeHalo.build(), grad(45, pal.a, pal.b, 0.24)),
    paint(cubeCore.build(), grad(45, pal.a, pal.b, 0.96)),
    paint(verts.build(), pal.core),
  ];
}

// 7. Rain — Crisp CRT matrix-grid digital rain (grid-locked dashes = ~80 FFI calls)
export function paintRain(s, w, h, pal) {
  const { t, energy } = s;
  const cols = 32, rows = 14;
  const padX = 14, padTop = 32, padBot = 20;
  const availW = w - padX * 2, availH = h - padTop - padBot;
  const cell = Math.min(availW / cols, availH / rows);
  const gridW = cell * cols, gridH = cell * rows;
  const ox = (w - gridW) * 0.5, oy = padTop + (availH - gridH) * 0.5;
  const gap = Math.max(1.4, cell * 0.18);
  const sz = Math.max(2, cell - gap);

  const gridPath = cached(`rain-grid:${w | 0}x${h | 0}`, () => {
    const pb = PathBuilder.stroke(0.6);
    for (let c = 0; c <= cols; c++) {
      const x = ox + c * cell;
      pb.move_to(x, oy).line_to(x, oy + gridH);
    }
    for (let r = 0; r <= rows; r++) {
      const y = oy + r * cell;
      pb.move_to(ox, y).line_to(ox + gridW, y);
    }
    return pb.build();
  });

  const heads = PathBuilder.stroke(sz);
  const bright = PathBuilder.stroke(sz).dash_array([sz, gap]);
  const mid = PathBuilder.stroke(sz).dash_array([sz, gap]);
  const dim = PathBuilder.stroke(sz).dash_array([sz, gap]);
  let hasHeads = false, hasBright = false, hasMid = false, hasDim = false;

  const span = (pb, cx, r0, r1) => {
    const a = Math.max(0, r0), b = Math.min(rows - 1, r1);
    if (b < a) return false;
    pb.move_to(cx, oy + a * cell + gap * 0.5).line_to(cx, oy + b * cell + gap * 0.5 + sz);
    return true;
  };

  for (let c = 0; c < cols; c++) {
    const speed = (1.6 + ((c * 7) % 5) * 0.55) * (0.75 + energy * 0.35);
    const tailLen = 4 + ((c * 11) % 6);
    const headRow = Math.floor((t * speed + c * 5.3) % (rows + tailLen)) - 1;
    const cx = ox + (c + 0.5) * cell;

    if (span(heads, cx, headRow, headRow)) hasHeads = true;
    if (span(bright, cx, headRow - 2, headRow - 1)) hasBright = true;
    const midStart = headRow - Math.ceil(tailLen * 0.65);
    if (span(mid, cx, midStart, headRow - 3)) hasMid = true;
    if (span(dim, cx, headRow - tailLen, midStart - 1)) hasDim = true;
  }

  const out = [paint(gridPath, alpha(pal.grid, 0.065))];
  if (hasDim) out.push(paint(dim.build(), alpha(pal.b, 0.16)));
  if (hasMid) out.push(paint(mid.build(), grad(180, pal.b, pal.a, 0.42)));
  if (hasBright) out.push(paint(bright.build(), grad(180, pal.a, pal.c, 0.80)));
  if (hasHeads) out.push(paint(heads.build(), pal.core));
  return out;
}

// 8. Radio — Subtle CRT scan lines behind the Mission-Control feed
export function paintRadio(_s, w, h, pal) {
  const scan = cached(`radio-scan:${w | 0}x${h | 0}`, () => {
    const pb = PathBuilder.stroke(0.6);
    for (let y = 34; y < h - 22; y += 24) {
      pb.move_to(10, y).line_to(w - 10, y);
    }
    return pb.build();
  });
  return [paint(scan, alpha(pal.grid, 0.08))];
}

export const MODES = [
  { id: "wave", label: "Wave", paint: paintWave },
  { id: "lissajous", label: "X-Y", paint: paintLissajous },
  { id: "outrun", label: "Outrun", paint: paintOutrun },
  { id: "spec", label: "Spec", paint: paintSpec },
  { id: "life", label: "Life", paint: paintLife },
  { id: "wireframe", label: "Wireframe", paint: paintWireframe },
  { id: "rain", label: "Rain", paint: paintRain },
  { id: "radio", label: "Radio", paint: paintRadio },
];
