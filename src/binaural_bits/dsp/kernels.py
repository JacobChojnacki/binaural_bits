"""Filters that pick out the band to be shifted."""

from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache

import numpy as np
from scipy.signal import kaiser_beta, kaiserord

from binaural_bits.errors import ConfigError
from binaural_bits.types import Decibels, Hertz, SampleRate, Samples

STOPBAND: Decibels = 60.0


@dataclass(frozen=True, slots=True)
class Band:
    """The part of the spectrum that carries the beat.

    The upper edge follows hearing: the ears stop comparing the fine timing of a tone
    just above 1400 Hz, so shifting higher frequencies adds no beat, only mistuning.
    The lower edge leaves the bass alone.
    """

    low: Hertz = 150.0
    high: Hertz = 1500.0
    transition: Hertz = 60.0

    def __post_init__(self) -> None:
        if not 10.0 <= self.transition <= 500.0:
            raise ConfigError("the transition must be between 10 and 500 Hz")
        if self.low < self.transition:
            raise ConfigError(f"the band must start at {self.transition:g} Hz or higher")
        if self.high - self.low < 2 * self.transition:
            raise ConfigError(f"the band must be at least {2 * self.transition:g} Hz wide")

    def check(self, sample_rate: SampleRate) -> None:
        if self.high + self.transition > sample_rate / 2:
            raise ConfigError(f"a band up to {self.high:g} Hz does not fit a sample rate of {sample_rate} Hz")


@dataclass(frozen=True, slots=True, eq=False)
class AnalyticKernel:
    """A band-pass filter and its quarter-turn (Hilbert) partner, both linear phase."""

    real: Samples
    imag: Samples

    @property
    def delay(self) -> int:
        """Group delay in samples, the same at every frequency."""
        return (self.real.size - 1) // 2


@lru_cache(maxsize=32)
def analytic_band(band: Band, sample_rate: SampleRate) -> AnalyticKernel:
    """Design the pair by moving a low-pass filter up to the middle of the band."""
    band.check(sample_rate)
    taps, _ = kaiserord(STOPBAND, band.transition / (sample_rate / 2))
    taps |= 1  # odd length: the delay is a whole number of samples
    n = np.arange(taps) - (taps - 1) / 2
    cutoff = (band.high - band.low) / 2
    centre = (band.high + band.low) / 2
    lowpass = 2 * cutoff / sample_rate * np.sinc(2 * cutoff / sample_rate * n)
    lowpass *= np.kaiser(taps, kaiser_beta(STOPBAND))
    angle = 2 * np.pi * centre / sample_rate * n
    real, imag = 2 * lowpass * np.cos(angle), 2 * lowpass * np.sin(angle)
    real.flags.writeable = imag.flags.writeable = False
    return AnalyticKernel(real, imag)
