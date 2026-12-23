"""Bake the freeway's road and ground textures into assets/surfaces.

usage: python3 scripts/bake-ground.py <folder>

<folder> holds one sub-folder per Poly Haven texture (CC0) with its 1K JPEGs: Diffuse.jpg and
nor_gl.jpg of asphalt_pit_lane, granular_concrete, grass_ground, withered_grass and gravel_floor.
Needs numpy and ffmpeg.
"""
import subprocess
import sys
from pathlib import Path

import numpy as np

SIZE = 1024
source = Path(sys.argv[1])
target = Path(__file__).resolve().parents[1] / 'assets' / 'surfaces'


def read(path):
    raw = subprocess.run(
        ['ffmpeg', '-loglevel', 'error', '-i', path, '-vf', f'scale={SIZE}:{SIZE}', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
        check=True, capture_output=True).stdout
    return np.frombuffer(raw, np.uint8).reshape(SIZE, SIZE, 3) / 255


def write(name, image, quality=3):
    """4:4:4 chroma: these channels are data, and halving two of them would blur the normals."""
    data = (np.clip(image, 0, 1) * 255 + .5).astype(np.uint8)
    height, width = data.shape[:2]
    subprocess.run(
        ['ffmpeg', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{width}x{height}', '-i', '-',
         '-pix_fmt', 'yuvj444p', '-q:v', str(quality), target / name],
        check=True, input=data.tobytes())


def frequencies():
    """Cycles per tile along each axis, for filters that wrap at the tile's edges."""
    f = np.fft.fftfreq(SIZE, 1 / SIZE)
    return np.meshgrid(f, f)


def filtered(image, weight):
    return np.fft.ifft2(np.fft.fft2(image) * weight).real


def spread(image, deviation):
    """Centred on one half with the given standard deviation."""
    return .5 + (image - image.mean()) / image.std() * deviation


def luminance(name):
    return read(source / name / 'Diffuse.jpg') ** 2.2 @ [.2126, .7152, .0722]


def detail(name, contrast):
    """Brightness in red, surface slope in green and blue. Anything wider than about a tenth of the
    tile is removed, because it is what makes a repeating photo visible on a long straight road."""
    fx, fy = frequencies()
    fine = 1 - np.exp(-(fx ** 2 + fy ** 2) / 9 ** 2)
    normal = read(source / name / 'nor_gl.jpg')
    # Green points up in the photo, and rows run down.
    return np.stack([
        spread(filtered(luminance(name), fine), contrast),
        .5 + filtered(normal[..., 0], fine),
        .5 - filtered(normal[..., 1], fine),
    ], -1)


def shaped_noise(rng, weight):
    return spread(filtered(rng.standard_normal((SIZE, SIZE)), weight), .19)


def tar_lines(rng):
    """Sealed cracks: a few thin lines, nearly straight along the road (down the image) or across it."""
    ink = np.zeros((SIZE, SIZE))
    rows, columns = np.mgrid[-6:7, -6:7]
    for line in range(4):
        x, y = rng.uniform(0, SIZE, 2)
        across = line % 2 == 1
        angle = rng.normal(0 if across else np.pi / 2, .04)
        # Across, a crack runs through one or two lanes; along, for up to twenty metres.
        for _ in range(int(rng.uniform(220, 480) if across else rng.uniform(180, 700))):
            angle += rng.normal(0, .04)
            angle += ((0 if across else np.pi / 2) - angle) * .05
            x, y = x + np.cos(angle) * .8, y + np.sin(angle) * .8
            # Texels are twice as long as they are wide, and the sealant band is about 4 cm across.
            band = np.clip(1.25 - np.hypot(columns - x % 1, (rows - y % 1) * 2) * .75, 0, 1)
            r, c = (int(y) + rows) % SIZE, (int(x) + columns) % SIZE
            ink[r, c] = np.maximum(ink[r, c], band)
    return ink


def wear():
    """Red: sealed cracks. Green: streaks drawn out along the road. Blue: soft even noise."""
    rng = np.random.default_rng(610)
    fx, fy = frequencies()
    streaks = np.where(fx == 0, 0, 1 / np.maximum(np.abs(fx), 7) ** .55) * np.exp(-(fy / 9) ** 2)
    radius = np.hypot(fx, fy)
    cloud = np.where(radius < 3, 0, 1 / np.maximum(radius, 6) ** 1.35)
    return np.stack([tar_lines(rng), shaped_noise(rng, streaks), shaped_noise(rng, cloud)], -1)


def worn_paint():
    """Thermoplastic road paint, 1.3 m across by 5.3 m along the road (down the image). Red: how firmly
    it holds, spread evenly from 0 to 1, so that wearing off a share of the paint is a threshold.
    Green: its tone, 1 where clean. Blue: soft noise that frays its edges."""
    rng = np.random.default_rng(1069)
    fx, fy = frequencies()
    # Texels are four times as long as they are wide.
    radius = np.hypot(fx, fy / 4)
    fleck = shaped_noise(rng, np.where(radius < 6, 0, 1 / np.maximum(radius, 18) ** 1.1)) * 2 - 1
    patches = shaped_noise(rng, np.where(radius == 0, 0, 1 / np.maximum(radius, 3) ** 1.6)) * 2 - 1
    streaks = shaped_noise(rng, np.where(fx == 0, 0, 1 / np.maximum(np.abs(fx), 12) ** .5) * np.exp(-(fy / 7) ** 2)) * 2 - 1

    # The hard plastic cracks right across the line as the road under it bends and shrinks.
    columns = np.arange(SIZE)
    rows = np.arange(SIZE)[:, None]
    crack = np.zeros((SIZE, SIZE))
    y = 0
    while y < SIZE - 8:
        wander = np.convolve(np.pad(rng.normal(0, 1, SIZE), 24, 'wrap'), np.hanning(49), 'same')[24:-24]
        path = y + wander / wander.std() * rng.uniform(1.5, 5)
        away = np.abs((rows - path + SIZE / 2) % SIZE - SIZE / 2)
        # Cracks come and go across the line.
        strength = np.clip(.7 + np.interp((columns + rng.uniform(0, SIZE)) % SIZE, np.linspace(0, SIZE, 9), np.append(v := rng.normal(0, .5, 8), v[0])), 0, 1)
        crack = np.maximum(crack, np.exp(-(away / rng.uniform(.6, 1.5)) ** 2) * strength)
        y += rng.uniform(10, 95)
    near_crack = filtered(crack, np.exp(-(np.hypot(fx * 1.5, fy) / 30) ** 2))
    near_crack /= near_crack.max()

    holds = .75 * fleck + 1.1 * patches + .55 * streaks - 1.5 * near_crack - 1.2 * crack
    order = np.empty(SIZE * SIZE)
    order[np.argsort(holds, axis=None)] = np.linspace(0, 1, SIZE * SIZE)
    dirt = np.clip(.16 + .4 * streaks + .22 * patches, 0, 1)
    tone = (1 - .62 * dirt) * (1 - .6 * crack) * (1 + .1 * fleck) * .97
    fray = shaped_noise(rng, np.where(radius < 5, 0, 1 / np.maximum(radius, 14) ** 1.5))
    return np.stack([order.reshape(SIZE, SIZE), tone, fray], -1)


def ground():
    """Brightness of the grass, dry grass and gravel photos, one per channel; the shader tints them."""
    fx, fy = frequencies()
    fine = 1 - np.exp(-(fx ** 2 + fy ** 2) / 4 ** 2)
    return np.stack([spread(filtered(luminance(name), fine), .15) for name in ('grass_ground', 'withered_grass', 'gravel_floor')], -1)


write('road-asphalt.jpg', detail('asphalt_pit_lane', .16))
write('road-concrete.jpg', detail('granular_concrete', .13))
write('road-wear.jpg', wear())
write('road-paint.jpg', worn_paint())
write('ground-cover.jpg', ground(), 4)
