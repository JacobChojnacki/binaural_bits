"""How the beat frequency develops over time."""

from __future__ import annotations

from dataclasses import dataclass
from itertools import pairwise
from typing import Self

import numpy as np

from binaural_bits.errors import ConfigError
from binaural_bits.types import Hertz, Samples, Seconds

MAX_BEAT_HZ: Hertz = 40.0


@dataclass(frozen=True, slots=True)
class BeatPath:
    """Beat frequency as straight lines between ``(time, frequency)`` points.

    One point is a constant beat. Before the first point and after the last one the
    frequency stays constant. The phase is the exact integral of the frequency, so it is
    the same however the audio is cut into blocks, and it does not drift in long files.
    """

    points: tuple[tuple[Seconds, Hertz], ...]

    def __post_init__(self) -> None:
        if not self.points:
            raise ConfigError("a beat path needs at least one point")
        for time, beat in self.points:
            if not (np.isfinite(time) and np.isfinite(beat)):
                raise ConfigError("times and beat frequencies must be finite numbers")
            if not 0.0 <= beat <= MAX_BEAT_HZ:
                raise ConfigError(f"beat frequency must be between 0 and {MAX_BEAT_HZ:g} Hz, got {beat:g}")
        if self.points[0][0] < 0 or any(b[0] <= a[0] for a, b in pairwise(self.points)):
            raise ConfigError("times in a beat path must start at 0 or later and increase")

    @classmethod
    def constant(cls, beat_hz: Hertz) -> Self:
        return cls(((0.0, beat_hz),))

    @classmethod
    def glide(cls, start_hz: Hertz, end_hz: Hertz, duration: Seconds) -> Self:
        return cls(((0.0, start_hz), (duration, end_hz)))

    @classmethod
    def parse(cls, text: str, duration: Seconds) -> Self:
        """Read ``"10"`` (constant) or ``"14:8:4"`` (evenly spaced over ``duration``)."""
        try:
            values = [float(part) for part in text.split(":")]
        except ValueError as error:
            raise ConfigError(f"cannot read the beat {text!r}; write 10 or 14:6") from error
        if len(values) == 1:
            return cls.constant(values[0])
        times = np.linspace(0.0, duration, len(values))
        return cls(tuple(zip(times.tolist(), values, strict=True)))

    def frequency(self, times: Samples) -> Samples:
        knots, beats = self._arrays()
        return np.interp(times, knots, beats)

    def cycles(self, times: Samples) -> Samples:
        """Number of beat cycles completed since time zero."""
        knots, beats = self._arrays()
        steps = np.diff(knots)
        done = np.concatenate(([0.0], np.cumsum(steps * (beats[1:] + beats[:-1]) / 2))) + beats[0] * knots[0]
        slopes = np.append(np.diff(beats) / steps, 0.0)
        index = np.clip(np.searchsorted(knots, times, side="right") - 1, 0, None)
        elapsed = times - knots[index]
        slope = np.where(times < knots[0], 0.0, slopes[index])
        return np.asarray(done[index] + beats[index] * elapsed + slope * elapsed**2 / 2, dtype=np.float64)

    def _arrays(self) -> tuple[Samples, Samples]:
        table = np.asarray(self.points, dtype=np.float64)
        return table[:, 0], table[:, 1]
