"""Pack Poly Haven colour maps (CC0) into the one image the city's surfaces are drawn from.

python3 -I scripts/pack-facade-textures.py <folder of 1K diffuse JPEGs named after the asset>

Each photo becomes a 512 px tile of a 4 x 4 sheet, in the order of SURFACES in
src/world/facadeSurfaces.js. A tile holds the photo divided by its own average colour, so a
building's paint or brick colour is set by the facade record and the photo only adds the
variation: a dozen photos then serve hundreds of differently coloured buildings.
"""
import subprocess
import sys
from pathlib import Path

import numpy as np

root = Path(__file__).resolve().parents[1]
TILE = 512
GRID = 4
# Largest ratio to the average that a texel can store. Must match DETAIL_RANGE in facadeSurfaces.js.
DETAIL_RANGE = 2.5
# Share of the slow brightness drift across a photo that is evened out, which hides the repeats.
FLATTEN = 0.65
# Colour variation kept. Grass has little blue to divide by, so at full strength it turns lurid.
COLOUR_KEPT = {'aerial_grass_rock': 0.3}
photos = [
    'concrete_wall_008', 'concrete_wall_006', 'exterior_wall_cladding_03', 'brick_wall_09',
    'red_brick', 'white_stucco_02', 'corrugated_iron_03', 'granite_tile_03',
    'aerial_asphalt_01', 'concrete_pavement', 'gravel_floor_02', 'grey_roof_01',
    'aerial_grass_rock', 'plastered_wall_03', 'white_sandstone_bricks_03', 'concrete_floor_02',
]


def ffmpeg(*arguments, data=None):
    return subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', *arguments], input=data, capture_output=True, check=True).stdout


def linear(encoded):
    return np.where(encoded <= .04045, encoded / 12.92, ((encoded + .055) / 1.055) ** 2.4)


def encoded(value):
    return np.where(value <= .0031308, value * 12.92, 1.055 * value ** (1 / 2.4) - .055)


def detail(photo):
    raw = ffmpeg('-i', str(photo), '-vf', f'scale={TILE * 2}:{TILE * 2}', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-')
    pixels = linear(np.frombuffer(raw, np.uint8).reshape(TILE * 2, TILE * 2, 3) / 255)
    pixels = pixels.reshape(TILE, 2, TILE, 2, 3).mean(axis=(1, 3))
    luminance = pixels.mean(axis=2)
    # A wrapped Gaussian blur, done as a product of spectra so the tile stays seamless.
    frequency = np.fft.fftfreq(TILE)
    falloff = np.exp(-2 * (np.pi * TILE / 7) ** 2 * (frequency[:, None] ** 2 + frequency[None] ** 2))
    slow = np.fft.ifft2(np.fft.fft2(luminance) * falloff).real
    pixels = pixels / (slow / slow.mean())[..., None] ** FLATTEN
    ratio = pixels / pixels.mean(axis=(0, 1))
    grey = ratio.mean(axis=2, keepdims=True)
    ratio = grey + (ratio - grey) * COLOUR_KEPT.get(photo.stem, 1)
    return np.clip(ratio / DETAIL_RANGE, 0, 1)


sheet = np.zeros((TILE * GRID, TILE * GRID, 3), np.uint8)
for index, name in enumerate(photos):
    row, column = divmod(index, GRID)
    tile = np.round(encoded(detail(Path(sys.argv[1]) / f'{name}.jpg')) * 255).astype(np.uint8)
    sheet[row * TILE:(row + 1) * TILE, column * TILE:(column + 1) * TILE] = tile
target = root / 'assets/surfaces/facades.jpg'
ffmpeg('-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{TILE * GRID}x{TILE * GRID}', '-i', '-', '-q:v', '4',
       '-pix_fmt', 'yuvj444p', str(target), data=sheet.tobytes())
print(target, target.stat().st_size)
