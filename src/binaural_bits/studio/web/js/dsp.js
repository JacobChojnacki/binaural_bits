// Filter design and a Fourier transform. No browser objects, so Node can test this file.

export const BAND = { low: 150, high: 1500, transition: 60, stopband: 60 };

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

/** In-place radix-2 FFT. The length must be a power of two. */
export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2;
    const stepRe = Math.cos((2 * Math.PI) / size);
    const stepIm = -Math.sin((2 * Math.PI) / size);
    for (let start = 0; start < n; start += size) {
      let wr = 1;
      let wi = 0;
      for (let k = start; k < start + half; k++) {
        const m = k + half;
        const tr = re[m] * wr - im[m] * wi;
        const ti = re[m] * wi + im[m] * wr;
        re[m] = re[k] - tr;
        im[m] = im[k] - ti;
        re[k] += tr;
        im[k] += ti;
        [wr, wi] = [wr * stepRe - wi * stepIm, wr * stepIm + wi * stepRe];
      }
    }
  }
}
