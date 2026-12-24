"""Measure the beat in a finished recording, without knowing how it was made."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from scipy.signal import resample_poly

from binaural_bits.errors import MeasurementError
from binaural_bits.hearing.filterbank import Gammatone, erb_space
from binaural_bits.types import ComplexSamples, Decibels, Hertz, SampleRate, Samples, Seconds, Stereo

HOP: Seconds = 0.005
SLOWEST: Hertz = 0.25
FASTEST: Hertz = 45.0
MIN_DURATION: Seconds = 2.0


@dataclass(frozen=True, slots=True)
class BandReading:
    frequency: Hertz
    strength: float


@dataclass(frozen=True, slots=True)
class Measurement:
    """What a listener with headphones receives."""

    beat_hz: Hertz
    """How often per second the two ears drift apart and meet again. Positive: right ear higher."""

    strength: float
    """From 0 (no common rhythm between the ears) to 1 (a perfect binaural beat)."""

    left_pulse: float
    right_pulse: float
    """Loudness swing at the beat rate inside one ear alone, from 0 to 1.
    A binaural beat leaves these near 0; an ordinary beat does not."""

    balance_db: Decibels
    """Level of the left ear minus the right ear."""

    bands: tuple[BandReading, ...]

    @property
    def found(self) -> bool:
        return self.strength >= 0.2


@dataclass(frozen=True, slots=True, eq=False)
class _Envelopes:
    """Slow signals per band: the comparison between the ears and the power in each ear."""

    cross: ComplexSamples
    left: Samples
    right: Samples
    centres: Samples


def measure(audio: Stereo, sample_rate: SampleRate, bands: int = 24) -> Measurement:
    """Find the beat by comparing the fine timing of both ears, band by band."""
    if audio.shape[1] < MIN_DURATION * sample_rate:
        raise MeasurementError(f"at least {MIN_DURATION:g} seconds of audio are needed")
    level = _balance(audio)
    audio, sample_rate = _reduce(audio, sample_rate)
    env = _envelopes(audio, sample_rate, bands)
    total_left, total_right = env.left.mean(axis=1), env.right.mean(axis=1)
    rate = sample_rate / _hop(sample_rate)
    beat = _strongest_rotation(env.cross.sum(axis=0), rate)
    t = np.arange(env.cross.shape[1]) / rate
    probe = np.exp(-2j * np.pi * beat * t)

    # Coherence: 1 if the ears carry the same signal apart from the steady rotation.
    aligned = np.abs(np.mean(env.cross * probe, axis=1))
    per_band = aligned / np.maximum(np.sqrt(total_left * total_right), 1e-15)
    strength = aligned.sum() / np.sqrt(total_left * total_right).sum()
    if abs(beat) < SLOWEST:
        strength, per_band = 0.0, np.zeros_like(per_band)

    return Measurement(
        beat_hz=float(beat),
        strength=float(strength),
        left_pulse=_pulse(env.left, probe),
        right_pulse=_pulse(env.right, probe),
        balance_db=level,
        bands=tuple(BandReading(float(f), float(s)) for f, s in zip(env.centres, per_band, strict=True)),
    )


def track(
    audio: Stereo, sample_rate: SampleRate, window: Seconds = 4.0, step: Seconds = 1.0
) -> tuple[Samples, Samples]:
    """Beat frequency over time, for beats that glide. Returns times and frequencies."""
    audio, sample_rate = _reduce(audio, sample_rate)
    env = _envelopes(audio, sample_rate, bands=24)
    rate = sample_rate / _hop(sample_rate)
    cross, size, jump = env.cross.sum(axis=0), int(window * rate), max(1, int(step * rate))
    if cross.size < size:
        raise MeasurementError(f"at least {window:g} seconds of audio are needed")
    starts = np.arange(0, cross.size - size + 1, jump)
    beats = np.array([_strongest_rotation(cross[s : s + size], rate) for s in starts])
    return (starts + size / 2) / rate, beats


def _balance(audio: Stereo) -> Decibels:
    left, right = np.mean(audio.astype(np.float64) ** 2, axis=1)
    if min(left, right) < 1e-12:
        raise MeasurementError("at least one ear is silent")
    return float(10 * np.log10(left / right))


def _reduce(audio: Stereo, sample_rate: SampleRate) -> tuple[Stereo, SampleRate]:
    """Lower the sample rate. The bands end at 1400 Hz, so nothing that matters is lost."""
    factor = next((n for n in range(sample_rate // 6000, 1, -1) if sample_rate % n == 0), 1)
    return np.asarray(resample_poly(audio, 1, factor, axis=1), dtype=np.float32), sample_rate // factor


def _hop(sample_rate: SampleRate) -> int:
    return max(1, round(HOP * sample_rate))


def _envelopes(audio: Stereo, sample_rate: SampleRate, bands: int) -> _Envelopes:
    centres = erb_space(150.0, 1400.0, bands)
    hop = _hop(sample_rate)
    count = audio.shape[1] // hop

    def average(x: ComplexSamples | Samples) -> ComplexSamples | Samples:
        return x[: count * hop].reshape(count, hop).mean(axis=1)

    cross, left, right = [], [], []
    for centre in centres:
        ear = Gammatone(float(centre), sample_rate)
        a, b = (ear(channel.astype(np.float64)) for channel in audio)
        cross.append(average(b * np.conj(a)))
        left.append(average(np.abs(a) ** 2))
        right.append(average(np.abs(b) ** 2))
    return _Envelopes(np.array(cross), np.array(left).real, np.array(right).real, centres)


def _strongest_rotation(signal: ComplexSamples, rate: Hertz) -> Hertz:
    """Frequency of the strongest steady rotation, refined between the FFT bins."""
    size = 8 * signal.size
    spectrum = np.abs(np.fft.fft(signal * np.hanning(signal.size), size))
    frequencies = np.fft.fftfreq(size, 1 / rate)
    spectrum[np.abs(frequencies) > FASTEST] = 0.0
    k = int(np.argmax(spectrum))
    before, at, after = spectrum[k - 1], spectrum[k], spectrum[(k + 1) % size]
    curve = before - 2 * at + after
    offset = 0.0 if curve == 0 else 0.5 * (before - after) / curve
    return float(frequencies[k] + offset * rate / size)


def _pulse(power: Samples, probe: ComplexSamples) -> float:
    """Swing of the power at the beat rate, averaged over bands by their energy."""
    window = np.hanning(probe.size)
    swing = 2 * np.abs(((power - power.mean(axis=1, keepdims=True)) * probe * window).sum(axis=1))
    return float(min(1.0, swing.sum() / window.sum() / power.mean(axis=1).sum()))
