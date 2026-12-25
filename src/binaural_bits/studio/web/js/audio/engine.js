// Live playback.
//
// The frequency shifter is built only from standard Web Audio nodes, so the browser runs it on
// its audio thread and the page stays free. Three filters split the sound into the band (`real`),
// the band turned by a quarter cycle (`imag`) and everything else (`rest`). A cosine and a sine
// that turn at half the beat frequency then move the band down in the left ear and up in the
// right ear.
//
// The other method leaves the song alone and adds two quiet tones, one for each ear.

import { amplitude, designBand, TONE_HZ } from "./dsp.js";
import { fitted, toneLevel, UNKNOWN } from "./survey.js";

const FADE = 0.03; // seconds
const BEND = 0.05;
const MEMORY = 16384; // samples kept for the picture, enough to bridge a slow frame

/** Move a value to a new one without a click. */
function glide(context, parameter, value, time = FADE) {
  parameter.cancelScheduledValues(context.currentTime);
  parameter.setTargetAtTime(value, context.currentTime, time);
}

/** Moves the band by half a beat in each ear. */
function buildShifter(context, beat, sharedGain) {
  const kernel = designBand(context.sampleRate);
  const input = new GainNode(context, { channelCount: 2, channelCountMode: "explicit" });

  const filter = (samples, sources) => {
    const buffer = context.createBuffer(2, samples.length, context.sampleRate);
    buffer.copyToChannel(samples, 0);
    buffer.copyToChannel(samples, 1);
    const node = new ConvolverNode(context, { disableNormalization: true, buffer });
    sources.forEach((source) => source.connect(node));
    return node;
  };

  // The band goes in as it is, or first averaged over the two ears.
  const separate = new GainNode(context, { gain: sharedGain ? 0 : 1 });
  const average = new GainNode(context, {
    gain: sharedGain,
    channelCount: 1,
    channelCountMode: "explicit",
    channelInterpretation: "speakers",
  });
  input.connect(separate);
  input.connect(average);

  const rest = filter(kernel.rest, [input]);
  const band = filter(kernel.real, [input]);
  const real = filter(kernel.real, [separate, average]);
  const imag = filter(kernel.imag, [separate, average]);

  const oscillator = (cosine, sine) => {
    const wave = context.createPeriodicWave([0, cosine], [0, sine], { disableNormalization: true });
    return new OscillatorNode(context, { periodicWave: wave, frequency: beat / 2 });
  };
  const oscillators = [oscillator(1, 0), oscillator(0, 1)];

  const shifted = new GainNode(context);
  const original = new GainNode(context);
  rest.connect(shifted);
  rest.connect(original);
  band.connect(original);

  const modulate = (signal, by) => {
    const node = new GainNode(context, { gain: 0 });
    by.connect(node.gain);
    signal.connect(node);
    return node;
  };
  modulate(real, oscillators[0]).connect(shifted);

  // The quarter-turn part has opposite signs in the two ears.
  const ears = new ChannelSplitterNode(context, { numberOfOutputs: 2 });
  const joined = new ChannelMergerNode(context, { numberOfInputs: 2 });
  modulate(imag, oscillators[1]).connect(ears);
  [1, -1].forEach((sign, ear) => {
    const gain = new GainNode(context, { gain: sign });
    ears.connect(gain, ear);
    gain.connect(joined, 0, ear);
  });
  joined.connect(shifted);

  // The filters delay the sound, so the beat starts together with its first sample.
  oscillators.forEach((node) => node.start(kernel.delay / context.sampleRate));
  return {
    input,
    shifted,
    original,
    delay: kernel.delay,
    /** Both oscillators get the same ramp, so they stay a quarter cycle apart. */
    setBeat: (value) => oscillators.forEach((node) => glide(context, node.frequency, value / 2, BEND)),
    /** @param {number} gain Of the part that both ears share. Zero gives each ear its own. */
    setShared(gain) {
      glide(context, separate.gain, gain ? 0 : 1);
      glide(context, average.gain, gain);
    },
  };
}

/** One steady tone for each ear, a beat apart. */
function buildTones(context, beat, level, start) {
  const joined = new ChannelMergerNode(context, { numberOfInputs: 2 });
  const output = new GainNode(context, { gain: amplitude(level) });
  joined.connect(output);
  const oscillators = [-1, 1].map((side, ear) => {
    const node = new OscillatorNode(context, { frequency: TONE_HZ + (side * beat) / 2 });
    node.connect(joined, 0, ear);
    node.start(start);
    return node;
  });
  return {
    output,
    setBeat: (value) =>
      oscillators.forEach((node, ear) => glide(context, node.frequency, TONE_HZ + ((ear ? 1 : -1) * value) / 2, BEND)),
    setLevel: (value) => glide(context, output.gain, amplitude(value)),
  };
}

/**
 * Both methods next to each other, with a switch between them. Works in any audio context,
 * live or offline.
 * @param {BaseAudioContext} context
 * @param {import("./render.js").Treatment} settings
 */
export function buildTreatment(context, { beat, method = "shift", shared = false, sharedGain = 1, toneLevel = -30 }) {
  const shifter = buildShifter(context, beat, shared ? sharedGain : 0);
  const tones = buildTones(context, beat, toneLevel, shifter.delay / context.sampleRate);
  const treated = new GainNode(context, { channelCount: 2, channelCountMode: "explicit" });
  const added = new GainNode(context, { gain: 0 }); // silent while nothing plays
  const path = (name, from, to) => {
    const node = new GainNode(context, { gain: name === method ? 1 : 0 });
    from.connect(node).connect(to);
    return { name, node };
  };
  const paths = [
    path("shift", shifter.shifted, treated),
    path("tone", shifter.original, treated),
    path("tone", tones.output, added),
  ];
  added.connect(treated);
  return {
    input: shifter.input,
    original: shifter.original,
    treated,
    added,
    delay: shifter.delay,
    setBeat(value) {
      shifter.setBeat(value);
      tones.setBeat(value);
    },
    setShared: shifter.setShared,
    setToneLevel: tones.setLevel,
    setMethod: (value) => paths.forEach(({ name, node }) => glide(context, node.gain, name === value ? 1 : 0)),
    setSounding: (value) => glide(context, added.gain, value ? 1 : 0),
  };
}

/** A song from a file. The browser streams it, so even a long one starts at once. */
class Song {
  constructor(context, file, onChange) {
    this.address = URL.createObjectURL(file);
    this.element = Object.assign(new Audio(), { preload: "auto", src: this.address });
    this.node = context.createMediaElementSource(this.element);
    for (const name of ["play", "pause", "ended", "durationchange"]) {
      this.element.addEventListener(name, onChange);
    }
  }

  /** Settles when the song can be played, or fails when the browser cannot read it. */
  ready() {
    return /** @type {Promise<void>} */ (
      new Promise((resolve, reject) => {
        if (this.element.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) resolve();
        this.element.addEventListener("canplay", () => resolve(), { once: true });
        this.element.addEventListener("error", () => reject(this.element.error), { once: true });
      })
    );
  }

  get playing() {
    return !this.element.paused && !this.element.ended;
  }

  get duration() {
    return Number.isFinite(this.element.duration) ? this.element.duration : 0;
  }

  get position() {
    return this.element.currentTime;
  }

  set position(seconds) {
    this.element.currentTime = seconds;
  }

  play() {
    return this.element.play();
  }

  pause() {
    this.element.pause();
  }

  close() {
    this.pause();
    this.node.disconnect();
    this.element.removeAttribute("src");
    this.element.load();
    URL.revokeObjectURL(this.address);
  }
}

/** A built-in sound, repeated without a seam. */
class Loop {
  constructor(context, buffer, onChange) {
    this.context = context;
    this.buffer = buffer;
    this.onChange = onChange;
    this.playing = false;
    this.offset = 0; // where the loop started, in seconds
    this.started = 0; // when it started, on the clock of the context
    this.node = new GainNode(context);
  }

  async ready() {}

  get duration() {
    return this.buffer.duration;
  }

  get position() {
    const passed = this.playing ? this.context.currentTime - this.started : 0;
    return (this.offset + passed) % this.duration;
  }

  set position(seconds) {
    this.offset = seconds % this.duration;
    if (this.playing) this.start();
  }

  start() {
    this.source?.stop();
    this.source = new AudioBufferSourceNode(this.context, { buffer: this.buffer, loop: true });
    this.source.connect(this.node);
    this.source.start(0, this.offset);
    this.started = this.context.currentTime;
  }

  async play() {
    if (this.playing) return;
    this.start();
    this.playing = true;
    this.onChange();
  }

  pause() {
    if (!this.playing) return;
    this.offset = this.position;
    this.playing = false;
    this.source.stop();
    this.onChange();
  }

  close() {
    this.pause();
    this.node.disconnect();
  }
}

/** Remembers the last moments of a stereo signal. */
class Listener {
  constructor(context, source) {
    const splitter = new ChannelSplitterNode(context, { numberOfOutputs: 2 });
    source.connect(splitter);
    this.analysers = [0, 1].map((ear) => {
      const node = new AnalyserNode(context, { fftSize: MEMORY });
      splitter.connect(node, ear);
      return node;
    });
    /** @type {[Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>]} */
    this.samples = [new Float32Array(MEMORY), new Float32Array(MEMORY)];
    this.probe = new Float32Array(16);
  }

  read() {
    this.analysers.forEach((node, ear) => node.getFloatTimeDomainData(this.samples[ear]));
  }

  /** Has new sound arrived since `read`? Compares the first few samples. */
  get isOutdated() {
    this.analysers[0].getFloatTimeDomainData(this.probe);
    return this.probe.some((x, i) => x !== this.samples[0][i]);
  }
}

/** The whole path from a song to the headphones. */
export class Engine {
  /** @param {() => void} onChange Called when playback starts, stops or changes its length. */
  constructor(settings, onChange) {
    const context = new AudioContext({ latencyHint: "playback" });
    this.context = context;
    this.settings = settings;
    this.loads = 0;
    this.survey = UNKNOWN;
    this.treatment = buildTreatment(context, fitted(settings, this.survey));
    this.onChange = () => {
      this.treatment.setSounding(this.playing);
      onChange();
    };

    this.outputs = {
      beat: new GainNode(context, { gain: 0 }),
      speakers: new GainNode(context, {
        gain: 0,
        channelCount: 1,
        channelCountMode: "explicit",
        channelInterpretation: "speakers",
      }),
      original: new GainNode(context, { gain: 0 }),
    };
    this.treatment.treated.connect(this.outputs.beat);
    this.treatment.treated.connect(this.outputs.speakers);
    this.treatment.original.connect(this.outputs.original);

    const sum = new GainNode(context, { channelCount: 2, channelCountMode: "explicit" });
    Object.values(this.outputs).forEach((node) => node.connect(sum));
    this.volume = new GainNode(context, { gain: settings.volume });
    sum.connect(this.volume).connect(context.destination);

    this.heard = new Listener(context, sum);
    this.added = new Listener(context, this.treatment.added);
    this.setMode(settings.mode);
  }

  /** Replace the current sound. The old one stays if the new one cannot be read. */
  async load(source) {
    const turn = ++this.loads;
    const next =
      source instanceof Blob
        ? new Song(this.context, source, this.onChange)
        : new Loop(this.context, source, this.onChange);
    try {
      await next.ready();
    } catch (error) {
      next.close();
      throw error;
    }
    if (turn !== this.loads) return next.close(); // a newer sound was asked for meanwhile
    this.track?.close();
    this.track = next;
    this.fit(UNKNOWN);
    next.node.connect(this.treatment.input);
  }

  get playing() {
    return Boolean(this.track?.playing);
  }

  async play() {
    // Until the visitor has touched the page, some browsers never answer this promise.
    this.context.resume();
    await this.track.play();
  }

  pause() {
    this.track.pause();
  }

  setBeat(value) {
    this.treatment.setBeat(value);
  }

  setShared(value) {
    this.treatment.setShared(value ? this.survey.sharedGain : 0);
  }

  setMethod(value) {
    this.treatment.setMethod(value);
  }

  setToneBalance(value) {
    this.treatment.setToneLevel(toneLevel(this.survey, value));
  }

  /** Take in what is known about the current song. */
  fit(survey) {
    this.survey = survey;
    this.setToneBalance(this.settings.toneBalance);
    this.setShared(this.settings.shared);
  }

  setMode(mode) {
    for (const [name, node] of Object.entries(this.outputs)) {
      glide(this.context, node.gain, name === mode ? 1 : 0);
    }
  }

  setVolume(value) {
    glide(this.context, this.volume.gain, value);
  }

  /**
   * The most recent samples of both ears, before the volume control. `added` is the part of them
   * that comes from the quiet tone, if there is one.
   * @returns {import("./analysis.js").Heard}
   */
  read() {
    const { mode, method } = this.settings;
    const withTone = method === "tone" && mode !== "original";
    this.readTogether(withTone ? [this.heard, this.added] : [this.heard]);
    const heard = this.heard.samples;
    const added = this.added.samples;
    if (!withTone) return { heard };
    if (mode === "speakers") {
      const [left, right] = added;
      for (let i = 0; i < left.length; i++) left[i] = right[i] = (left[i] + right[i]) / 2;
    }
    return { heard, added };
  }

  /**
   * The sound may move on while it is being read. Channels from different moments
   * cannot be compared, so in that case everything is read again.
   * @param {Listener[]} listeners
   */
  readTogether(listeners) {
    for (let attempt = 0; attempt < 5; attempt++) {
      for (const listener of listeners) listener.read();
      if (!listeners[0].isOutdated) return;
    }
  }
}
