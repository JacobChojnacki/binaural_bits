"""Processing stages.

Every stage takes a block of stereo audio and returns a block of the same length.
Stages remember what they need between blocks, so a file of any length is processed
in constant memory and the result does not depend on the block size.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, field, replace
from typing import Protocol

import numpy as np
from scipy import fft

from binaural_bits.beats import BeatPath
from binaural_bits.dsp.kernels import Band, analytic_band
from binaural_bits.errors import ConfigError
from binaural_bits.types import Carrier, ComplexSamples, Decibels, Hertz, SampleRate, Seconds, Split, Stereo

USUAL_LEVEL: Decibels = -30.0
"""Of a quiet tone, when nothing is known about the recording."""
FITTED_LEVELS: tuple[Decibels, Decibels] = (-60.0, -12.0)
SINE_PEAK: Decibels = 3.01
"""How far the peak of a sine lies above its average level."""


class Stage(Protocol):
    """One step of the processing chain."""

    @property
    def latency(self) -> int:
        """Delay between input and output, in samples."""
        ...

    def process(self, block: Stereo) -> Stereo: ...


@dataclass(slots=True)
class BandShifter:
    """Move one band by a different amount in each ear, and leave the rest untouched.

    Writing ``b`` for the band as an analytic signal, each ear receives
    ``x - Re(b) + Re(b * exp(j * phase))``. A phase of zero gives back the input, and
    whatever lies outside the band passes through unchanged.
    """

    beat: BeatPath
    sample_rate: SampleRate
    band: Band = field(default_factory=Band)
    split: Split = Split.SYMMETRIC
    carrier: Carrier = Carrier.STEREO
    shared_gain: float = 1.0
    """Applied to the band when both ears share it."""
    _position: int = field(default=0, init=False)
    _history: Stereo = field(init=False, repr=False)
    _spectra: dict[int, tuple[ComplexSamples, ComplexSamples]] = field(
        default_factory=dict, init=False, repr=False
    )

    def __post_init__(self) -> None:
        kernel = analytic_band(self.band, self.sample_rate)
        self._history = np.zeros((2, kernel.real.size - 1), dtype=np.float32)

    @property
    def latency(self) -> int:
        return analytic_band(self.band, self.sample_rate).delay

    def process(self, block: Stereo) -> Stereo:
        count = block.shape[1]
        padded = np.concatenate((self._history, block), axis=1)
        self._history = padded[:, count:].copy()
        delayed = padded[:, self.latency : self.latency + count]

        real, imag = self._filter(padded)
        rest = delayed - real
        if self.carrier is Carrier.SHARED:
            real, imag = (
                np.broadcast_to(self.shared_gain * part.mean(axis=0), part.shape) for part in (real, imag)
            )

        # The phase is evaluated for the delayed samples, so the beat path starts with the audio.
        times = (np.arange(self._position, self._position + count) - self.latency) / self.sample_rate
        self._position += count
        turns = np.outer(self.split.weights, self.beat.cycles(times)) % 1.0
        angle = (2 * np.pi * turns).astype(np.float32)
        return np.asarray(rest + real * np.cos(angle) - imag * np.sin(angle), dtype=np.float32)

    def _filter(self, padded: Stereo) -> tuple[Stereo, Stereo]:
        """Overlap-save convolution with both kernels, keeping only the valid samples."""
        size = fft.next_fast_len(padded.shape[1], real=True)
        if size not in self._spectra:
            kernel = analytic_band(self.band, self.sample_rate)
            self._spectra = {
                size: (
                    fft.rfft(kernel.real.astype(np.float32), size),
                    fft.rfft(kernel.imag.astype(np.float32), size),
                )
            }
        spectrum = fft.rfft(padded, size, axis=1)
        valid = slice(self._history.shape[1], padded.shape[1])
        real, imag = (
            np.asarray(fft.irfft(spectrum * kernel, size, axis=1)[:, valid], dtype=np.float32)
            for kernel in self._spectra[size]
        )
        return real, imag


@dataclass(frozen=True, slots=True)
class QuietTone:
    """The loudness and the pitch of a tone that is added under a recording."""

    frequency: Hertz = 250.0
    level: Decibels | None = None
    """Peak level, where 0 dB is the loudest sound that a file can hold. Without one, the tone
    becomes as loud as the recording is around its pitch."""

    def __post_init__(self) -> None:
        if not 60.0 <= self.frequency <= 1400.0:
            raise ConfigError("the tone must be between 60 and 1400 Hz, where the ears follow fine timing")
        if self.level is not None and not -80.0 <= self.level <= -6.0:
            raise ConfigError("the tone level must be between -80 and -6 dB")

    @property
    def amplitude(self) -> float:
        return float(10 ** ((USUAL_LEVEL if self.level is None else self.level) / 20))

    def beside(self, music: Decibels | None) -> QuietTone:
        """The same tone, as loud as music of this level."""
        if self.level is not None or music is None:
            return self
        return replace(self, level=float(np.clip(music + SINE_PEAK, *FITTED_LEVELS)))


@dataclass(slots=True)
class ToneAdder:
    """Add one steady tone to each ear, a beat apart, and leave the recording as it is."""

    beat: BeatPath
    sample_rate: SampleRate
    tone: QuietTone = field(default_factory=QuietTone)
    split: Split = Split.SYMMETRIC
    _position: int = field(default=0, init=False)

    @property
    def latency(self) -> int:
        return 0

    def process(self, block: Stereo) -> Stereo:
        times = np.arange(self._position, self._position + block.shape[1]) / self.sample_rate
        self._position += block.shape[1]
        turns = self.tone.frequency * times + np.outer(self.split.weights, self.beat.cycles(times))
        added = self.tone.amplitude * np.sin(2 * np.pi * (turns % 1.0))
        return np.asarray(block + added, dtype=np.float32)


@dataclass(slots=True)
class Pulse:
    """Make both ears louder and quieter together, at the beat frequency.

    Unlike a binaural beat, this is present in the sound itself, so it also works on
    loudspeakers.
    """

    beat: BeatPath
    sample_rate: SampleRate
    depth: float
    delay: int = 0
    """Latency of the stages before this one."""
    _position: int = field(default=0, init=False)

    def __post_init__(self) -> None:
        self._position = -self.delay
        if not 0.0 <= self.depth <= 1.0:
            raise ConfigError("the pulse depth must be between 0 and 1")

    @property
    def latency(self) -> int:
        return 0

    def process(self, block: Stereo) -> Stereo:
        times = np.arange(self._position, self._position + block.shape[1]) / self.sample_rate
        self._position += block.shape[1]
        swing = (1 - np.cos(2 * np.pi * (self.beat.cycles(times) % 1.0))) / 2
        return np.asarray(block * (1 - self.depth * swing), dtype=np.float32)


@dataclass(slots=True)
class Fade:
    """Fade in at the start and out at the end, to avoid clicks."""

    total: int
    sample_rate: SampleRate
    duration: Seconds = 0.02
    delay: int = 0
    """Latency of the stages before this one."""
    _position: int = field(default=0, init=False)

    def __post_init__(self) -> None:
        self._position = -self.delay

    @property
    def latency(self) -> int:
        return 0

    def process(self, block: Stereo) -> Stereo:
        length = max(1, min(int(self.duration * self.sample_rate), self.total // 2))
        index = np.arange(self._position, self._position + block.shape[1])
        self._position += block.shape[1]
        edge = np.clip(np.minimum(index, self.total - 1 - index) / length, 0.0, 1.0)
        return np.asarray(block * np.sin(np.pi / 2 * edge) ** 2, dtype=np.float32)


@dataclass(slots=True)
class Chain:
    """Stages applied one after another. A chain is itself a stage."""

    stages: Sequence[Stage]

    @property
    def latency(self) -> int:
        return sum(stage.latency for stage in self.stages)

    def process(self, block: Stereo) -> Stereo:
        for stage in self.stages:
            block = stage.process(block)
        return block
