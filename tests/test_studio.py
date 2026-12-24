"""The studio and the Python package are two implementations of one method.

Here the browser renders the sound and Python measures it. Skipped without a browser:
``uv sync --group film`` and ``playwright install chromium``.
"""

import base64
import os
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

import numpy as np
import pytest

from binaural_bits import ArraySource, BeatPath, RenderConfig, measure
from binaural_bits import render as render_python

playwright = pytest.importorskip("playwright.sync_api")
WEB = Path(__file__).parents[1] / "src/binaural_bits/studio/web"

RENDER = """async ([sound, beat, mode]) => {
  const context = new OfflineAudioContext(1, 1, 44100);
  const channels = await studio.renderOffline(studio.makeSound(context, sound), beat, mode);
  const pack = (samples) => {
    const bytes = new Uint8Array(samples.slice(0, 8 * 44100).buffer);
    let text = "";
    for (let i = 0; i < bytes.length; i += 32768)
      text += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return btoa(text);
  };
  return channels.map(pack);
}"""


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


@pytest.fixture(scope="module")
def page():
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory=str(WEB)))
    Thread(target=server.serve_forever, daemon=True).start()
    with playwright.sync_playwright() as p:
        try:
            browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM"))
        except playwright.Error as error:
            pytest.skip(f"no browser: {str(error).splitlines()[0]}")
        page = browser.new_page()
        problems = []
        page.on("pageerror", lambda error: problems.append(str(error)))
        page.goto(f"http://127.0.0.1:{server.server_address[1]}")
        page.wait_for_function("globalThis.studio")
        yield page
        assert not problems
        browser.close()
    server.shutdown()


def render(page, sound, beat, mode="ears"):
    left, right = page.evaluate(RENDER, [sound, beat, mode])
    return np.stack([np.frombuffer(base64.b64decode(c), dtype=np.float32) for c in (left, right)])


@pytest.mark.parametrize(("sound", "beat"), [("chords", 4), ("chords", 14.5), ("noise", 10)])
def test_the_browser_makes_the_requested_beat(page, sound, beat):
    reading = measure(render(page, sound, beat), 44_100)
    assert reading.beat_hz == pytest.approx(beat, abs=0.02)
    assert reading.strength > 0.8
    assert reading.balance_db == pytest.approx(0, abs=0.1)


@pytest.mark.parametrize("mode", ["original", "mixed"])
def test_other_modes_leave_no_beat_between_the_ears(page, mode):
    assert not measure(render(page, "noise", 10, mode), 44_100).found


def test_both_implementations_agree_sample_by_sample(page):
    original = render(page, "noise", 0, "original")
    ours = render_python(ArraySource(original, 44_100), RenderConfig(BeatPath.constant(5), fade=0)).audio
    theirs = render(page, "noise", 5)
    middle = slice(44_100, 7 * 44_100)
    assert theirs[:, middle] == pytest.approx(ours[:, middle], abs=2e-3)
