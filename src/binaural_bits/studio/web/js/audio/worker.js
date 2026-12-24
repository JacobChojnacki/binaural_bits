// Heavy calculations, away from the thread that draws the page.

import { encodeWav, renderInPlace } from "./render.js";
import { synthesise } from "./sounds.js";

/** Each task yields its progress from 0 to 1 and returns an ArrayBuffer. */
export const TASKS = {
  // biome-ignore lint/correctness/useYield: it is done in one step
  *synthesise({ name, sampleRate }) {
    return synthesise(name, sampleRate).buffer;
  },

  *save({ ears, sampleRate, settings }) {
    const channels = ears.map((buffer) => new Float32Array(buffer));
    yield* renderInPlace(channels, sampleRate, settings);
    return encodeWav(channels, sampleRate);
  },
};

if ("importScripts" in globalThis) {
  const page = /** @type {Worker} */ (/** @type {unknown} */ (globalThis));
  page.addEventListener("message", ({ data: { task, input } }) => {
    try {
      const steps = TASKS[task](input);
      let shown = 0;
      let step = steps.next();
      for (; !step.done; step = steps.next()) {
        if (step.value - shown < 0.01) continue;
        shown = step.value;
        page.postMessage({ progress: shown });
      }
      page.postMessage({ result: step.value }, [step.value]);
    } catch (error) {
      page.postMessage({ error: String(error) });
    }
  });
  page.postMessage({ ready: true });
}
