from __future__ import annotations

import io

import numpy as np
from pydub import AudioSegment

from binaural_bits.config import NEURAL_PRESETS, EEGPreset, EEG_PRESETS


def soft_clip_stereo(x: np.ndarray, ceiling: float = 0.985) -> np.ndarray:
    """Softly limit to prevent clipping, stereo x shape (2, n)."""
    m = float(np.max(np.abs(x))) + 1e-12
    if m <= ceiling:
        return x.astype(np.float32)
    return (x / m * ceiling).astype(np.float32)


def normalize_peak(x: np.ndarray, target_peak: float = 0.98) -> np.ndarray:
    peak = float(np.max(np.abs(x))) + 1e-9
    return (x / peak * target_peak).astype(np.float32)


def fade_in_out(stereo: np.ndarray, sr: int, ms: float = 10.0) -> np.ndarray:
    n = stereo.shape[-1]
    w = int(sr * ms / 1000.0)
    if w <= 0 or w * 2 >= n:
        return stereo
    ramp = np.linspace(0.0, 1.0, w, dtype=np.float32)
    env = np.ones(n, dtype=np.float32)
    env[:w] = ramp
    env[-w:] = ramp[::-1]
    return (stereo * env[None, :]).astype(np.float32)


def stereo_to_segment(audio: np.ndarray, sr: int) -> AudioSegment:
    y16 = (np.clip(audio, -1.0, 1.0) * 32767.0).astype(np.int16)
    interleaved = y16.T.reshape(-1)
    seg = AudioSegment(
        data=interleaved.tobytes(),
        sample_width=2,
        frame_rate=sr,
        channels=2,
    )
    return seg


def export_audio(audio: np.ndarray, sr: int, fmt: str) -> bytes:
    seg = stereo_to_segment(audio, sr)
    out_buffer = io.BytesIO()
    fmt = fmt.lower()
    if fmt == "wav":
        seg.export(out_buffer, format="wav")
    elif fmt == "mp3":
        seg.export(out_buffer, format="mp3", bitrate="192k")
    else:
        raise ValueError("Unsupported format: " + fmt)
    return out_buffer.getvalue()
