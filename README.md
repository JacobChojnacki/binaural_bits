# Binaural Bits

Turns any song into a version with a binaural beat, plays it live in the browser, and measures what each ear receives.

**[Open the studio in the browser](https://jacobchojnacki.github.io/binaural_bits/)**. Nothing has to be installed, and songs never leave the device.

![A landscape of lines sweeps between the left ear, in blue, and the right ear, in yellow, while the loudness in each ear stays level. When both channels are mixed, the landscape stops and the loudness starts to pulse.](docs/studio.gif)

*The studio, slowed down. First both ears are kept apart, as with headphones. Then both channels are mixed into one, and the beat moves from between the ears into the sound itself.*

The project began in October 2025 with one idea: take any song and turn it into binaural beats, with therapy in mind. It was rewritten in December 2026. Changing the song works and can be measured. Whether listening to it helps is a separate question, and [the evidence is mixed](#what-is-known-about-the-effects).

## What a binaural beat is

Play a steady 398 Hz tone to the left ear and a steady 402 Hz tone to the right ear. Neither tone changes, yet most listeners hear a slow pulse, four times a second. The pulse is not in the sound. It appears where the brain compares the two ears, so it needs headphones.

The same can be done with music. This project moves part of a recording down by half of the beat in the left ear and up by the other half in the right ear. The rest of the recording stays as it was.

There is also a second way, closer to what most studies use: the music is not touched at all, and a quiet tone lies under it, slightly different in each ear.

| | Beat in the music | Beat in a quiet tone |
|---|---|---|
| What changes | the notes between 150 and 1500 Hz | nothing; a tone of 250 Hz is added |
| What carries the beat | the music itself | the tone |
| Works best with | slow beats | any beat, as long as the music does not cover the tone |
| Drawback | fast beats sound out of tune: at 30 Hz, a low note of 165 Hz is three semitones apart between the ears | the tone can be heard in silent passages |

## Try it

The [studio](https://jacobchojnacki.github.io/binaural_bits/) runs in the browser. To run it from this repository, or to use the command line, the project needs [uv](https://docs.astral.sh/uv/) and headphones.

```bash
git clone https://github.com/JacobChojnacki/binaural_bits
cd binaural_bits
uv run binaural studio
```

The studio opens in the browser.

1. Click **Choose a song**, or drop a file anywhere on the page. The file stays on the computer.
2. Move the slider between **Slower** and **Faster** while the song is playing. **Original** switches the beat off for comparison.
3. Click **Save with beat** to keep the result as a WAV file, at the sample rate of the song.

**Hear an example** works without a file. **More settings** holds the rest: the second method, a stronger beat, the sound as on loudspeakers and other built-in sounds. **Check the headphones** finds out in a minute whether both sides are connected and on the right ears. The landscape can be turned with the mouse, and the space bar and the arrow keys control the player.

![The player: the landscape on top, then the outline of the song, the slider for the beat and a button for saving.](docs/player.jpg)

Songs can also be processed from the command line:

```bash
uv run binaural render song.flac -o song-10hz.flac --beat 10     # any song, with a steady beat of 10 Hz
uv run binaural render song.flac -o glide.mp3 --beat 14:6        # from 14 Hz down to 6 Hz
uv run binaural render song.flac -o tone.flac --method tone      # unchanged music with a quiet tone under it
uv run binaural render pad -o pad.wav --beat 4                   # a built-in sound, no file needed
uv run binaural measure pad.wav                                  # what is in the result
```

WAV, FLAC, OGG and MP3 files work without installing anything else. Songs with a very wide stereo image give a clearer beat with `--carrier shared`, called **Stronger beat** in the studio. The quiet tone becomes as loud as the song is around its pitch; `--tone-level` sets a fixed level instead, and `--tone-hz` another pitch. An hour of stereo music takes about half a minute on a four-core machine, and memory use does not grow with the length.

<details>
<summary><b>Use from Python</b></summary>

```python
from pathlib import Path

from binaural_bits import BeatPath, FileSource, RenderConfig, measure, render, synthesise

result = render(synthesise("pad", 20), RenderConfig(BeatPath.constant(10)))
reading = measure(result.audio, result.sample_rate)
print(reading.beat_hz, reading.strength)
```

`render_file` does the same from file to file, block by block.
</details>

## How it works

1. A filter takes out the sounds between 150 and 1500 Hz. Bass below that range stays untouched. Above it, a shift would add no beat, because the ears lose track of such fast vibrations.
2. Everything in that range is moved by the same number of hertz: down in the left ear, up in the right ear.
3. The untouched part is added back. If the result would be too loud for the file, both ears are turned down by the same amount.

<details>
<summary><b>In more depth</b></summary>

**The shift.** The band is extracted as an analytic signal `b` with a pair of linear-phase FIR filters (Kaiser window, 60 dB, 60 Hz transitions). Each ear receives `x − Re(b) + Re(b·e^{jφ})`, where `φ` is the integral of its share of the beat frequency. With `φ = 0` the output equals the input, and everything outside the band passes through unchanged. This is single-sideband modulation: every partial moves by the same number of hertz. A pitch shift would multiply the frequencies instead, and each partial would then beat at a different rate.

**The quiet tone.** `ToneAdder` adds one sine to each ear, at the tone frequency minus and plus half of the beat, at the average level that the recording has within about 50 Hz around the tone in a typical passage. The ear hides a tone mostly behind sounds in this range, so one fixed level would stand out in one song and drown in another. A tone at a peak of about −30 dB relative to full scale under music was used in a 2025 study of ordinary beats, played to both ears alike ([Venkatesan et al.](https://doi.org/10.3389/fpsyg.2025.1539823), funded by a music company).

**Changing beats.** `BeatPath` describes the beat as straight lines between points in time and integrates it exactly, so the phase does not depend on block size and does not drift.

**Long files.** The filters run as overlap-save convolution and carry their state from block to block. A test checks that the result is the same for any block size.

**In the browser.** The studio builds the same shifter from standard Web Audio nodes: convolvers, two oscillators a quarter cycle apart, and gains. They run on the audio thread of the browser. A song is streamed while it plays, so it starts without being read as a whole. Saving happens in a background worker with its own overlap-save renderer, and the landscape is drawn on the graphics card with WebGL 2; without one, a simpler drawing takes its place. The page has no dependencies and no build step. The browser converts every song to one sample rate while decoding, so the studio first reads the rate from the header of the file. Tests in Chromium, Firefox and WebKit compare the live sound, the saved file and the Python version sample by sample.

**The picture with a quiet tone.** The studio knows which part of the sound is the tone, so it compares the ears twice, once for the tone and once for the rest. Only the part of the tone is slowed down.

**The headphone check.** Both ears get the same noise, except that a band of ±6% around 600 Hz is turned upside down in the right ear. This hides a faint tone that most people hear only when the ears are kept apart ([Milne et al., 2020](https://doi.org/10.3758/s13428-020-01514-0)). In the study, 81% of listeners with headphones and 20% with loudspeakers found it six times out of six. The studio asks three times, so its answer is a hint and not a proof.

**Known limits.** Sounds in the 60 Hz wide edges of the band are only partly shifted, so they pulse slightly in each ear. Sounds panned to one side have no partner in the other ear and do not beat; `--carrier shared` gives both ears the same signal inside the band, at the cost of a narrower stereo image. The shared signal is turned up, by 6 dB at most, so that the band stays as loud as it was.
</details>

## Checking the result

`binaural measure` reads any stereo recording and looks for the beat without knowing how the recording was made. This is a 30-second file rendered with `--beat 10`:

```text
Binaural beat                   10.00 Hz (right ear higher)
Strength                        0.96  (0 none, 1 perfect)
Pulse in the left ear alone     0.00
Pulse in the right ear alone    0.00
Left ear minus right ear        0.0 dB
```

Two numbers matter most. *Strength* says how steadily the two ears drift apart and meet again. *Pulse in one ear alone* should stay near zero: if it is high, the beat is an ordinary change of loudness, which also works on loudspeakers.

The measurement judges the recording as a whole. It does not find a quiet tone under loud music, because the music, which is the same in both ears, outweighs it.

![Requested beat as a line, held at 14 hertz and then falling to 5 hertz, with measured points lying on it.](docs/glide.png)

<details>
<summary><b>How the measurement works</b></summary>

The recording is split into 24 bands with gammatone filters, which imitate the inner ear. In each band the left channel is compared with the right one as a complex product whose angle is the phase difference between the ears. A binaural beat turns that angle at a constant rate. The rate is read from the spectrum of the product, and the strength is its coherence: 1 means that the ears carry the same signal apart from the rotation.
</details>

## Which sounds carry the beat

The next picture comes from a small computer model of hearing, listening to noise with a beat of 2 Hz. Yellow marks moments when both ears match, dark blue moments when they do not.

![Four dark patches in two seconds between 150 and about 1000 hertz. Above and below, the picture is evenly yellow.](docs/map.png)

The beat fills the range between 150 and about 1000 Hz. Below 150 Hz nothing is shifted. Towards the top the pattern fades, although sounds up to 1500 Hz are shifted, because the model loses fine timing at high pitches, as human hearing does. The faint marks near 1500 Hz come from the edge of the shifted range.

## What is known about the effects

Binaural beats are often sold as a way to sleep, focus or relax. The evidence is mixed:

- The beat itself is a well-documented effect of hearing. People stop noticing timing differences between the ears for pure tones just above 1400 Hz ([Brughera et al., 2013](https://doi.org/10.1121/1.4795778)).
- A review of 14 studies asked whether binaural beats make brain waves follow them. Five studies supported the idea, eight contradicted it and one was mixed ([Ingendoh et al., 2023](https://doi.org/10.1371/journal.pone.0286023)).
- In a controlled experiment, ordinary beats drove the brain's response more strongly than binaural ones, and neither changed mood ([Orozco Perez et al., 2020](https://doi.org/10.1523/ENEURO.0232-19.2020)).
- A meta-analysis of 22 studies reported a medium effect on memory, attention, anxiety and pain ([Garcia-Argibay et al., 2019](https://doi.org/10.1007/s00426-018-1066-8)).
- A review of 15 trials around operations found less anxiety with binaural beats than without any sound. The trials differed widely, and compared with other recordings the advantage was much less certain ([Xiong et al., 2025](https://doi.org/10.1016/j.ctim.2025.103299)).
- In two experiments from 2026 with 101 and 118 people, a 6 Hz beat raised the listeners' own ratings of calm and focus. The author notes that expectation was not ruled out ([Amd, 2026](https://doi.org/10.1371/journal.pone.0335580)).
- In a study of 1000 people at home, binaural beats lowered the score in a reasoning test, whatever the listeners had been told about them ([Klichowski et al., 2023](https://doi.org/10.1038/s41598-023-38313-4)).

Studies play separate tones, alone or mixed into music ([one example](https://doi.org/10.3390/nursrep15080282)). The quiet tone comes close to that. Music that has been shifted, as in the first method, is something different, so their results may not apply to it.

This project is for listening and learning. It is not a medical device.

**Listening safely.** Start at a low volume. Do not listen while driving. The studio shows fast beats in slow motion, because fast flicker can be harmful to people with photosensitive epilepsy.

## Inside the repository

```text
src/binaural_bits/
  beats.py       beat frequency over time
  dsp/           filters and processing stages
  render.py      recording in, recording with a beat out
  measure.py     finds the beat in a finished recording
  survey.py      fits the change to the loudness of a recording
  hearing/       model of the inner ear and of the comparison between ears
  synth.py       built-in sounds, generated from scratch
  studio/        the browser studio and its local server
  figures/       the still pictures on this page
scripts/
  film.py        makes the animation and the pictures of the studio
  publish.py     prepares the studio for a web server
tests/           Python and JavaScript tests
```

```bash
uv run pytest                      # Python tests, and the studio in a browser
node --test tests/studio.test.mjs  # JavaScript tests
npm ci && npm run check            # style and types of the JavaScript code
uv run binaural figures            # redraw the pictures
```

The tests that compare the browser with Python need Chromium: `uv sync --group film`, then `uv run playwright install chromium`. Without it they are skipped. `BROWSER=firefox` or `BROWSER=webkit` in front of the command chooses another browser.

## Sources

- L. A. Jeffress, *A place theory of sound localization*, 1948. [doi:10.1037/h0061495](https://doi.org/10.1037/h0061495)
- B. R. Glasberg, B. C. J. Moore, *Derivation of auditory filter shapes from notched-noise data*, 1990. [doi:10.1016/0378-5955(90)90170-T](https://doi.org/10.1016/0378-5955(90)90170-T)
- J. Breebaart, S. van de Par, A. Kohlrausch, *Binaural processing model based on contralateral inhibition. I. Model structure*, 2001. [doi:10.1121/1.1383297](https://doi.org/10.1121/1.1383297)

## Licence

The code is available under the [MIT licence](LICENSE). Every sound in this repository is generated by its own code. The typeface is [Schibsted Grotesk](https://github.com/schibsted/schibsted-grotesk), under the SIL Open Font License.
