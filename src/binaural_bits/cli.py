"""Command line: ``binaural --help``."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Annotated

import typer
from rich.console import Console
from rich.progress import Progress
from rich.table import Table

from binaural_bits.audio import AudioSource, FileSource, load
from binaural_bits.beats import BeatPath
from binaural_bits.dsp.kernels import Band
from binaural_bits.dsp.stages import QuietTone
from binaural_bits.errors import BinauralError
from binaural_bits.measure import Measurement, measure
from binaural_bits.render import RenderConfig, render_file
from binaural_bits.synth import RECIPES, synthesise
from binaural_bits.types import Carrier, Method, Split

app = typer.Typer(help="Add a binaural beat to a recording, and measure it.", no_args_is_help=True)
console = Console()

Source = Annotated[str, typer.Argument(help=f"An audio file, or a built-in sound: {', '.join(RECIPES)}.")]
Force = Annotated[bool, typer.Option("--force", help="Replace the output file if it exists.")]


@contextmanager
def _readable_errors() -> Iterator[None]:
    try:
        yield
    except BinauralError as error:
        console.print(f"[bold red]Error:[/] {error}", highlight=False)
        raise typer.Exit(1) from error


def _open(source: str, seconds: float) -> AudioSource:
    """A file wins over a built-in sound of the same name."""
    path = Path(source)
    return synthesise(source, seconds) if source in RECIPES and not path.exists() else FileSource.open(path)


@app.command("render")
def render_command(
    source: Source,
    output: Annotated[Path, typer.Option("--output", "-o", help="WAV, FLAC, OGG or MP3.")],
    beat: Annotated[str, typer.Option(help="Beat in Hz: 10, or 14:6 to glide over the recording.")] = "10",
    method: Annotated[
        Method, typer.Option(help="Shift the recording itself, or add a quiet tone under it.")
    ] = Method.SHIFT,
    tone_hz: Annotated[float, typer.Option(help="Pitch of the quiet tone.")] = 250.0,
    tone_level: Annotated[
        float | None,
        typer.Option(help="Peak level of the quiet tone, in dB. Without it, the tone fits the recording."),
    ] = None,
    low: Annotated[float, typer.Option(help="Leave everything below this frequency alone.")] = 150.0,
    high: Annotated[float, typer.Option(help="Leave everything above this frequency alone.")] = 1500.0,
    split: Annotated[Split, typer.Option(help="Which ear is shifted.")] = Split.SYMMETRIC,
    carrier: Annotated[
        Carrier, typer.Option(help="Keep the stereo image, or give both ears the same signal.")
    ] = Carrier.STEREO,
    pulse: Annotated[float, typer.Option(help="Loudness pulse in both ears, 0 to 1.")] = 0.0,
    seconds: Annotated[float, typer.Option(help="Length of a built-in sound.")] = 30.0,
    force: Force = False,
) -> None:
    """Add a binaural beat to a recording."""
    with _readable_errors():
        audio = _open(source, seconds)
        path = BeatPath.parse(beat, audio.frames / audio.sample_rate)
        tone = QuietTone(tone_hz, tone_level) if method is Method.TONE else None
        config = RenderConfig(path, Band(low, high), split, carrier, pulse, tone=tone)
        with Progress(console=console, transient=True) as bar:
            task = bar.add_task("Rendering", total=1.0)
            report = render_file(
                audio, config, output, overwrite=force, progress=lambda done: bar.update(task, completed=done)
            )
    length = report.frames / report.sample_rate
    note = f", turned down by {-report.gain_db:.1f} dB to avoid clipping" if report.gain < 1 else ""
    console.print(f"Wrote {output} ({length:.1f} s{note}).", highlight=False)


@app.command("measure")
def measure_command(
    source: Source,
    seconds: Annotated[float, typer.Option(help="How much of the recording to read.")] = 60.0,
) -> None:
    """Find the binaural beat in a recording and report what each ear receives."""
    with _readable_errors():
        audio = _open(source, seconds)
        reading = measure(load(audio, seconds), audio.sample_rate)
    console.print(_table(reading))


def _table(reading: Measurement) -> Table:
    table = Table(show_header=False, box=None, padding=(0, 2))
    if reading.found:
        higher = "right" if reading.beat_hz > 0 else "left"
        table.add_row("Binaural beat", f"{abs(reading.beat_hz):.2f} Hz ({higher} ear higher)")
    else:
        table.add_row("Binaural beat", "none found")
    table.add_row("Strength", f"{reading.strength:.2f}  (0 none, 1 perfect)")
    table.add_row("Pulse in the left ear alone", f"{reading.left_pulse:.2f}")
    table.add_row("Pulse in the right ear alone", f"{reading.right_pulse:.2f}")
    table.add_row("Left ear minus right ear", f"{round(reading.balance_db, 1) + 0.0:.1f} dB")
    return table


@app.command()
def studio(
    port: Annotated[int, typer.Option(min=0, max=65535, help="0 picks a free port.")] = 8000,
    browser: Annotated[bool, typer.Option(help="Open the page in the default browser.")] = True,
) -> None:
    """Open the interactive studio in the browser. Everything runs on this computer."""
    from binaural_bits.studio import serve  # noqa: PLC0415

    with _readable_errors():
        serve(port, open_browser=browser)


@app.command()
def figures(
    output: Annotated[Path, typer.Option("--output", "-o", help="Folder for the pictures.")] = Path("docs"),
) -> None:
    """Redraw the figures shown in the README (needs the ``figures`` extra)."""
    try:
        from binaural_bits.figures import draw_all  # noqa: PLC0415
    except ModuleNotFoundError as error:
        console.print("Install the drawing library first: uv sync --extra figures")
        raise typer.Exit(1) from error
    output.mkdir(parents=True, exist_ok=True)
    for path in draw_all(output):
        console.print(f"Wrote {path}")


if __name__ == "__main__":
    app()
