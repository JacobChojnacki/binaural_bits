// Heavy calculations, away from the thread that draws the page.

import { encodeWav, renderInPlace } from "./render.js";
import { synthesise } from "./sounds.js";

/** Each task yields its progress from 0 to 1 and returns an ArrayBuffer. */
export const TASKS = {
  *synthesise({ name, sampleRate }) {
    return synthesise(name, sampleRate).buffer;
  },

  *save({ ears, sampleRate, settings }) {
    const channels = ears.map((buffer) => new Float32Array(buffer));
    yield* renderInPlace(channels, sampleRate, settings);
    return encodeWav(channels, sampleRate);
  },
};

if (typeof WorkerGlobalScope !== "undefined" && self instanceof WorkerGlobalScope) {
  self.addEventListener("message", ({ data: { task, input } }) => {
    try {
      const steps = TASKS[task](input);
      let shown = 0;
      let step = steps.next();
      for (; !step.done; step = steps.next()) {
        if (step.value - shown < 0.01) continue;
        shown = step.value;
        self.postMessage({ progress: shown });
      }
      self.postMessage({ result: step.value }, [step.value]);
    } catch (error) {
      self.postMessage({ error: String(error?.message ?? error) });
    }
  });
  self.postMessage({ ready: true });
}
