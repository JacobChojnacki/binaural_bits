// Every sentence that depends on the settings. No browser objects, so Node can test this file.

import { TONE_HZ } from "../audio/dsp.js";

/** 4 stays "4", 4.5 stays "4.5". */
export const short = (value) => value.toFixed(1).replace(/\.0$/, "");

/** Seconds as on a clock: 75 becomes "1:15". */
export const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

const FAST = 15; // hertz, from which low notes are clearly out of tune between the ears

/**
 * What is heard at the moment.
 * @param {import("../settings.js").Settings & {mode: string}} settings
 */
export function caption({ mode, method, beat }) {
  if (mode === "original") return "The song as it was, without any change.";
  if (beat === 0) return "The beat is set to zero, so both ears hear the same pitch.";
  const half = short(beat / 2);
  if (mode === "speakers") {
    return "Both ears get left and right added together, as from loudspeakers. The pulse is now in the sound itself.";
  }
  if (method === "tone") {
    return `The song is unchanged. Under it lies a quiet tone: ${short(TONE_HZ - beat / 2)} Hz on the left and ${short(TONE_HZ + beat / 2)} Hz on the right. The beat is the difference: ${short(beat)} times a second.`;
  }
  const advice = beat < FAST ? "" : " This fast, low notes sound out of tune. A quiet tone avoids that.";
  return `The middle notes are ${half} Hz lower on the left and ${half} Hz higher on the right. The beat is the difference: ${short(beat)} times a second.${advice}`;
}

export const saveLabel = ({ beat }) => (beat === 0 ? "Save without a beat" : `Save with ${short(beat)} Hz beat`);

export function fileName(title, { beat, method }) {
  if (beat === 0) return `${title} - no beat.wav`;
  return `${title} - ${short(beat)} Hz beat${method === "tone" ? " as a quiet tone" : ""}.wav`;
}
