// A many-colored icosahedron, painted with paint_path. It turns slowly all the time; a click
// flicks it faster, slowing back to the idle turn; clicks add up. Opened as a pane from the
// palette ("Icosahedron").
//
// Each frame the 12 corners are turned by the orientation (a quaternion), projected with
// perspective, and the faces that face the viewer are filled back to front. Each face has
// its own bright color from the theme's terminal palette, lightly shaded by the light.
// The turning needs a timer (native animation can't do 3D), and every redraw redraws the
// whole window, so it pauses when the window isn't shown or the pane isn't drawn (another
// tab or space), and the idle turn draws at a lower frame rate.

import { View, div, PathBuilder } from "gpui-kit";
import { theme, window as shown } from "herdr";

const PHI = (1 + Math.sqrt(5)) / 2;
// Milliseconds between frames while flicked, and while only idling.
const FRAME = 16, IDLE_FRAME = 33;
// The idle turn (radians per second, about a tilted upright axis), the spin a click adds,
// how fast that extra spin fades (per second), and below what it is gone.
const IDLE = 0.6, FLICK = 7, DRAG = 1.4, REST = 0.05;
const CAMERA = 4.2;
const LIGHT = norm([-0.45, 0.6, 0.75]);
// How much the light darkens faces turned away from it (0 = flat color).
const SHADE = 0.2;
// Shuffles tried when matching theme colors to faces.
const ATTEMPTS = 40;

function norm(v) { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

// Corners: the cyclic (0, ±1, ±φ). Faces: the triples whose corners are all an edge apart,
// wound so their normal points out.
const CORNERS = [];
for (const a of [-1, 1]) for (const b of [-PHI, PHI]) CORNERS.push(norm([0, a, b]), norm([a, b, 0]), norm([b, 0, a]));
const EDGE = Math.min(...CORNERS.slice(1).map((c) => Math.hypot(...sub(c, CORNERS[0]))));
const near = (i, j) => Math.abs(Math.hypot(...sub(CORNERS[i], CORNERS[j])) - EDGE) < 1e-6;
const FACES = [];
for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) for (let k = j + 1; k < 12; k++) {
  if (!near(i, j) || !near(j, k) || !near(i, k)) continue;
  const n = cross(sub(CORNERS[j], CORNERS[i]), sub(CORNERS[k], CORNERS[i]));
  FACES.push(dot(n, CORNERS[i]) > 0 ? [i, j, k] : [i, k, j]);
}

// Quaternions [w, x, y, z].
const qmul = (a, b) => [
  a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
  a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
  a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
  a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0],
];
function qaxis(axis, angle) { const s = Math.sin(angle / 2); return [Math.cos(angle / 2), axis[0] * s, axis[1] * s, axis[2] * s]; }
function qnorm(q) { const l = Math.hypot(...q) || 1; return q.map((x) => x / l); }
function turn(q, v) {
  const [w, x, y, z] = q, t = cross([x, y, z], v).map((c) => 2 * c);
  const u = cross([x, y, z], t);
  return [v[0] + w * t[0] + u[0], v[1] + w * t[1] + u[1], v[2] + w * t[2] + u[2]];
}

// Theme colors come as #rgb, #rrggbb or #rrggbbaa.
function rgb(color, fallback) {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(color ?? "");
  if (!m) return fallback;
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}
const mix = (a, b, f) => a.map((x, i) => x + (b[i] - x) * f);
const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// Faces that share an edge.
const TOUCH = FACES.map((f) => FACES.map((g, j) => (f.filter((i) => g.includes(i)).length === 2 ? j : -1)).filter((j) => j >= 0));

// Twenty colors from the theme: the bright and normal terminal colors (red, green, yellow,
// blue, magenta, cyan), then blends of neighboring bright ones (orange, lime, ...), then
// the accent and state colors, dropping greys and near-duplicates. Each face takes the color that
// differs most from the faces it touches.
function paints(t) {
  const bright = [9, 11, 10, 14, 12, 13].map((i) => rgb(t[`ansi${i}`]));
  const normal = [1, 3, 2, 6, 4, 5].map((i) => rgb(t[`ansi${i}`]));
  const blends = bright.map((c, i) => c && bright[(i + 1) % 6] && mix(c, bright[(i + 1) % 6], 0.5));
  const extra = ["accent", "working", "done", "blocked"].map((k) => rgb(t[k]));
  const vivid = (c) => c && Math.max(...c) - Math.min(...c) > 60;
  const pool = [];
  for (const c of [...bright, ...normal, ...blends, ...extra]) if (vivid(c) && pool.every((p) => far(p, c) > 40)) pool.push(c);
  if (!pool.length) pool.push([97, 175, 239], [229, 192, 123], [224, 108, 117], [152, 195, 121]);
  // Too few distinct colors: lighter versions of the ones there are.
  for (let i = 0; pool.length < FACES.length; i++) pool.push(mix(pool[i], [255, 255, 255], 0.4));
  // Greedy from a few fixed shuffles; keep the one whose closest neighbors differ most.
  const colors = pool.slice(0, FACES.length), N = colors.length;
  const gap = colors.map((a) => colors.map((b) => far(a, b)));
  let seed = 7, best = null, bestScore = -1;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const order = FACES.map((_f, i) => i);
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    if (attempt) for (let i = N - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); const s = order[i]; order[i] = order[j]; order[j] = s; }
    const used = new Array(N).fill(false), out = new Array(N).fill(-1);
    let worst = Infinity;
    for (const i of order) {
      let pick = -1, pickScore = -1;
      for (let c = 0; c < N; c++) {
        if (used[c]) continue;
        let score = Infinity;
        for (const j of TOUCH[i]) if (out[j] >= 0 && gap[c][out[j]] < score) score = gap[c][out[j]];
        if (score > pickScore) { pickScore = score; pick = c; }
      }
      used[pick] = true; out[i] = pick;
      if (pickScore < worst) worst = pickScore;
    }
    if (worst > bestScore) { bestScore = worst; best = out.slice(); }
  }
  return best.map((c) => colors[c]);
}
const hex = (c) => `#${c.map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, "0")).join("")}`;

export default class Icosahedron extends View {
  init() {
    this.size = { width: 300, height: 300 };
    // At rest it shows a corner and three rings of faces, not a flat outline.
    this.q = qnorm(qmul(qaxis([1, 0, 0], 0.42), qaxis([0, 1, 0], 0.3)));
    this.idle = norm([0.25, 1, 0.15]).map((x) => x * IDLE);
    this.spin = [0, 0, 0];
    this.moving = false;
  }

  // Starts the frame loop if it isn't running.
  go(cx) {
    if (this.moving) return;
    this.moving = true; this.at = Date.now(); this.drawn = true;
    cx.timer.after(FRAME, (cx) => this.step(cx));
  }

  flick(cx) {
    // Mostly about the upright axis, tipped a little differently each time.
    const axis = norm([(Math.random() - 0.5) * 0.7, 1, (Math.random() - 0.5) * 0.5]);
    this.spin = this.spin.map((w, i) => w + axis[i] * FLICK);
    this.go(cx);
    cx.notify();
  }

  step(cx) {
    // Herdr draws only what is on screen: no render since the last frame means the pane is
    // hidden. Stop; render starts it again.
    if (shown()?.visible === false || !this.drawn) { this.moving = false; return; }
    this.drawn = false;
    const now = Date.now(), dt = Math.min(0.05, (now - this.at) / 1000);
    this.at = now;
    const turn = this.idle.map((w, i) => w + this.spin[i]), speed = Math.hypot(...turn);
    if (speed > 0) this.q = qnorm(qmul(qaxis(turn.map((w) => w / speed), speed * dt), this.q));
    const keep = Math.exp(-DRAG * dt);
    this.spin = this.spin.map((w) => w * keep);
    if (Math.hypot(...this.spin) < REST) this.spin = [0, 0, 0];
    const flicked = this.spin.some((w) => w !== 0);
    cx.timer.after(flicked ? FRAME : IDLE_FRAME, (cx) => this.step(cx));
    cx.notify();
  }

  render(cx) {
    this.drawn = true;
    if (shown()?.visible !== false) this.go(cx);
    const t = theme();
    const { width: w, height: h } = this.size;
    // Drawn in a square box that layout centers, so it stays centered whatever the pane's
    // reported size or origin.
    const box = Math.max(1, Math.floor(Math.min(w, h))), scale = box * 0.36;
    const at = CORNERS.map((c) => turn(this.q, c));
    // The center stays put (centering the outline instead makes it wobble as it spins).
    const flat = at.map(([x, y, z]) => { const f = CAMERA / (CAMERA - z); return [box / 2 + x * scale * f, box / 2 - y * scale * f]; });
    const dark = rgb(t.background, [30, 30, 30]);
    const key = [...Array(16).keys()].map((i) => t[`ansi${i}`]).join() + t.accent + t.background;
    if (this.key !== key) { this.key = key; this.colors = paints(t); }
    const eye = [0, 0, CAMERA];
    const faces = [];
    FACES.forEach(([a, b, c], i) => {
      const n = norm(cross(sub(at[b], at[a]), sub(at[c], at[a])));
      const mid = [(at[a][0] + at[b][0] + at[c][0]) / 3, (at[a][1] + at[b][1] + at[c][1]) / 3, (at[a][2] + at[b][2] + at[c][2]) / 3];
      if (dot(n, sub(eye, mid)) <= 0) return;
      const lit = Math.max(0, dot(n, LIGHT));
      faces.push({ z: mid[2], points: [flat[a], flat[b], flat[c]], color: hex(mix(dark, this.colors[i], 1 - SHADE + SHADE * lit)) });
    });
    faces.sort((x, y) => x.z - y.z);
    const layer = (path, color) => window.paint_path(path, color).absolute().top(0).left(0).size_full();
    return div().id("icosahedron").size_full().flex().items_center().justify_center().overflow_hidden().bg(t.background).cursor_pointer()
      .on_size_change((size, cx) => { this.size = size; cx.notify(); })
      .on_click((_e, cx) => this.flick(cx))
      .child(div().relative().flex_none().w(box).h(box).children(faces.flatMap((f) => [
        layer(PathBuilder.fill().add_polygon(f.points, true).build(), f.color),
        layer(PathBuilder.stroke(1).add_polygon(f.points, true).build(), `${hex(dark)}66`),
      ])));
  }
}
