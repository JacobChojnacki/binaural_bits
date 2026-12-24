// Live playback.
//
// The frequency shifter is built only from standard Web Audio nodes, so the browser runs it on
// its audio thread and the page stays free. Three filters split the sound into the band (`real`),
// the band turned by a quarter cycle (`imag`) and everything else (`rest`). A cosine and a sine
// that turn at half the beat frequency then move the band down in the left ear and up in the
// right ear.

import { designBand } from "./dsp.js";

const FADE = 0.03;
const MEMORY = 16384; // samples kept for the picture, enough to bridge a slow frame

/** Connect a shifter to any audio context, live or offline. */
export function buildShifter(context, beat, shared = false) {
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
  const separate = new GainNode(context, { gain: shared ? 0 : 1 });
  const average = new GainNode(context, {
    gain: shared ? 1 : 0,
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
  const glide = (parameter, value, time) => {
    parameter.cancelScheduledValues(context.currentTime);
    parameter.setTargetAtTime(value, context.currentTime, time);
  };
  return {
    input,
    shifted,
    original,
    delay: kernel.delay,
    /** Both oscillators get the same ramp, so they stay a quarter cycle apart. */
    setBeat: (value) => oscillators.forEach((node) => glide(node.frequency, value / 2, 0.05)),
    setShared(value) {
      glide(separate.gain, value ? 0 : 1, FADE);
      glide(average.gain, value ? 1 : 0, FADE);
    },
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
    return new Promise((resolve, reject) => {
      if (this.element.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) resolve();
      this.element.addEventListener("canplay", resolve, { once: true });
      this.element.addEventListener("error", () => reject(this.element.error), { once: true });
    });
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
    Object.assign(this, { context, buffer, onChange, playing: false, offset: 0, started: 0 });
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

/** The whole path from a song to the headphones. */
export class Engine {
  /** @param {() => void} onChange Called when playback starts, stops or changes its length. */
  constructor({ beat, mode, volume, shared }, onChange) {
    const context = new AudioContext({ latencyHint: "playback" });
    this.context = context;
    this.onChange = onChange;
    this.loads = 0;
    this.shifter = buildShifter(context, beat, shared);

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
    this.shifter.shifted.connect(this.outputs.beat);
    this.shifter.shifted.connect(this.outputs.speakers);
    this.shifter.original.connect(this.outputs.original);

    const sum = new GainNode(context, { channelCount: 2, channelCountMode: "explicit" });
    Object.values(this.outputs).forEach((node) => node.connect(sum));
    this.volume = new GainNode(context, { gain: volume });
    sum.connect(this.volume).connect(context.destination);

    const splitter = new ChannelSplitterNode(context, { numberOfOutputs: 2 });
    sum.connect(splitter);
    this.analysers = [0, 1].map((ear) => {
      const node = new AnalyserNode(context, { fftSize: MEMORY });
      splitter.connect(node, ear);
      return node;
    });
    this.samples = [new Float32Array(MEMORY), new Float32Array(MEMORY)];
    this.setMode(mode);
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
    next.node.connect(this.shifter.input);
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
    this.shifter.setBeat(value);
  }

  setShared(value) {
    this.shifter.setShared(value);
  }

  setMode(mode) {
    for (const [name, node] of Object.entries(this.outputs)) {
      node.gain.setTargetAtTime(name === mode ? 1 : 0, this.context.currentTime, FADE);
    }
  }

  setVolume(value) {
    this.volume.gain.setTargetAtTime(value, this.context.currentTime, FADE);
  }

  /** The most recent samples of both ears, before the volume control. */
  read() {
    this.analysers.forEach((node, ear) => node.getFloatTimeDomainData(this.samples[ear]));
    return this.samples;
  }
}
