"""Film the studio for the README.

The browser renders the sound first, then the page is drawn frame by frame from it, so the
result does not depend on the speed of the computer. Needs FFmpeg and Chromium:

    uv sync --group film
    uv run python scripts/film.py docs/studio.gif

Set CHROMIUM to use a browser that is already installed.
"""

from __future__ import annotations

import os
import subprocess
import sys
import tempfile
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import sync_playwright

WEB = Path(__file__).parents[1] / "src/binaural_bits/studio/web"
FPS = 12
SIZE = {"width": 800, "height": 470}
BEAT = 2.0
SCENES = (("ears", 5.0), ("mixed", 2.8))

HIDE = """
  .stage { min-height: 100vh; } .text, .controls, #message, .lead, .name { display: none !important; }
  header { padding-top: 18px; max-width: none; text-align: center; } h1 { font-size: 30px; }
  #landscape { inset: -40px 0 164px; height: calc(100% - 124px); }
  .desk { min-height: 160px; padding-bottom: 0; }
  #caption { text-align: center; margin-bottom: 0; white-space: nowrap; }
"""

PREPARE = """async ([beat, scenes]) => {
  studio.state.beat = beat;
  const context = new OfflineAudioContext(1, 1, 44100);
  const sound = studio.makeSound(context, "chords");
  globalThis.takes = {};
  for (const [mode] of scenes) takes[mode] = await studio.renderOffline(sound, beat, mode);
}"""

DRAW = """([mode, now, elapsed]) => {
  studio.state.mode = mode;
  const end = Math.round(now * 44100);
  const heard = takes[mode].map((channel) => channel.subarray(end - 16384, end));
  studio.film(heard, 44100, now, elapsed);
}"""


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args: object) -> None:
        pass


def film(target: Path) -> None:
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory=str(WEB)))
    Thread(target=server.serve_forever, daemon=True).start()
    with sync_playwright() as p, tempfile.TemporaryDirectory() as folder:
        browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM"))
        page = browser.new_page(viewport=SIZE)
        page.goto(f"http://127.0.0.1:{server.server_address[1]}")
        page.wait_for_function("globalThis.studio")
        page.add_style_tag(content=HIDE)
        page.evaluate(PREPARE, [BEAT, SCENES])
        now, count = 6.0, 0
        for mode, seconds in SCENES:
            # The history needs a run-up that is not recorded.
            for _ in range(int(3.2 * FPS)):
                now += 1 / FPS
                page.evaluate(DRAW, [mode, now, 1 / FPS])
            for _ in range(round(seconds * FPS)):
                now += 1 / FPS
                page.evaluate(DRAW, [mode, now, 1 / FPS])
                page.screenshot(path=f"{folder}/{count:04}.png")
                count += 1
        browser.close()
        subprocess.run(
            ["ffmpeg", "-v", "error", "-y", "-framerate", str(FPS), "-i", f"{folder}/%04d.png", "-vf",
             "split[a][b];[a]palettegen=max_colors=112:stats_mode=full[p];"
             "[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle",
             str(target)],
            check=True,
        )  # fmt: skip
    server.shutdown()


if __name__ == "__main__":
    film(Path(sys.argv[1]) if len(sys.argv) > 1 else Path("docs/studio.gif"))
