"""Bake the faces of the freeway's concrete barriers into assets/surfaces/road-barrier.jpg.

usage: python3 scripts/bake-barrier.py <folder>

<folder> holds granular_concrete/Diffuse.jpg, a 1K photo from Poly Haven (CC0), for the grain.
Needs numpy and ffmpeg.

The picture stacks PIECES castings, each 8 m long and seen from the side, foot down. Every other one
stands on its head, so that where small mip levels blend neighbours a foot only meets a foot. The
last tenth of each is the top of the wall. The channels are data, see roadsideKit.js:
  red    the concrete itself: 0.5 is its plain tone, 0 black, 1 twice as bright
  green  what traffic did to it, on the same scale: rubber, scrapes, splashed dirt
  blue   how brown the dirt is
"""
import subprocess
import sys
from pathlib import Path

import numpy as np

PIECES = 8
WIDTH, HEIGHT = 1024, 256
TOP = 24
FACE = HEIGHT - TOP
LENGTH = 8.0
# Heights as a share of the wall's: where the splayed toe ends and where the slope turns steep.
TOE, BREAK = .07, .24

target = Path(__file__).resolve().parents[1] / 'assets' / 'surfaces' / 'road-barrier.jpg'
rng = np.random.default_rng(290)

x = np.broadcast_to((np.arange(WIDTH) + .5) / WIDTH * LENGTH, (HEIGHT, WIDTH))
# Metres above the foot, which is about the share of the height; beyond 1 lies the top.
y = np.broadcast_to(((np.arange(HEIGHT) + .5) / FACE)[:, None], (HEIGHT, WIDTH))
on_top = y > 1


def smoothstep(low, high, value):
    t = np.clip((value - low) / (high - low), 0, 1)
    return t * t * (3 - 2 * t)


def noise(along, up, falloff=1.0):
    """Soft noise of unit deviation whose features are about `along` by `up` metres."""
    fx = np.fft.fftfreq(WIDTH, LENGTH / WIDTH)[None]
    fy = np.fft.fftfreq(HEIGHT, 1 / FACE)[:, None]
    radius = np.hypot(fx * along, fy * up)
    field = np.fft.ifft2(np.fft.fft2(rng.standard_normal((HEIGHT, WIDTH))) / (1 + radius ** 2) ** falloff * (radius < 40)).real
    return (field - field.mean()) / field.std()


def line_noise(position, size):
    """One-dimensional noise from 0 to 1 at `position`, with features of about `size`."""
    values = rng.random(4096)
    p = position / size + 1000
    i = np.floor(p).astype(int)
    t = p - i
    t = t * t * (3 - 2 * t)
    return values[i % 4096] * (1 - t) + values[(i + 1) % 4096] * t


def photo_grain():
    path = Path(sys.argv[1]) / 'granular_concrete' / 'Diffuse.jpg'
    raw = subprocess.run(
        ['ffmpeg', '-loglevel', 'error', '-i', path, '-vf', f'scale={WIDTH}:{WIDTH}', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'],
        check=True, capture_output=True).stdout
    grain = np.frombuffer(raw, np.uint8).reshape(WIDTH, WIDTH) / 255
    return (grain - grain.mean()) / grain.std()


GRAIN = photo_grain()


def grain():
    row, column = rng.integers(0, WIDTH, 2)
    return np.roll(GRAIN, (row, column), (0, 1))[:HEIGHT]


def cast_concrete():
    """The bare wall as it came out of the form: cloudy, banded by the pour, full of small air holes."""
    tone = 1 + .1 * noise(1.6, .45) + .05 * noise(3, .05) + .055 * grain()
    # The two halves were poured apart, and no two loads of concrete dry to the same grey.
    tone *= 1 + rng.uniform(.03, .1) * rng.choice([-1, 1]) * np.sign(x - LENGTH / 2)
    # Plywood sheets of the form, each a little lighter or darker, with a fin of cement where they met.
    sheet = 8 / rng.choice([2, 3, 4])
    tone *= 1 + .13 * (rng.random(8)[(x / sheet).astype(int)] - .5)
    seam = np.abs((x + sheet / 2) % sheet - sheet / 2)
    tone *= 1 - .3 * np.exp(-(seam / .012) ** 2) * (seam < sheet / 2)
    holes = rng.random((HEIGHT, WIDTH)) < .0035 * smoothstep(BREAK, .6, y) + .0008
    for shift in ((0, 1), (1, 0)):
        holes |= np.roll(holes, shift, (0, 1)) & (rng.random((HEIGHT, WIDTH)) < .4)
    return tone * np.where(holes, .5, 1)


def rain_runs(strength):
    """Dark tongues that rain draws down from the dirty top, each fading at its own height."""
    dark = np.zeros((HEIGHT, WIDTH))
    for _ in range(rng.integers(30, 52)):
        middle, width = rng.uniform(0, LENGTH), rng.uniform(.012, .08) * rng.choice([1, 1, 2.6])
        length = rng.uniform(.2, 1.05)
        wander = .012 * np.sin(y * rng.uniform(4, 11) + rng.uniform(0, 6))
        across = np.exp(-((x - middle - wander) / (width * (.55 + .45 * y))) ** 2)
        dark = np.maximum(dark, across * smoothstep(1 - length, 1 - .35 * length, y) * rng.uniform(.3, 1))
    # The band just under the edge stays damp longest and is dark almost everywhere.
    band = smoothstep(.8 + .06 * noise(.35, 5), 1.02, y)
    return strength * np.clip(dark * (.75 + .2 * noise(.02, .3)) + .55 * band, 0, 1)


def joint(position, gap, stain):
    """A joint open by `gap` metres, and the seepage that has darkened the concrete beside it."""
    away = np.abs(x - position)
    seep = np.exp(-away / (.05 + .1 * line_noise(y, .16))) * (.55 + .45 * line_noise(y, .3))
    open_gap = np.clip((gap / 2 - away) / (LENGTH / WIDTH) + .5, 0, 1)
    return (1 - stain * seep) * (1 - .9 * open_gap)


def cracks():
    tone = np.ones((HEIGHT, WIDTH))
    for _ in range(rng.integers(0, 3)):
        path = rng.uniform(.6, 7.4) + np.cumsum(rng.normal(0, .0022, HEIGHT))[:, None]
        away = np.abs(x - path)
        tone *= 1 - .34 * np.exp(-(away / .006) ** 2) - .12 * np.exp(-(away / .045) ** 2)
    return tone


def blob(middle_x, middle_y, width, height, ragged):
    """A torn, roughly round shape: 1 inside, 0 outside."""
    distance = np.hypot((x - middle_x) / width, (y - middle_y) / height)
    return smoothstep(1.08, .92, distance + ragged)


def chips(tone):
    """Spalled edges: fresh pale stone, with the broken lip above throwing a shadow into it."""
    ragged = .16 * noise(.09, .09, 2)
    places = [(rng.choice([.0, 8.0, 4.0]) + rng.normal(0, .03), rng.choice([BREAK, .97, rng.uniform(.3, .9)])) for _ in range(4)]
    places += [(rng.uniform(.3, 7.7), rng.choice([1.0, BREAK])) for _ in range(rng.integers(3, 7))]
    for middle_x, middle_y in places:
        size = rng.uniform(.025, .085)
        hole = blob(middle_x, middle_y, size * rng.uniform(1, 2.4), size, ragged)
        lip = np.clip(hole - np.roll(hole, -3, 0), 0, 1)
        tone = tone * (1 - hole) + (1.18 + .16 * grain()) * hole
        tone = tone * (1 - .6 * lip)
    return tone


def repair(tone):
    """Mortar trowelled over damage: smooth, pale, straight-edged, with a dark line around it."""
    left, low = rng.uniform(.8, 5.6), rng.choice([rng.uniform(.28, .5), rng.uniform(.5, .62)])
    right, high = left + rng.uniform(.5, 1.5), low + rng.uniform(.2, .36)
    if high > .86:
        high = 1.2
    inside = np.minimum.reduce([x - left, right - x, y - low, high - y]) + .004 * noise(.3, .3, 2)
    patch = smoothstep(0, .012, inside)
    outline = np.exp(-(inside / .012) ** 2)
    mortar = 1.3 + .05 * noise(.6, .2) + .02 * grain()
    return (tone * (1 - patch) + (.35 * tone + .65 * mortar) * patch) * (1 - .42 * outline)


def stroke(start, length, low, rise, width, ink):
    """Coverage of a long mark that climbs the wall by `rise` and falls back, as a sliding wheel does."""
    t = (x - start) / length
    path = low + rise * np.sin(np.pi * np.clip(t, 0, 1) ** rng.uniform(.6, 1.4))
    offset = (y - path) / width
    # The same few ridges of the tyre or bodywork draw parallel lines all along the mark.
    ridges = smoothstep(.25, .75, line_noise(offset, .13))
    body = smoothstep(1.0, .75, np.abs(offset)) * (.35 + .65 * ridges)
    ends = smoothstep(0, .12, t) * smoothstep(1, .7, t) * (.6 + .4 * line_noise(x, .5))
    # Only the high spots of the rough concrete take the mark.
    return ink * body * ends * smoothstep(-1.5, .7, grain() + .8 * noise(.25, .03))


def traffic_marks(wear):
    tone = np.ones((HEIGHT, WIDTH))
    for _ in range(rng.poisson(2.2 * wear) + 1):
        length = rng.uniform(1.4, 6)
        mark = stroke(rng.uniform(.1, 7.6 - length), length, rng.uniform(.1, .26), rng.uniform(.05, .34), rng.uniform(.035, .1), rng.uniform(.6, .95))
        tone *= 1 - .84 * mark
    for _ in range(rng.poisson(7 * wear) + 2):
        length = rng.uniform(.6, 3.6)
        tone *= 1 - .6 * stroke(rng.uniform(0, 8 - length), length, rng.uniform(.08, .5), rng.uniform(-.03, .1), rng.uniform(.006, .02), rng.uniform(.5, 1))
    for _ in range(rng.poisson(5 * wear) + 1):
        length = rng.uniform(.5, 4)
        tone *= 1 + .55 * stroke(rng.uniform(0, 8 - length), length, rng.uniform(.27, .72), rng.uniform(-.03, .04), rng.uniform(.005, .022), rng.uniform(.5, 1))
    return tone


def piece(wear, is_repaired):
    tone = cast_concrete()
    if is_repaired:
        tone = repair(tone)
    runs = rain_runs(rng.uniform(.62, .85))
    tone *= 1 - .8 * runs
    tone = chips(tone * cracks())
    tone *= joint(0, .02, .5) * joint(LENGTH, .02, .5) * joint(LENGTH / 2, .014, .34)
    # Edges that everything rubs against are worn pale, and dust settles in the crook below them.
    tone *= 1 + .2 * np.exp(-((y - BREAK - .012) / .011) ** 2) - .3 * np.exp(-((y - BREAK + .022) / .02) ** 2)
    tone *= 1 + .12 * np.exp(-((y - .975) / .014) ** 2)

    marks = traffic_marks(wear)
    # Tyres and spray keep the lower slope darker than the wall above it.
    splash = smoothstep(BREAK + .07 + .05 * noise(.3, 5), .0, y)
    marks *= 1 - .24 * smoothstep(BREAK + .015, BREAK - .015, y)
    marks *= 1 - .5 * splash * (.8 + .16 * noise(.12, .04))
    marks *= 1 - .3 * smoothstep(TOE + .03, 0, y)
    brown = np.clip(.75 * splash + .3 * runs + .1 * noise(1, .3), 0, 1)

    # Mildew blackens the top, except where it was rubbed or washed off.
    mildew = smoothstep(-1.3, .8, noise(.5, .1) + .35 * grain())
    tone = np.where(on_top, (1.02 - .55 * mildew + .05 * grain()) * joint(0, .02, .3) * joint(LENGTH, .02, .3) * joint(LENGTH / 2, .014, .3), tone)
    return np.stack([tone / 2, np.where(on_top, .5, marks / 2), np.where(on_top, .3, brown)], -1)


# How hard each piece was hit; most drivers never touch the wall, a few spots catch many.
WEAR = (.35, 1.5, .7, 1.0, .15, 2.0, .5, 1.1)
REPAIRED = (False, True, False, False, True, False, False, True)
rows = [piece(wear, is_repaired) for wear, is_repaired in zip(WEAR, REPAIRED, strict=True)]
image = np.concatenate([row if i % 2 == 0 else row[::-1] for i, row in enumerate(rows)])
data = (np.clip(image, 0, 1) * 255 + .5).astype(np.uint8)
# The first row is the bottom of the picture as the shader sees it.
data = data[::-1]
subprocess.run(
    ['ffmpeg', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{WIDTH}x{HEIGHT * PIECES}', '-i', '-',
     '-pix_fmt', 'yuvj444p', '-q:v', '3', target],
    check=True, input=data.tobytes())
print(target.name, 'mean', image.mean((0, 1)).round(3), 'deviation', image.std((0, 1)).round(3))
