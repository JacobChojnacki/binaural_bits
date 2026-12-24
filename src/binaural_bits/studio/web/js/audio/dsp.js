// Filter design and a Fourier transform. No browser objects, so Node can test this file.

export const BAND = { low: 150, high: 1500, transition: 60, stopband: 60 };

/** Pitch of the quiet tone, in hertz. Studies of binaural beats use tones of about this pitch. */
export const TONE_HZ = 250;

/** @param {number} level In decibels, where 0 is the loudest sound that a file can hold. */
export const amplitude = (level) => 10 ** (level / 20);

/** Zeroth-order modified Bessel function, used by the Kaiser window. */
function bessel(x) {
  let sum = 1;
  let term = 1;
  for (let k = 1; term > sum * 1e-12; k++) {
    term *= (x / (2 * k)) ** 2;
    sum += term;
  }
  return sum;
}

/**
 * The same filter pair as `analytic_band` in Python: a band-pass filter and its
 * quarter-turn partner, plus everything the band-pass filter leaves out.
 */
export function designBand(sampleRate, band = BAND) {
  const { low, high, transition, stopband } = band;
  const width = transition / (sampleRate / 2);
  const taps = Math.ceil((stopband - 7.95) / 2.285 / (Math.PI * width) + 1) | 1;
  const beta = 0.1102 * (stopband - 8.7);
  const delay = (taps - 1) / 2;
  const cutoff = (high - low) / sampleRate;
  const centre = (Math.PI * (high + low)) / sampleRate;

  const real = new Float32Array(taps);
  const imag = new Float32Array(taps);
  const rest = new Float32Array(taps);
  for (let i = 0; i < taps; i++) {
    const n = i - delay;
    const sinc = n === 0 ? 1 : Math.sin(Math.PI * cutoff * n) / (Math.PI * cutoff * n);
    const window = bessel(beta * Math.sqrt(Math.max(0, 1 - (n / delay) ** 2))) / bessel(beta);
    const lowpass = 2 * cutoff * sinc * window;
    real[i] = lowpass * Math.cos(centre * n);
    imag[i] = lowpass * Math.sin(centre * n);
    rest[i] = (n === 0 ? 1 : 0) - real[i];
  }
  return { real, imag, rest, delay };
}

/** A Fourier transform of one fixed size, with everything that can be prepared kept ready. */
export class Transform {
  constructor(size) {
    if (size < 2 || size & (size - 1)) throw new RangeError("the size must be a power of two");
    this.size = size;
    this.cos = Float64Array.from({ length: size / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / size));
    this.sin = Float64Array.from({ length: size / 2 }, (_, i) => -Math.sin((2 * Math.PI * i) / size));
    const swaps = [];
    for (let i = 1, j = 0; i < size; i++) {
      let bit = size >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) swaps.push(i, j);
    }
    this.swaps = Uint32Array.from(swaps);
  }

  /** In place. */
  forward(re, im) {
    const { size, cos, sin, swaps } = this;
    for (let k = 0; k < swaps.length; k += 2) {
      const i = swaps[k];
      const j = swaps[k + 1];
      let held = re[i];
      re[i] = re[j];
      re[j] = held;
      held = im[i];
      im[i] = im[j];
      im[j] = held;
    }

    // Two stages are done in one pass over the memory, which is what costs the time.
    // A size with an odd number of stages starts with a single one.
    let h = 1;
    if (Math.log2(size) % 2) {
      for (let a = 0; a < size; a += 2) {
        const x = re[a + 1];
        const y = im[a + 1];
        re[a + 1] = re[a] - x;
        im[a + 1] = im[a] - y;
        re[a] += x;
        im[a] += y;
      }
      h = 2;
    }
    for (; h < size; h *= 4) {
      const stride = size / (4 * h);
      for (let k = 0; k < h; k++) {
        const c1 = cos[2 * k * stride];
        const s1 = sin[2 * k * stride];
        const c2 = cos[k * stride];
        const s2 = sin[k * stride];
        for (let a = k; a < size; a += 4 * h) {
          const b = a + h;
          const c = b + h;
          const d = c + h;
          let x = re[b] * c1 - im[b] * s1;
          let y = re[b] * s1 + im[b] * c1;
          const p0 = re[a] + x;
          const q0 = im[a] + y;
          const p1 = re[a] - x;
          const q1 = im[a] - y;
          x = re[d] * c1 - im[d] * s1;
          y = re[d] * s1 + im[d] * c1;
          const u2 = re[c] + x;
          const v2 = im[c] + y;
          const u3 = re[c] - x;
          const v3 = im[c] - y;
          const p2 = u2 * c2 - v2 * s2;
          const q2 = u2 * s2 + v2 * c2;
          const p3 = u3 * s2 + v3 * c2;
          const q3 = v3 * s2 - u3 * c2;
          re[a] = p0 + p2;
          im[a] = q0 + q2;
          re[c] = p0 - p2;
          im[c] = q0 - q2;
          re[b] = p1 + p3;
          im[b] = q1 + q3;
          re[d] = p1 - p3;
          im[d] = q1 - q3;
        }
      }
    }
  }

  /** In place, without the division by the size. Swapping the parts turns the direction around. */
  inverse(re, im) {
    this.forward(im, re);
  }
}
