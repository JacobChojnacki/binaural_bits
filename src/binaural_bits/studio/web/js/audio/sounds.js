// Sounds made from scratch. Each one is a seamless loop, identical in both ears.

import { Transform } from "./dsp.js";

const LEVEL = 0.12;

const CHORDS = [
  [45, 52, 57, 60, 64, 71], // A minor, added ninth
  [41, 53, 57, 60, 64, 67], // F major seventh, added ninth
  [48, 55, 60, 64, 67, 71], // C major seventh
  [43, 55, 59, 62, 66, 69], // G major seventh, added ninth
];

/** Small repeatable random generator (mulberry32), so every visit sounds the same. */
function randomFrom(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function level(samples) {
  let sum = 0;
  for (const x of samples) sum += x * x;
  const gain = LEVEL / Math.sqrt(sum / samples.length);
  for (let i = 0; i < samples.length; i++) samples[i] *= gain;
  return samples;
}

function chords(sampleRate, bar = 6, overlap = 1.5) {
  const random = randomFrom(7);
  const loop = bar * CHORDS.length;
  const out = new Float32Array(loop * sampleRate);
  const length = Math.round((bar + 2 * overlap) * sampleRate);
  const ramp = 2 * overlap * sampleRate;
  const envelope = Float32Array.from({ length }, (_, i) =>
    Math.sin((Math.PI / 2) * Math.min(1, i / ramp, (length - i) / ramp)),
  );
  CHORDS.forEach((chord, index) => {
    const start = (Math.round((index * bar - overlap) * sampleRate) + out.length) % out.length;
    for (const note of chord) {
      const pitch = 440 * 2 ** ((note - 69) / 12);
      for (let overtone = 1; overtone <= 8; overtone++) {
        // A rotating pointer is much faster than calling Math.sin for every sample.
        const step = (2 * Math.PI * pitch * overtone) / sampleRate;
        const [c, s] = [Math.cos(step), Math.sin(step)];
        const phase = 2 * Math.PI * random();
        const gain = overtone ** -1.4;
        let [x, y] = [gain * Math.cos(phase), gain * Math.sin(phase)];
        for (let i = 0, at = start; i < length; i++) {
          out[at] += envelope[i] * y;
          const next = x * c - y * s;
          y = x * s + y * c;
          x = next;
          if (++at === out.length) at = 0;
        }
      }
    }
  });
  return out;
}

function noise(sampleRate) {
  const random = randomFrom(3);
  const size = 2 ** 19;
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  for (let k = 1; k < size / 2; k++) {
    const f = Math.max(60, (k * sampleRate) / size);
    const magnitude = Math.sqrt((-2 * Math.log(1 - random())) / f);
    const phase = 2 * Math.PI * random();
    re[k] = magnitude * Math.cos(phase);
    im[k] = magnitude * Math.sin(phase);
  }
  new Transform(size).forward(re, im);
  return Float32Array.from(re);
}

function tone(sampleRate) {
  return Float32Array.from({ length: sampleRate }, (_, i) => Math.sin((2 * Math.PI * 400 * i) / sampleRate));
}

const RECIPES = { chords, noise, tone };

/** Samples of one built-in sound, for one channel. */
export function synthesise(name, sampleRate) {
  return level(RECIPES[name](sampleRate));
}
