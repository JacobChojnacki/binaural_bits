"""Listen to a whole recording once, to fit the change to it.

A tone that is quiet under one song stands out in another, and what both ears share can be
much softer than the full stereo sound. Both depend on the recording, so it is measured first.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Self

import numpy as np
from scipy.signal import sosfilt

from binaural_bits.audio import AudioSource
from binaural_bits.types import Decibels, Hertz, SampleRate, Samples, Seconds, Stereo

BLOCK: Seconds = 0.4
SILENCE = 1e-7
"""Power of a block that counts as silence."""
HEARING_BAND = 4.8
"""Pitch divided by width of the band in which the ear hides a 250 Hz tone behind other sounds."""
LOUDEST_GAIN = 2.0


@dataclass(frozen=True, slots=True)
class Survey:
    """What a recording is like, as far as the change depends on it."""

    level: Decibels | None
    """Level around the pitch of the tone in a typical passage. Nothing, if it is silent there."""
    shared_gain: float
    """Makes the part that both ears share as loud as the band was in stereo."""

    @classmethod
    def of(cls, source: AudioSource, pitch: Hertz, low: Hertz, high: Hertz) -> Self:
        rate = source.sample_rate
        around = _Filter(_band_pass(pitch, HEARING_BAND, rate))
        band = _Filter(np.vstack((_high_pass(low, rate), _low_pass(high, rate))))
        size = round(BLOCK * rate)
        powers: list[float] = []
        waiting = np.zeros((2, 0))
        stereo = shared = 0.0
        for block in source.blocks():
            inside = band(block)
            stereo += float(np.sum(inside**2)) / 2
            shared += float(np.sum(inside.mean(axis=0) ** 2))
            waiting = np.concatenate((waiting, around(block)), axis=1)
            count = waiting.shape[1] // size
            whole, waiting = waiting[:, : count * size], waiting[:, count * size :]
            powers.extend(np.mean(whole.reshape(2, count, size) ** 2, axis=(0, 2)))
        gain = min(LOUDEST_GAIN, float(np.sqrt(stereo / shared))) if shared > 0 else 1.0
        heard = [power for power in powers if power > SILENCE]
        return cls(float(10 * np.log10(np.median(heard))) if heard else None, gain)


class _Filter:
    """Second-order filters that go on from block to block."""

    def __init__(self, sections: Samples) -> None:
        self._sections = np.atleast_2d(sections)
        self._state = np.zeros((len(self._sections), 2, 2))

    def __call__(self, block: Stereo) -> Samples:
        out, self._state = sosfilt(self._sections, block.astype(np.float64), axis=1, zi=self._state)
        return np.asarray(out, dtype=np.float64)


def _section(b: tuple[float, float, float], a: tuple[float, float, float]) -> Samples:
    return np.array([value / a[0] for value in (*b, *a)], dtype=np.float64)


def _angle(frequency: Hertz, quality: float, rate: SampleRate) -> tuple[float, float]:
    turn = 2 * np.pi * frequency / rate
    return float(np.cos(turn)), float(np.sin(turn) / (2 * quality))


def _band_pass(frequency: Hertz, quality: float, rate: SampleRate) -> Samples:
    cos, alpha = _angle(frequency, quality, rate)
    return _section((alpha, 0.0, -alpha), (1 + alpha, -2 * cos, 1 - alpha))


def _low_pass(frequency: Hertz, rate: SampleRate) -> Samples:
    cos, alpha = _angle(frequency, np.sqrt(0.5), rate)
    return _section(((1 - cos) / 2, 1 - cos, (1 - cos) / 2), (1 + alpha, -2 * cos, 1 - alpha))


def _high_pass(frequency: Hertz, rate: SampleRate) -> Samples:
    cos, alpha = _angle(frequency, np.sqrt(0.5), rate)
    return _section(((1 + cos) / 2, -1 - cos, (1 + cos) / 2), (1 + alpha, -2 * cos, 1 - alpha))
