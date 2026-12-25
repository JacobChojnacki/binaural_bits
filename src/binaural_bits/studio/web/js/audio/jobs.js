// Runs the tasks from `worker.js` in the background.

// Loaded with the page, so saving still works if the site has been updated since then.
import { TASKS } from "./worker.js";

const WORKER = new URL("./worker.js", import.meta.url);
const SLICE = 12; // milliseconds of work between two breaths, when there is no worker

/**
 * Every job has a worker of its own, so cancelling means stopping that worker. Where a page is
 * not allowed to start workers, the job runs on the page itself, in short slices.
 *
 * @param {string} task
 * @param {{ears?: ArrayBuffer[], [name: string]: unknown}} input The `ears` are handed over, not copied.
 * @param {{progress?: (done: number) => void, signal?: AbortSignal}} [options]
 * @returns {Promise<any>} What the task returns.
 */
export async function runJob(task, input, { progress = () => {}, signal } = {}) {
  signal?.throwIfAborted();
  const worker = await startWorker();
  if (!worker) return runHere(task, input, progress, signal);
  try {
    return await new Promise((resolve, reject) => {
      signal?.throwIfAborted();
      signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
      worker.onerror = (event) => reject(new Error(event.message || "the worker stopped"));
      worker.onmessage = ({ data }) => {
        if ("progress" in data) progress(data.progress);
        else if ("error" in data) reject(new Error(data.error));
        else resolve(data.result);
      };
      worker.postMessage({ task, input }, input.ears ?? []);
    });
  } finally {
    worker.terminate();
  }
}

/** A worker that is ready for its task, or nothing if the page may not have one. */
function startWorker() {
  return new Promise((resolve) => {
    try {
      const worker = new Worker(WORKER, { type: "module" });
      worker.onmessage = () => resolve(worker);
      worker.onerror = (event) => {
        event.preventDefault();
        resolve(undefined);
      };
    } catch {
      resolve(undefined);
    }
  });
}

async function runHere(task, input, progress, signal) {
  const steps = TASKS[task](input);
  for (;;) {
    const until = performance.now() + SLICE;
    let step;
    do step = steps.next();
    while (!step.done && performance.now() < until);
    if (step.done) return step.value;
    progress(step.value);
    await new Promise((resolve) => setTimeout(resolve));
    signal?.throwIfAborted();
  }
}
