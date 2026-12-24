"""The still pictures in the README. Each one is computed when it is drawn."""

from __future__ import annotations

from pathlib import Path
from typing import Any, Final

import matplotlib as mpl
import numpy as np
from matplotlib import font_manager
from matplotlib import pyplot as plt
from matplotlib.colors import LinearSegmentedColormap
from matplotlib.figure import Figure

from binaural_bits import BeatPath, RenderConfig, render, synthesise
from binaural_bits.hearing.coincidence import CoincidenceModel
from binaural_bits.measure import track

GROUND, INK, SOFT, LINE = "#0a0c12", "#f3f6ff", "#aab3c8", "#2b3245"
BLUE, YELLOW = "#3f8cff", "#f6c91c"
NIGHT = LinearSegmentedColormap.from_list("night", [GROUND, "#12265c", BLUE, "#d9e6ff", YELLOW])

STYLE: Final[Any] = {
    "figure.facecolor": GROUND,
    "axes.facecolor": GROUND,
    "axes.edgecolor": LINE,
    "axes.labelcolor": SOFT,
    "axes.titlecolor": INK,
    "axes.titlelocation": "left",
    "axes.titlesize": 17,
    "axes.titlepad": 12,
    "axes.labelsize": 13,
    "font.weight": 500,
    "axes.titleweight": 500,
    "axes.labelweight": 500,
    "axes.spines.top": False,
    "axes.spines.right": False,
    "text.color": INK,
    "xtick.color": SOFT,
    "ytick.color": SOFT,
    "xtick.labelsize": 13,
    "ytick.labelsize": 13,
}


def draw_all(folder: Path) -> list[Path]:
    """Draw every figure into ``folder``."""
    font = Path(__file__).with_name("schibsted-grotesk-500.ttf")
    font_manager.fontManager.addfont(str(font))
    family = font_manager.FontProperties(fname=str(font)).get_name()
    paths = []
    with mpl.rc_context(STYLE | {"font.family": family}):
        for name, figure in {"map.png": _map(), "glide.png": _glide()}.items():
            path = folder / name
            figure.savefig(path, dpi=160)
            plt.close(figure)
            paths.append(path)
    return paths


def _map() -> Figure:
    """Activity of the model cells that wait for both ears at the same moment."""
    beat, start, shown = 2.0, 0.5, 2.0
    source = synthesise("noise", 3.0)
    audio = render(source, RenderConfig(BeatPath.constant(beat))).audio
    model = CoincidenceModel(low=80, high=2500, bands=90, max_delay=1e-4, delay_steps=3, integration=0.04)
    result = model(audio, source.sample_rate)
    window = (result.times >= start) & (result.times < start + shown)
    figure, axis = plt.subplots(figsize=(9, 4.4), layout="constrained")
    image = axis.pcolormesh(
        result.times[window] - start,
        result.frequencies,
        result.activity[:, result.delays.size // 2, window],
        cmap=NIGHT,
        vmin=0,
        vmax=1,
        shading="gouraud",
        rasterized=True,
    )
    axis.set(
        yscale="log", title="Two beats a second, seen pitch by pitch", xlabel="Time (s)", ylabel="Pitch (Hz)"
    )
    axis.set_xticks([0, 0.5, 1, 1.5, 2], labels=["0", "0.5", "1", "1.5", "2"])
    axis.set_yticks([100, 200, 500, 1000, 2000], labels=["100", "200", "500", "1000", "2000"])
    axis.minorticks_off()
    bar = figure.colorbar(image, ax=axis, ticks=[0, 0.5, 1], aspect=30, pad=0.02)
    bar.ax.set_yticklabels(["0", "0.5", "1"])
    bar.set_label("Match between the ears")
    bar.outline.set_visible(False)
    return figure


def _glide() -> Figure:
    """A gliding beat: what was asked for, and what is measured in the result."""
    length = 40.0
    path = BeatPath(((0.0, 14.0), (15.0, 14.0), (30.0, 5.0)))
    result = render(synthesise("pad", length), RenderConfig(path))
    times, beats = track(result.audio, result.sample_rate, window=3.0, step=1.0)
    grid = np.linspace(0, length, 400)
    figure, axis = plt.subplots(figsize=(9, 3.8), layout="constrained")
    axis.plot(grid, path.frequency(grid), color=BLUE, linewidth=2.5, label="Requested")
    axis.plot(
        times, beats, "o", color=YELLOW, markersize=8, markeredgecolor=GROUND, label="Measured in the result"
    )
    axis.set(
        title="The beat can change over time",
        xlabel="Time (s)",
        ylabel="Beat (Hz)",
        ylim=(0, 16),
        yticks=[0, 5, 10, 15],
        xlim=(0, length),
    )
    axis.grid(axis="y", color=LINE, linewidth=0.8)
    axis.set_axisbelow(True)
    axis.legend(frameon=False, fontsize=13, loc="lower left")
    return figure
