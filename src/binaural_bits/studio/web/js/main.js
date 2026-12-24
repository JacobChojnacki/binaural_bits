import { Engine } from "./audio/engine.js";
import { runJob } from "./audio/jobs.js";
import { peaks, readChannels, readPeaks, titleOf } from "./audio/song.js";
import { recall, remember } from "./settings.js";
import { Picture } from "./view/picture.js";
import { drawWaveform } from "./view/traces.js";

const $ = (id) => document.getElementById(id);

const LONGEST_SAVE = 20 * 60; // seconds; the whole song has to fit into memory
const SKIP = 5;
const PEAKS = 1200;
const SOUNDS = { chords: "Chords", noise: "Noise", tone: "Tone" };

const settings = { ...recall({ beat: 4, volume: 0.6, shared: false }), mode: "beat" };
/** The open song: its title, and either a file or the samples of a built-in sound. */
let song;
let outline = new Float32Array(PEAKS);
let engine;
let opening = 0;
let saving;

// The words come first: preparing the graphics card can take a moment.
await new Promise((resolve) => {
  requestAnimationFrame(() => setTimeout(resolve));
  setTimeout(resolve, 200); // a page in the background gets no animation frames
});
const picture = new Picture(
  {
    landscape: $("landscape"),
    left: $("side-left"),
    right: $("side-right"),
    traceLeft: $("trace-left"),
    traceMatch: $("trace-match"),
    traceRight: $("trace-right"),
  },
  settings,
);

// ---- Words -------------------------------------------------------------------------------

const short = (value) => value.toFixed(1).replace(/\.0$/, "");
const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

const CAPTIONS = {
  beat: () =>
    settings.beat === 0
      ? "The shift is set to zero, so there is no beat."
      : `The middle notes are ${short(settings.beat / 2)} Hz lower on the left and ${short(settings.beat / 2)} Hz higher on the right. The beat is the difference: ${short(settings.beat)} times a second.`,
  original: () => "The song as it was, without the shift.",
  speakers: () => "Both ears get left and right added together, as from loudspeakers. The pulse is now in the sound itself.",
};

function report(message, isProblem = false) {
  $("message").textContent = message;
  $("message").classList.toggle("problem", isProblem);
}

function describe() {
  const playing = Boolean(engine?.playing);
  $("play").dataset.playing = playing;
  $("play").setAttribute("aria-label", playing ? "Pause" : "Play");
  $("beat").value = settings.beat;
  $("beat").style.setProperty("--done", settings.beat / 30);
  $("beat").setAttribute("aria-valuetext", `${short(settings.beat)} hertz`);
  $("beat-value").textContent = short(settings.beat);
  $("caption").textContent = CAPTIONS[settings.mode]();
  const slower = settings.mode === "beat" ? settings.beat / picture.speed : 1;
  $("speed").textContent = slower > 1.05 ? `Shown ${short(slower)} times slower` : "";
  $("shared").checked = settings.shared;
  $("volume").value = Math.sqrt(settings.volume);
  if ("mediaSession" in navigator && song) navigator.mediaSession.playbackState = playing ? "playing" : "paused";
}

/** Everything that moves with the song. Touches the page only when something visible changes. */
let shown = "";
function showPosition() {
  if (!engine?.track) return;
  const { position, duration } = engine.track;
  const part = duration ? position / duration : 0;
  const seen = `${Math.round(part * 600)} ${clock(position)} ${clock(duration)} ${$("wave").clientWidth}`;
  if (seen === shown) return;
  shown = seen;
  drawWaveform($("wave"), outline, part);
  $("time").textContent = `${clock(position)} / ${clock(duration)}`;
  $("seek").max = duration || 1;
  $("seek").value = position;
  $("seek").setAttribute("aria-valuetext", `${clock(position)} of ${clock(duration)}`);
}

function redrawOutline(values) {
  outline = values;
  shown = "";
  showPosition();
}

// ---- Opening and playing -----------------------------------------------------------------

function getEngine() {
  if (engine) return engine;
  // On an iPhone this keeps the sound on when the ring switch is off.
  if ("audioSession" in navigator) navigator.audioSession.type = "playback";
  engine = new Engine(settings, () => {
    describe();
    showPosition();
    picture.wake();
  });
  setInterval(() => {
    showPosition();
    advise();
  }, 200);
  return engine;
}

/** Show the player for a new song and start it. */
async function start(next, source) {
  const ticket = ++opening;
  saving?.abort();
  document.body.classList.add("busy");
  report(`Opening ${next.title}…`);
  getEngine().context.resume(); // has to happen right after the click
  try {
    const samples = await source();
    if (ticket !== opening) return;
    await engine.load(samples);
    if (ticket !== opening) return;
  } catch {
    if (ticket === opening) report(`${next.title} could not be read as audio. MP3, M4A, WAV, FLAC and OGG usually work.`, true);
    return;
  } finally {
    if (ticket === opening) document.body.classList.remove("busy");
  }
  song = next;
  picture.forget();
  picture.listenTo(engine);
  $("title").textContent = song.title;
  document.title = `${song.title} · Binaural Bits`;
  document.querySelectorAll("[data-sound]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.sound === song.sound));
  });
  showPlayer();
  report("");
  redrawOutline(new Float32Array(PEAKS));
  if ("mediaSession" in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: song.title, artist: "Binaural Bits" });
  }
  describe();
  play();
}

function openFile(file) {
  if (!file) return;
  const next = { title: titleOf(file.name), file };
  start(next, async () => file).then(() => {
    if (song !== next) return;
    // The song already plays. Its outline follows as soon as the whole file has been read.
    document.body.classList.add("reading");
    readPeaks(file, PEAKS)
      .then((values) => song === next && redrawOutline(values))
      .catch(() => {}) // the song still plays, only without an outline
      .finally(() => song === next && document.body.classList.remove("reading"));
  });
}

const sounds = new Map();

/** Built-in sounds are calculated, not downloaded. Each one only once. */
function prepare(name) {
  if (!sounds.has(name)) {
    const { sampleRate } = getEngine().context;
    const made = runJob("synthesise", { name, sampleRate }).then((result) => {
      const samples = new Float32Array(result);
      const buffer = engine.context.createBuffer(1, samples.length, sampleRate);
      buffer.copyToChannel(samples, 0);
      return buffer;
    });
    made.catch(() => sounds.delete(name));
    sounds.set(name, made);
  }
  return sounds.get(name);
}

async function openSound(name) {
  const next = { title: SOUNDS[name], sound: name };
  document.body.classList.remove("reading");
  await start(next, () => prepare(name));
  if (song === next) redrawOutline(peaks([(await prepare(name)).getChannelData(0)], PEAKS));
}

async function play() {
  try {
    await engine.play();
  } catch (error) {
    // The browser wants a click first. The play button is right there.
    if (error.name !== "NotAllowedError" && error.name !== "AbortError") report("The song could not be played.", true);
  }
}

const toggle = () => (engine.playing ? engine.pause() : play());

function seek(seconds) {
  const { duration } = engine.track;
  engine.track.position = Math.min(Math.max(0, seconds), Math.max(0, duration - 0.05));
  showPosition();
}

function showPlayer() {
  if (!$("welcome").hidden) {
    const byKeyboard = $("welcome").querySelector(":focus-visible");
    $("welcome").hidden = true;
    $("player").hidden = false;
    document.body.dataset.view = "player";
    if (byKeyboard) $("play").focus({ preventScroll: true });
  }
  arrange();
}

/** Leave room for the words of the first screen. */
const wide = matchMedia("(min-width: 900px)");
function arrange() {
  if (document.body.dataset.view === "player") picture.place(0, 0.04);
  else picture.place(wide.matches ? 0.4 : 0, wide.matches ? -0.1 : 0);
}

// ---- Settings ----------------------------------------------------------------------------

function change(update) {
  Object.assign(settings, update);
  if ("beat" in update) engine?.setBeat(settings.beat);
  if ("shared" in update) engine?.setShared(settings.shared);
  if ("volume" in update) engine?.setVolume(settings.volume);
  if ("mode" in update) {
    engine?.setMode(settings.mode);
    document.querySelector(`[name=mode][value=${settings.mode}]`).checked = true;
  }
  const { beat, volume, shared } = settings;
  remember({ beat, volume, shared });
  describe();
  picture.wake();
}

/** Some recordings differ so much between the ears that the beat gets lost. */
let unlike = 0;
function advise() {
  const judged = engine.playing && settings.mode === "beat" && !settings.shared && settings.beat > 0 && settings.beat <= 10;
  if (judged) unlike = picture.comparison.likeness < 0.6 ? unlike + 1 : 0;
  $("advice").hidden = !(unlike > 12) || settings.shared;
}

// ---- Saving ------------------------------------------------------------------------------

async function save() {
  const { file, sound, title } = song;
  if (engine.track.duration > LONGEST_SAVE) {
    report("Songs longer than 20 minutes do not fit into a browser. The command line has no limit.", true);
    return;
  }
  const job = new AbortController();
  saving = job;
  const cancelled = new Promise((_, reject) => {
    job.signal.addEventListener("abort", () => reject(job.signal.reason));
  });
  const button = $("save");
  const progress = (done) => {
    button.style.setProperty("--done", done);
    $("save-label").textContent = done ? `Saving ${Math.round(done * 100)}%` : "Reading the song…";
  };
  button.disabled = true;
  $("cancel").hidden = false;
  report("");
  progress(0);
  try {
    const { sampleRate } = engine.context;
    const channels = async () => {
      const samples = (await prepare(sound)).getChannelData(0);
      return [samples.slice().buffer, samples.slice().buffer];
    };
    const { beat, shared } = settings;
    const work = async () => {
      const ears = await (file ? readChannels(file, sampleRate) : channels());
      // A built-in sound is saved without fades, so that it can still be repeated.
      const input = { ears, sampleRate, settings: { beat, shared, ...(sound && { fade: 0 }) } };
      return runJob("save", input, { progress, signal: job.signal });
    };
    const wav = await Promise.race([cancelled, work()]);
    const name = `${title} - ${short(beat)} Hz beat.wav`;
    await studio.deliver(new Blob([wav], { type: "audio/wav" }), name);
    report(`Saved as ${name}`);
  } catch (error) {
    report(job.signal.aborted ? "" : "The song could not be saved. It may be too long for this device.", !job.signal.aborted);
  } finally {
    if (saving === job) saving = undefined;
    button.disabled = false;
    button.style.removeProperty("--done");
    $("save-label").textContent = "Save as WAV";
    $("cancel").hidden = true;
  }
}

function deliver(blob, name) {
  const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

// ---- Wiring ------------------------------------------------------------------------------

document.querySelectorAll("[data-open]").forEach((button) => button.addEventListener("click", () => $("file").click()));
document.querySelectorAll("[data-sound]").forEach((button) => {
  button.addEventListener("click", () => openSound(button.dataset.sound));
});
$("file").addEventListener("change", (event) => {
  openFile(event.target.files[0]);
  event.target.value = "";
});
$("play").addEventListener("click", toggle);
$("seek").addEventListener("input", (event) => seek(Number(event.target.value)));
$("save").addEventListener("click", save);
$("cancel").addEventListener("click", () => saving?.abort());
$("beat").addEventListener("input", (event) => change({ beat: Number(event.target.value) }));
document.querySelectorAll("[data-beat]").forEach((button) => {
  button.addEventListener("click", () => change({ beat: Number(button.dataset.beat) }));
});
$("volume").addEventListener("input", (event) => change({ volume: Number(event.target.value) ** 2 }));
$("shared").addEventListener("change", (event) => change({ shared: event.target.checked }));
$("advice").addEventListener("click", () => change({ shared: true }));
document.querySelectorAll("[name=mode]").forEach((input) => {
  input.addEventListener("change", () => change({ mode: input.value }));
});

// Files can be dropped anywhere.
const carriesFile = (event) => event.dataTransfer?.types.includes("Files");
let inside = 0;
const showDrop = (depth) => {
  inside = depth;
  document.body.classList.toggle("dropping", inside > 0);
};
addEventListener("dragenter", (event) => carriesFile(event) && showDrop(inside + 1));
addEventListener("dragleave", (event) => carriesFile(event) && showDrop(Math.max(0, inside - 1)));
addEventListener("dragover", (event) => carriesFile(event) && event.preventDefault());
addEventListener("drop", (event) => {
  if (!carriesFile(event)) return;
  event.preventDefault();
  showDrop(0);
  openFile(event.dataTransfer.files[0]);
});

const KEYS = {
  " ": toggle,
  ArrowLeft: () => seek(engine.track.position - SKIP),
  ArrowRight: () => seek(engine.track.position + SKIP),
  ArrowUp: () => change({ beat: Math.min(30, settings.beat + 0.5) }),
  ArrowDown: () => change({ beat: Math.max(0, settings.beat - 0.5) }),
  o: () => change({ mode: settings.mode === "original" ? "beat" : "original" }),
};
addEventListener("keydown", (event) => {
  const action = KEYS[event.key.length === 1 ? event.key.toLowerCase() : event.key];
  if (!song || !action || event.ctrlKey || event.metaKey || event.altKey) return;
  // A focused control keeps its own keys.
  if (event.target.closest?.("input, a") || (event.key === " " && event.target.closest?.("button"))) return;
  event.preventDefault();
  action();
});

if ("mediaSession" in navigator) {
  const actions = {
    play,
    pause: () => engine.pause(),
    seekbackward: () => seek(engine.track.position - SKIP),
    seekforward: () => seek(engine.track.position + SKIP),
    seekto: ({ seekTime }) => seek(seekTime),
  };
  for (const [name, action] of Object.entries(actions)) navigator.mediaSession.setActionHandler(name, action);
}

wide.addEventListener("change", arrange);
arrange();
describe();
// The first built-in sound is made ready in the background, so that it starts at once.
setTimeout(() => prepare("chords"), 400);

// For scripts/film.py and tests/test_studio.py.
globalThis.studio = { settings, picture, showPlayer, describe, deliver };
