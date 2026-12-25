import { Engine } from "./audio/engine.js";
import { runJob } from "./audio/jobs.js";
import { overviewOf, readChannels, readOverview, titleOf } from "./audio/song.js";
import { UNKNOWN } from "./audio/survey.js";
import { recall, remember, SETTINGS } from "./settings.js";
import { acceptDrops } from "./ui/drop.js";
import { HeadphoneCheck } from "./ui/headphones.js";
import { useShortcuts } from "./ui/keyboard.js";
import { showOnMediaKeys, showState, useMediaKeys } from "./ui/media.js";
import { $, announce, listen, report } from "./ui/page.js";
import { download, Saving } from "./ui/saving.js";
import { caption, clock, exactly, short } from "./ui/words.js";
import { Picture } from "./view/picture.js";
import { drawWaveform } from "./view/traces.js";

const SKIP = 5; // seconds
const PEAKS = 1200;
const SOUNDS = { chords: "Example", noise: "Noise", tone: "Tone" };

/** @type {import("./settings.js").Settings & {mode: "beat" | "original" | "speakers"}} */
const settings = { ...recall(), mode: "beat" };
/**
 * The open song: its title, and either a file or the name of a built-in sound. The overview is
 * made when it is first asked for, and kept.
 * @type {{title: string, file?: File, sound?: string, overview: () => Promise<import("./audio/song.js").Overview>} | undefined}
 */
let song;
let outline = new Float32Array(PEAKS);
/** @type {Engine | undefined} */
let engine;
let opening = 0;
const saving = new Saving((blob, name) => studio.deliver(blob, name));

/** @type {Picture} */
let picture;

/** The words and the buttons come first: preparing the graphics card can take a moment. */
async function preparePicture() {
  await new Promise((resolve) => {
    requestAnimationFrame(() => setTimeout(resolve));
    setTimeout(resolve, 200); // a page in the background gets no animation frames
  });
  picture = new Picture(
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
  arrange();
  describe();
}

// ---- Showing -----------------------------------------------------------------------------

function describe() {
  const { beat, method, mode, shared, toneBalance, volume } = settings;
  const playing = Boolean(engine?.playing);
  const addsTone = method === "tone";
  const traced = addsTone && mode !== "original" ? "Tone" : "Loudness";
  $("play").dataset.playing = playing;
  $("play").setAttribute("aria-label", playing ? "Pause" : "Play");
  $("beat").value = beat;
  const { from, to } = SETTINGS.beat;
  $("beat").style.setProperty("--done", (beat - from) / (to - from));
  $("beat").setAttribute("aria-valuetext", `${short(beat)} pulses a second`);
  $("tone-level").value = toneBalance;
  $("tone-level").setAttribute("aria-valuetext", `${toneBalance} decibels from the level of the song`);
  $("shared").checked = shared;
  $("volume").value = Math.sqrt(volume);
  $(mode === "original" ? "mode-original" : "mode-beat").checked = true;
  $(`method-${method}`).checked = true;
  $("speakers").checked = mode === "speakers";
  $("for-shift").hidden = addsTone;
  $("for-tone").hidden = !addsTone;
  $("name-left").textContent = `${traced}, left`;
  $("name-right").textContent = `${traced}, right`;
  $("caption").textContent = caption(settings);
  $("exactly").textContent = exactly(settings);
  $("speed").textContent = mode === "beat" && beat > picture.speed ? "Picture slowed down" : "";
  showState(playing);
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

// ---- Opening and playing -----------------------------------------------------------------

function getEngine() {
  if (engine) return engine;
  // On an iPhone this keeps the sound on when the ring switch is off.
  if ("audioSession" in navigator) /** @type {any} */ (navigator).audioSession.type = "playback";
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
  saving.cancel();
  document.body.classList.add("busy");
  report(`Opening ${next.title}…`);
  getEngine().context.resume(); // has to happen right after the click
  try {
    const [samples] = await Promise.all([source(), pictured]);
    if (ticket !== opening) return;
    await engine.load(samples);
    if (ticket !== opening) return;
  } catch {
    if (ticket === opening)
      report(`${next.title} could not be read as audio. MP3, M4A, WAV, FLAC and OGG usually work.`, true);
    return;
  } finally {
    if (ticket === opening) document.body.classList.remove("busy");
  }
  song = next;
  picture.forget();
  picture.listenTo(engine);
  $("title").textContent = song.title;
  document.title = `${song.title} · Binaural Bits`;
  listenButtons.forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.sound === song.sound)));
  showPlayer();
  report("");
  redrawOutline(new Float32Array(PEAKS));
  showOnMediaKeys(song.title);
  describe();
  play();
}

/** Calculate something at most once. */
function once(calculate) {
  let result;
  return () => (result ??= calculate());
}

/** Draw the outline and fit the change, as soon as the whole song is known. */
async function look(next) {
  const { outline, survey } = await next.overview();
  if (song !== next) return;
  redrawOutline(outline);
  engine.fit(survey);
}

/** @param {File | undefined} file */
async function openFile(file) {
  if (!file) return;
  const next = { title: titleOf(file.name), file, overview: once(() => readOverview(file, PEAKS)) };
  await start(next, async () => file);
  if (song !== next) return;
  // The song already plays. Its outline follows as soon as the whole file has been read.
  document.body.classList.add("reading");
  try {
    await look(next);
  } catch {
    // The song still plays, only without an outline and with the usual loudness of the tone.
  } finally {
    if (song === next) document.body.classList.remove("reading");
  }
}

/** @type {Map<string, Promise<AudioBuffer>>} */
const sounds = new Map();

/** Built-in sounds are calculated, not downloaded. Each one only once. */
function prepare(name) {
  if (!sounds.has(name)) {
    const { context } = getEngine();
    const { sampleRate } = context;
    const made = runJob("synthesise", { name, sampleRate }).then((result) => {
      const samples = new Float32Array(result);
      const buffer = context.createBuffer(1, samples.length, sampleRate);
      buffer.copyToChannel(samples, 0);
      return buffer;
    });
    made.catch(() => sounds.delete(name));
    sounds.set(name, made);
  }
  return sounds.get(name);
}

async function openSound(name) {
  const overview = once(async () => overviewOf(await prepare(name), PEAKS));
  const next = { title: SOUNDS[name], sound: name, overview };
  document.body.classList.remove("reading");
  await start(next, () => prepare(name));
  if (song === next) look(next);
}

async function play() {
  try {
    await engine.play();
  } catch (error) {
    // The browser wants a click first. The play button is right there.
    const expected = error instanceof DOMException && ["NotAllowedError", "AbortError"].includes(error.name);
    if (!expected) report("The song could not be played.", true);
  }
}

const toggle = () => (engine.playing ? engine.pause() : play());

function seek(seconds) {
  const { duration } = engine.track;
  engine.track.position = Math.min(Math.max(0, seconds), Math.max(0, duration - 0.05));
  showPosition();
}

const skip = (seconds) => seek(engine.track.position + seconds);

async function save() {
  const { file, sound, title, overview } = song;
  const read = async () => {
    const { context } = engine;
    const survey = await overview().then(
      (known) => known.survey,
      () => UNKNOWN,
    );
    if (file) return { survey, ...(await readChannels(file, context.sampleRate)) };
    const samples = (await prepare(sound)).getChannelData(0);
    return { ears: [samples.slice().buffer, samples.slice().buffer], sampleRate: context.sampleRate, survey };
  };
  await saving.start({ title, duration: engine.track.duration, repeats: !file, read }, settings);
}

// ---- Settings ----------------------------------------------------------------------------

function change(update) {
  Object.assign(settings, update);
  if (engine) {
    if ("beat" in update) engine.setBeat(settings.beat);
    if ("method" in update) engine.setMethod(settings.method);
    if ("mode" in update) engine.setMode(settings.mode);
    if ("shared" in update) engine.setShared(settings.shared);
    if ("toneBalance" in update) engine.setToneBalance(settings.toneBalance);
    if ("volume" in update) engine.setVolume(settings.volume);
  }
  remember(settings);
  describe();
  if (!("volume" in update)) announce("method" in update ? exactly(settings) : caption(settings));
  picture.wake();
}

const bend = (by) => {
  const { from, to } = SETTINGS.beat;
  change({ beat: Math.min(to, Math.max(from, settings.beat + by)) });
};

/** Some recordings differ so much between the ears that the beat gets lost. */
let unlike = 0;
function advise() {
  const { beat, method, mode, shared } = settings;
  const helps = method === "shift" && !shared;
  if (engine.playing && mode === "beat" && helps && beat <= 10) {
    unlike = picture.comparison.likeness < 0.6 ? unlike + 1 : 0;
  }
  $("advice").hidden = !(unlike > 12 && helps);
}

const pictured = preparePicture();

// ---- Wiring ------------------------------------------------------------------------------

/** @type {NodeListOf<HTMLElement>} */
const listenButtons = document.querySelectorAll(".sounds [data-sound]");

listen("[data-open]", "click", () => $("file").click());
listen("[data-sound]", "click", ({ dataset }) => openSound(dataset.sound));
listen("#file", "change", (input) => {
  openFile(input.files[0]);
  input.value = "";
});
listen("#play", "click", toggle);
listen("#seek", "input", ({ value }) => seek(Number(value)));
listen("#save", "click", save);
listen("#cancel", "click", () => saving.cancel());
listen("#beat", "input", ({ value }) => change({ beat: Number(value) }));
listen("#volume", "input", ({ value }) => change({ volume: Number(value) ** 2 }));
listen("#tone-level", "input", ({ value }) => change({ toneBalance: Number(value) }));
listen("#shared", "change", ({ checked }) => change({ shared: checked }));
listen("#advice", "click", () => change({ shared: true }));
listen("#speakers", "change", ({ checked }) => change({ mode: checked ? "speakers" : "beat" }));
listen("#more", "toggle", () => picture?.wake());
listen("[name=mode]", "change", ({ value }) => change({ mode: value }));
listen("[name=method]", "change", ({ value }) => change({ method: value }));

acceptDrops(openFile);
useShortcuts(
  {
    " ": toggle,
    ArrowLeft: () => skip(-SKIP),
    ArrowRight: () => skip(SKIP),
    ArrowUp: () => bend(0.5),
    ArrowDown: () => bend(-0.5),
    o: () => change({ mode: settings.mode === "original" ? "beat" : "original" }),
  },
  () => Boolean(song) && !$("check").open,
);
useMediaKeys({
  play,
  pause: () => engine.pause(),
  seekbackward: () => skip(-SKIP),
  seekforward: () => skip(SKIP),
  seekto: ({ seekTime }) => seek(seekTime ?? 0),
});
new HeadphoneCheck(
  () => ({ context: getEngine().context, volume: settings.volume }),
  () => engine?.playing && engine.pause(),
);

await pictured;
wide.addEventListener("change", arrange);
// The first built-in sound is made ready in the background, so that it starts at once.
setTimeout(() => prepare("chords"), 400);

// For scripts/film.py and tests/test_studio.py.
const studio = { settings, picture, showPlayer, describe, deliver: download };
Object.assign(globalThis, { studio });
