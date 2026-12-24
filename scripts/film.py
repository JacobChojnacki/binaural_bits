"""Film and photograph the studio for the README.

The browser renders the sound first, then the page is drawn frame by frame from it, so the
result does not depend on the speed of the computer. Needs FFmpeg and Chromium:

    uv sync --group film
    uv run python scripts/film.py docs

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
FPS = 10
SIZE = {"width": 800, "height": 530}
BEAT = 2.0
SCENES = (("beat", 5.0), ("speakers", 2.8))

HIDE = """
  .stage { height: 100vh; min-height: 0; } .view { flex: 1 1 0; height: auto; min-height: 0; }
  header, footer, .answers-to, .song, .controls, #message, #check-open { display: none !important; }
  #more > :not(.traces) { display: none !important; } #more { margin: 0; border: 0; }
  .now { justify-content: center; } .traces { gap: 24px; margin-top: 12px; }
  #caption { text-align: center; text-wrap: balance; }
"""

PREPARE = """async ([beat, scenes]) => {
  const { synthesise } = await import("/js/audio/sounds.js");
  const { renderInPlace } = await import("/js/audio/render.js");
  const sound = synthesise("chords", 44100);
  globalThis.takes = {};
  for (const [mode] of scenes) {
    takes[mode] = [sound.slice(), sound.slice()];
    for (const _ of renderInPlace(takes[mode], 44100, { beat, mode }));
  }
  studio.settings.beat = beat;
  studio.showPlayer();
  document.getElementById("more").open = true;
}"""

DRAW = """([mode, now, elapsed]) => {
  studio.settings.mode = mode;
  const end = Math.round(now * 44100);
  const heard = takes[mode].map((channel) => channel.subarray(end - 16384, end));
  studio.describe();
  studio.picture.film({ heard }, 44100, now, elapsed);
}"""


CARD_SIZE = {"width": 1200, "height": 630}
CARD = """
  .stage { height: 100vh; min-height: 0; }
  header, .answers-to, footer, .aside, .choices { display: none !important; }
  .welcome { max-width: 640px; } .welcome h1 { font-size: 84px; } .lead { font-size: 26px; margin-bottom: 0; }
"""

SHARPEN = """() => {
  studio.picture.landscape.quality = 1;
  studio.picture.paint();
}"""


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args: object) -> None:
        pass


def film(target: Path, photo: Path) -> None:
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory=str(WEB)))
    Thread(target=server.serve_forever, daemon=True).start()
    with sync_playwright() as p, tempfile.TemporaryDirectory() as folder:
        browser = p.chromium.launch(
            executable_path=os.environ.get("CHROMIUM"), args=["--autoplay-policy=no-user-gesture-required"]
        )
        page = browser.new_page(viewport=SIZE, bypass_csp=True)
        address = f"http://127.0.0.1:{server.server_address[1]}"
        page.goto(f"{address}/?picture=3d")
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
        page = browser.new_page(viewport={"width": 1280, "height": 800}, bypass_csp=True)
        page.goto(f"{address}/?picture=3d")
        page.locator("#welcome").get_by_role("button", name="Hear an example").click()
        page.wait_for_timeout(7000)
        page.click("#play")
        page.mouse.move(0, 0)
        page.wait_for_function("!studio.picture.running")
        page.evaluate(SHARPEN)
        page.screenshot(path=photo, type="jpeg", quality=88)
        page = browser.new_page(viewport=CARD_SIZE, bypass_csp=True)
        page.goto(f"{address}/?picture=3d")
        page.wait_for_function("globalThis.studio")
        page.add_style_tag(content=CARD)
        page.wait_for_timeout(1500)
        page.evaluate(SHARPEN)
        page.screenshot(path=WEB / "card.jpg", type="jpeg", quality=86)
        browser.close()
        subprocess.run(
            ["ffmpeg", "-v", "error", "-y", "-framerate", str(FPS), "-i", f"{folder}/%04d.png", "-vf",
             "scale=640:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=48:stats_mode=full[p];"
             "[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle",
             str(target)],
            check=True,
        )  # fmt: skip
    server.shutdown()


if __name__ == "__main__":
    folder = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("docs")
    film(folder / "studio.gif", folder / "player.jpg")
