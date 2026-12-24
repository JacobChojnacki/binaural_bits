import assert from "node:assert/strict";
import { test } from "node:test";

import { Comparison, History } from "../src/binaural_bits/studio/web/js/audio/analysis.js";
import { Transform, designBand } from "../src/binaural_bits/studio/web/js/audio/dsp.js";
import { encodeWav, renderInPlace } from "../src/binaural_bits/studio/web/js/audio/render.js";
import { peaks, titleOf } from "../src/binaural_bits/studio/web/js/audio/song.js";
import { merge } from "../src/binaural_bits/studio/web/js/settings.js";

const RATE = 48000;

const tone = (hz, phase = 0, length = 4096) =>
  Float32Array.from({ length }, (_, i) => 0.1 * Math.cos((2 * Math.PI * hz * i) / RATE + phase));

const near = (actual, expected, tolerance) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not close to ${expected}`);

for (const size of [2, 8, 16, 64, 128]) {
  test(`the transform of ${size} numbers follows the definition and can be undone`, () => {
    const re = Float64Array.from({ length: size }, (_, i) => Math.sin(i * i + 1));
    const im = Float64Array.from({ length: size }, (_, i) => Math.cos(3 * i * i));
    const [x, y] = [re.slice(), im.slice()];
    const transform = new Transform(size);
    transform.forward(x, y);
    for (let k = 0; k < size; k++) {
      let [a, b] = [0, 0];
      for (let i = 0; i < size; i++) {
        const angle = (-2 * Math.PI * k * i) / size;
        a += re[i] * Math.cos(angle) - im[i] * Math.sin(angle);
        b += re[i] * Math.sin(angle) + im[i] * Math.cos(angle);
      }
      near(x[k], a, 1e-9);
      near(y[k], b, 1e-9);
    }
    transform.inverse(x, y);
    x.forEach((value, i) => near(value / size, re[i], 1e-12));
    y.forEach((value, i) => near(value / size, im[i], 1e-12));
  });
}

test("the filters add up to the original sound", () => {
  const { real, rest, delay } = designBand(RATE);
  real.forEach((x, i) => near(x + rest[i], i === delay ? 1 : 0, 1e-6));
});

test("the filter pair passes the band and stops the rest", () => {
  const { real, imag } = designBand(RATE);
  const size = 1 << 15;
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  re.set(real);
  im.set(imag);
  new Transform(size).forward(re, im);
  const gain = (hz) => {
    const k = (Math.round((hz * size) / RATE) + size) % size;
    return Math.hypot(re[k], im[k]);
  };
  for (const hz of [190, 400, 1000, 1460]) near(gain(hz), 2, 0.01);
  for (const hz of [50, 110, 1540, 5000, -400, -1000]) near(gain(hz), 0, 0.005);
});

test("rendering reports progress up to the end and leaves other pitches alone", () => {
  const length = RATE;
  const ears = [tone(5000, 0, length), tone(5000, 0, length)];
  const steps = [...renderInPlace(ears, RATE, { beat: 8, fade: 0 })];
  assert.equal(steps.at(-1), 1);
  assert.ok(steps.every((step, i) => i === 0 || step >= steps[i - 1]));
  tone(5000, 0, length).slice(3000, -3000).forEach((x, i) => near(ears[1][i + 3000], x, 1e-4));
});

test("rendering works for sounds shorter than the filter", () => {
  const ears = [tone(400, 0, 100), tone(400, 0, 100)];
  for (const _ of renderInPlace(ears, RATE, { beat: 8 }));
  assert.ok(ears.flatMap((ear) => [...ear]).every(Number.isFinite));
});

test("a WAV file is turned down when it would clip", () => {
  const file = new DataView(encodeWav([Float32Array.of(0, 2, 0), Float32Array.of(0, -1, 0)], RATE));
  assert.equal(file.getUint32(24, true), RATE);
  assert.equal(file.byteLength, 44 + 12);
  near(file.getInt16(48, true) / 32767, 0.98, 1e-3);
  near(file.getInt16(50, true) / 32767, -0.49, 1e-3);
});

test("the comparison reports how far the right ear is ahead", () => {
  const comparison = new Comparison();
  comparison.update([tone(400), tone(400, 0.7)], RATE, 1);
  near(comparison.rotation, 0.7, 0.01);
});

test("the comparison notices when the ears have little in common", () => {
  const [same, other] = [new Comparison(), new Comparison()];
  for (let i = 0; i < 60; i++) {
    same.update([tone(400), tone(404)], RATE, 1);
    other.update([tone(400), tone(900)], RATE, 1);
  }
  assert.ok(same.likeness > 0.9);
  assert.ok(other.likeness < 0.1);
});

test("the history shows steady ears and a swinging match", () => {
  const history = new History();
  history.update([tone(398, 0, RATE), tone(402, 0, RATE)], RATE, 1);
  const range = (name) => {
    const values = history.slice(name, 0.95, 0.8, 200);
    return Math.max(...values) - Math.min(...values);
  };
  assert.ok(range("left") < 0.005);
  assert.ok(range("right") < 0.005);
  assert.ok(range("match") > 1.8);
});

test("the outline of a song is scaled to its loudest part", () => {
  assert.deepEqual([...peaks([Float32Array.of(0, 0.1, -0.5, 0.2), Float32Array.of(0.25, 0, 0, 0)], 2)], [0.5, 1]);
});

test("file names become titles", () => {
  assert.equal(titleOf("03 my_song.mp3"), "03 my song");
  assert.equal(titleOf("Vol. 4"), "Vol. 4");
  assert.equal(titleOf(".mp3"), ".mp3");
});

test("only known settings of the right kind are taken from storage", () => {
  const defaults = { beat: 4, shared: false };
  assert.deepEqual(merge(defaults, { beat: 9, shared: "yes", other: 1 }), { beat: 9, shared: false });
  assert.deepEqual(merge(defaults, null), defaults);
});
