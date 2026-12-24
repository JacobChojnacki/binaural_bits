// From the samples of two ears to the numbers behind the picture.

import { BAND, Transform } from "./dsp.js";

export const ROWS = 56;
const SIZE = 2048;
const [LOWEST, HIGHEST] = [BAND.low + 15, BAND.high - 50];

/** Pitch of each row, evenly spaced to the ear. Row 0 is the highest. */
export const PITCHES = Float32Array.from(
  { length: ROWS },
  (_, row) => HIGHEST * (LOWEST / HIGHEST) ** (row / (ROWS - 1)),
);

/**
 * Compares the two ears row by row.
 *
 * `level` is how strong a row is and `turn` is how far the right ear is ahead of the
 * left, in radians. The common rotation is reported apart from the rows, so that the
 * picture can show it at a comfortable speed.
 */
export class Comparison {
  constructor() {
    this.level = new Float32Array(ROWS);
    this.turnRe = new Float32Array(ROWS).fill(1);
    this.turnIm = new Float32Array(ROWS);
    this.rotation = 0;
    this.loudest = 1e-6;
    /** From 0, two unrelated ears, to 1, the same sound in both apart from the shift. */
    this.likeness = 1;
    this.transform = new Transform(SIZE);
    this.crossRe = new Float64Array(SIZE / 2);
    this.crossIm = new Float64Array(SIZE / 2);
    this.window = Float64Array.from({ length: SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE));
    this.buffers = Array.from({ length: 2 }, () => new Float64Array(SIZE));
  }

  update([left, right], sampleRate, blend) {
    const [re, im] = this.buffers;
    const start = left.length - SIZE;
    for (let i = 0; i < SIZE; i++) {
      re[i] = left[start + i] * this.window[i];
      im[i] = right[start + i] * this.window[i];
    }
    // One transform serves both ears: left went in as the real part, right as the imaginary.
    this.transform.forward(re, im);
    const bin = sampleRate / SIZE;
    const first = Math.ceil((BAND.low * 0.9) / bin);
    const last = Math.ceil((BAND.high * 1.1) / bin);
    const [crossRe, crossIm] = [this.crossRe, this.crossIm];
    let [sumRe, sumIm, sumLeft, sumRight] = [0, 0, 0, 0];
    for (let k = first; k <= last; k++) {
      const m = SIZE - k;
      const lr = re[k] + re[m];
      const li = im[k] - im[m];
      const rr = im[k] + im[m];
      const ri = re[m] - re[k];
      crossRe[k] = (rr * lr + ri * li) / 4;
      crossIm[k] = (ri * lr - rr * li) / 4;
      if (k * bin < BAND.low || k * bin >= BAND.high) continue;
      sumRe += crossRe[k];
      sumIm += crossIm[k];
      sumLeft += (lr * lr + li * li) / 4;
      sumRight += (rr * rr + ri * ri) / 4;
    }
    const power = Math.sqrt(sumLeft * sumRight);
    if (power > 1e-6) this.likeness += 0.1 * blend * (Math.hypot(sumRe, sumIm) / power - this.likeness);
    this.rotation = Math.atan2(sumIm, sumRe);
    const [c, s] = [Math.cos(this.rotation), -Math.sin(this.rotation)];

    let peak = 0;
    for (let row = 0; row < ROWS; row++) {
      const pitch = PITCHES[row];
      const reach = Math.max(bin, 0.055 * pitch);
      let [energy, x, y] = [0, 0, 0];
      for (let k = Math.ceil((pitch - reach) / bin); k * bin <= pitch + reach; k++) {
        const weight = 1 - Math.abs(k * bin - pitch) / (reach + bin);
        const [a, b] = [crossRe[k], crossIm[k]];
        energy += weight * Math.hypot(a, b);
        x += weight * a;
        y += weight * b;
      }
      [x, y] = [x * c - y * s, x * s + y * c];
      const size = Math.max(energy, 1e-12);
      this.level[row] += blend * (Math.sqrt(energy) - this.level[row]);
      this.turnRe[row] += blend * (x / size - this.turnRe[row]);
      this.turnIm[row] += blend * (y / size - this.turnIm[row]);
      peak = Math.max(peak, this.level[row]);
    }
    this.loudest = Math.max(peak, this.loudest * 0.995, 1e-6);
  }
}

const HOP = 0.004;
const KEEP = 1500;

/** Loudness in each ear and the match between them, every four milliseconds. */
export class History {
  constructor() {
    this.left = new Float32Array(KEEP);
    this.right = new Float32Array(KEEP);
    this.match = new Float32Array(KEEP);
    this.newest = 0;
  }

  /** `time` is when the last sample was heard, in seconds. */
  update([left, right], sampleRate, time) {
    const reach = Math.round(0.012 * sampleRate);
    const last = Math.floor(time / HOP);
    const oldest = Math.max(this.newest + 1, last - Math.floor((left.length / sampleRate - 0.026) / HOP));
    for (let hop = this.newest + 1; hop < oldest && hop > oldest - KEEP; hop++) {
      this.left[hop % KEEP] = this.right[hop % KEEP] = this.match[hop % KEEP] = Number.NaN;
    }
    for (let hop = oldest; hop <= last - 3; hop++) {
      const centre = left.length - Math.round((time - hop * HOP) * sampleRate);
      let [a, b, both] = [0, 0, 0];
      for (let i = Math.max(0, centre - reach); i < Math.min(left.length, centre + reach); i += 2) {
        const weight = 0.5 + 0.5 * Math.cos((Math.PI * (i - centre)) / reach);
        a += weight * left[i] * left[i];
        b += weight * right[i] * right[i];
        both += weight * left[i] * right[i];
      }
      const slot = hop % KEEP;
      this.left[slot] = Math.sqrt(a / reach);
      this.right[slot] = Math.sqrt(b / reach);
      this.match[slot] = both / Math.max(Math.sqrt(a * b), 1e-9);
      this.newest = hop;
    }
  }

  /** Values of one trace over `span` seconds up to `end`. */
  slice(name, end, span, points) {
    const trace = this[name];
    return Float32Array.from({ length: points }, (_, i) => {
      const position = (end - span * (1 - i / (points - 1))) / HOP;
      const hop = Math.floor(position);
      if (hop < 1 || hop + 1 > this.newest || hop < this.newest - KEEP + 2) return Number.NaN;
      const part = position - hop;
      return trace[hop % KEEP] * (1 - part) + trace[(hop + 1) % KEEP] * part;
    });
  }
}
