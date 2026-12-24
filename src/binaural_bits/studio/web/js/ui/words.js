// Every sentence that depends on the settings. No browser objects, so Node can test this file.

import { TONE_HZ } from "../audio/dsp.js";

/** 4 stays "4", 4.5 stays "4.5". */
export const short = (value) => value.toFixed(1).replace(/\.0$/, "");

/** Seconds as on a clock: 75 becomes "1:15". */
export const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

const FAST = 15; // hertz, from which low notes are clearly out of tune between the ears

/** What is heard, in one short sentence. */
export function caption({ mode, beat }) {
  if (mode === "original") return "The song as it was, without the beat.";
  const often = `${short(beat)} ${beat === 1 ? "pulse" : "pulses"} a second.`;
  if (mode === "speakers") return `${often} Now they are in the sound itself, so one ear is enough.`;
  return `${often} They form only when both ears listen.`;
}

/**
 * The same with numbers, for those who want to know.
 * @param {import("../settings.js").Settings & {mode: string}} settings
 */
export function exactly({ mode, method, beat }) {
  if (mode === "original") return "Nothing is changed at the moment.";
  if (mode === "speakers") return "Left and right are added together, as in the air between loudspeakers and ears.";
  const half = short(beat / 2);
  if (method === "tone") {
    return `The song is unchanged. Under it lies a quiet tone of ${short(TONE_HZ - beat / 2)} Hz on the left and ${short(TONE_HZ + beat / 2)} Hz on the right.`;
  }
  const advice = beat < FAST ? "" : " This fast, low notes sound out of tune. A quiet tone avoids that.";
  return `The middle notes are ${half} Hz lower on the left and ${half} Hz higher on the right, which makes a beat of ${short(beat)} Hz.${advice}`;
}

export function fileName(title, { beat, method }) {
  return `${title} - ${short(beat)} Hz beat${method === "tone" ? " as a quiet tone" : ""}.wav`;
}
