import { Comparison, History, ROWS } from "./analysis.js";
import { Engine, encodeWav, renderOffline } from "./engine.js";
import { COLOURS, drawLandscape, drawTrace } from "./scene.js";
import { makeSound } from "./sounds.js";

const $ = (id) => document.getElementById(id);
const calm = matchMedia("(prefers-reduced-motion: reduce)");

/** The picture never sweeps faster than this, whatever the beat. Fast flicker can trigger seizures. */
const SWEEPS_PER_SECOND = 1.2;
const LONGEST_FILE = 20 * 60;

const state = { beat: 4, mode: "ears", volume: 0.6, sound: "chords", playing: false };
const buffers = new Map();
let engine;
let loading = 0;

const comparison = new Comparison();
let history = new History();
let phase = 0; // of the picture, in radians
let heard = { time: 0, cycles: 0 }; // of the beat itself, on the audio clock
let previous = performance.now();

const CAPTIONS = {
  ears: () =>
    state.beat === 0
      ? "The shift is set to zero, so nothing moves."
      : `Neither ear alone contains the beat. The match between them swings ${format(state.beat)} times a second.`,
  mixed: () =>
    "Left and right are added together, as loudspeakers would do. The pulse is now in the sound itself.",
  original: () => "No shift. Both ears receive the sound as it was.",
};

const format = (value) => value.toFixed(1).replace(/\.0$/, "");

function describe() {
  $("beat-value").textContent = `${state.beat.toFixed(1)} Hz`;
  $("beat").setAttribute("aria-valuetext", `${state.beat.toFixed(1)} hertz`);
  $("caption").textContent = engine || state.playing ? CAPTIONS[state.mode]() : "Put on headphones, then press Play or open a song. Start at a low volume.";
  const slower = state.playing && state.mode === "ears" ? state.beat / speed() : 1;
  $("speed").textContent = slower > 1.05 ? `Picture slowed down ${format(slower)} times` : "";
  $("play").textContent = state.playing ? "Pause" : "Play";
  $("play").setAttribute("aria-pressed", String(state.playing));
}

const speed = () => Math.min(state.beat, calm.matches ? 0.2 : SWEEPS_PER_SECOND);

function report(message) {
  $("message").textContent = message;
}

async function start() {
  engine ??= new Engine(state.beat, state.mode, state.volume);
  const ticket = ++loading;
  if (!buffers.has(state.sound)) {
    report("Preparing the sound…");
    await new Promise((resolve) => setTimeout(resolve, 30));
    buffers.set(state.sound, makeSound(engine.context, state.sound));
  }
  if (ticket !== loading) return;
  report("");
  history = new History();
  state.playing = true;
  await engine.play(buffers.get(state.sound));
  describe();
}

async function toggle() {
  if (!state.playing) await (engine?.source ? engine.resume() : start());
  else await engine.pause();
  state.playing = engine.context.state === "running";
  describe();
}

async function open(file) {
  if (!file) return;
  engine ??= new Engine(state.beat, state.mode, state.volume);
  const ticket = ++loading;
  report(`Opening ${file.name}…`);
  try {
    const buffer = await engine.context.decodeAudioData(await file.arrayBuffer());
    if (ticket !== loading) return;
    if (buffer.duration > LONGEST_FILE) {
      report("Files longer than 20 minutes do not fit here. The command line has no limit.");
      return;
    }
    buffers.set("file", buffer);
    state.sound = "file";
    document.querySelectorAll("[name=sound]").forEach((input) => (input.checked = false));
    $("file-name").textContent = file.name;
    await start();
  } catch {
    report(`${file.name} could not be read as audio.`);
  }
}

async function save() {
  const button = $("save");
  button.disabled = true;
  try {
    engine ??= new Engine(state.beat, state.mode, state.volume);
    if (!buffers.has(state.sound)) buffers.set(state.sound, makeSound(engine.context, state.sound));
    report("Rendering…");
    const buffer = buffers.get(state.sound);
    const blob = encodeWav(await renderOffline(buffer, state.beat, state.mode), buffer.sampleRate);
    const link = Object.assign(document.createElement("a"), {
      href: URL.createObjectURL(blob),
      download: `binaural-${format(state.beat)}Hz.wav`,
    });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    report("Saved.");
  } catch {
    report("The recording could not be saved.");
  } finally {
    button.disabled = false;
  }
}

/** Before anything plays, the landscape shows an even mix of all pitches. */
function rest(elapsed) {
  for (let row = 0; row < ROWS; row++) {
    const target = 0.55 + 0.35 * Math.sin(row * 0.55) * Math.sin(row * 0.21 + 1);
    comparison.level[row] += 0.05 * (target - comparison.level[row]);
    comparison.turnRe[row] = 1;
    comparison.turnIm[row] = 0;
  }
  comparison.loudest = 1;
  phase += 2 * Math.PI * elapsed * (calm.matches ? 0 : 0.25);
}

/** Take in what was heard up to `now`, a time on the audio clock. */
function listen(samples, sampleRate, now, elapsed) {
  comparison.update(samples, sampleRate, 1 - Math.exp(-elapsed / 0.12));
  history.update(samples, sampleRate, now);
  heard = { time: now, cycles: heard.cycles + state.beat * (now - heard.time) };
  if (state.mode === "ears") phase += 2 * Math.PI * elapsed * speed();
  else phase = Math.atan2(Math.sin(phase), Math.cos(phase)) * Math.exp(-elapsed / 0.15);
}

function traces() {
  // Like an oscilloscope, the traces wait for the right moment of the beat, so that they
  // move at the same comfortable speed as the landscape.
  let end = heard.time - 0.08;
  let span = 3;
  if (state.beat > 0 && state.mode !== "original") {
    const shown = phase / (2 * Math.PI);
    const cycles = heard.cycles - 0.08 * state.beat;
    if (state.mode === "ears" && state.beat > speed()) end -= (((cycles - shown) % 1) + 1) % 1 / state.beat;
    span = Math.min(3, Math.max(0.25, 5 / state.beat));
  }
  const [left, right, match] = ["left", "right", "match"].map((name) => history.slice(name, end, span, 160));
  const top = 1.15 * Math.max(1e-4, ...left.filter((x) => x === x), ...right.filter((x) => x === x));
  drawTrace($("trace-left"), left, COLOURS.left, 0, top);
  drawTrace($("trace-match"), match, COLOURS.middle, -1, 1);
  drawTrace($("trace-right"), right, COLOURS.right, 0, top);
}

let sway = 0;
let pointer = 0;
let filming = false;

function frame(now) {
  if (filming) return;
  const elapsed = Math.min(0.1, (now - previous) / 1000);
  previous = now;
  if (state.playing) listen(engine.read(), engine.context.sampleRate, engine.context.currentTime, elapsed);
  else if (!engine) rest(elapsed);
  sway += (pointer - sway) * Math.min(1, elapsed * 3);
  drawLandscape($("landscape"), comparison, phase, calm.matches ? 0 : sway);
  if (engine) traces();
  requestAnimationFrame(frame);
}

/** Draw the page for one moment of a finished recording, for `scripts/film.py`. */
function film(samples, sampleRate, now, elapsed) {
  filming = state.playing = true;
  listen(samples, sampleRate, now, elapsed);
  drawLandscape($("landscape"), comparison, phase);
  traces();
  describe();
}

$("play").addEventListener("click", toggle);
$("save").addEventListener("click", save);
$("beat").addEventListener("input", (event) => {
  state.beat = Number(event.target.value);
  engine?.setBeat(state.beat);
  describe();
});
$("volume").addEventListener("input", (event) => {
  state.volume = Number(event.target.value) ** 2;
  engine?.setVolume(state.volume);
});
document.querySelectorAll("[name=sound]").forEach((input) =>
  input.addEventListener("change", () => {
    state.sound = input.value;
    $("file-name").textContent = "Open a song";
    start();
  }),
);
document.querySelectorAll("[name=mode]").forEach((input) =>
  input.addEventListener("change", () => {
    state.mode = input.value;
    engine?.setMode(state.mode);
    describe();
  }),
);
$("file").addEventListener("change", (event) => {
  open(event.target.files[0]);
  event.target.value = "";
});
addEventListener("dragover", (event) => event.preventDefault());
addEventListener("drop", (event) => {
  event.preventDefault();
  open(event.dataTransfer.files[0]);
});
addEventListener("pointermove", (event) => {
  pointer = 1 - (2 * event.clientX) / innerWidth;
});

describe();
requestAnimationFrame(frame);

// For scripts/film.py and tests/test_studio.py.
globalThis.studio = { state, film, renderOffline, makeSound };
