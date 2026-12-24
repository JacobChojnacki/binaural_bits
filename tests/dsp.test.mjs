import assert from "node:assert/strict";
import { test } from "node:test";

import { Comparison, History } from "../src/binaural_bits/studio/web/js/analysis.js";
import { designBand, fft } from "../src/binaural_bits/studio/web/js/dsp.js";

const RATE = 48000;

const tone = (hz, phase = 0, length = 4096) =>
  Float32Array.from({ length }, (_, i) => 0.1 * Math.cos((2 * Math.PI * hz * i) / RATE + phase));

test("the transform finds a cosine", () => {
  const re = Float64Array.from({ length: 64 }, (_, i) => Math.cos((2 * Math.PI * 5 * i) / 64));
  const im = new Float64Array(64);
  fft(re, im);
  re.forEach((x, k) => assert.ok(Math.abs(x - (k === 5 || k === 59 ? 32 : 0)) < 1e-9));
});

test("the filters add up to the original sound", () => {
  const { real, rest, delay } = designBand(RATE);
  real.forEach((x, i) => assert.ok(Math.abs(x + rest[i] - (i === delay ? 1 : 0)) < 1e-6));
});

test("the filter pair passes the band and stops the rest", () => {
  const { real, imag } = designBand(RATE);
  const size = 1 << 15;
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  re.set(real);
  im.set(imag);
  fft(re, im);
  const gain = (hz) => {
    const k = (Math.round((hz * size) / RATE) + size) % size;
    return Math.hypot(re[k], im[k]);
  };
  for (const hz of [190, 400, 1000, 1460]) assert.ok(Math.abs(gain(hz) - 2) < 0.01, `${hz} Hz`);
  for (const hz of [50, 110, 1540, 5000, -400, -1000]) assert.ok(gain(hz) < 0.005, `${hz} Hz`);
});

test("the comparison reports how far the right ear is ahead", () => {
  const comparison = new Comparison();
  comparison.update([tone(400), tone(400, 0.7)], RATE, 1);
  assert.ok(Math.abs(comparison.rotation - 0.7) < 0.01);
});

test("the history shows steady ears and a swinging match", () => {
  const history = new History();
  const left = tone(398, 0, RATE);
  const right = tone(402, 0, RATE);
  history.update([left, right], RATE, 1);
  const range = (name) => {
    const values = history.slice(name, 0.95, 0.8, 200);
    return Math.max(...values) - Math.min(...values);
  };
  assert.ok(range("left") < 0.005);
  assert.ok(range("right") < 0.005);
  assert.ok(range("match") > 1.8);
});
