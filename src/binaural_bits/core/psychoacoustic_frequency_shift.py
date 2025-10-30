from __future__ import annotations

import io
import os
import tempfile
from typing import Tuple, Optional

import librosa
import matplotlib.pyplot as plt
import numpy as np
import plotly.graph_objects as go
import streamlit as st
from pydub import AudioSegment
from scipy.signal import hilbert, butter, sosfilt, stft


def freq_shift_ssb_raw(x: np.ndarray, sr: int, f_shift: float) -> np.ndarray:
    """Single-sideband frequency shifting using analytic signal (Hilbert)."""
    analytic = hilbert(x)
    t = np.arange(x.shape[0], dtype=np.float64) / float(sr)
    y = np.real(analytic * np.exp(1j * 2.0 * np.pi * f_shift * t))
    return y.astype(np.float32)


def freq_shift_psychoacoustic(x: np.ndarray, sr: int, f_shift: float, preserve_bass_hz: float = 150.0) -> np.ndarray:
    """Frequency-shift with low-frequency anchoring below preserve_bass_hz (Hz)."""
    y = freq_shift_ssb_raw(x, sr, f_shift)
    # Low-shelf preserve: replace shifted bass with original bass to avoid phase blur
    if preserve_bass_hz > 0:
        sos_low = butter(4, preserve_bass_hz / (sr / 2), 'low', output='sos')
        bass_orig = sosfilt(sos_low, x)
        bass_shift = sosfilt(sos_low, y)
        y = y - bass_shift + bass_orig
    return y.astype(np.float32)


def subtle_neural_modulation(base_offset_hz: float, sr: int, n: int, depth=0.02, rate_hz=0.2) -> np.ndarray:
    """Micro-LFO around base offset for more organic entrainment."""
    t = np.arange(n) / sr
    return (base_offset_hz * (1.0 + depth * np.sin(2 * np.pi * rate_hz * t))).astype(np.float32)


def apply_timevarying_shift(x: np.ndarray, sr: int, offset_hz_t: np.ndarray, preserve_bass_hz: float = 150.0) -> np.ndarray:
    """Time-varying frequency shift using integrated phase of offset(t)."""
    analytic = hilbert(x)
    phase = 2 * np.pi * np.cumsum(offset_hz_t.astype(np.float64)) / sr
    y = np.real(analytic * np.exp(1j * phase)).astype(np.float32)
    if preserve_bass_hz > 0:
        sos_low = butter(4, preserve_bass_hz / (sr / 2), 'low', output='sos')
        bass_orig = sosfilt(sos_low, x)
        bass_shift = sosfilt(sos_low, y)
        y = y - bass_shift + bass_orig
    return y
