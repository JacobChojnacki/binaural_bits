// The offline renderer: the same arithmetic as `BandShifter` and `ToneAdder` in Python.
//
// Everything here is a generator that yields its progress from 0 to 1. A worker simply runs it
// to the end; without a worker, the page can take a breath between two steps.

import { amplitude, designBand, TONE_HZ, Transform } from "./dsp.js";

const SIZE = 1 << 14;
const FADE = 0.02;
const CEILING = 0.98;

/**
 * How a song is changed.
 * @typedef {object} Treatment
 * @property {number} beat In hertz.
 * @property {"beat" | "original" | "speakers"} [mode]
 * @property {"shift" | "tone"} [method] Shift the song itself, or add a quiet tone under it.
 * @property {boolean} [shared] Give both ears the same signal inside the shifted band.
 * @property {number} [sharedGain] Applied to the band when both ears share it.
 * @property {number} [toneLevel] Peak level of the quiet tone, in decibels.
 * @property {number} [fade] In seconds, at both ends.
 */

/**
 * @param {[Float32Array, Float32Array]} ears Replaced by the result.
 * @param {number} sampleRate
 * @param {Treatment} settings
 * @returns {Generator<number, void>}
 */
export function* renderInPlace([left, right], sampleRate, settings) {
  const { beat, mode = "beat", method = "shift", toneLevel = -30, fade = FADE } = settings;
  const { shared = false, sharedGain = 1 } = settings;
  if (mode !== "original") {
    if (method === "tone") yield* addTone(left, right, sampleRate, beat, amplitude(toneLevel));
    else yield* shift(left, right, sampleRate, beat, shared ? sharedGain : 0);
  }
  if (mode === "speakers") {
    for (let i = 0; i < left.length; i++) left[i] = right[i] = (left[i] + right[i]) / 2;
  }
  const length = Math.max(1, Math.min(Math.trunc(fade * sampleRate), left.length >> 1));
  for (let i = 0; fade > 0 && i < length; i++) {
    const gain = Math.sin((Math.PI / 2) * (i / length)) ** 2;
    const last = left.length - 1 - i;
    left[i] *= gain;
    right[i] *= gain;
    left[last] *= gain;
    right[last] *= gain;
  }
}

/** One steady tone in each ear, a beat apart. The song itself stays as it is. */
function* addTone(left, right, sampleRate, beat, size) {
  for (let n = 0; n < left.length; n++) {
    const seconds = n / sampleRate;
    left[n] += size * Math.sin(2 * Math.PI * (((TONE_HZ - beat / 2) * seconds) % 1));
    right[n] += size * Math.sin(2 * Math.PI * (((TONE_HZ + beat / 2) * seconds) % 1));
    if (n % SIZE === 0) yield n / left.length;
  }
  yield 1;
}

function* shift(left, right, sampleRate, beat, sharedGain) {
  const { real, imag, delay } = designBand(sampleRate);
  const taps = real.length;
  const step = SIZE - taps + 1;
  const transform = new Transform(SIZE);
  const spectrum = (kernel) => {
    const re = new Float64Array(SIZE);
    const im = new Float64Array(SIZE);
    for (let i = 0; i < taps; i++) re[i] = kernel[i] / SIZE;
    transform.forward(re, im);
    return [re, im];
  };
  const kernels = [spectrum(real), spectrum(imag)];

  // Both ears travel through one complex transform: left as the real part, right as the
  // imaginary part. The filters are real, so the two never mix.
  const re = new Float64Array(SIZE);
  const im = new Float64Array(SIZE);
  const parts = kernels.map(() => [new Float64Array(SIZE), new Float64Array(SIZE)]);
  // The last inputs before the current block, which have already been overwritten.
  const past = [new Float32Array(taps - 1), new Float32Array(taps - 1)];
  const total = left.length;

  for (let start = 0; start < total; start += step) {
    // The filters are symmetric around their middle, so the output for sample n needs the
    // input from n - delay to n + delay.
    const first = start - delay;
    for (const [source, target, kept] of [
      [left, re, past[0]],
      [right, im, past[1]],
    ]) {
      for (let i = 0; i < SIZE; i++) {
        const n = first + i;
        target[i] = i < delay ? kept[i] : n < total ? source[n] : 0;
      }
      kept.set(target.subarray(step, step + delay));
    }
    transform.forward(re, im);
    kernels.forEach(([hr, hi], part) => {
      const [x, y] = parts[part];
      for (let k = 0; k < SIZE; k++) {
        x[k] = re[k] * hr[k] - im[k] * hi[k];
        y[k] = re[k] * hi[k] + im[k] * hr[k];
      }
      transform.inverse(x, y);
    });

    const [[realLeft, realRight], [imagLeft, imagRight]] = parts;
    const end = Math.min(step, total - start);
    for (let i = 0; i < end; i++) {
      const n = start + i;
      const k = taps - 1 + i;
      let [a, b, c, d] = [realLeft[k], realRight[k], imagLeft[k], imagRight[k]];
      left[n] -= a;
      right[n] -= b;
      if (sharedGain) {
        a = b = (sharedGain * (a + b)) / 2;
        c = d = (sharedGain * (c + d)) / 2;
      }
      const turns = ((beat * n) / sampleRate / 2) % 1;
      const cos = Math.cos(2 * Math.PI * turns);
      const sin = Math.sin(2 * Math.PI * turns);
      left[n] += a * cos + c * sin;
      right[n] += b * cos - d * sin;
    }
    yield Math.min(1, (start + step) / total);
  }
}

/** Pack two channels into a 16-bit WAV file. Both are turned down alike if they would clip. */
export function encodeWav([left, right], sampleRate) {
  let peak = 1e-9;
  for (const channel of [left, right]) {
    for (let i = 0; i < channel.length; i++) peak = Math.max(peak, Math.abs(channel[i]));
  }
  const gain = Math.min(1, CEILING / peak) * 32767;
  const bytes = left.length * 4;
  const file = new ArrayBuffer(44 + bytes);
  const header = new DataView(file);
  const text = (offset, value) => [...value].forEach((c, i) => header.setUint8(offset + i, c.charCodeAt(0)));
  text(0, "RIFF");
  header.setUint32(4, 36 + bytes, true);
  text(8, "WAVEfmt ");
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 2, true);
  header.setUint32(24, sampleRate, true);
  header.setUint32(28, sampleRate * 4, true);
  header.setUint16(32, 4, true);
  header.setUint16(34, 16, true);
  text(36, "data");
  header.setUint32(40, bytes, true);
  // Every device that runs a browser today stores numbers in the order WAV expects.
  const samples = new Int16Array(file, 44);
  for (let i = 0; i < left.length; i++) {
    samples[2 * i] = Math.round(left[i] * gain);
    samples[2 * i + 1] = Math.round(right[i] * gain);
  }
  return file;
}
