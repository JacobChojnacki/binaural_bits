# binaural_bits


# 🎧 Binaural Bits

**AI-powered binaural beats generator and neural audio interface**

Binaural Bits transforms any audio track into a **high-fidelity brainwave entrainment experience**.
It leverages **Hilbert-based single-sideband frequency shifting (SSB)**, **psychoacoustic bass anchoring**,
and **biologically-inspired micro-modulation** to generate phase-coherent binaural or isochronic beats aligned
with EEG frequency bands (Delta, Theta, Alpha, Beta, Gamma).

The project is implemented in **Python**, runs via **Streamlit**, and is designed for both **research and practical relaxation use**.

---

## 🧠 Overview

Binaural Bits applies controlled frequency offsets between the left and right audio channels using
a **complex analytic signal model** (Hilbert transform).
This offset (Δf) produces perceptual **binaural beats**, corresponding to specific neural rhythms:

| EEG Band | Frequency (Hz) | Associated Mental State |
|-----------|----------------|-------------------------|
| Delta | 0.5–4 | Deep sleep, regeneration |
| Theta | 4–8 | Meditation, creativity |
| Alpha | 8–12 | Relaxed focus |
| Beta | 12–30 | Alertness, attention |
| Gamma | 30–80 | Peak cognition, flow |

Unlike traditional generators that use simple sine tones,
Binaural Bits works with **real music, ambient soundscapes, or any uploaded audio track**,
preserving natural spatiality and musical fidelity.

---

## 🚀 Quick Start (Conda + Streamlit)

### 1. Create environment
`conda create -n binaural-bits python=3.12 -y`

`conda activate binaural-bits`

### Install all developer tools
`pip install -e ".[dev]"`

`conda install -c conda-forge ffmpeg`


### Launch Streamlit app (from project root)
`streamlit run pages/home.py`


---

## 🧩 Key Features

### 🎚 True Hilbert-SSB Frequency Shifting

* Precise, linear frequency translation of the right channel by Δf (e.g., 10 Hz).
* Preserves temporal structure and avoids aliasing or AM artifacts.
* Achieves perfect interaural phase coherence — essential for true binaural entrainment.

### 🎵 Psychoacoustic Bass Preservation

* Automatically restores low frequencies (<150 Hz) from the original mix.
* Prevents stereo image drift and perceptual “floating” caused by low-end phase offsets.
* Ensures stable, natural bass anchoring — critical for comfort and realism.

### 🌊 Subtle Neural Modulation (Micro-LFO)

* Introduces tiny, slow oscillations in Δf (±2%, ~0.2 Hz).
* Mimics biological variability in EEG rhythms and prevents habituation.
* Produces an organic, “breathing” sound texture.

### 💓 Isochronic Pulsation Layer

* Optional amplitude modulation at Δf frequency for **mono-compatible** entrainment.
* Combines phase-based (binaural) and amplitude-based (isochronic) pathways for stronger neural coupling.

### 🪐 Lightweight Spatialization

* Adds minimal **interaural delay (~0.25 ms)** and **crossfeed (~12%)**.
* Creates a realistic, externalized stereo image without heavy HRTF convolution.

### 🎛 Perceptual Sweetening

* Gentle **spectral tilt** (–1.5 dB/octave) to rebalance brightness after shifting.
* **RMS loudness normalization** to maintain comfortable listening levels.
* **Soft clipping and fade-in/out** to ensure a clean, artifact-free output.

### 📊 Visualization & Analysis

* Interactive **FFT** and **Spectrogram** (STFT) plots before/after processing.
* Real-time **BPM detection** and synchronization to rhythm when available.

---

## 🧬 Scientific Background

Binaural beats arise when each ear receives a tone of slightly different frequency, e.g.:

* Left: 440 Hz
* Right: 446 Hz
  → Brain perceives a **6 Hz oscillation**, corresponding to the *difference frequency*.

Neurons in the **superior olivary complex** of the brainstem detect this phase difference,
and neural firing patterns synchronize to that rhythm — a process known as **frequency following response (FFR)**.

By aligning Δf with EEG bands (e.g. 10 Hz → Alpha), Binaural Bits promotes
entrainment of cortical oscillations toward desired mental states such as relaxation, focus, or creativity.


## 🧩 Example Workflow

1. Launch the app via Streamlit.
2. Upload an audio file or provide a YouTube URL.
3. Choose a **neural target** (e.g., Alpha = 10.5 Hz).
4. Adjust psychoacoustic settings (mix ratio, bass cutoff, modulation depth).
5. Preview FFT/spectrogram results and export WAV or MP3.


## 🧠 Why It’s Different

| Aspect             | Typical Binaural App  | Binaural Bits                    |
| ------------------ | --------------------- | -------------------------------- |
| Signal generation  | Pure sine oscillators | Real music, wideband shifting    |
| Frequency shift    | Simple AM/FM          | Hilbert-based SSB (linear phase) |
| Bass handling      | Fully shifted         | Psychoacoustic bass anchoring    |
| Modulation         | Static Δf             | Micro-LFO organic modulation     |
| Mono compatibility | Poor                  | Optional isochronic layer        |
| Comfort            | Fatiguing             | Spectrally balanced & normalized |
| Visualization      | None                  | FFT, STFT, BPM-aware display     |

---

## 🧠 Suggested EEG Modes

| Mode               | Δf (Hz) | Use Case               |
| ------------------ | ------- | ---------------------- |
| Deep Sleep (Delta) | 2–3     | Night relaxation       |
| Meditation (Theta) | 5–7     | Calm, meditative state |
| Focus (Alpha)      | 9–11    | Study or work          |
| Alertness (Beta)   | 15–20   | Active engagement      |
| Peak Flow (Gamma)  | 35–40   | Creativity, insight    |

---

## 🧩 Example Output

* Input: ambient.wav
* Selected mode: **Alpha (10 Hz)**
* Output: *stereo binaural track* with Δf = 10 Hz offset
* Export format: WAV or MP3 (requires FFmpeg)
* Listening recommendation: **stereo headphones, eyes closed**

---

## ⚠️ Disclaimer

Binaural Bits is a **research and relaxation tool**, not a medical or therapeutic device.
Use responsibly with stereo headphones.
Do **not** use while driving or operating machinery.
Individual responses vary — this software is provided *as is* for educational and experimental use.

---

## 📬 Contact

**Author:** Jakub Chojnacki \
**Email:** []() \
**Homepage:** [github.com/jacobchojnacki/binaural-bits](https://github.com/jacobchojnacki/binaural-bits)

---
