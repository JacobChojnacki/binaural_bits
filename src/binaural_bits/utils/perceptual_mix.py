from __future__ import annotations

import numpy as np

from binaural_bits.config import NEURAL_PRESETS, EEGPreset, EEG_PRESETS


def spectral_tilt(x: np.ndarray, sr: int, gain_db_per_oct: float = -1.5) -> np.ndarray:
    """Apply gentle spectral tilt (approx) to rebalance brightness after shifting."""
    n = x.shape[0]
    X = np.fft.rfft(x)
    freqs = np.fft.rfftfreq(n, 1.0 / sr)
    # Avoid zero; reference 1 kHz
    ref = 1000.0
    with np.errstate(divide='ignore', invalid='ignore'):
        tilt = (np.maximum(freqs, 1.0) / ref) ** (gain_db_per_oct / 6.0)
    Y = X * tilt
    y = np.fft.irfft(Y, n)
    return y.astype(np.float32)


def perceptual_normalize(x: np.ndarray, target_rms: float = 0.05) -> np.ndarray:
    rms = float(np.sqrt(np.mean(x ** 2))) + 1e-12
    return (x * (target_rms / rms)).astype(np.float32)


def isochronic_modulation(x: np.ndarray, sr: int, freq_hz: float, depth: float = 0.5) -> np.ndarray:
    t = np.arange(x.shape[0]) / sr
    env = (1 - depth) + depth * (0.5 * (1 + np.sin(2 * np.pi * freq_hz * t)))
    return (x * env.astype(np.float32)).astype(np.float32)
