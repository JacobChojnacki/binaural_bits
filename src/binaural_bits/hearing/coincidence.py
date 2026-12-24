"""Comparing the two ears, as the brainstem does.

The model follows Jeffress (1948): cells fire most when signals from both ears arrive at
the same moment, and each cell is tuned to a different delay between the ears. The loss
of fine timing at high frequencies follows Breebaart et al. (2001).
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from scipy.signal import butter, lfilter, sosfilt

from binaural_bits.hearing.filterbank import Gammatone, erb_space
from binaural_bits.types import Hertz, SampleRate, Samples, Seconds, Stereo


@dataclass(frozen=True, slots=True, eq=False)
class CoincidenceMap:
    """Activity of the model, shape ``(bands, delays, times)``, scaled to at most 1."""

    activity: Samples
    frequencies: Samples
    delays: Samples
    times: Samples


@dataclass(frozen=True, slots=True)
class CoincidenceModel:
    low: Hertz = 80.0
    high: Hertz = 2500.0
    bands: int = 40
    max_delay: Seconds = 1e-3
    delay_steps: int = 21
    integration: Seconds = 0.01
    hop: Seconds = 0.005

    def __call__(self, audio: Stereo, sample_rate: SampleRate) -> CoincidenceMap:
        frequencies = erb_space(self.low, self.high, self.bands)
        limit = round(self.max_delay * sample_rate)
        shifts = np.unique(np.linspace(-limit, limit, self.delay_steps).round().astype(int))
        step = max(1, int(self.hop * sample_rate))
        keep = np.arange(limit, audio.shape[1] - limit, step)
        smooth = np.exp(-1 / (self.integration * sample_rate))
        activity = np.zeros((self.bands, shifts.size, keep.size))

        for row, centre in enumerate(frequencies):
            left, right = (self._nerve(channel, centre, sample_rate) for channel in audio)
            energy = np.sqrt(self._leaky(left**2, smooth)[keep] * self._leaky(right**2, smooth)[keep])
            for column, shift in enumerate(shifts):
                product = left * np.roll(right, shift)
                activity[row, column] = self._leaky(product, smooth)[keep] / np.maximum(energy, 1e-12)
        return CoincidenceMap(activity, frequencies, shifts / sample_rate, keep / sample_rate)

    @staticmethod
    def _nerve(signal: Samples | np.ndarray, centre: Hertz, sample_rate: SampleRate) -> Samples:
        """Firing rate of the auditory nerve: half-wave rectified, with limited timing precision."""
        fired = np.maximum(Gammatone(centre, sample_rate)(signal).real, 0.0)
        return np.asarray(sosfilt(butter(5, 770.0, fs=sample_rate, output="sos"), fired))

    @staticmethod
    def _leaky(signal: Samples, smooth: float) -> Samples:
        return np.asarray(lfilter([1 - smooth], [1.0, -smooth], signal))
