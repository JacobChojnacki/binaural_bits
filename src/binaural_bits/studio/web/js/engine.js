// The frequency shifter, built only from standard Web Audio nodes.
//
// Three filters split the sound into the band (`real`), the band turned by a quarter
// cycle (`imag`) and everything else (`rest`). A cosine and a sine that turn at half the
// beat frequency then move the band down in the left ear and up in the right ear.

import { designBand } from "./dsp.js";

const FADE = 0.03;
const MEMORY = 16384; // samples kept for the picture, enough to bridge a slow frame

/** Connect a shifter to any audio context, live or offline. */
export function buildShifter(context, beat) {
  const kernel = designBand(context.sampleRate);
  const input = new GainNode(context, { channelCount: 2, channelCountMode: "explicit" });

  const filter = (samples) => {
    const buffer = context.createBuffer(2, samples.length, context.sampleRate);
    buffer.copyToChannel(samples, 0);
    buffer.copyToChannel(samples, 1);
    const node = new ConvolverNode(context, { disableNormalization: true, buffer });
    input.connect(node);
    return node;
  };
  const rest = filter(kernel.rest);
  const real = filter(kernel.real);
  const imag = filter(kernel.imag);

  const oscillator = (cosine, sine) => {
    const wave = context.createPeriodicWave([0, cosine], [0, sine], { disableNormalization: true });
    return new OscillatorNode(context, { periodicWave: wave, frequency: beat / 2 });
  };
  const oscillators = [oscillator(1, 0), oscillator(0, 1)];

  const shifted = new GainNode(context);
  const original = new GainNode(context);
  rest.connect(shifted);
  rest.connect(original);
  real.connect(original);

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
    setBeat(value) {
      // Both oscillators get the same ramp, so they stay a quarter cycle apart.
      for (const node of oscillators) {
        node.frequency.cancelScheduledValues(context.currentTime);
        node.frequency.setTargetAtTime(value / 2, context.currentTime, 0.05);
      }
    },
  };
}

/** Live playback. */
export class Engine {
  constructor(beat, mode, volume) {
    const context = new AudioContext({ latencyHint: "playback" });
    this.context = context;
    this.shifter = buildShifter(context, beat);

    this.outputs = {
      ears: new GainNode(context, { gain: 0 }),
      mixed: new GainNode(context, {
        gain: 0,
        channelCount: 1,
        channelCountMode: "explicit",
        channelInterpretation: "speakers",
      }),
      original: new GainNode(context, { gain: 0 }),
    };
    this.shifter.shifted.connect(this.outputs.ears);
    this.shifter.shifted.connect(this.outputs.mixed);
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

  play(buffer) {
    this.source?.stop();
    this.source = new AudioBufferSourceNode(this.context, { buffer, loop: true });
    this.source.connect(this.shifter.input);
    this.source.start();
    return this.context.resume();
  }

  pause() {
    return this.context.suspend();
  }

  resume() {
    return this.context.resume();
  }

  setBeat(value) {
    this.shifter.setBeat(value);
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

/** Render faster than real time. Returns the two channels, aligned with the input. */
export async function renderOffline(buffer, beat, mode = "ears") {
  const { delay } = designBand(buffer.sampleRate);
  const context = new OfflineAudioContext(2, buffer.length + delay, buffer.sampleRate);
  const shifter = buildShifter(context, beat);
  const source = new AudioBufferSourceNode(context, { buffer });
  source.connect(shifter.input);
  source.start();
  (mode === "original" ? shifter.original : shifter.shifted).connect(context.destination);
  const result = await context.startRendering();
  const [left, right] = [0, 1].map((ear) => result.getChannelData(ear).subarray(delay));
  if (mode === "mixed") {
    for (let i = 0; i < left.length; i++) left[i] = right[i] = (left[i] + right[i]) / 2;
  }
  return [left, right];
}

/** Pack two channels into a 16-bit WAV file. Both are turned down alike if they would clip. */
export function encodeWav([left, right], sampleRate) {
  let peak = 0;
  for (const channel of [left, right]) for (const x of channel) peak = Math.max(peak, Math.abs(x));
  const gain = Math.min(1, 0.98 / peak) * 32767;
  const data = new DataView(new ArrayBuffer(44 + left.length * 4));
  const text = (offset, value) => [...value].forEach((c, i) => data.setUint8(offset + i, c.charCodeAt(0)));
  text(0, "RIFF");
  data.setUint32(4, 36 + left.length * 4, true);
  text(8, "WAVEfmt ");
  data.setUint32(16, 16, true);
  data.setUint16(20, 1, true);
  data.setUint16(22, 2, true);
  data.setUint32(24, sampleRate, true);
  data.setUint32(28, sampleRate * 4, true);
  data.setUint16(32, 4, true);
  data.setUint16(34, 16, true);
  text(36, "data");
  data.setUint32(40, left.length * 4, true);
  for (let i = 0; i < left.length; i++) {
    data.setInt16(44 + i * 4, left[i] * gain, true);
    data.setInt16(46 + i * 4, right[i] * gain, true);
  }
  return new Blob([data], { type: "audio/wav" });
}
