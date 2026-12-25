// Reads whole files: at a low rate for the outline and the survey, at their own rate for saving.

import { runJob } from "./jobs.js";
import { sampleRateOf } from "./rate.js";

const PREVIEW_RATE = 8000;

/** @returns {Promise<AudioBuffer>} */
const decode = (bytes, sampleRate) => new OfflineAudioContext(2, 1, sampleRate).decodeAudioData(bytes);

/**
 * The two channels at the file's own sample rate, as buffers that can be handed to a worker.
 * @param {Blob} file
 * @param {number} usualRate For files that do not say their rate.
 */
export async function readChannels(file, usualRate) {
  const bytes = await file.arrayBuffer();
  const buffer = await decode(bytes, sampleRateOf(bytes) ?? usualRate);
  const right = Math.min(1, buffer.numberOfChannels - 1);
  const ears = [0, right].map((channel) => buffer.getChannelData(channel).slice().buffer);
  return { ears, sampleRate: buffer.sampleRate };
}

/** Loudest sample in each of `count` equal parts, scaled so that the loudest part is 1. */
export function peaks(channels, count) {
  const parts = new Float32Array(count);
  for (const samples of channels) {
    for (let part = 0; part < count; part++) {
      const end = Math.floor(((part + 1) * samples.length) / count);
      for (let i = Math.floor((part * samples.length) / count); i < end; i++) {
        const size = Math.abs(samples[i]);
        if (size > parts[part]) parts[part] = size;
      }
    }
  }
  const top = parts.reduce((a, b) => Math.max(a, b), 1e-6);
  return parts.map((part) => part / top);
}

/**
 * What the page wants to know about a whole song.
 * @typedef {{outline: Float32Array, survey: import("./survey.js").Survey}} Overview
 */

/** @returns {Promise<Overview>} */
export async function overviewOf(buffer, count) {
  const channels = Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, i) => buffer.getChannelData(i));
  const outline = peaks(channels, count);
  const ears = channels.map((samples) => samples.slice().buffer);
  return { outline, survey: await runJob("survey", { ears, sampleRate: buffer.sampleRate }) };
}

export async function readOverview(file, count) {
  return overviewOf(await decode(await file.arrayBuffer(), PREVIEW_RATE), count);
}

/** "03 my_song.mp3" reads better as "03 my song". */
export function titleOf(name) {
  return (
    name
      .replace(/\.[a-z0-9]{2,4}$/i, "")
      .replaceAll("_", " ")
      .trim() || name
  );
}
