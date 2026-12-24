"""The inner ear as a bank of overlapping filters."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from scipy.signal import lfilter

from binaural_bits.types import ComplexSamples, Hertz, SampleRate, Samples


def erb(frequency: Hertz | Samples) -> Samples:
    """Width of the ear's filter at a given frequency (Glasberg and Moore, 1990)."""
    return np.asarray(24.7 * (4.37e-3 * np.asarray(frequency) + 1.0))


def erb_space(low: Hertz, high: Hertz, count: int) -> Samples:
    """Frequencies placed at equal steps along the inner ear."""
    ends = 21.4 * np.log10(4.37e-3 * np.array([low, high]) + 1.0)
    return np.asarray((10 ** (np.linspace(ends[0], ends[1], count) / 21.4) - 1.0) / 4.37e-3)


@dataclass(frozen=True, slots=True)
class Gammatone:
    """One fourth-order gammatone filter with a complex output.

    The magnitude of the output is the envelope, its angle is the fine timing.
    """

    centre: Hertz
    sample_rate: SampleRate

    def __call__(self, signal: Samples) -> ComplexSamples:
        # A gammatone of order 4 is a one-pole filter applied four times. The factor
        # 1.019 makes its bandwidth equal to one ERB.
        decay = np.exp(-2 * np.pi * 1.019 * float(erb(self.centre)) / self.sample_rate)
        pole = decay * np.exp(2j * np.pi * self.centre / self.sample_rate)
        out = 2 * (1 - decay) ** 4 * signal.astype(np.complex128)
        for _ in range(4):
            out = lfilter([1.0], [1.0, -pole], out)
        return np.asarray(out, dtype=np.complex128)
