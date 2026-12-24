import numpy as np
import pytest

from binaural_bits import BeatPath, RenderConfig, measure, render, synthesise
from binaural_bits.errors import MeasurementError
from binaural_bits.hearing.coincidence import CoincidenceModel
from binaural_bits.measure import track

SR = 44_100


@pytest.mark.parametrize("sound", ["tone", "noise", "pad"])
@pytest.mark.parametrize("beat", [1, 6.5, 30])
def test_the_requested_beat_is_found(sound, beat):
    out = render(synthesise(sound, 8), RenderConfig(BeatPath.constant(beat)))
    reading = measure(out.audio, out.sample_rate)
    assert reading.beat_hz == pytest.approx(beat, abs=0.02)
    assert reading.strength > 0.7
    assert reading.balance_db == pytest.approx(0, abs=0.1)


def test_a_binaural_beat_is_absent_from_each_ear(tone):
    reading = measure(render(tone, RenderConfig(BeatPath.constant(10))).audio, SR)
    assert max(reading.left_pulse, reading.right_pulse) < 0.01


def test_mixing_the_ears_turns_it_into_an_ordinary_beat(tone):
    out = render(tone, RenderConfig(BeatPath.constant(10))).audio
    mixed = np.tile(out.mean(axis=0), (2, 1))
    reading = measure(mixed, SR)
    assert not reading.found
    # Both ears now pulse, although nothing differs between them.
    power = mixed[0, SR:-SR] ** 2
    t = np.arange(power.size) / SR
    assert 2 * abs(np.mean(power * np.exp(-2j * np.pi * 10 * t))) / power.mean() > 0.9


def test_untouched_audio_has_no_beat(noise):
    assert not measure(noise.audio, SR).found


def test_unrelated_ears_have_no_beat(rng):
    audio = rng.standard_normal((2, 6 * SR)).astype(np.float32) * 0.1
    assert not measure(audio, SR).found


def test_a_glide_is_followed():
    out = render(synthesise("pad", 15), RenderConfig(BeatPath.glide(12, 4, 15)))
    times, beats = track(out.audio, SR)
    assert beats == pytest.approx(BeatPath.glide(12, 4, 15).frequency(times), abs=0.15)


def test_unusable_recordings_are_refused(tone):
    with pytest.raises(MeasurementError):
        measure(tone.audio[:, :SR], SR)
    with pytest.raises(MeasurementError):
        measure(tone.audio * np.array([[1], [0]], dtype=np.float32), SR)


def test_coincidence_moves_from_side_to_side(tone):
    model = CoincidenceModel(low=350, high=450, bands=3)
    out = render(tone, RenderConfig(BeatPath.constant(2))).audio[:, : 2 * SR]
    result = model(out, SR)
    centre = result.activity[1, result.delays.size // 2]
    settled = centre[result.times > 0.3]
    crossings = np.count_nonzero(np.diff(settled > settled.mean()))
    assert settled.max() > 0.95
    assert 6 <= crossings <= 8  # two beats a second for 1.7 s
