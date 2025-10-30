from __future__ import annotations

from binaural_bits.utils.dsp import normalize_peak
import numpy as np


def synthetic_spatialize(stereo: np.ndarray, sr: int, angle_deg: float = 15.0, crossfeed: float = 0.12, delay_ms: float = 0.25) -> np.ndarray:
    """Very lightweight spatialization: small interaural delay + crossfeed.
    This is *not* a true HRTF but adds some width and externalization.
    """
    n = stereo.shape[-1]
    out = stereo.copy()
    delay = int(sr * delay_ms / 1000.0)
    if delay > 0 and delay < n:
        # Interaural time difference
        L = np.pad(out[0], (delay, 0))[:n]
        R = np.pad(out[1], (0, delay))[delay:delay + n]
        out = np.stack([L, R], axis=0)
    # Gentle crossfeed
    out[0] = (out[0] + crossfeed * out[1]).astype(np.float32)
    out[1] = (out[1] + crossfeed * out[0]).astype(np.float32)
    return normalize_peak(out, 0.98)
