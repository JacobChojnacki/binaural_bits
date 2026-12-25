import re
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parents[1] / "scripts"))
from publish import publish


def test_a_published_page_loads_only_files_of_its_own_version(tmp_path):
    publish(tmp_path / "site", "a1b2c3d")
    page = (tmp_path / "site/index.html").read_text("utf-8")
    loaded = re.findall(r'(?:href|src)="([^":#]+)"', page)
    assert "a1b2c3d/js/main.js" in loaded
    for file in loaded:
        assert file.startswith("a1b2c3d/")
        assert (tmp_path / "site" / file).is_file()
    # Other sites show this picture, so its address stays the same.
    assert sorted(p.name for p in (tmp_path / "site").iterdir()) == ["a1b2c3d", "card.jpg", "index.html"]


@pytest.mark.parametrize("version", ["", "../up", "a/b"])
def test_a_version_must_be_a_folder_name(tmp_path, version):
    with pytest.raises(ValueError, match="folder name"):
        publish(tmp_path / "site", version)
