"""Names for the quantities that travel through the package."""

from __future__ import annotations

from enum import StrEnum

import numpy as np
from numpy.typing import NDArray

type Hertz = float
type Seconds = float
type Decibels = float
type SampleRate = int

type Mono = NDArray[np.float32]
"""One channel, shape ``(samples,)``."""

type Stereo = NDArray[np.float32]
"""Two channels, shape ``(2, samples)``: left ear first, right ear second."""

type Samples = NDArray[np.float64]
type ComplexSamples = NDArray[np.complex128]


class Split(StrEnum):
    """Which ear receives the frequency shift."""

    SYMMETRIC = "symmetric"
    """Half down on the left, half up on the right. The overall pitch stays where it was."""

    LEFT = "left"
    RIGHT = "right"

    @property
    def weights(self) -> tuple[float, float]:
        """Share of the beat frequency added to the left and to the right ear."""
        return {Split.SYMMETRIC: (-0.5, 0.5), Split.LEFT: (-1.0, 0.0), Split.RIGHT: (0.0, 1.0)}[self]


class Method(StrEnum):
    """Where the beat comes from."""

    SHIFT = "shift"
    """The recording itself is shifted, by a different amount in each ear."""

    TONE = "tone"
    """A quiet tone is added under the recording, which stays as it was."""


class Carrier(StrEnum):
    """What the two ears hear inside the shifted band."""

    STEREO = "stereo"
    """Each ear keeps its own channel. Sounds panned to one side do not beat."""

    SHARED = "shared"
    """Both ears receive the same mid signal, so everything in the band beats."""
