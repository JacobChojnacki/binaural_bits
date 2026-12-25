// The button that writes the changed song to a file.

import { runJob } from "../audio/jobs.js";
import { fitted } from "../audio/survey.js";
import { $, report } from "./page.js";
import { fileName } from "./words.js";

const IDLE = "Save with beat"; // also while the original is being heard
const LONGEST = 20 * 60; // seconds; the whole song has to fit into memory

/**
 * What is saved. `read` gives both channels as buffers that may be handed over.
 * @typedef {object} Source
 * @property {string} title
 * @property {number} duration In seconds.
 * @property {boolean} repeats A loop is saved without fades, so that it can still be repeated.
 * @property {() => Promise<{ears: ArrayBuffer[], sampleRate: number, survey: import("../audio/survey.js").Survey}>} read
 */

export class Saving {
  /** @param {(blob: Blob, name: string) => unknown} deliver Hands the finished file over. */
  constructor(deliver) {
    this.deliver = deliver;
    /** @type {AbortController | undefined} */
    this.job = undefined;
  }

  cancel() {
    this.job?.abort();
  }

  /**
   * @param {Source} source
   * @param {import("../settings.js").Settings} settings
   */
  async start({ title, duration, repeats, read }, settings) {
    if (this.job) return;
    if (duration > LONGEST) {
      report("Songs longer than 20 minutes do not fit into a browser. The command line has no limit.", true);
      return;
    }
    const chosen = { ...settings }; // they can change while the song is being saved
    const job = new AbortController();
    const { signal } = job;
    const cancelled = new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
    const work = async () => {
      const { ears, sampleRate, survey } = await read();
      const input = { ears, sampleRate, settings: { ...fitted(chosen, survey), ...(repeats && { fade: 0 }) } };
      return { sampleRate, wav: await runJob("save", input, { progress: showProgress, signal }) };
    };
    this.job = job;
    $("save").disabled = true;
    $("cancel").hidden = false;
    report("");
    showProgress(0);
    try {
      const { wav, sampleRate } = await Promise.race([cancelled, work()]);
      const name = fileName(title, chosen);
      await this.deliver(new Blob([wav], { type: "audio/wav" }), name);
      report(`Saved as ${name} (${sampleRate / 1000} kHz, 16 bit)`);
    } catch {
      if (signal.aborted) report("");
      else report("The song could not be saved. It may be too long for this device.", true);
    } finally {
      this.job = undefined;
      $("save").disabled = false;
      $("save").style.removeProperty("--done");
      $("cancel").hidden = true;
      $("save-label").textContent = IDLE;
    }
  }
}

function showProgress(done) {
  $("save").style.setProperty("--done", done);
  $("save-label").textContent = done ? `Saving ${Math.round(done * 100)}%` : "Reading the song…";
}

/** The usual way to hand a file over: a download. */
export function download(blob, name) {
  const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}
