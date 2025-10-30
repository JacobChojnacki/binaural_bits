from __future__ import annotations

import matplotlib.pyplot as plt
import numpy as np
import plotly.graph_objects as go
import streamlit as st
from scipy.signal import stft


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
