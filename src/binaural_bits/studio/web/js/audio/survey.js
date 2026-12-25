// Listens to a whole song once, to fit the change to it. The same as `survey.py` in Python.

import { BAND, TONE_HZ } from "./dsp.js";

const BLOCK = 0.4; // seconds
const SILENCE = 1e-7; // power of a block that counts as silence
const HEARING_BAND = 4.8; // pitch divided by width of the band in which the ear hides a 250 Hz tone
const LOUDEST_GAIN = 2;
const USUAL_LEVEL = -30; // decibels, for a tone under a song that is not known yet
const FITTED_LEVELS = [-60, -12];
const SINE_PEAK = 3.01; // how far the peak of a sine lies above its average level, in decibels

/**
 * What a song is like, as far as the change depends on it.
 * @typedef {object} Survey
 * @property {number} [level] Around the pitch of the tone in a typical passage, in decibels. Missing if it is silent.
 * @property {number} sharedGain Makes the part that both ears share as loud as the band was in stereo.
 */

/** @type {Survey} */
export const UNKNOWN = { sharedGain: 1 };

/**
 * Peak level of the tone in decibels: `balance` above or below the song around its pitch.
 * @param {Survey} survey
 * @param {number} balance
 */
export function toneLevel({ level }, balance) {
  if (level === undefined) return USUAL_LEVEL + balance;
  const [least, most] = FITTED_LEVELS;
  return Math.min(most, Math.max(least, level + SINE_PEAK + balance));
}

/**
 * The settings of the page as the renderer wants them for one song.
 * @param {import("../settings.js").Settings} settings
 * @param {Survey} survey
 * @returns {import("./render.js").Treatment}
 */
export function fitted({ beat, method, shared, toneBalance }, survey) {
  return { beat, method, shared, sharedGain: survey.sharedGain, toneLevel: toneLevel(survey, toneBalance) };
}

/**
 * Yields its progress from 0 to 1.
 * @param {Float32Array[]} channels One or two.
 * @param {number} sampleRate
 * @returns {Generator<number, Survey>}
 */
export function* survey(channels, sampleRate) {
  const ears = [channels[0], channels[channels.length - 1]];
  const around = ears.map(() => filter([bandPass(TONE_HZ, HEARING_BAND, sampleRate)]));
  const band = ears.map(() => filter([highPass(BAND.low, sampleRate), lowPass(BAND.high, sampleRate)]));
  const size = Math.round(BLOCK * sampleRate);
  const powers = [];
  let [power, stereo, shared] = [0, 0, 0];
  for (let i = 0; i < ears[0].length; i++) {
    const [a, b] = [band[0](ears[0][i]), band[1](ears[1][i])];
    stereo += (a * a + b * b) / 2;
    shared += ((a + b) / 2) ** 2;
    power += around[0](ears[0][i]) ** 2 + around[1](ears[1][i]) ** 2;
    if ((i + 1) % size) continue;
    powers.push(power / size / 2);
    power = 0;
    yield i / ears[0].length;
  }
  const heard = powers.filter((x) => x > SILENCE).sort((a, b) => a - b);
  const middle = (heard[(heard.length - 1) >> 1] + heard[heard.length >> 1]) / 2;
  return {
    ...(heard.length && { level: 10 * Math.log10(middle) }),
    sharedGain: shared > 0 ? Math.min(LOUDEST_GAIN, Math.sqrt(stereo / shared)) : 1,
  };
}

/** Second-order filters, one after another, for one sample at a time. */
function filter(sections) {
  const states = sections.map((section) => ({ section, first: 0, second: 0 }));
  return (x) => {
    for (const state of states) {
      const [b0, b1, b2, a1, a2] = state.section;
      const y = b0 * x + state.first;
      state.first = b1 * x - a1 * y + state.second;
      state.second = b2 * x - a2 * y;
      x = y;
    }
    return x;
  };
}

function angle(frequency, quality, sampleRate) {
  const turn = (2 * Math.PI * frequency) / sampleRate;
  return [Math.cos(turn), Math.sin(turn) / (2 * quality)];
}

const section = (b, cos, alpha) => [...b, -2 * cos, 1 - alpha].map((x) => x / (1 + alpha));

function bandPass(frequency, quality, sampleRate) {
  const [cos, alpha] = angle(frequency, quality, sampleRate);
  return section([alpha, 0, -alpha], cos, alpha);
}

function lowPass(frequency, sampleRate) {
  const [cos, alpha] = angle(frequency, Math.SQRT1_2, sampleRate);
  return section([(1 - cos) / 2, 1 - cos, (1 - cos) / 2], cos, alpha);
}

function highPass(frequency, sampleRate) {
  const [cos, alpha] = angle(frequency, Math.SQRT1_2, sampleRate);
  return section([(1 + cos) / 2, -1 - cos, (1 + cos) / 2], cos, alpha);
}
