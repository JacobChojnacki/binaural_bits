"""Prepare the studio for a web server.

Browsers keep files for a while. After an update, a returning visitor could get the new page
together with old scripts, and it would not start. So everything that the page loads goes into
a folder named after the version, and the page always finds the files that belong to it:

    python scripts/publish.py _site "$(git rev-parse --short HEAD)"
"""

from __future__ import annotations

import re
import shutil
import sys
from pathlib import Path

WEB = Path(__file__).parents[1] / "src/binaural_bits/studio/web"
LOADED = ("js", "fonts", "style.css")
REFERENCE = re.compile(rf'((?:href|src)=")(?=(?:{"|".join(map(re.escape, LOADED))})[/"])')


def publish(target: Path, version: str) -> None:
    if not re.fullmatch(r"[\w-]+", version):
        raise ValueError(f"not a folder name: {version!r}")
    shutil.copytree(WEB, target, ignore=lambda folder, _: LOADED if Path(folder) == WEB else ())
    for name in LOADED:
        source = WEB / name
        copy = shutil.copytree if source.is_dir() else shutil.copy
        (target / version).mkdir(exist_ok=True)
        copy(source, target / version / name)
    page = target / "index.html"
    page.write_text(REFERENCE.sub(rf"\g<1>{version}/", page.read_text("utf-8")), "utf-8")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    publish(Path(sys.argv[1]), sys.argv[2])
