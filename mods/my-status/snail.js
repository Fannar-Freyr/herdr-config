import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { settings, checking } from "herdr";

// A snail that crawls across the status bar's empty middle. Each crawl is a native `left`
// transition; script only runs at the few points where the motion changes.
const SPEED = 13;          // px per second
const SLOW = 22;           // px before an end where it starts slowing down
const REST = 1600;         // ms it stands still at an end before turning
const TURNED = 500;        // ms it waits after turning before setting off
const SNAIL = 23, HIGH = 17, TRAIL = 56;
const DROPS = 9;
const MUTTER = 1200;     // ms of hovering before it speaks
const SAYS = ["You disgust me.", "What's your problem, man?", "Ugh, leave me alone."];
const DOZE = 3000;       // ms it takes to slow to a stop when every agent goes idle
const INSULTS = ["loser", "nerd", "dork"];
const NAG = 4000;
const RENAP = 3000;      // ms after letting go of a woken snail before it sleeps again        // ms "Back to work" stays up
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const now = () => Date.now();
const zoom = () => settings()?.zoom ?? 1;

export class Snail {
  constructor() {
    this.width = 0;
    this.left = 0;         // the rendered target
    this.from = 0;         // where the current move began
    this.t0 = 0; this.dur = 0;
    this.easing = "linear";
    this.dir = 1;          // 1: crawling right, -1: left
    this.moving = false;
    this.hovered = false;
    this.drag = null;      // { x, left, moved } while pressed
    this.started = false;
    this.speech = 0;       // 0: quiet, 1: bubble placed (transparent), 2: shown
    this.said = 0;
    this.gen = 0;          // bumped to drop stale timers
    this.sleepy = false;   // every agent is idle: slowing down, then asleep
    this.asleep = false;   // stopped, dreaming in z's
    this.origin = 0;       // the track's left edge in the bar, for the speech layer
    this.naps = 0;         // bumped to drop stale "back to sleep" timers
    this.statuses = null;  // agent address → last status, to spot new blocked/done
  }

  max() { return Math.max(0, this.width - SNAIL); }
  end() { return this.dir > 0 ? this.max() : 0; }
  held() { return this.hovered || this.drag; }
  stay() { return this.held() || this.sleepy; }

  // Where the snail is right now, estimated from the move in progress.
  here() {
    if (!this.moving || this.dur <= 0) return this.left;
    const k = Math.min(1, (now() - this.t0) / this.dur);
    const e = this.easing === "ease-out" ? 1 - (1 - k) * (1 - k) : k;
    return this.from + (this.left - this.from) * e;
  }

  move(cx, target, dur, easing, then) {
    this.from = Math.min(this.here(), this.max()); this.t0 = now();
    this.left = target; this.dur = Math.max(16, dur); this.easing = easing;
    this.moving = true;
    const gen = ++this.gen;
    cx.timer.after(this.dur, (cx) => { if (gen === this.gen) then(cx); });
    cx.notify();
  }

  // Crawl toward the end it faces: steady, then slowing over the last stretch.
  go(cx) {
    const at = Math.min(this.here(), this.max()), end = this.end();
    const brake = end - this.dir * SLOW;
    // Ease-out starts at twice its average speed, so this leg joins the crawl smoothly.
    const slow = (cx) => this.move(cx, end, (Math.abs(end - this.here()) * 2 / SPEED) * 1000, "ease-out", (cx) => this.arrive(cx));
    if ((brake - at) * this.dir > 1) this.move(cx, brake, (Math.abs(brake - at) / SPEED) * 1000, "linear", slow);
    else slow(cx);
  }

  // Stop where it is (a short settle, so the native transition ends there).
  halt(cx) {
    const at = this.here();
    this.gen++;
    this.from = at; this.left = at; this.t0 = now(); this.dur = 120; this.easing = "ease-out";
    this.moving = false;
    cx.notify();
  }

  arrive(cx) {
    this.moving = false;
    this.left = this.end();
    const gen = ++this.gen;
    cx.notify();
    cx.timer.after(REST, (cx) => {
      if (gen !== this.gen || this.stay()) return;
      this.dir = -this.dir;
      cx.notify();
      cx.timer.after(TURNED, (cx) => { if (gen === this.gen && !this.stay()) this.go(cx); });
    });
  }

  resize(width, cx) {
    width /= zoom();
    if (Math.abs(width - this.width) < 1) return;
    this.width = width;
    if (!this.started) {
      // First placement shows it at the left, then it sets off (a later target change animates).
      this.started = true;
      this.left = 0;
      const gen = ++this.gen;
      cx.timer.after(400, (cx) => { if (gen === this.gen && !this.stay()) this.go(cx); });
      cx.notify();
    } else if (!this.stay()) {
      this.go(cx);
    } else if (this.left > this.max()) {
      this.left = this.max(); cx.notify();
    }
  }

  hover(on, cx) {
    this.hovered = on;
    const said = ++this.said;
    this.speech = 0;
    if (on && !this.asleep) cx.timer.after(MUTTER, (cx) => {
      if (said !== this.said || !this.hovered) return;
      this.line = SAYS[Math.floor(Math.random() * SAYS.length)];
      this.speech = 1; cx.notify();
      cx.timer.after(34, (cx) => { if (said === this.said) { this.speech = 2; cx.notify(); } });
    });
    if (this.drag) return;
    if (on) this.halt(cx);
    else if (!this.sleepy) this.go(cx);
  }

  press(e, cx) {
    cx.stop_propagation();
    this.halt(cx);
    this.drag = { x: e.position.x, left: this.left, moved: false };
  }

  dragTo(e, cx) {
    const d = this.drag;
    if (!d) return;
    if (e.pressed_button !== "left") { this.release(cx); return; }
    const dx = (e.position.x - d.x) / zoom();
    if (!d.moved && Math.abs(dx) < 3) return;
    d.moved = true;
    // Moving a sleeping snail wakes it, and it complains.
    if (this.asleep) { this.asleep = false; this.naps++; this.say(pick(SAYS), NAG, cx); }
    const left = Math.max(0, Math.min(this.max(), d.left + dx));
    if (left !== this.left) this.dir = left > this.left ? 1 : -1;
    this.from = this.left = left; this.dur = 16; this.easing = "linear";
    cx.notify();
  }

  release(cx) {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    if (!d.moved) this.dir = -this.dir;    // a click turns it around
    if (this.sleepy && !this.asleep) {
      const n = ++this.naps;
      cx.timer.after(RENAP, (cx) => { if (n === this.naps && this.sleepy && !this.drag) { this.asleep = true; cx.notify(); } });
    }
    if (this.hovered || this.sleepy) cx.notify();
    else this.go(cx);
  }

  // Follows the agents: asleep while every one is idle; nags when one turns blocked or done.
  sync(list, cx) {
    if (checking()) return;
    const sleepy = list.every((a) => a.status === "idle");
    const before = this.statuses;
    this.statuses = new Map(list.map((a) => [a.address, a.status]));
    const nag = before && list.some((a) => (a.status === "blocked" || a.status === "done") && before.get(a.address) !== a.status);
    if (sleepy !== this.sleepy) {
      this.sleepy = sleepy;
      cx.timer.after(0, (cx) => (this.sleepy ? this.sleep(cx) : this.wake(cx)));
    }
    if (nag) cx.timer.after(0, (cx) => this.say(`Back to work, ${pick(INSULTS)}.`, NAG, cx));
  }

  // Slows to a stop over DOZE (ease-out from crawling speed), then sleeps.
  sleep(cx) {
    if (!this.sleepy) return;
    const nap = (cx) => { this.moving = false; this.asleep = true; cx.notify(); };
    if (!this.moving) { this.gen++; return nap(cx); }
    const at = this.here();
    const room = Math.max(0, (this.end() - at) * this.dir);
    const d = Math.min(room, (SPEED * DOZE) / 2000);
    this.move(cx, at + this.dir * d, (d * 2 / SPEED) * 1000, "ease-out", nap);
  }

  wake(cx) {
    if (this.sleepy) return;
    this.asleep = false;
    const gen = ++this.gen;
    cx.notify();
    cx.timer.after(400, (cx) => { if (gen === this.gen && !this.stay()) this.go(cx); });
  }

  say(line, ms, cx) {
    const said = ++this.said;
    this.line = line; this.speech = 1; cx.notify();
    cx.timer.after(34, (cx) => { if (said === this.said) { this.speech = 2; cx.notify(); } });
    cx.timer.after(ms, (cx) => { if (said === this.said && !this.hovered) { this.speech = 0; cx.notify(); } });
  }

  view(t, cx, list = []) {
    this.sync(list, cx);
    const side = this.dir > 0 ? "right" : "left";
    const show = this.max() >= 24;
    // Slime fades away behind it, oldest first; it shimmers a little while it's wet.
    const drops = Array.from({ length: DROPS }, (_, i) => [0.05 + 0.4 * ((i + 1) / DROPS) ** 1.5, 1.6 + 1.6 * (i / (DROPS - 1))]);
    const x = Math.min(this.left, this.max());
    const glide = (el) => el.transition("left", { duration: this.dur || 16, easing: this.easing });
    // Keyed by direction: after a turn it's a new trail on the other side, not one sliding across.
    const trail = h_flex().id(`snail-trail-${side}`).absolute().top(0).h_full().w(TRAIL).gap(3.5).items_end().pb(7)
      .left(this.dir > 0 ? x - TRAIL : x + SNAIL).map(glide)
      .opacity(this.sleepy ? 0 : 1).transition("opacity", { duration: 2500, easing: "ease-in-out" })
      .when(this.dir > 0, (el) => el.justify_end())
      .children((this.dir > 0 ? drops : [...drops].reverse()).map(([o, s], i) => div().size(s).rounded(2).bg(t.muted)
        .loop("opacity", { from: o, to: o * 0.45, period: 1500 + (i % 3) * 300, easing: "ease-in-out" })));
    const critter = div().relative().w(SNAIL).h(HIGH)
      .when(!this.hovered && !this.asleep, (el) => el.loop("top", { from: 0, to: 1, period: 1200, easing: "ease-in-out" }))
      .child(svg(`mods/my-status/snail-body-${side}.svg`).absolute().top(0).left(0).w(SNAIL).h(HIGH).text_color(t.muted))
      .child(svg(`mods/my-status/snail-shell-${side}.svg`).absolute().top(0).left(0).w(SNAIL).h(HIGH).text_color(t.ansi3));
    // Slime may run off the track's ends; the track clips it.
    return div().id("snail-track").flex_1().h_full().relative().overflow_hidden()
      .on_size_change((size, cx) => this.resize(size.width, cx))
      .on_window_mouse_move((e, cx) => this.dragTo(e, cx))
      .on_window_mouse_up("left", (_e, cx) => this.release(cx))
      .when(show, (el) => el.child(trail).child(h_flex().id("snail").absolute().top(0).h_full().items_center()
        .when(Boolean(this.drag?.moved), (el) => el.cursor_grabbing()).when(!this.drag?.moved, (el) => el.cursor_grab())
        .left(x).map(glide)
        .on_hover((on, cx) => this.hover(on, cx))
        .on_mouse_down("left", (e, cx) => this.press(e, cx))
        .child(critter))
        .when(this.asleep, (el) => el.child(this.zs(t, x))));
  }

  place(origin, cx) {
    if (Math.abs(origin - this.origin) < 0.5) return;
    this.origin = origin; cx.notify();
  }

  // The bubble, in a zero-width layer at the track's left edge that the bar draws last, so it
  // isn't clipped by the track and covers the branch or the palette hint.
  // It glides exactly like the snail (same target, duration and easing), so the bubble keeps up.
  speechLayer(t) {
    const x = Math.min(this.left, this.max());
    return div().id("snail-speech").absolute().top(0).h_full().w(0).left(this.origin + x)
      .transition("left", { duration: this.dur || 16, easing: this.easing })
      .when(this.speech > 0 && this.max() >= 24, (el) => el.child(this.bubble(t)));
  }

  // Two frames, a second each: a small z by its face, then a bigger Z drifting up beside it.
  zs(t, x) {
    const ahead = this.dir > 0;
    const face = ahead ? x + SNAIL - 3 : x - 5;
    const z = (id, size, dx, top, frames) => div().id(id).absolute().top(top).w(10)
      .map((el) => el.left(ahead ? face + dx : face - dx))
      .text_size(size).font_semibold().text_color(t.ansi4).frames(frames, 1000);
    return div().id("snail-zs").absolute().top(0).left(0).size_full()
      .child(z("snail-z1", 8, 0, 4, ["z", "z"]))
      .child(z("snail-z2", 11, 6, -1, [" ", "Z"]));
  }

  // A small speech bubble in front of it, fading in.
  bubble(t) {
    const ahead = this.dir > 0;
    return h_flex().id(`snail-says-${ahead ? "right" : "left"}`).absolute().top(0).h_full().items_center()
      .map((el) => (ahead ? el.left(SNAIL + 9) : el.right(9)))
      .opacity(this.speech === 2 ? 1 : 0).transition("opacity", { duration: 260, easing: "ease-out" })
      .when(!ahead, (el) => el.child(this.speechBox(t)).child(this.tail(t, "left")))
      .when(ahead, (el) => el.child(this.tail(t, "right")).child(this.speechBox(t)));
  }

  speechBox(t) {
    return div().px(6).py(1).rounded(6).bg(t.ansi15)
      .text_size(10.5).italic().text_color(t.ansi0).whitespace_nowrap().child(this.line ?? SAYS[0]);
  }

  // A notch pointing back at the snail.
  tail(t, facing) {
    return svg(`mods/my-status/speech-tail-${facing === "right" ? "left" : "right"}.svg`).flex_none().w(6).h(8).text_color(t.ansi15);
  }
}
