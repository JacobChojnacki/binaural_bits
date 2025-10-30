from __future__ import annotations

import os
import tempfile
from typing import Tuple, Optional

import librosa
import matplotlib.pyplot as plt
import numpy as np
import streamlit as st

from binaural_bits.config.constants import (NEURAL_PRESETS, EEG_PRESETS)
from binaural_bits.core.psychoacoustic_frequency_shift import (
    freq_shift_psychoacoustic,
    apply_timevarying_shift
)
from binaural_bits.tools.visualizations import (plot_spectrogram, plot_fft)
from binaural_bits.utils.dsp import (
    soft_clip_stereo,
    normalize_peak,
    fade_in_out,
    export_audio)
from binaural_bits.utils.perceptual_mix import (
    spectral_tilt,
    perceptual_normalize,
    isochronic_modulation)
from binaural_bits.utils.spatialization import synthetic_spatialize

# Ensure Matplotlib works in Streamlit without global style changes
plt.rcParams.update({
    "figure.autolayout": True,
})

# ---------- Caching ----------
@st.cache_data(show_spinner=False)
def load_audio(file_bytes: bytes, sr_target: Optional[int] = None) -> Tuple[np.ndarray, int]:
    """Load audio from bytes to stereo float32 array in [-1, 1], return (audio[2, n], sr).
    If mono, duplicate to stereo. Uses librosa for robust decoding.
    """
    with tempfile.NamedTemporaryFile(delete=False, suffix=".bin") as tmp:
        tmp.write(file_bytes)
        tmp.flush()
        path = tmp.name
    try:
        y, sr = librosa.load(path, sr=sr_target, mono=False)
        if y.ndim == 1:
            y = np.stack([y, y], axis=0)
        elif y.shape[0] == 1:
            y = np.repeat(y, 2, axis=0)
        y = y.astype(np.float32)
        return y, sr
    finally:
        try:
            os.remove(path)
        except Exception:
            pass

@st.cache_data(show_spinner=False)
def load_youtube_audio(youtube_url: str, sr_target: Optional[int] = None) -> Tuple[np.ndarray, int]:
    """Download the best audio with yt_dlp, then load via librosa. Returns stereo float32 and sr."""
    import yt_dlp
    with tempfile.TemporaryDirectory() as td:
        outtmpl = os.path.join(td, "%(title)s.%(ext)s")
        ydl_opts = {
            "format": "bestaudio/best",
            "outtmpl": outtmpl,
            "quiet": True,
            "noprogress": True,
            "postprocessors": [
                {"key": "FFmpegExtractAudio", "preferredcodec": "wav", "preferredquality": "192"}
            ],
        }
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(youtube_url, download=True)
            wav_path = os.path.splitext(ydl.prepare_filename(info))[0] + ".wav"
            with open(wav_path, "rb") as f:
                data = f.read()
    return load_audio(data, sr_target=sr_target)


# ---------- UI ----------
st.set_page_config(page_title="Binaural Beats Generator (Enhanced)", page_icon="🎧", layout="wide")
st.title("🎧 Binaural Beats Generator — Enhanced")
st.markdown("Upload a track or paste a YouTube link, pick a neural state, and generate high-fidelity binaural audio.")

with st.sidebar:
    st.header("Input")
    input_mode = st.radio("Source", ["Upload file", "YouTube URL"], horizontal=True)
    uploaded = None
    yt_url = None
    if input_mode == "Upload file":
        uploaded = st.file_uploader("Audio file (.mp3/.wav/.m4a/.flac/.ogg/.aac)", type=["mp3", "wav", "m4a", "flac", "ogg", "aac"])
    else:
        yt_url = st.text_input("YouTube URL", placeholder="https://www.youtube.com/watch?v=...")

    st.header("Neural Targeting")
    session_preset = st.selectbox("Neural State Preset", list(NEURAL_PRESETS.keys()), index=2)
    preset_name = st.selectbox("EEG band (manual)", [p.name for p in EEG_PRESETS], index=2)
    preset = next(p for p in EEG_PRESETS if p.name == preset_name)

    # Offset selection: either preset or manual fine-tune
    base_offset_hz = st.slider(
        f"Δf for {preset.name} ({preset.band}) [Hz]",
        min_value=float(preset.min_hz),
        max_value=float(preset.max_hz),
        value=float(NEURAL_PRESETS[session_preset] if preset.name != "Beta" else max(min(NEURAL_PRESETS[session_preset], preset.max_hz), preset.min_hz)),
        step=0.1,
    )

    mix_ratio = st.slider("Effect mix (right channel)", 0.0, 1.0, 1.0, 0.05,
                          help="0 = original right only, 1 = fully shifted; in-between blends both")

    st.header("Advanced")
    sr_target = st.selectbox("Target sample rate", [22050, 32000, 44100, 48000], index=2)
    do_fft = st.checkbox("Show FFT before/after", value=True)
    do_spec = st.checkbox("Show spectrograms (interactive)", value=False)

    st.subheader("Dynamic Modulation")
    do_micro_lfo = st.checkbox("Subtle neural micro-LFO (organic)", value=True)
    micro_depth = st.slider("Micro-LFO depth", 0.0, 0.1, 0.02, 0.005, disabled=not do_micro_lfo)
    micro_rate = st.slider("Micro-LFO rate [Hz]", 0.05, 0.5, 0.2, 0.05, disabled=not do_micro_lfo)

    do_bpm_mod = st.checkbox("BPM-aware modulation (experimental)")
    bpm_depth = st.slider("BPM modulation depth", 0.0, 0.5, 0.1, 0.01, disabled=not do_bpm_mod)

    st.subheader("Enhancements")
    preserve_bass_hz = st.slider("Bass preserve cutoff [Hz]", 0, 300, 150, 10)
    apply_tilt = st.checkbox("Spectral tilt compensation", value=True)
    apply_lufs = st.checkbox("Perceptual loudness normalize (approx)", value=True)
    use_isochronic = st.checkbox("Add Isochronic Pulsation Layer (mono-friendly)", value=False)
    spatialize = st.checkbox("3D Spatialization (synthetic)", value=False)

    st.subheader("Export")
    export_fmt = st.selectbox("Export format", ["wav", "mp3"], index=0)

col1, col2 = st.columns([1, 1])

# ---------- Load audio ----------
audio = None
sr = sr_target
if input_mode == "Upload file" and uploaded is not None:
    try:
        audio, sr = load_audio(uploaded.read(), sr_target=sr_target)
    except Exception as e:
        st.error(f"Failed to load audio: {e}")
elif input_mode == "YouTube URL" and yt_url:
    try:
        with st.spinner("Downloading audio..."):
            audio, sr = load_youtube_audio(yt_url, sr_target=sr_target)
    except Exception as e:
        st.error(f"Failed to download/load YouTube audio: {e}")

if audio is not None:
    L, R = audio[0].copy(), audio[1].copy()

    st.success(f"Loaded audio: {audio.shape[1]/sr:.1f} s, SR={sr} Hz")
    st.audio(export_audio(audio, sr, "wav"), format="audio/wav")

    if do_fft:
        with col1:
            st.subheader("Before — Left/Right FFT")
            plot_fft(L, sr, "Left channel (original)")
            plot_fft(R, sr, "Right channel (original)")
    if do_spec:
        with col1:
            st.subheader("Before — Spectrogram (mono)*)")
            plot_spectrogram(0.5 * (L + R), sr, "Original (mono fold)")

    # Optional BPM detection
    bpm_est = None
    if do_bpm_mod:
        try:
            mono = 0.5 * (L + R)
            tempo = librosa.beat.tempo(y=mono, sr=sr, aggregate=None)
            bpm_est = float(np.median(tempo)) if tempo.size else None
            if bpm_est:
                st.info(f"Estimated BPM ≈ {bpm_est:.1f}")
            else:
                st.warning("BPM estimation inconclusive.")
        except Exception as e:
            st.warning(f"BPM estimation failed: {e}")

    # Build time-varying offset
    n = len(R)
    offset_t = np.full(n, base_offset_hz, dtype=np.float32)
    if do_micro_lfo:
        offset_t *= (1.0 + micro_depth * np.sin(2 * np.pi * micro_rate * (np.arange(n)/sr))).astype(np.float32)
    if do_bpm_mod and bpm_est is not None:
        fb = bpm_est / 60.0
        offset_t *= (1.0 + bpm_depth * np.sin(2 * np.pi * fb * (np.arange(n)/sr))).astype(np.float32)

    # Apply shifting with bass preservation
    if np.allclose(offset_t, offset_t[0]):
        R_shift = freq_shift_psychoacoustic(R, sr, float(offset_t[0]), preserve_bass_hz=float(preserve_bass_hz))
    else:
        R_shift = apply_timevarying_shift(R, sr, offset_t, preserve_bass_hz=float(preserve_bass_hz))

    # Optional isochronic modulation (applied post-shift)
    if use_isochronic:
        R_shift = isochronic_modulation(R_shift, sr, freq_hz=float(base_offset_hz), depth=0.45)

    # Perceptual sweetening on shifted channel
    if apply_tilt:
        R_shift = spectral_tilt(R_shift, sr, gain_db_per_oct=-1.5)
    if apply_lufs:
        R_shift = perceptual_normalize(R_shift, target_rms=0.05)

    # Blend per mix ratio
    R_out = (1.0 - mix_ratio) * R + mix_ratio * R_shift
    out = np.stack([L, R_out], axis=0)

    # Optional lightweight spatialization
    if spatialize:
        out = synthetic_spatialize(out, sr, angle_deg=15.0, crossfeed=0.12, delay_ms=0.25)

    # Safety: fade, normalize, clip
    out = fade_in_out(out, sr, ms=12.0)
    out = normalize_peak(out, target_peak=0.985)
    out = soft_clip_stereo(out, ceiling=0.985)

    st.success("Done. Preview the processed audio below.")
    st.audio(export_audio(out, sr, "wav"), format="audio/wav")

    if do_fft:
        with col2:
            st.subheader("After — Left/Right FFT")
            plot_fft(out[0], sr, "Left channel (unchanged)")
            plot_fft(out[1], sr, f"Right channel (shifted by ~{base_offset_hz:.1f} Hz)")
    if do_spec:
        with col2:
            st.subheader("After — Spectrogram (mono)*)")
            plot_spectrogram(0.5 * (out[0] + out[1]), sr, "Processed (mono fold)")

    # Download
    st.subheader("Export")
    try:
        blob = export_audio(out, sr, export_fmt)
        st.download_button(
            label=f"Download processed audio ({export_fmt.upper()})",
            data=blob,
            file_name=f"binaural_enhanced_{int(base_offset_hz)}Hz.{export_fmt}",
            mime="audio/wav" if export_fmt == "wav" else "audio/mpeg",
        )
    except Exception as e:
        st.error(f"Export failed: {e}. If exporting to MP3, ensure FFmpeg is installed and on PATH.")

else:
    st.info("Upload a file or paste a YouTube URL to begin.")

# ---------- Footer ----------
st.caption(
    "Binaural beats work best on stereo headphones. Use responsibly; not a medical device.")
