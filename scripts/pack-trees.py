"""Pack the pictures of scripts/bake-trees.py into the atlases the game loads.

usage: python3 scripts/pack-trees.py <pictures> <trees | plants>
needs: numpy, ffmpeg and cwebp

Writes assets/environment/roadside-<set>-color.webp (colour, darkened by its occlusion) and
roadside-<set>-shape.webp (camera-space normal in red and green, coverage in blue). Neither has an
alpha channel: colours carry on past the leaves' outlines, so no dark fringe appears when the
pictures are scaled down.
"""
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np

SIZE = 512
COLUMNS = 6
# Must match SPECIES in src/world/roadsideTrees.js.
SETS = {
    'trees': {
        'oak-a': 2, 'oak-b': 2, 'oak-c': 2, 'small-oak': 6, 'myrtle': 4, 'shrub-a': 2, 'shrub-b': 2,
        'pine-a': 3, 'pine-b': 2, 'pine-c': 2, 'palm-a': 2, 'palm-b': 1,
    },
    'plants': {'grass-a': 2, 'grass-b': 2, 'weeds': 3, 'hedge': 3, 'bush': 3, 'elm': 3, 'spreading': 2},
}

# These scanned trees have yellower leaves than the live oaks they stand beside. This brings them to
# the same green: factors for red and blue, in display space.
YELLOW_LEAVES = ('small-oak', 'myrtle')
LESS_YELLOW = np.array([0.965, 1, 1.21], np.float32)

pictures, chosen = Path(sys.argv[1]), sys.argv[2]
VIEWS = SETS[chosen]
target = Path(__file__).resolve().parent.parent / 'assets/environment'


def read(path):
    raw = subprocess.run(
        ['ffmpeg', '-loglevel', 'error', '-i', str(path), '-vf', f'scale={SIZE}:{SIZE}:flags=area', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'],
        capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.uint8).reshape(SIZE, SIZE, 4).astype(np.float32) / 255


def spread(color, cover):
    """Fill what the tree does not cover with the average of the nearest parts that it does."""
    if color.shape[0] == 1:
        return color / np.maximum(cover, 1e-6)
    half = lambda a: (a[::2, ::2] + a[1::2, ::2] + a[::2, 1::2] + a[1::2, 1::2]) / 4
    coarse = spread(half(color), half(cover))
    behind = coarse.repeat(2, 0).repeat(2, 1)
    return color + behind * (1 - cover)


rows = -(-sum(VIEWS.values()) // COLUMNS)
color_atlas = np.zeros((rows * SIZE, COLUMNS * SIZE, 3), np.float32)
shape_atlas = np.zeros_like(color_atlas)
slot = 0
for species, views in VIEWS.items():
    for view in range(views):
        color = read(pictures / f'{species}-{view}-color.png')
        data = read(pictures / f'{species}-{view}-data.png')
        cover = color[..., 3:]
        if species in YELLOW_LEAVES:
            leaf = np.clip((color[..., 1:2] / np.maximum(color[..., :1], 1e-3) - 1) / 0.05, 0, 1)
            color[..., :3] *= 1 + leaf * (LESS_YELLOW - 1)
        occlusion = np.clip(data[..., 2:3] / max(1e-6, np.percentile(data[..., 2][cover[..., 0] > 0.5], 90)), 0, 1)
        # Darkening in display space, which is what the picture is stored in.
        dark = (0.15 + 0.85 * occlusion) ** (1 / 2.2)
        at = np.s_[slot // COLUMNS * SIZE:(slot // COLUMNS + 1) * SIZE, slot % COLUMNS * SIZE:(slot % COLUMNS + 1) * SIZE]
        color_atlas[at] = spread(color[..., :3] * dark * cover, cover)
        shape_atlas[at] = np.concatenate([spread(data[..., :2] * cover, cover), cover], 2)
        slot += 1

for name, atlas, quality in [('color', color_atlas, '84'), ('shape', shape_atlas, '88')]:
    with tempfile.NamedTemporaryFile(suffix='.png') as png:
        subprocess.run(
            ['ffmpeg', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{atlas.shape[1]}x{atlas.shape[0]}', '-i', '-', png.name],
            input=(np.clip(atlas, 0, 1) * 255 + 0.5).astype(np.uint8).tobytes(), check=True)
        subprocess.run(['cwebp', '-quiet', '-sharp_yuv', '-q', quality, png.name, '-o', str(target / f'roadside-{chosen}-{name}.webp')], check=True)
