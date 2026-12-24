// The headphone check: is each side on the right ear, and do the two sides stay apart?

import { noisePair, sideTone } from "../audio/hidden.js";
import { $ } from "./page.js";

const ROUNDS = 3;
const NOISES = 3;
const GAP = 0.4; // seconds between two noises
const SIDES = ["left", "right"];

const RESULTS = {
  passed: "All three found. The two sides stay apart, so the beat can form between the ears.",
  failed: (right) =>
    `${right} of ${ROUNDS} found. Check that headphones are connected and that “mono audio” is switched off in the settings of the device. The tone is faint, and some people miss it even with headphones: about one in five in the original study.`,
};

export class HeadphoneCheck {
  /**
   * @param {() => {context: AudioContext, volume: number}} output Where the sounds go.
   * @param {() => void} onOpen
   */
  constructor(output, onOpen) {
    this.output = output;
    this.dialog = $("check");
    /** @type {HTMLButtonElement[]} */
    this.answers = [...this.dialog.querySelectorAll("[data-answer]")];
    /** @type {Set<AudioBufferSourceNode>} */
    this.sources = new Set();
    this.timers = [];
    this.round = 0;
    this.right = 0;
    this.place = 0; // which noise hides the tone
    $("check-open").addEventListener("click", () => {
      onOpen();
      this.restart();
      this.dialog.showModal();
    });
    $("check-close").addEventListener("click", () => this.dialog.close());
    this.dialog.addEventListener("close", () => this.silence());
    // A click beside the dialog closes it, too.
    this.dialog.addEventListener("click", (event) => event.target === this.dialog && this.dialog.close());
    for (const button of this.dialog.querySelectorAll("[data-side]")) {
      button.addEventListener("click", () => {
        this.silence();
        this.play(sideTone(this.rate, SIDES.indexOf(button.dataset.side)), 0);
      });
    }
    $("check-play").addEventListener("click", () => this.playRound());
    this.answers.forEach((button, index) => button.addEventListener("click", () => this.answer(index)));
  }

  get rate() {
    return this.output().context.sampleRate;
  }

  restart() {
    this.round = 0;
    this.right = 0;
    this.hide();
    this.show("Three short noises follow. One of them hides a faint tone.", "Play the three noises");
    this.allow(false);
  }

  hide() {
    this.place = Math.floor(NOISES * Math.random());
  }

  show(words, action) {
    $("check-words").textContent = words;
    $("check-play").textContent = action;
    $("check-round").textContent = this.round < ROUNDS ? `Round ${this.round + 1} of ${ROUNDS}` : "Result";
  }

  allow(answering) {
    for (const button of this.answers) button.disabled = !answering;
  }

  playRound() {
    if (this.round === ROUNDS) this.restart();
    this.silence();
    this.answers.forEach((button, index) => {
      const start = index * (1 + GAP);
      this.play(noisePair(this.rate, index === this.place), start);
      this.timers.push(setTimeout(() => button.classList.add("sounding"), 1000 * start));
      this.timers.push(setTimeout(() => button.classList.remove("sounding"), 1000 * (start + 1)));
    });
    this.show("Which one hides the tone?", "Play again");
    this.allow(true);
  }

  answer(index) {
    this.silence();
    this.right += index === this.place ? 1 : 0;
    this.round += 1;
    this.hide();
    if (this.round < ROUNDS) {
      this.playRound();
      return;
    }
    this.allow(false);
    this.show(this.right === ROUNDS ? RESULTS.passed : RESULTS.failed(this.right), "Start again");
    $("check-play").focus();
  }

  /** @param {Float32Array<ArrayBuffer>[]} ears */
  play(ears, delay) {
    const { context, volume } = this.output();
    context.resume();
    const buffer = context.createBuffer(2, ears[0].length, context.sampleRate);
    ears.forEach((samples, ear) => buffer.copyToChannel(samples, ear));
    const source = new AudioBufferSourceNode(context, { buffer });
    source.connect(new GainNode(context, { gain: volume })).connect(context.destination);
    source.addEventListener("ended", () => this.sources.delete(source));
    source.start(context.currentTime + delay);
    this.sources.add(source);
  }

  silence() {
    this.sources.forEach((source) => source.stop());
    this.sources.clear();
    this.timers.forEach(clearTimeout);
    this.timers = [];
    for (const button of this.answers) button.classList.remove("sounding");
  }
}
