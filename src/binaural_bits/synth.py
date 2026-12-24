"""Sounds made from scratch, so that nothing has to be downloaded to try the package."""

from __future__ import annotations

from collections.abc import Callable
from typing import Final

import numpy as np

from binaural_bits.audio import ArraySource, as_stereo
from binaural_bits.errors import ConfigError
from binaural_bits.types import SampleRate, Samples, Seconds

type Recipe = Callable[[Samples, SampleRate, np.random.Generator], Samples]

LEVEL: Final = 0.12
"""Root-mean-square level of every generated sound (about -18 dBFS)."""

CHORDS: Final = (
    (45, 52, 57, 60, 64, 71),  # A minor, added ninth
    (41, 53, 57, 60, 64, 67),  # F major seventh, added ninth
    (48, 55, 60, 64, 67, 71),  # C major seventh
    (43, 55, 59, 62, 66, 69),  # G major seventh, added ninth
)
"""MIDI note numbers."""


def _tone(t: Samples, _: SampleRate, __: np.random.Generator) -> Samples:
    return np.sin(2 * np.pi * 400.0 * t)


def _noise(t: Samples, sample_rate: SampleRate, rng: np.random.Generator) -> Samples:
    spectrum = np.fft.rfft(rng.standard_normal(t.size))
    frequencies = np.fft.rfftfreq(t.size, 1 / sample_rate)
    return np.asarray(np.fft.irfft(spectrum / np.sqrt(np.maximum(frequencies, 60.0)), t.size))


def _pad(t: Samples, _: SampleRate, rng: np.random.Generator, bar: Seconds = 6.0) -> Samples:
    """A slow chord progression with soft overtones."""
    out = np.zeros_like(t)
    for index in range(int(np.ceil(t[-1] / bar)) + 1):
        local = t - index * bar
        window = np.flatnonzero((local > -1.5) & (local < bar + 1.5))
        if window.size == 0:
            continue
        x = local[window]
        envelope = np.sin(np.pi / 2 * np.clip((x + 1.5) / 3, 0, 1)) * np.cos(
            np.pi / 2 * np.clip((x - bar + 1.5) / 3, 0, 1)
        )
        for note in CHORDS[index % len(CHORDS)]:
            pitch = 440.0 * 2 ** ((note - 69) / 12)
            for overtone in range(1, 9):
                phase = rng.uniform(0, 2 * np.pi)
                out[window] += (
                    envelope * overtone**-1.4 * np.sin(2 * np.pi * pitch * overtone * t[window] + phase)
                )
    return out


RECIPES: Final[dict[str, Recipe]] = {"tone": _tone, "noise": _noise, "pad": _pad}


def synthesise(name: str, duration: Seconds, sample_rate: SampleRate = 44_100, seed: int = 0) -> ArraySource:
    """Generate one of :data:`RECIPES`, identical in both ears."""
    if name not in RECIPES:
        raise ConfigError(f"unknown sound {name!r}; available: {', '.join(RECIPES)}")
    if not 0.1 <= duration <= 3600:
        raise ConfigError("the duration must be between 0.1 and 3600 seconds")
    t = np.arange(int(duration * sample_rate)) / sample_rate
    audio = RECIPES[name](t, sample_rate, np.random.default_rng(seed))
    audio *= LEVEL / np.sqrt(np.mean(audio**2))
    return ArraySource(as_stereo(audio.astype(np.float32)), sample_rate)
