"""The studio in a real browser.

The studio and the Python package are two implementations of one method, so the browser renders
the sound here and Python measures it. Skipped without a browser:
``uv sync --group film`` and ``playwright install chromium``. ``BROWSER=firefox`` or
``BROWSER=webkit`` runs the same tests in another browser.
"""

import base64
import os
import re
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

import numpy as np
import pytest
import soundfile

from binaural_bits import ArraySource, BeatPath, Carrier, QuietTone, RenderConfig, measure
from binaural_bits import render as render_python
from binaural_bits.survey import Survey

playwright = pytest.importorskip("playwright.sync_api")
expect = playwright.expect
WEB = Path(__file__).parents[1] / "src/binaural_bits/studio/web"
RATE = 44_100
SONG_RATE = 32_000
BROWSER = os.environ.get("BROWSER", "chromium")
ARGUMENTS = {
    "chromium": {
        "executable_path": os.environ.get("CHROMIUM"),
        "args": ["--autoplay-policy=no-user-gesture-required", "--enable-unsafe-swiftshader"],
    },
    "firefox": {"firefox_user_prefs": {"media.autoplay.default": 0, "media.autoplay.blocking_policy": 0}},
    "webkit": {},
}

TOOLS = """
const { synthesise } = await import("/js/audio/sounds.js");
const { renderInPlace } = await import("/js/audio/render.js");
const { buildTreatment } = await import("/js/audio/engine.js");
const stereo = (name) => {
  const samples = synthesise(name, 44100).subarray(0, 8 * 44100);
  // The right ear gets some sound of its own, as in a real recording.
  return [samples.slice(), samples.map((x, i) => 0.8 * x + 0.3 * samples[(i + 9000) % samples.length])];
};
const pack = (samples) => {
  const bytes = new Uint8Array(samples.slice().buffer);
  let text = "";
  for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(text);
};
"""

SAVED = f"""async ([sound, settings]) => {{ {TOOLS}
  const ears = stereo(sound);
  for (const _ of renderInPlace(ears, 44100, settings));
  return ears.map(pack);
}}"""

SURVEY = f"""async ([sound, sampleRate]) => {{ {TOOLS}
  const {{ runJob }} = await import("/js/audio/jobs.js");
  return runJob("survey", {{ ears: stereo(sound).map((x) => x.buffer), sampleRate }});
}}"""

LIVE = f"""async ([sound, settings]) => {{ {TOOLS}
  const ears = stereo(sound);
  const context = new OfflineAudioContext(2, ears[0].length, 44100);
  const buffer = context.createBuffer(2, ears[0].length, 44100);
  ears.forEach((samples, ear) => buffer.copyToChannel(samples, ear));
  const treatment = buildTreatment(context, settings);
  treatment.setSounding(true);
  const source = new AudioBufferSourceNode(context, {{ buffer }});
  source.connect(treatment.input);
  treatment.treated.connect(context.destination);
  source.start();
  const result = await context.startRendering();
  return [0, 1].map((ear) => pack(result.getChannelData(ear).subarray(treatment.delay)));
}}"""


class Quiet(SimpleHTTPRequestHandler):
    extensions_map = SimpleHTTPRequestHandler.extensions_map | {".js": "text/javascript"}

    def log_message(self, *args):
        pass


@pytest.fixture(scope="module")
def address():
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory=str(WEB)))
    Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{server.server_address[1]}"
    server.shutdown()


@pytest.fixture(scope="module")
def browser():
    with playwright.sync_playwright() as p:
        try:
            browser = p[BROWSER].launch(**ARGUMENTS[BROWSER])
        except playwright.Error as error:
            pytest.skip(f"no browser: {str(error).splitlines()[0]}")
        yield browser
        browser.close()


@pytest.fixture
def page(browser, address):
    # A small window keeps the drawing cheap on a computer without a graphics card.
    page = browser.new_page(viewport={"width": 900, "height": 700}, base_url=address)
    problems = []
    page.on("pageerror", lambda error: problems.append(str(error)))
    page.on("console", lambda line: "Content Security Policy" in line.text and problems.append(line.text))
    yield page
    page.close()
    assert not problems


@pytest.fixture(scope="module")
def song(tmp_path_factory):
    path = tmp_path_factory.mktemp("songs") / "my_song.wav"
    # Not the rate of the sound card, so that saving has to find it out.
    noise = np.random.default_rng(5).normal(0, 0.1, (12 * SONG_RATE, 1)).repeat(2, axis=1)
    soundfile.write(path, noise, SONG_RATE)
    return path


def unpack(channels):
    return np.stack([np.frombuffer(base64.b64decode(c), dtype=np.float32) for c in channels])


def saved(page, sound, **settings):
    page.goto("/")
    return unpack(page.evaluate(SAVED, [sound, settings]))


def open_song(page, song):
    page.goto("/")
    page.set_input_files("#file", song)
    expect(page.locator("#title")).to_have_text(song.stem.replace("_", " "))


def open_noise(page):
    page.get_by_role("button", name="Hear an example").click()
    page.click("#more summary")
    page.get_by_role("button", name="Noise", exact=True).click()
    expect(page.locator("#title")).to_have_text("Noise")


def hear(page, seconds):
    """Let the sound play on. Some browsers need a moment to open the sound card first."""

    def clock():
        return page.evaluate("studio.picture.engine?.context.currentTime ?? 0")

    start = clock()
    for _ in range(80):
        if clock() > start + seconds:
            return
        page.wait_for_timeout(250)
    pytest.fail("the sound did not start")


def name_of(download):
    return download.value.suggested_filename.replace("_", " ")  # WebKit on Linux avoids spaces


# ---- Sound ----


@pytest.mark.parametrize(("sound", "beat"), [("chords", 4), ("chords", 14.5), ("noise", 10)])
def test_the_requested_beat_is_there(page, sound, beat):
    reading = measure(saved(page, sound, beat=beat, shared=True), RATE)
    assert reading.beat_hz == pytest.approx(beat, abs=0.02)
    assert reading.strength > 0.8


@pytest.mark.parametrize("mode", ["original", "speakers"])
def test_other_modes_leave_no_beat_between_the_ears(page, mode):
    assert not measure(saved(page, "noise", beat=10, mode=mode), RATE).found


@pytest.mark.parametrize("carrier", list(Carrier))
def test_browser_and_python_agree_sample_by_sample(page, carrier):
    original = saved(page, "noise", beat=0, mode="original", fade=0)
    theirs = saved(page, "noise", beat=5, shared=carrier is Carrier.SHARED, sharedGain=1.2)
    config = RenderConfig(BeatPath.constant(5), carrier=carrier, shared_gain=1.2)
    ours = render_python(ArraySource(original, RATE), config)
    assert theirs == pytest.approx(ours.audio, abs=1e-6)


def test_browser_and_python_add_the_same_quiet_tone(page):
    original = saved(page, "noise", beat=0, mode="original", fade=0)
    theirs = saved(page, "noise", beat=5, method="tone", toneLevel=-24)
    ours = render_python(
        ArraySource(original, RATE), RenderConfig(BeatPath.constant(5), tone=QuietTone(250, -24))
    )
    assert theirs == pytest.approx(ours.audio, abs=1e-6)


@pytest.mark.parametrize("sound", ["noise", "chords"])
def test_browser_and_python_hear_the_same_in_a_song(page, sound):
    original = saved(page, sound, beat=0, mode="original", fade=0)
    theirs = page.evaluate(SURVEY, [sound, RATE])
    ours = Survey.of(ArraySource(original, RATE), 250, 150, 1500)
    assert theirs["level"] == pytest.approx(ours.level, abs=1e-3)
    assert theirs["sharedGain"] == pytest.approx(ours.shared_gain, abs=1e-4)


@pytest.mark.parametrize(
    "settings", [{"shared": False}, {"shared": True, "sharedGain": 1.3}, {"method": "tone"}]
)
def test_what_is_heard_is_what_is_saved(page, settings):
    settings = {"beat": 5, **settings}
    file = saved(page, "noise", **settings, fade=0)
    live = unpack(page.evaluate(LIVE, ["noise", settings]))
    middle = slice(RATE, 7 * RATE)
    if BROWSER == "webkit":
        # Its oscillators run about a thousandth too fast or too slow, the same in both ears.
        live, file = (measure(audio[:, middle], RATE) for audio in (live, file))
        assert live.beat_hz == pytest.approx(file.beat_hz, abs=0.02)
        assert live.strength == pytest.approx(file.strength, abs=0.02)
    else:
        # The oscillators of a browser are not exact, and the gain enlarges their error too.
        allowed = 3e-3 * settings.get("sharedGain", 1)
        assert live[:, middle] == pytest.approx(file[:, middle], abs=allowed)


# ---- Page ----


def test_a_song_can_be_opened_played_and_saved(page, song):
    open_song(page, song)
    expect(page.locator("#play")).to_have_attribute("aria-label", "Pause")
    page.locator("#beat").fill("10")
    with page.expect_download() as download:
        page.click("#save")
    assert name_of(download) == "my song - 10 Hz beat.wav"
    audio, rate = soundfile.read(download.value.path(), dtype="float32")
    assert rate == SONG_RATE
    assert len(audio) / rate == pytest.approx(12, abs=0.01)
    assert measure(audio.T, rate).beat_hz == pytest.approx(10, abs=0.02)


@pytest.mark.parametrize("sound", ["file", "built-in"])
def test_the_sound_reaches_both_ears(page, song, sound):
    page.goto("/")
    if sound == "file":
        page.set_input_files("#file", song)
    else:
        open_noise(page)
    expect(page.locator("#play")).to_have_attribute("aria-label", "Pause")
    hear(page, 1.5)
    likeness, levels = page.evaluate("""() => {
      const loudness = (ear) => Math.sqrt(ear.reduce((sum, x) => sum + x * x, 0) / ear.length);
      const { comparison, engine } = studio.picture;
      return [comparison.likeness, engine.read().heard.map(loudness)];
    }""")
    assert min(levels) > 0.05
    # On Linux, WebKit sometimes starts the two channels of a file 128 or 256 samples apart.
    if not (sound == "file" and BROWSER == "webkit" and sys.platform == "linux"):
        assert likeness > 0.95


def test_the_keyboard_controls_the_player(page, song):
    open_song(page, song)
    page.keyboard.press("Space")
    expect(page.locator("#play")).to_have_attribute("aria-label", "Play")
    page.keyboard.press("ArrowRight")
    expect(page.locator("#time")).to_have_text(re.compile(r"^0:0[5-7] "))
    page.keyboard.press("ArrowUp")
    expect(page.locator("#beat")).to_have_value("4.5")
    page.keyboard.press("o")
    expect(page.get_by_role("radio", name="Original")).to_be_checked()


def test_shortcuts_work_while_a_control_has_the_focus(page, song):
    open_song(page, song)
    playing = page.locator("#play")
    for control in ["#beat", "#mode-original", "#more summary"]:
        page.locator(control).click(force=True)
        page.keyboard.press("Space")
        expect(playing).to_have_attribute("aria-label", "Play")
        page.keyboard.press("Space")
        expect(playing).to_have_attribute("aria-label", "Pause")
    page.check("#mode-beat")
    page.keyboard.press("o")
    expect(page.locator("#mode-original")).to_be_checked()
    page.locator("#beat").fill("10")
    page.locator("#beat").focus()
    page.keyboard.press("ArrowRight")  # belongs to the slider
    expect(page.locator("#beat")).to_have_value("10.5")


def test_saving_adds_the_chosen_beat_whatever_is_being_heard(page, song):
    open_song(page, song)
    page.click("#more summary")
    page.check("#method-tone")
    page.locator("#tone-level").fill("10")
    page.check("#mode-original")
    expect(page.locator("#save")).to_have_text("Save with beat")
    with page.expect_download() as download:
        page.click("#save")
    assert name_of(download) == "my song - 4 Hz beat as a quiet tone.wav"
    audio, _ = soundfile.read(download.value.path(), dtype="float32")
    original, _ = soundfile.read(song, dtype="float32")
    middle = slice(SONG_RATE, -SONG_RATE)
    added = audio[middle] - original[middle] * np.vdot(audio, original) / np.vdot(original, original)
    assert measure(added.T, SONG_RATE).beat_hz == pytest.approx(4, abs=0.05)
    level = Survey.of(ArraySource(original.T, SONG_RATE), 250, 150, 1500).level
    assert 20 * np.log10(added.std()) == pytest.approx(level + 10, abs=0.5)


def test_a_quiet_tone_moves_only_its_own_lines(page):
    page.goto("/")
    open_noise(page)
    page.locator("#beat").fill("5")
    page.check("#method-tone")
    hear(page, 2)
    steady, turning = page.evaluate("""() => {
      const { comparison } = studio.picture;
      const size = (part) => Array.from(part.re, (x, i) => Math.hypot(x, part.im[i]));
      return [size(comparison.steady), size(comparison.turning)];
    }""")
    assert np.median(steady) > 0.9
    assert max(turning[:30]) < 0.1  # high pitches
    assert max(turning) > 0.3


def test_the_headphone_check(page, song):
    open_song(page, song)
    page.evaluate("Math.random = () => 0.5")  # the tone is always in the second noise
    page.click("#check-open")
    expect(page.locator("#play")).to_have_attribute("aria-label", "Play")
    page.click("[data-side='left']")
    page.click("#check-play")
    for _ in range(3):
        page.click("[data-answer] >> nth=1")
    expect(page.locator("#check-words")).to_contain_text("All three found")
    page.click("#check-play")
    for _ in range(3):
        page.click("[data-answer] >> nth=0")
    expect(page.locator("#check-words")).to_contain_text("0 of 3 found")
    page.keyboard.press("Escape")
    expect(page.locator("#check")).to_be_hidden()


@pytest.mark.parametrize(("width", "height"), [(844, 390), (667, 375)])
def test_a_phone_on_its_side_shows_the_controls_at_once(page, song, width, height):
    page.set_viewport_size({"width": width, "height": height})
    open_song(page, song)
    for control in ["#play", "#save", "#beat", "#mode-beat", "#check-open"]:
        expect(page.locator(control)).to_be_in_viewport(ratio=1)
    assert page.evaluate("document.documentElement.scrollWidth") == width


@pytest.mark.parametrize(("width", "height"), [(390, 664), (844, 390)])
def test_a_phone_shows_that_the_song_was_saved(page, song, width, height):
    page.set_viewport_size({"width": width, "height": height})
    open_song(page, song)
    page.click("#more summary")  # nothing lies over the controls, neither before
    with page.expect_download():
        page.click("#save")
    message = page.locator("#message")
    expect(message).to_contain_text("Saved as")
    expect(message).to_be_in_viewport(ratio=0.95)  # its edge can fall between two pixels
    page.click("#shared")  # nor after


def test_the_page_describes_itself_to_screen_readers(page, song):
    page.goto("/")
    expect(page.get_by_role("heading", level=1)).to_have_text("Add a binaural beat to any song")
    page.set_input_files("#file", song)
    expect(page.get_by_role("heading", level=1)).to_have_text("my song")
    announcer = page.locator("#announcer")
    page.locator("#beat").focus()
    for _ in range(4):
        page.keyboard.press("ArrowRight")
    expect(announcer).to_be_empty()  # not at every step
    expect(announcer).to_contain_text("6 pulses a second")


def test_the_first_visit_shows_only_what_is_needed(page, song):
    page.goto("/")
    assert page.locator("#welcome button:visible").all_inner_texts() == ["Choose a song", "Hear an example"]
    open_song(page, song)
    for hidden in ["#method-tone", "#volume", "#trace-left"]:
        expect(page.locator(hidden)).to_be_hidden()
    page.click("#more summary")
    page.check("#speakers")
    expect(page.locator("#caption")).to_contain_text("one ear is enough")
    page.uncheck("#speakers")
    expect(page.locator("#caption")).to_contain_text("only when both ears listen")


def test_impossible_settings_are_not_taken_from_storage(page, song):
    page.goto("/")
    page.evaluate('localStorage.setItem(\'binaural-bits\', \'{"beat": 999, "volume": 50, "shared": true}\')')
    open_song(page, song)
    expect(page.locator("#beat")).to_have_value("4")
    assert page.evaluate("[studio.settings.volume, studio.settings.shared]") == [0.6, True]


def test_settings_are_remembered(page, song):
    open_song(page, song)
    page.locator("#beat").fill("15")
    page.click("#more summary")
    page.click("#shared")
    page.reload()
    page.set_input_files("#file", song)
    expect(page.locator("#beat")).to_have_value("15")
    expect(page.locator("#shared")).to_be_checked()


def test_a_broken_file_is_explained_and_the_page_stays_usable(page, tmp_path):
    broken = tmp_path / "notes.mp3"
    broken.write_text("this is not a song")
    page.goto("/")
    page.set_input_files("#file", broken)
    expect(page.locator("#message")).to_contain_text("notes could not be read as audio")
    page.get_by_role("button", name="Hear an example").click()
    expect(page.locator("#title")).to_have_text("Example")


def test_saving_can_be_cancelled(page, song):
    open_song(page, song)
    page.route("**/worker.js", lambda route: None)  # never answers, so saving never ends
    page.click("#save")
    page.click("#cancel")
    expect(page.locator("#save-label")).to_have_text("Save with beat")


def test_it_works_without_workers_and_without_a_graphics_card(page, song):
    page.add_init_script("""
      delete globalThis.Worker;
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
        return kind === "webgl2" ? null : original.call(this, kind, ...rest);
      };
    """)
    open_song(page, song)
    with page.expect_download() as download:
        page.click("#save")
    audio, rate = soundfile.read(download.value.path(), dtype="float32")
    assert measure(audio.T, rate).beat_hz == pytest.approx(4, abs=0.02)


def test_the_traces_move_while_the_landscape_is_out_of_sight(page, song):
    page.set_viewport_size({"width": 390, "height": 500})
    open_song(page, song)
    page.click("#more summary")
    page.locator("#trace-match").evaluate("(trace) => trace.scrollIntoView()")
    expect(page.locator("#landscape")).not_to_be_in_viewport()
    page.wait_for_timeout(300)
    assert page.evaluate("studio.picture.running")
    page.locator("footer").evaluate("(footer) => footer.scrollIntoView()")
    page.wait_for_timeout(300)
    assert not page.evaluate("studio.picture.running")


def test_a_paused_page_stops_drawing(page, song):
    open_song(page, song)
    page.keyboard.press("Space")
    for _ in range(40):
        page.wait_for_timeout(250)
        if not page.evaluate("studio.picture.running"):
            return
    pytest.fail("the picture is still being drawn")
