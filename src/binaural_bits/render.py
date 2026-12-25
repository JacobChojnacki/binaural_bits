"""Turn a recording into the same recording with a binaural beat."""

from __future__ import annotations

from collections.abc import Callable, Iterator
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Self

import numpy as np
import soundfile as sf

from binaural_bits.audio import BLOCK, ArraySource, AudioSource
from binaural_bits.beats import BeatPath
from binaural_bits.dsp.kernels import Band
from binaural_bits.dsp.stages import BandShifter, Chain, Fade, Pulse, QuietTone, Stage, ToneAdder
from binaural_bits.errors import AudioError
from binaural_bits.survey import Survey
from binaural_bits.types import Carrier, Decibels, SampleRate, Seconds, Split, Stereo

CEILING = 0.98
SUBTYPES = {".wav": "PCM_24", ".flac": "PCM_24", ".ogg": None, ".mp3": None}

type Progress = Callable[[float], None]


@dataclass(frozen=True, slots=True)
class RenderConfig:
    """Everything that decides how the result sounds."""

    beat: BeatPath
    band: Band = field(default_factory=Band)
    split: Split = Split.SYMMETRIC
    carrier: Carrier = Carrier.STEREO
    pulse: float = 0.0
    fade: Seconds = 0.02
    tone: QuietTone | None = None
    """When set, the beat comes from this tone, and the recording itself is not shifted."""

    shared_gain: float | None = None
    """For a shared carrier. Without one, the band stays as loud as it was in stereo."""

    def fitted(self, source: AudioSource) -> Self:
        """Fill in what depends on the recording. Reads it once, and only if that is needed."""
        tone = self.tone
        if tone is not None and tone.level is None:
            pitch = tone.frequency
            return replace(
                self, tone=tone.beside(Survey.of(source, pitch, self.band.low, self.band.high).level)
            )
        if tone is None and self.carrier is Carrier.SHARED and self.shared_gain is None:
            self.band.check(source.sample_rate)
            survey = Survey.of(source, QuietTone().frequency, self.band.low, self.band.high)
            return replace(self, shared_gain=survey.shared_gain)
        return self

    def chain(self, sample_rate: SampleRate, frames: int) -> Chain:
        first: Stage
        if self.tone is None:
            first = BandShifter(
                self.beat, sample_rate, self.band, self.split, self.carrier, self.shared_gain or 1.0
            )
        else:
            first = ToneAdder(self.beat, sample_rate, self.tone, self.split)
        stages: list[Stage] = [first]
        if self.pulse > 0:
            stages.append(Pulse(self.beat, sample_rate, self.pulse, delay=first.latency))
        if self.fade > 0:
            stages.append(Fade(frames, sample_rate, self.fade, delay=first.latency))
        return Chain(stages)


@dataclass(frozen=True, slots=True)
class RenderReport:
    frames: int
    sample_rate: SampleRate
    peak: float
    gain: float
    """Applied to both ears alike. Below 1 only if the result would have clipped."""

    @property
    def gain_db(self) -> Decibels:
        return float(20 * np.log10(self.gain))


def stream(source: AudioSource, config: RenderConfig, block: int = BLOCK) -> Iterator[Stereo]:
    """Process a source block by block. The output is aligned with the input and equally long."""
    chain = config.fitted(source).chain(source.sample_rate, source.frames)
    skip = chain.latency
    for piece in source.blocks(block):
        out = chain.process(piece)
        yield out[:, skip:]
        skip = max(0, skip - out.shape[1])
    # Push the samples still inside the filters out with silence.
    remaining = chain.latency
    while remaining > 0:
        size = min(block, remaining)
        out = chain.process(np.zeros((2, size), dtype=np.float32))
        yield out[:, skip:]
        skip = max(0, skip - size)
        remaining -= size


def render(source: AudioSource, config: RenderConfig) -> ArraySource:
    """Process a source in memory."""
    audio = np.concatenate(list(stream(source, config)), axis=1)
    peak = float(np.max(np.abs(audio), initial=0.0))
    return ArraySource(audio * np.float32(min(1.0, CEILING / max(peak, 1e-9))), source.sample_rate)


def render_file(
    source: AudioSource,
    config: RenderConfig,
    target: Path,
    *,
    overwrite: bool = False,
    progress: Progress | None = None,
) -> RenderReport:
    """Process a source into a file in constant memory.

    The first pass writes the result as it is. A second pass runs only if the first one
    would have clipped, and turns both ears down by the same amount.
    """
    suffix = target.suffix.lower()
    if suffix not in SUBTYPES:
        raise AudioError(f"cannot write {suffix or 'a file without a suffix'}; use {', '.join(SUBTYPES)}")
    if target.exists() and not overwrite:
        raise AudioError(f"{target} already exists; pass --force to replace it")
    if not target.parent.is_dir():
        raise AudioError(f"no such folder: {target.parent}")

    config = config.fitted(source)  # once, although the file may be written twice
    # Written under a temporary name, so an interrupted run leaves no half-finished result,
    # and the source is safe even if it is the file being replaced.
    draft = target.with_name(f".{target.stem}.part{suffix}")
    try:
        gain = 1.0
        peak = _write(source, config, draft, gain, progress)
        if peak > CEILING:
            gain = CEILING / peak
            _write(source, config, draft, gain, progress)
        draft.replace(target)
    except sf.LibsndfileError as error:
        raise AudioError(f"cannot write {target.name}: {error.error_string}") from error
    finally:
        draft.unlink(missing_ok=True)
    return RenderReport(source.frames, source.sample_rate, peak * gain, gain)


def _write(
    source: AudioSource, config: RenderConfig, path: Path, gain: float, progress: Progress | None
) -> float:
    peak, written = 0.0, 0
    with sf.SoundFile(
        str(path), "w", samplerate=source.sample_rate, channels=2, subtype=SUBTYPES[path.suffix.lower()]
    ) as file:
        for block in stream(source, config):
            peak = max(peak, float(np.max(np.abs(block), initial=0.0)))
            file.write((block * np.float32(gain)).T)
            written += block.shape[1]
            if progress is not None:
                progress(written / source.frames)
    return peak
