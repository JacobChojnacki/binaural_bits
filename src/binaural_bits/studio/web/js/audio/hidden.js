// Sounds for the headphone check. No browser objects, so Node can test this file.
//
// The hidden tone follows Milne et al., https://doi.org/10.3758/s13428-020-01514-0. Both ears get
// the same noise, except that a narrow band around 600 Hz is turned upside down in the right ear.
// Neither ear alone holds a tone. Most listeners hear a faint one, but only when the two ears stay
// apart, as they do with headphones.

import { Transform } from "./dsp.js";

export const HIDDEN = { centre: 600, width: 0.06 };
const LEVEL = 0.06;
const RAMP = 0.03; // seconds

function fade(samples, sampleRate) {
  const length = Math.round(RAMP * sampleRate);
  for (let i = 0; i < length; i++) {
    const gain = Math.sin((Math.PI / 2) * (i / length)) ** 2;
    samples[i] *= gain;
    samples[samples.length - 1 - i] *= gain;
  }
  return samples;
}

/**
 * One second of noise for each ear.
 * @param {number} sampleRate
 * @param {boolean} hidden Whether the noise hides the tone.
 * @param {() => number} [random]
 */
export function noisePair(sampleRate, hidden, random = Math.random) {
  const size = 2 ** Math.ceil(Math.log2(sampleRate));
  const transform = new Transform(size);
  const re = Float64Array.from({ length: size }, () => {
    return LEVEL * Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  });
  const im = new Float64Array(size);
  const left = fade(Float32Array.from(re.subarray(0, sampleRate)), sampleRate);
  if (!hidden) return [left, left.slice()];
  transform.forward(re, im);
  const [first, last] = [-1, 1].map((side) => (HIDDEN.centre * (1 + side * HIDDEN.width) * size) / sampleRate);
  for (let k = Math.ceil(first); k <= last; k++) {
    for (const bin of [k, size - k]) {
      re[bin] *= -1;
      im[bin] *= -1;
    }
  }
  transform.inverse(re, im);
  return [
    left,
    fade(
      Float32Array.from(re.subarray(0, sampleRate), (x) => x / size),
      sampleRate,
    ),
  ];
}

/** A short tone for one ear only. */
export function sideTone(sampleRate, ear) {
  const pair = [new Float32Array(sampleRate), new Float32Array(sampleRate)];
  pair[ear].forEach((_, i, samples) => {
    const seconds = i / sampleRate;
    samples[i] = 0.12 * Math.exp(-3 * seconds) * Math.sin(2 * Math.PI * 330 * seconds);
  });
  fade(pair[ear], sampleRate);
  return pair;
}
