import assert from "node:assert/strict";
import { test } from "node:test";

import { Comparison, History, PITCHES } from "../src/binaural_bits/studio/web/js/audio/analysis.js";
import { designBand, Transform } from "../src/binaural_bits/studio/web/js/audio/dsp.js";
import { noisePair } from "../src/binaural_bits/studio/web/js/audio/hidden.js";
import { sampleRateOf } from "../src/binaural_bits/studio/web/js/audio/rate.js";
import { encodeWav, renderInPlace } from "../src/binaural_bits/studio/web/js/audio/render.js";
import { peaks, titleOf } from "../src/binaural_bits/studio/web/js/audio/song.js";
import { checked } from "../src/binaural_bits/studio/web/js/settings.js";
import { caption, clock, exactly, fileName } from "../src/binaural_bits/studio/web/js/ui/words.js";

const RATE = 48000;

const tone = (hz, phase = 0, length = 4096) =>
  Float32Array.from({ length }, (_, i) => 0.1 * Math.cos((2 * Math.PI * hz * i) / RATE + phase));

/** Repeatable random numbers (mulberry32). */
function randomFrom(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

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
  tone(5000, 0, length)
    .slice(3000, -3000)
    .forEach((x, i) => near(ears[1][i + 3000], x, 1e-4));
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
  comparison.update({ heard: [tone(400), tone(400, 0.7)] }, RATE, 1);
  near(comparison.rotation, 0.7, 0.01);
});

test("the comparison notices when the ears have little in common", () => {
  const [same, other] = [new Comparison(), new Comparison()];
  for (let i = 0; i < 60; i++) {
    same.update({ heard: [tone(400), tone(404)] }, RATE, 1);
    other.update({ heard: [tone(400), tone(900)] }, RATE, 1);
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

test("only known settings with possible values are taken from storage", () => {
  const first = checked(null);
  assert.deepEqual(checked({ beat: 9, shared: "yes", other: 1 }), { ...first, beat: 9 });
  assert.deepEqual(checked({ beat: 999, volume: -1, method: "magic", toneBalance: Number.NaN }), first);
  assert.deepEqual(checked({ beat: 30, method: "tone" }), { ...first, beat: 30, method: "tone" });
});

/** A file with some bytes and words at given places. */
function fileWith(length, parts) {
  const bytes = new Uint8Array(length);
  for (const [at, part] of parts) bytes.set(typeof part === "string" ? new TextEncoder().encode(part) : part, at);
  return bytes.buffer;
}

const FORMATS = {
  "WAV made by the studio": [48000, encodeWav([tone(400), tone(400)], 48000)],
  "WAV with another part first": [
    96000,
    fileWith(80, [
      [0, "RIFF"],
      [8, "WAVELIST"],
      [16, [5]], // an odd length is followed by an empty byte
      [26, "fmt "],
      [30, [16]],
      [38, [0x00, 0x77, 0x01]],
    ]),
  ],
  FLAC: [
    44100,
    fileWith(60, [
      [0, "fLaC"],
      [18, [0x0a, 0xc4, 0x42, 0xf0]],
    ]),
  ],
  "Ogg Vorbis": [
    44100,
    fileWith(80, [
      [0, "OggS"],
      [26, [1, 30, 1]],
      [29, "vorbis"],
      [40, [0x44, 0xac]],
    ]),
  ],
  "Ogg Opus": [
    48000,
    fileWith(80, [
      [0, "OggS"],
      [26, [1, 19]],
      [28, "OpusHead"],
    ]),
  ],
  MP3: [
    48000,
    fileWith(80, [
      [0, "ID3"],
      [9, [20]],
      [30, [0xff, 0xfb, 0x94, 0x00]],
    ]),
  ],
  M4A: [
    44100,
    fileWith(120, [
      [3, [16]],
      [4, "ftypM4A "],
      [19, [90]],
      [20, "moov"],
      [40, "mp4a"],
      [68, [0xac, 0x44]],
    ]),
  ],
  "M4A that says only half of its rate": [
    undefined,
    fileWith(120, [
      [3, [16]],
      [4, "ftypM4A "],
      [19, [90]],
      [20, "moov"],
      [40, "mp4a"],
      [68, [0x56, 0x22]],
    ]),
  ],
  "text file": [undefined, fileWith(40, [[0, "this is not a song"]])],
  "empty file": [undefined, new ArrayBuffer(0)],
  "cut off WAV": [
    undefined,
    fileWith(14, [
      [0, "RIFF"],
      [8, "WAVE"],
    ]),
  ],
};
for (const [name, [rate, bytes]] of Object.entries(FORMATS)) {
  test(`the sample rate is found: ${name}`, () => assert.equal(sampleRateOf(bytes), rate));
}

test("the hidden tone is a narrow band turned upside down in the right ear", () => {
  const random = randomFrom(1);
  const [left, right] = noisePair(RATE, true, random);
  const middle = (samples) => samples.subarray(8000, 8000 + 32768);
  const [re, im] = [left, right].map((ear) => Float64Array.from(middle(ear)));
  const ears = [re, im].map((ear) => {
    const parts = [ear, new Float64Array(ear.length)];
    new Transform(ear.length).forward(...parts);
    return parts;
  });
  const agreement = (low, high) => {
    let [both, one, other] = [0, 0, 0];
    for (let k = Math.ceil((low * 32768) / RATE); k <= (high * 32768) / RATE; k++) {
      const [[a, b], [c, d]] = ears.map(([x, y]) => [x[k], y[k]]);
      both += a * c + b * d;
      one += a * a + b * b;
      other += c * c + d * d;
    }
    return both / Math.sqrt(one * other);
  };
  near(agreement(572, 628), -1, 0.02);
  near(agreement(100, 555), 1, 0.02);
  near(agreement(645, 8000), 1, 0.02);
  const [same, copy] = noisePair(RATE, false, random);
  assert.deepEqual(same, copy);
});

test("one short sentence tells what is heard, and a longer one tells the numbers", () => {
  const settings = { ...checked(null), mode: "beat" };
  assert.match(caption(settings), /^4 pulses a second\. .* both ears/);
  assert.match(caption({ ...settings, beat: 1 }), /^1 pulse a second/);
  assert.match(caption({ ...settings, mode: "original" }), /without the beat/);
  assert.match(exactly(settings), /2 Hz lower on the left .* beat of 4 Hz\.$/);
  assert.match(exactly({ ...settings, beat: 20 }), /out of tune/);
  assert.match(exactly({ ...settings, method: "tone", beat: 5 }), /247\.5 Hz on the left and 252\.5 Hz on the right/);
  assert.equal(clock(75), "1:15");
  assert.equal(fileName("Song", { beat: 4.5, method: "shift" }), "Song - 4.5 Hz beat.wav");
});

test("a quiet tone turns while the song under it stays in place", () => {
  const added = [tone(248), tone(252)];
  const song = tone(900);
  const heard = added.map((ear) => ear.map((x, i) => x + song[i]));
  const comparison = new Comparison();
  comparison.update({ heard, added }, RATE, 1);
  const rowOf = (hz) => PITCHES.reduce((best, x, i) => (Math.abs(x - hz) < Math.abs(PITCHES[best] - hz) ? i : best), 0);
  for (const phase of [0, 2]) {
    const { re, im } = comparison.pose(phase);
    near(Math.atan2(im[rowOf(250)], re[rowOf(250)]), phase, 0.05);
    near(Math.atan2(im[rowOf(900)], re[rowOf(900)]), 0, 0.05);
  }
});
