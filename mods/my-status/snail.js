import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { settings, checking } from "herdr";

const SPEED = 13, SLOW = 22, REST = 1600, TURNED = 500;
const SNAIL = 25, HIGH = 18, MARGIN = 14 + 16; // bar padding + gap
const TRAIL = 76, DROPS = 13;
const MUTTER = 1200, DOZE = 3000, NAG = 4000, RENAP = 3000;
const SAYS = ["You disgust me.", "What's your problem, man?", "Ugh, leave me alone."];
const INSULTS = ["loser", "nerd", "dork"];
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const zoom = () => settings()?.zoom ?? 1;

export class Snail {
  constructor() {
    this.sizes = {};
    this.min = 0; this.max = 0;
    this.left = 0; this.dir = 1;
    this.motion = null;
    this.gen = 0;
    this.hovered = false;
    this.drag = null;
    this.hoverId = 0;
    this.speech = null;
    this.sleepy = false; this.asleep = false;
    this.statuses = null;
  }

  visible() { return this.max - this.min >= 24; }
  held() { return this.hovered || this.drag; }
  clamp(x) { return Math.max(this.min, Math.min(this.max, x)); }
  end() { return this.dir > 0 ? this.max : this.min; }

  // All positions are relative to the bar, never to the changing branch/PR labels.
  measure(part, width, cx) {
    this.sizes[part] = width / zoom();
    if (this.queued) return;
    this.queued = true;
    cx.timer.after(0, cx => {
      this.queued = false;
      const { bar, labels, hint } = this.sizes;
      if (bar == null || labels == null || hint == null) return;
      const visible = this.visible(), end = this.end(), at = this.here();
      this.min = MARGIN + labels;
      this.max = bar - MARGIN - hint - SNAIL;
      if (!this.visible()) {
        this.gen++; this.hoverId++;
        this.drag = this.motion = this.speech = null;
        this.hovered = false;
        this.asleep = this.sleepy;
      } else if (!visible) {
        this.left = this.clamp(at);
        this.wait(400, cx, cx => this.go(cx));
      } else if (this.drag) {
        this.left = this.clamp(at);
      } else if (at !== this.clamp(at)) {
        // A growing label overtook him. Slide clear instead of teleporting.
        this.move(this.clamp(at), 240, "ease-out", cx, cx => {
          if (this.sleepy && !this.drag) this.nap(cx);
          else this.go(cx);
        });
      } else if (this.motion && end !== this.end()) {
        if (this.sleepy) this.sleep(cx);
        else this.go(cx);
      }
      cx.notify();
    });
  }

  here() {
    const m = this.motion;
    if (!m) return this.left;
    const k = Math.max(0, Math.min(1, (Date.now() - m.start) / m.duration));
    const progress = m.easing === "ease-out" ? 1 - (1 - k) ** 2 : k;
    return m.from + (this.left - m.from) * progress;
  }

  wait(ms, cx, then) {
    const gen = ++this.gen;
    cx.timer.after(ms, cx => { if (gen === this.gen) then(cx); });
  }

  move(target, ms, easing, cx, then) {
    const duration = Math.max(16, Math.round(ms));
    this.motion = { from: this.here(), start: Date.now(), duration, easing };
    this.left = target;
    this.wait(duration, cx, cx => { this.motion = null; then(cx); });
    cx.notify();
  }

  go(cx) {
    if (!this.visible() || this.held() || this.sleepy) return;
    const end = this.end(), distance = (end - this.here()) * this.dir;
    if (distance > SLOW + 1) {
      this.move(end - this.dir * SLOW, (distance - SLOW) * 1000 / SPEED, "linear", cx, cx => this.go(cx));
    } else {
      this.move(end, distance * 2000 / SPEED, "ease-out", cx, cx => {
        this.wait(REST, cx, cx => {
          this.dir *= -1;
          cx.notify();
          this.wait(TURNED, cx, cx => this.go(cx));
        });
      });
    }
  }

  halt() {
    this.gen++;
    this.left = this.clamp(this.here());
    this.motion = null;
  }

  hover(on, cx, released = false) {
    if (this.drag || (!released && this.hovered === on)) return;
    this.hovered = on;
    const id = ++this.hoverId;
    if (on) {
      if (!this.sleepy) this.halt();
      if (!this.asleep && !this.sleepy) cx.timer.after(MUTTER, cx => {
        if (id === this.hoverId && !this.speech && !this.sleepy) this.say(pick(SAYS), 0, cx);
      });
    } else {
      if (this.speech?.hover) this.speech = null;
      this.go(cx);
    }
    cx.notify();
  }

  press(e, cx) {
    cx.stop_propagation();
    this.halt();
    this.hoverId++;
    this.drag = {
      x: e.position.x, y: e.position.y, left: this.left, moved: false,
      grip: (e.local_position?.x ?? SNAIL * zoom() / 2) / zoom(),
      top: e.bounds?.y ?? e.position.y - HIGH * zoom() / 2,
      height: e.bounds?.height ?? HIGH * zoom(),
    };
    cx.notify();
  }

  dragTo(e, cx) {
    const d = this.drag;
    if (!d) return;
    if (e.pressed_button !== "left") { this.release(e, cx, true); return; }
    this.slide(e, cx);
  }

  slide(e, cx) {
    const d = this.drag;
    const dx = (e.position.x - d.x) / zoom();
    if (!d.moved && Math.abs(dx) < 3) return;
    d.moved = true;
    if (this.asleep) {
      this.asleep = false;
      this.say(pick(SAYS), NAG, cx);
    }
    const x = this.clamp(d.left + dx);
    if (this.left === x) return;
    this.dir = x > this.left ? 1 : -1;
    this.left = x;
    cx.notify();
  }

  release(e, cx, cancelled = false) {
    const d = this.drag;
    if (!d) return;
    if (!cancelled) this.slide(e, cx);
    this.drag = null;
    const z = zoom(), x = d.grip + (e.position.x - d.x) / z + d.left - this.left;
    const inside = !cancelled && x >= 0 && x <= SNAIL && e.position.y >= d.top && e.position.y <= d.top + d.height;
    if (!d.moved && inside && Math.hypot(e.position.x - d.x, e.position.y - d.y) < 3 * z) this.dir *= -1;
    this.hover(inside, cx, true);
    if (this.sleepy && !this.asleep) this.wait(RENAP, cx, cx => this.nap(cx));
  }

  sync(list, cx) {
    if (checking()) return;
    const sleepy = list.every(a => a.status === "idle");
    const before = this.statuses;
    this.statuses = new Map(list.map(a => [a.address, a.status]));
    const nag = before && list.some(a => (a.status === "blocked" || a.status === "done") && before.get(a.address) !== a.status);
    if (sleepy !== this.sleepy) {
      this.sleepy = sleepy;
      this.hoverId++;
      // sleep() and say() notify the view, which Herdr forbids during render.
      if (sleepy) cx.timer.after(0, cx => {
        if (this.sleepy && !this.asleep) this.sleep(cx);
      });
      else {
        if (this.motion) this.halt();
        this.asleep = false;
        if (!this.drag) this.wait(400, cx, cx => this.go(cx));
      }
    }
    if (nag) cx.timer.after(0, cx => {
      if (!this.sleepy) this.say(`Back to work, ${pick(INSULTS)}.`, NAG, cx);
    });
  }

  sleep(cx) {
    if (this.drag) return;
    if (!this.motion) { this.nap(cx); return; }
    const at = this.here();
    const distance = Math.min(Math.abs(this.end() - at), SPEED * DOZE / 2000);
    this.move(this.clamp(at + this.dir * distance), distance * 2000 / SPEED, "ease-out", cx, cx => this.nap(cx));
  }

  nap(cx) {
    this.gen++;
    this.asleep = true;
    if (this.speech?.hover) this.speech = null;
    cx.notify();
  }

  // Hover and timed lines have independent lifetimes: leaving during a drag can't
  // dismiss the wake-up complaint, and an old timeout can't dismiss a newer line.
  say(line, ms, cx) {
    const speech = this.speech = { line, hover: !ms, shown: false };
    cx.timer.after(34, cx => {
      if (this.speech === speech) { speech.shown = true; cx.notify(); }
    });
    if (ms) cx.timer.after(ms, cx => {
      if (this.speech === speech) { this.speech = null; cx.notify(); }
    });
    cx.notify();
  }

  view(t, cx, list = []) {
    this.sync(list, cx);
    if (!this.visible()) return div().absolute().size(0);
    const side = this.dir > 0 ? "right" : "left";
    const m = this.motion;
    // Only this parent moves. Decorations share its native position, not a second estimate.
    return h_flex().id("snail").absolute().top(0).h_full().w(SNAIL).items_center().left(this.left)
      .transition("left", { duration: m?.duration ?? 16, easing: m?.easing ?? "linear" })
      .when(Boolean(this.drag), el => el.cursor_grabbing().on_window_mouse_move((e, cx) => this.dragTo(e, cx)))
      .when(!this.drag, el => el.cursor_grab())
      .on_hover((on, cx) => this.hover(on, cx))
      .on_mouse_down("left", (e, cx) => this.press(e, cx))
      .on_window_mouse_up("left", (e, cx) => this.release(e, cx))
      .child(this.trail(t, side))
      .child(div().relative().w(SNAIL).h(HIGH)
        .when(Boolean(m) && !this.held() && !this.asleep, el => el.loop("top", { from: 0, to: 1, period: 1200, easing: "ease-in-out" }))
        .child(svg(`mods/my-status/snail-body-${side}.svg`).absolute().top(0).left(0).w(SNAIL).h(HIGH).text_color(t.muted))
        .child(svg(`mods/my-status/snail-shell-${side}.svg`).absolute().top(0).left(0).w(SNAIL).h(HIGH).text_color(t.ansi3)))
      .when(this.asleep && !this.speech, el => el.child(this.zs(t)))
      .when(Boolean(this.speech), el => el.child(this.bubble(t)));
  }

  trail(t, side) {
    const right = this.dir > 0;
    const crawling = this.motion?.easing === "linear" && !this.sleepy;
    const fade = this.motion ? Math.min(2800, this.motion.duration) : 700;
    return div().id(`snail-trail-${side}`).absolute().bottom(6).h(4).w(TRAIL)
      .left(right ? -TRAIL : SNAIL)
      .children(Array.from({ length: DROPS }, (_, i) => {
        const age = i / (DROPS - 1), fresh = 1 - age;
        const offset = 2 + age * (TRAIL - 4);
        const width = 1.5 + 3 * fresh ** 2;
        // Lay down drops at crawl speed. When braking, evaporate the far end first.
        const delay = crawling ? offset * 1000 / SPEED : fresh * fade * 0.55;
        return div().id(`drop-${side}-${i}`).absolute().bottom(0).w(width).h(1.4 + fresh * 1.4)
          .left(right ? TRAIL - offset - width : offset)
          .opacity(crawling ? 0.1 + 0.56 * fresh : 0)
          .transition("opacity", { delay: Math.round(delay), duration: crawling ? 500 : Math.round(fade * 0.45), easing: "ease-in-out" })
          .child(div().size_full().rounded(2).bg(i % 4 === 1 ? t.ansi6 : t.muted)
            .loop("opacity", { from: 0.58, to: 1, period: 1500 + (i % 4) * 220, easing: "ease-in-out" }));
      }));
  }

  zs(t) {
    const right = this.dir > 0;
    const z = (x, y, size) => div().absolute().left(x).top(y).w(10).h(14)
      .whitespace_nowrap().text_size(size).font_semibold().text_color(t.ansi4);
    return div().id("snail-zs").absolute().top(1).left(right ? SNAIL : -16).w(16).h(20)
      .child(z(right ? 0 : 8, 5, 8).child("z"))
      .child(z(right ? 6 : 0, 0, 11).frames([" ", "Z"], 1000));
  }

  bubble(t) {
    const x = this.here(), room = this.sizes.bar - x - SNAIL;
    // Leave room for a whole timed line's travel, including the braking leg.
    const needed = (this.speech.width ?? 170) + 10;
    const travel = this.motion ? SPEED * NAG / 1000 : 0;
    const ahead = this.dir > 0 ? room : x, behind = this.dir > 0 ? x : room;
    const inFront = ahead >= needed + travel || (behind < needed && ahead - travel > behind);
    const right = inFront === (this.dir > 0);
    const space = (inFront ? ahead - travel : behind) - 10;
    const font = Math.min(10.5, Math.max(8, (space - 18) / (this.speech.line.length * 0.56)));
    const tail = svg(`mods/my-status/speech-tail-${right ? "left" : "right"}.svg`).flex_none().w(6).h(8).text_color(t.ansi15);
    const box = div().flex_none().px(6).py(1).rounded(6).bg(t.ansi15)
      .text_size(font).italic().whitespace_nowrap().text_color(t.ansi0).child(this.speech.line);
    return h_flex().id("snail-speech").absolute().top(0).h_full().items_center()
      .on_size_change((size, cx) => {
        if (!this.speech || font < 10.5 || Math.abs((this.speech.width ?? 0) - size.width / zoom()) < 1) return;
        this.speech.width = size.width / zoom();
        cx.notify();
      })
      .map(el => right ? el.left(SNAIL + 9) : el.right(SNAIL + 9))
      .opacity(this.speech.shown ? 1 : 0).transition("opacity", { duration: 260, easing: "ease-out" })
      .children(right ? [tail, box] : [box, tail]);
  }
}
