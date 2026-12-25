from dataclasses import dataclass

import numpy as np
import pytest

from binaural_bits import (
    ArraySource,
    Band,
    BeatPath,
    Carrier,
    QuietTone,
    RenderConfig,
    Split,
    measure,
    render,
    synthesise,
)
from binaural_bits.dsp.kernels import analytic_band
from binaural_bits.errors import ConfigError
from binaural_bits.render import stream
from binaural_bits.survey import Survey

SR = 44_100


@dataclass(frozen=True)
class InPieces:
    """Audio that comes in blocks of a given size."""

    audio: np.ndarray
    sample_rate: int
    size: int

    @property
    def frames(self):
        return self.audio.shape[1]

    def blocks(self, _=None):
        return ArraySource(self.audio, self.sample_rate).blocks(self.size)


def peak_frequency(signal):
    window = np.hanning(signal.size)
    spectrum = np.abs(np.fft.rfft(signal * window, 8 * signal.size))
    return np.argmax(spectrum) * SR / (8 * signal.size)


def test_kernel_passes_the_band_and_stops_the_rest():
    kernel = analytic_band(Band(), SR)
    size = 1 << 16
    response = np.abs(np.fft.fft(kernel.real + 1j * kernel.imag, size))
    f = np.fft.fftfreq(size, 1 / SR)
    assert response[(f > 185) & (f < 1465)] == pytest.approx(2, abs=0.01)
    outside = (f < 115) | (f > 1535)  # includes every negative frequency
    assert response[outside].max() < 0.005


def test_no_beat_gives_back_the_input(noise):
    out = render(noise, RenderConfig(BeatPath.constant(0), fade=0))
    assert out.audio == pytest.approx(noise.audio, abs=1e-5)


@pytest.mark.parametrize(
    ("split", "left", "right"),
    [(Split.SYMMETRIC, 395, 405), (Split.LEFT, 390, 400), (Split.RIGHT, 400, 410)],
)
def test_each_ear_moves_by_its_share(tone, split, left, right):
    out = render(tone, RenderConfig(BeatPath.constant(10), split=split)).audio
    assert peak_frequency(out[0]) == pytest.approx(left, abs=0.05)
    assert peak_frequency(out[1]) == pytest.approx(right, abs=0.05)


@pytest.mark.parametrize("frequency", [80, 3000])
def test_sound_outside_the_band_is_untouched(frequency):
    t = np.arange(3 * SR) / SR
    audio = np.tile(0.1 * np.sin(2 * np.pi * frequency * t), (2, 1)).astype(np.float32)
    out = render(ArraySource(audio, SR), RenderConfig(BeatPath.constant(10), fade=0)).audio
    middle = slice(SR // 2, -SR // 2)
    assert out[:, middle] == pytest.approx(audio[:, middle], abs=1e-4)


@pytest.mark.parametrize("block", [977, 4096, 1 << 20])
def test_result_does_not_depend_on_the_block_size(noise, block):
    config = RenderConfig(BeatPath.glide(12, 3, 6), pulse=0.5)
    whole = np.concatenate(list(stream(noise, config)), axis=1)
    pieces = np.concatenate(list(stream(noise, config, block)), axis=1)
    assert whole.shape == noise.audio.shape
    assert pieces == pytest.approx(whole, abs=2e-6)


def test_shared_carrier_makes_a_panned_sound_beat():
    audio = synthesise("tone", 4).audio * np.array([[1.0], [0.0]], dtype=np.float32)
    source = ArraySource(audio.astype(np.float32), SR)
    kept = render(source, RenderConfig(BeatPath.constant(5))).audio
    shared = render(source, RenderConfig(BeatPath.constant(5), carrier=Carrier.SHARED)).audio
    assert np.abs(kept[1]).max() < 1e-4
    assert shared[0].std() == pytest.approx(shared[1].std(), rel=0.01)


def test_shared_carrier_keeps_the_loudness(rng):
    # Different pitches in each ear, all of them inside the band.
    turns = 2 * np.pi * rng.uniform(300, 1200, (2, 40, 1)) * np.arange(4 * SR) / SR
    audio = (0.01 * np.sin(turns).sum(axis=1)).astype(np.float32)
    config = RenderConfig(BeatPath.constant(5), carrier=Carrier.SHARED, fade=0)
    assert render(ArraySource(audio, SR), config).audio.std() == pytest.approx(audio.std(), rel=0.03)


def test_both_ears_are_turned_down_together():
    loud = ArraySource(synthesise("noise", 3).audio * 5, SR)
    out = render(loud, RenderConfig(BeatPath.constant(10))).audio
    assert np.abs(out).max() == pytest.approx(0.98, abs=1e-4)
    assert out[0].std() == pytest.approx(out[1].std(), rel=0.01)


@pytest.mark.parametrize("band", [(20, 1000, 60), (500, 560, 60), (150, 1500, 1)])
def test_impossible_bands_are_refused(band):
    with pytest.raises(ConfigError):
        Band(*band)


def test_band_must_fit_the_sample_rate():
    with pytest.raises(ConfigError):
        render(synthesise("tone", 1, 2_000), RenderConfig(BeatPath.constant(5)))


def test_pulse_depth_is_checked(tone):
    with pytest.raises(ConfigError):
        render(tone, RenderConfig(BeatPath.constant(5), pulse=1.5))


def test_a_quiet_tone_leaves_the_recording_alone(noise):
    config = RenderConfig(BeatPath.constant(6), tone=QuietTone(250, -30), fade=0)
    added = render(noise, config).audio - noise.audio
    assert np.abs(added).max() == pytest.approx(10 ** (-30 / 20), rel=1e-3)
    assert peak_frequency(added[0]) == pytest.approx(247, abs=0.05)
    assert peak_frequency(added[1]) == pytest.approx(253, abs=0.05)
    reading = measure(added, SR)
    assert reading.beat_hz == pytest.approx(6, abs=0.02)
    assert max(reading.left_pulse, reading.right_pulse) < 0.01


@pytest.mark.parametrize("block", [977, 1 << 20])
def test_a_quiet_tone_does_not_depend_on_the_block_size(noise, block):
    config = RenderConfig(BeatPath.glide(12, 3, 6), tone=QuietTone())
    whole = np.concatenate(list(stream(noise, config)), axis=1)
    pieces = np.concatenate(list(stream(noise, config, block)), axis=1)
    assert pieces == pytest.approx(whole, abs=1e-6)


def test_a_quiet_tone_follows_the_loudness_of_the_recording(noise):
    def added(gain):
        source = ArraySource(noise.audio * np.float32(gain), SR)
        out = render(source, RenderConfig(BeatPath.constant(6), tone=QuietTone(), fade=0)).audio
        return float((out - source.audio).std())

    assert added(0.1) / added(1) == pytest.approx(0.1, rel=0.01)
    assert 20 * np.log10(added(0) * np.sqrt(2)) == pytest.approx(-30, abs=0.1)  # nothing to go by


@pytest.mark.parametrize("block", [977, 1 << 20])
def test_a_survey_does_not_depend_on_the_block_size(rng, block):
    audio = rng.normal(0, 0.1, (2, 3 * SR)).astype(np.float32)
    whole, pieces = (Survey.of(InPieces(audio, SR, size), 250, 150, 1500) for size in (SR, block))
    assert pieces.level == pytest.approx(whole.level)
    assert pieces.shared_gain == pytest.approx(whole.shared_gain)
    assert whole.shared_gain == pytest.approx(np.sqrt(2), rel=0.05)  # nothing in common


@pytest.mark.parametrize("tone", [(20, -30), (3000, -30), (250, 0), (250, float("nan"))])
def test_impossible_tones_are_refused(tone):
    with pytest.raises(ConfigError):
        QuietTone(*tone)
