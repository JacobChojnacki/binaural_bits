import numpy as np
import pytest

from binaural_bits import BeatPath
from binaural_bits.errors import ConfigError


def test_constant_beat_counts_cycles():
    assert BeatPath.constant(10).cycles(np.array([0.0, 0.25, 3.0])) == pytest.approx([0, 2.5, 30])


@pytest.mark.parametrize("path", [BeatPath.glide(14, 4, 5), BeatPath(((1, 2), (2, 9), (4, 0)))])
def test_phase_is_the_integral_of_the_frequency(path):
    t = np.linspace(0, 8, 80_001)
    f = path.frequency(t)
    summed = np.concatenate(([0], np.cumsum((f[1:] + f[:-1]) / 2 * np.diff(t))))
    assert path.cycles(t) == pytest.approx(summed, abs=1e-6)


def test_parse():
    assert BeatPath.parse("10", 60) == BeatPath.constant(10)
    assert BeatPath.parse("14:8:4", 60).points == ((0, 14), (30, 8), (60, 4))


@pytest.mark.parametrize("text", ["", "ten", "-1", "41", "nan", "10:", "10:inf"])
def test_parse_rejects_nonsense(text):
    with pytest.raises(ConfigError):
        BeatPath.parse(text, 60)


def test_times_must_increase():
    with pytest.raises(ConfigError):
        BeatPath(((0, 1), (0, 2)))
