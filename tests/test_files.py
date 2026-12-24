import numpy as np
import pytest
import soundfile as sf
from typer.testing import CliRunner

from binaural_bits import BeatPath, FileSource, RenderConfig, render_file, synthesise
from binaural_bits.audio import load
from binaural_bits.cli import app
from binaural_bits.errors import AudioError

SR = 44_100
CONFIG = RenderConfig(BeatPath.constant(10))
runner = CliRunner()


@pytest.fixture
def recording(tmp_path):
    path = tmp_path / "in.wav"
    sf.write(path, synthesise("pad", 3).audio.T, SR)
    return path


@pytest.mark.parametrize("suffix", ["wav", "flac", "ogg", "mp3"])
def test_every_format_can_be_written_and_read(tmp_path, suffix):
    target = tmp_path / f"out.{suffix}"
    report = render_file(synthesise("pad", 3), CONFIG, target)
    assert report.gain == 1
    assert FileSource.open(target).frames == pytest.approx(3 * SR, abs=2500)
    assert [p.name for p in tmp_path.iterdir()] == [target.name]


def test_loud_recordings_do_not_clip(tmp_path):
    source = synthesise("noise", 3)
    loud = type(source)(source.audio * 6, SR)
    target = tmp_path / "out.wav"
    report = render_file(loud, CONFIG, target)
    assert report.gain < 1
    assert np.abs(load(FileSource.open(target))).max() == pytest.approx(0.98, abs=1e-3)


def test_existing_files_are_kept(recording):
    before = recording.read_bytes()
    with pytest.raises(AudioError, match="already exists"):
        render_file(FileSource.open(recording), CONFIG, recording)
    assert recording.read_bytes() == before


def test_a_file_can_replace_itself_when_asked(recording):
    render_file(FileSource.open(recording), CONFIG, recording, overwrite=True)
    assert FileSource.open(recording).frames == 3 * SR


def test_a_failed_run_leaves_nothing_behind(tmp_path, recording):
    data = load(FileSource.open(recording)).copy()
    data[0, -10] = np.nan
    broken = tmp_path / "broken.wav"
    sf.write(broken, data.T, SR, subtype="FLOAT")
    with pytest.raises(AudioError, match="invalid samples"):
        render_file(FileSource.open(broken), CONFIG, tmp_path / "out.wav")
    assert {p.name for p in tmp_path.iterdir()} == {"in.wav", "broken.wav"}


def test_unsuitable_files_are_refused(tmp_path):
    text = tmp_path / "note.wav"
    text.write_text("not audio")
    surround = tmp_path / "surround.wav"
    sf.write(surround, np.zeros((100, 6)), SR)
    for path in (text, surround, tmp_path / "missing.wav"):
        with pytest.raises(AudioError):
            FileSource.open(path)


def test_command_line(tmp_path, recording):
    target = tmp_path / "out.flac"
    result = runner.invoke(app, ["render", str(recording), "-o", str(target), "--beat", "8"])
    assert result.exit_code == 0, result.output
    result = runner.invoke(app, ["measure", str(target)])
    assert "8.00 Hz (right ear higher)" in result.output


@pytest.mark.parametrize(
    "arguments",
    [
        ["render", "missing.wav", "-o", "x.wav"],
        ["render", "tone", "-o", "x.aac"],
        ["render", "tone", "-o", "x.wav", "--beat", "fast"],
        ["measure", "tone", "--seconds", "1"],
    ],
)
def test_command_line_explains_mistakes(arguments, tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    result = runner.invoke(app, arguments)
    assert result.exit_code == 1
    assert "Error:" in result.output
    assert not list(tmp_path.iterdir())
