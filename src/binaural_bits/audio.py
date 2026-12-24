"""Reading and writing recordings block by block."""

from __future__ import annotations

from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol, Self

import numpy as np
import soundfile as sf

from binaural_bits.errors import AudioError
from binaural_bits.types import Mono, SampleRate, Seconds, Stereo

BLOCK = 1 << 16


def as_stereo(audio: Mono | Stereo) -> Stereo:
    """Return a ``(2, samples)`` float32 array. One channel is given to both ears."""
    array = np.asarray(audio, dtype=np.float32)
    if array.ndim == 1:
        array = np.broadcast_to(array, (2, array.size))
    elif array.ndim == 2 and array.shape[0] == 1:
        array = np.broadcast_to(array, (2, array.shape[1]))
    if array.ndim != 2 or array.shape[0] != 2:
        raise AudioError(f"expected mono or stereo audio, got an array of shape {np.shape(audio)}")
    return array


class AudioSource(Protocol):
    """Something that can be played from the start, as often as needed."""

    @property
    def sample_rate(self) -> SampleRate: ...

    @property
    def frames(self) -> int: ...

    def blocks(self, size: int = BLOCK) -> Iterator[Stereo]: ...


@dataclass(frozen=True, slots=True, eq=False)
class ArraySource:
    """Audio that is already in memory."""

    audio: Stereo
    sample_rate: SampleRate

    @property
    def frames(self) -> int:
        return int(self.audio.shape[1])

    def blocks(self, size: int = BLOCK) -> Iterator[Stereo]:
        for start in range(0, self.frames, size):
            yield self.audio[:, start : start + size]


@dataclass(frozen=True, slots=True)
class FileSource:
    """A recording on disk: WAV, FLAC, OGG, MP3 and whatever else libsndfile reads."""

    path: Path
    sample_rate: SampleRate
    frames: int

    @classmethod
    def open(cls, path: Path) -> Self:
        if not path.is_file():
            raise AudioError(f"no such file: {path}")
        try:
            info = sf.info(str(path))
        except sf.LibsndfileError as error:
            raise AudioError(f"cannot read {path.name}: {error.error_string}") from error
        if info.channels > 2:
            raise AudioError(f"{path.name} has {info.channels} channels; only mono and stereo are supported")
        if info.frames == 0:
            raise AudioError(f"{path.name} is empty")
        return cls(path, int(info.samplerate), int(info.frames))

    def blocks(self, size: int = BLOCK) -> Iterator[Stereo]:
        try:
            for block in sf.blocks(str(self.path), blocksize=size, dtype="float32", always_2d=True):
                if not np.isfinite(block).all():
                    raise AudioError(f"{self.path.name} contains invalid samples")
                yield as_stereo(block.T)
        except sf.LibsndfileError as error:
            raise AudioError(f"cannot read {self.path.name}: {error.error_string}") from error


def load(source: AudioSource, limit: Seconds | None = None) -> Stereo:
    """Read a source into memory, optionally only its first ``limit`` seconds."""
    wanted = source.frames if limit is None else min(source.frames, int(limit * source.sample_rate))
    parts: list[Stereo] = []
    collected = 0
    for block in source.blocks():
        parts.append(block[:, : wanted - collected])
        collected += parts[-1].shape[1]
        if collected >= wanted:
            break
    return np.concatenate(parts, axis=1) if parts else np.zeros((2, 0), dtype=np.float32)
