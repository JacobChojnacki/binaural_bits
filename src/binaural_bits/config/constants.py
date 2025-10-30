from dataclasses import dataclass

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
