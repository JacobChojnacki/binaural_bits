// Turns what is being heard into the picture, and draws only while something changes.

import { Comparison, History, ROWS } from "../audio/analysis.js";
import { COLOURS } from "./colours.js";
import { createLandscape, EDGES } from "./landscape.js";
import { drawTrace } from "./traces.js";

/** The picture never sweeps faster than this, whatever the beat. Fast flicker can trigger seizures. */
const SWEEPS_PER_SECOND = 1.2;
const CALM_SWEEPS_PER_SECOND = 0.2;
const TURN = 2 * Math.PI;
const DRIFT = 0.11; // radians to each side
const SLOW_FRAME = 1 / 38;

/**
 * How the landscape is seen.
 * @typedef {object} View
 * @property {number} phase Where the beat is shown, in radians.
 * @property {number} [drift] A small turn of the camera.
 * @property {[number, number]} [shift] Where the middle lands on the screen.
 */

export class Picture {
  /**
   * @param {Record<string, HTMLElement>} parts landscape, left, right and the three traces.
   * @param {{beat: number, mode: string}} settings Read at every frame.
   */
  constructor(parts, settings) {
    this.parts = parts;
    this.settings = settings;
    this.calm = matchMedia("(prefers-reduced-motion: reduce)");
    this.landscape = createLandscape(parts.landscape);
    this.comparison = new Comparison();
    this.phase = 0; // of the picture, in radians
    this.drift = 0;
    this.clock = 0;
    /** @type {[number, number]} */
    this.shift = [0, 0];
    /** @type {[number, number]} */
    this.goal = [0, 0];
    this.engine = undefined;
    this.running = false;
    this.visible = true;
    this.slow = 0;
    this.forget();
    this.draw = this.draw.bind(this);

    // On a phone, the traces can be on the screen while the landscape is not.
    /** @type {Set<Element>} */
    const seen = new Set([parts.landscape]);
    const observer = new IntersectionObserver((entries) => {
      for (const { isIntersecting, target } of entries) seen[isIntersecting ? "add" : "delete"](target);
      this.visible = seen.size > 0;
      this.wake();
    });
    observer.observe(parts.landscape);
    observer.observe(parts.traceMatch);
    new ResizeObserver(() => this.wake()).observe(parts.landscape);
    this.calm.addEventListener("change", () => this.wake());
    this.followPointer();
    this.wake();
  }

  /** Sweeps of the picture per second. Slower than the beat when the beat is fast. */
  get speed() {
    return Math.min(this.settings.beat, this.calm.matches ? CALM_SWEEPS_PER_SECOND : SWEEPS_PER_SECOND);
  }

  /** Start again for a new sound. */
  forget() {
    this.history = new History();
    this.heard = { time: 0, cycles: 0 }; // of the beat itself, on the audio clock
    this.comparison.likeness = 1;
  }

  listenTo(engine) {
    this.engine = engine;
    this.wake();
  }

  /** Move the middle of the landscape, in halves of the screen. */
  place(x, y) {
    this.goal = [x, y];
    if (!this.clock) this.shift = [x, y];
    this.wake();
  }

  wake() {
    if (this.running || !this.visible || this.filming) return;
    this.running = true;
    this.previous = performance.now();
    requestAnimationFrame(this.draw);
  }

  draw(now) {
    if (this.filming) return;
    const gap = Math.max(0, now - this.previous) / 1000;
    const elapsed = Math.min(0.1, gap);
    this.previous = now;
    const playing = Boolean(this.engine?.playing);
    if (playing) {
      const { context } = this.engine;
      this.take(this.engine.read(), context.sampleRate, context.currentTime, elapsed);
    } else if (!this.engine) {
      this.rest(elapsed);
    }
    this.watchSpeed(gap);
    const ease = 1 - Math.exp(-elapsed * 5);
    const [x, y] = this.shift;
    this.shift = [x + ease * (this.goal[0] - x), y + ease * (this.goal[1] - y)];
    const settling = this.shift.some((place, i) => Math.abs(place - this.goal[i]) > 1e-3);
    if (!this.calm.matches && (playing || !this.engine)) this.clock += elapsed;
    this.drift = DRIFT * Math.sin(this.clock * 0.22);
    this.paint();

    const moving = playing || settling || (!this.engine && !this.calm.matches);
    this.running = moving && this.visible;
    if (this.running) requestAnimationFrame(this.draw);
  }

  /** A computer that cannot keep up gets fewer pixels, not a stuttering picture. */
  watchSpeed(gap) {
    if (gap > 1) return; // the page was in the background
    this.slow = gap > SLOW_FRAME ? this.slow + 1 : Math.max(0, this.slow - 2);
    if (this.slow > 24 && this.landscape.simplify()) this.slow = 0;
  }

  /** Before anything plays, the landscape shows an even mix of all pitches. */
  rest(elapsed) {
    const { comparison } = this;
    for (let row = 0; row < ROWS; row++) {
      comparison.level[row] = 0.55 + 0.35 * Math.sin(row * 0.55) * Math.sin(row * 0.21 + 1);
      comparison.turning.re[row] = 1;
      comparison.turning.im[row] = 0;
    }
    comparison.loudest = 1;
    this.phase += TURN * elapsed * (this.calm.matches ? 0 : 0.18);
  }

  /**
   * Take in what was heard up to `now`, a time on the audio clock.
   * @param {import("../audio/analysis.js").Heard} sound
   */
  take(sound, sampleRate, now, elapsed) {
    const { beat, mode } = this.settings;
    this.comparison.update(sound, sampleRate, 1 - Math.exp(-elapsed / 0.12));
    this.history.update(sound.added ?? sound.heard, sampleRate, now);
    this.heard = { time: now, cycles: this.heard.cycles + beat * (now - this.heard.time) };
    if (mode === "beat") this.phase += TURN * elapsed * this.speed;
    else this.phase = Math.atan2(Math.sin(this.phase), Math.cos(this.phase)) * Math.exp(-elapsed / 0.15);
  }

  paint() {
    this.landscape.draw(this.comparison, this);
    if (this.landscape.camera) this.placeLabels();
    if (this.engine && this.parts.traceLeft.clientWidth) this.paintTraces(); // they can be folded away
  }

  placeLabels() {
    for (const side of ["left", "right"]) {
      const [x, y] = this.landscape.camera.project(EDGES[side]);
      const across = `clamp(16px, ${(x * 100).toFixed(2)}cqw - 50%, 100cqw - 100% - 16px)`;
      this.parts[side].style.translate = `${across} min(${(y * 100).toFixed(2)}cqh, 100cqh - 64px)`;
    }
  }

  paintTraces() {
    // Like an oscilloscope, the traces wait for the right moment of the beat, so that they
    // move at the same comfortable speed as the landscape.
    const { beat, mode } = this.settings;
    let end = this.heard.time - 0.08;
    let span = 3;
    if (beat > 0 && mode !== "original") {
      const cycles = this.heard.cycles - 0.08 * beat;
      if (mode === "beat" && beat > this.speed) end -= ((((cycles - this.phase / TURN) % 1) + 1) % 1) / beat;
      span = Math.min(3, Math.max(0.25, 5 / beat));
    }
    const [left, right, match] = ["left", "right", "match"].map((name) => this.history.slice(name, end, span, 160));
    let top = 1e-4;
    for (const values of [left, right]) for (const x of values) if (x > top) top = x;
    drawTrace(this.parts.traceLeft, left, COLOURS.left, 0, 1.15 * top);
    drawTrace(this.parts.traceMatch, match, COLOURS.middle, -1, 1);
    drawTrace(this.parts.traceRight, right, COLOURS.right, 0, 1.15 * top);
  }

  /** Drag to look around, double-click to go back. */
  followPointer() {
    const { landscape: canvas } = this.parts;
    const { camera } = this.landscape;
    canvas.parentElement.classList.toggle("flat", !camera);
    if (!camera) return;
    let last;
    canvas.addEventListener("pointerdown", (event) => {
      last = [event.clientX, event.clientY];
      canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener("pointermove", (event) => {
      if (!last) return;
      camera.drag(event.clientX - last[0], event.pointerType === "touch" ? 0 : event.clientY - last[1]);
      last = [event.clientX, event.clientY];
      this.wake();
    });
    for (const name of ["pointerup", "pointercancel"]) canvas.addEventListener(name, () => (last = undefined));
    canvas.addEventListener("dblclick", () => {
      camera.home();
      this.wake();
    });
  }

  /** Draw one moment of a finished recording, for `scripts/film.py`. */
  film(sound, sampleRate, now, elapsed) {
    this.filming = this.engine = true;
    this.shift = this.goal;
    this.take(sound, sampleRate, now, elapsed);
    this.drift = DRIFT * Math.sin((now - 6) * 0.4);
    this.paint();
  }
}
