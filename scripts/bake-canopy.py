"""Build branch cards from the Poly Haven leaf and needle photos."""
import random
from pathlib import Path
from PIL import Image, ImageEnhance

here = Path(__file__).resolve().parents[1]
root = Path(__import__('sys').argv[1])
def texture(base):
    rgba = Image.open(root / f'{base}-d.jpg').convert('RGBA')
    rgba.putalpha(Image.open(root / f'{base}-a.jpg').convert('L').point(lambda a: 0 if a < 18 else a))
    return rgba

leaf, fir = texture('leaf'), texture('fir')
atlas = Image.new('RGBA',(1536,512),(37,57,25,0))
for kind in range(3):
    rng = random.Random(2032 + kind)
    tile = Image.new('RGBA',(512,512),(37,57,25,0))
    for i in range(37 if kind < 2 else 22):
        if kind < 2:
            pieces = [(505,24,890,618),(0,39,205,147),(13,310,224,425),(217,408,404,525),(500,267,733,514)]
            crop = leaf.crop(rng.choice(pieces))
            scale = rng.uniform(.15,.37)
        else:
            pieces = [(281,405,678,793),(650,431,990,845),(191,33,427,331),(672,29,987,400)]
            crop = fir.crop(rng.choice(pieces))
            scale = rng.uniform(.24,.49)
        crop = crop.resize((max(1,int(crop.width*scale)),max(1,int(crop.height*scale))),Image.Resampling.LANCZOS)
        crop = crop.rotate(rng.uniform(-172,173) if kind<2 else rng.uniform(-136,-40),resample=Image.Resampling.BICUBIC,expand=True)
        crop = ImageEnhance.Brightness(crop).enhance(rng.uniform(.79,1.25))
        t = (i + .4) / (36 if kind < 2 else 21)
        x = 75 + 365*t
        envelope = (1-(2*t-1)**2)**.5 if 0<=t<=1 else 0
        for mirror in [-1,1]:
            y = 256+mirror*rng.uniform(6,194)*envelope
            tile.alpha_composite(crop, (int(x-crop.width*.5),int(y-crop.height*.5)))
    atlas.paste(tile, (kind*512,0))
atlas.save(here / 'assets/surfaces/canopy.png',optimize=True)
