from __future__ import annotations
import io
import os
import tempfile
from dataclasses import dataclass
from typing import Tuple, Optional

import numpy as np
import streamlit as st
import librosa
import soundfile as sf
from scipy.signal import hilbert, butter, sosfilt, stft
from pydub import AudioSegment
import matplotlib.pyplot as plt
import plotly.graph_objects as go

# ---------- Data Models ----------
@dataclass
class EEGPreset:
    name: str
    band: str
    default_hz: float
    min_hz: float
    max_hz: float

EEG_PRESETS = [
    EEGPreset("Delta", "0.5–4 Hz", 2.0, 0.5, 4.0),
    EEGPreset("Theta", "4–8 Hz", 6.0, 4.0, 8.0),
    EEGPreset("Alpha", "8–12 Hz", 10.0, 8.0, 12.0),
    EEGPreset("Beta", "12–30 Hz", 15.0, 12.0, 30.0),
]

NEURAL_PRESETS = {
    "Deep Sleep (Delta)": 2.5,
    "Meditation (Theta)": 6.0,
    "Focus (Alpha)": 10.5,
    "Alertness (Beta)": 18.0,
    "Peak Flow (Gamma)": 38.0,
}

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
    """Download best audio with yt_dlp, then load via librosa. Returns stereo float32 and sr."""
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

# ---------- DSP Utilities ----------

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

# ---------- Psychoacoustic Frequency Shifting ----------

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

# ---------- Perceptual Mix Utilities ----------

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

# ---------- Lightweight Spatialization (Synthetic HRTF / Crossfeed) ----------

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

# ---------- Visualization ----------

def plot_fft(signal: np.ndarray, sr: int, title: str):
    n = len(signal)
    win = np.hanning(n)
    X = np.fft.rfft(signal * win)
    freqs = np.fft.rfftfreq(n, d=1.0 / sr)
    mag = np.abs(X) + 1e-12
    plt.figure(figsize=(7, 3))
    plt.semilogy(freqs, mag)
    plt.xlim(0, 2000)
    plt.xlabel("Frequency [Hz]")
    plt.ylabel("Magnitude")
    plt.title(title)
    st.pyplot(plt.gcf())
    plt.close()


def plot_spectrogram(x: np.ndarray, sr: int, title: str):
    f, t, Zxx = stft(x, fs=sr, nperseg=1024, noverlap=768)
    fig = go.Figure(data=go.Heatmap(
        x=t, y=f, z=20 * np.log10(np.abs(Zxx) + 1e-9), colorscale="Viridis"))
    fig.update_layout(title=title, xaxis_title="Time [s]", yaxis_title="Freq [Hz]", yaxis_type="log")
    st.plotly_chart(fig, use_container_width=True)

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
