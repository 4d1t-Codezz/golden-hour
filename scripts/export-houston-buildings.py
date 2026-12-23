"""Convert Houston footprint and height GeoJSON exports into local building geometry."""
import csv
import json
import sys
from pathlib import Path

import numpy as np

root = Path(__file__).resolve().parents[1]
road = np.concatenate(json.loads((root / 'src/world/houstonRouteData.js').read_text().split(' = ')[1].rstrip(';\n')))
edges = np.roll(road, -1, axis=0) - road
edge_lengths = np.maximum(.0001, (edges * edges).sum(axis=1))


def project(coordinates):
    return np.array([(round((lon + 95.405) * 96600, 1), round((29.75 - lat) * 110850, 1)) for lon, lat in coordinates])


def rings(feature):
    geom = feature['geometry']
    if geom and geom['type'] == 'Polygon':
        yield geom['coordinates'][0]
    elif geom and geom['type'] == 'MultiPolygon':
        for poly in geom['coordinates']:
            yield poly[0]


survey = []
for feature in json.loads(Path(sys.argv[2]).read_text())['features']:
    height = feature['properties'].get('bldg_heigh')
    if not height or height < 10:
        continue
    for ring in rings(feature):
        survey.append((project(ring[:-1]).mean(axis=0), height * .3048))

with (root / 'scripts/houston-landmarks.csv').open() as landmark_file:
    sites = [
        (project([(float(row['lon']), float(row['lat']))])[0], float(row['height_m']), int(row['profile']), row['design'])
        for row in csv.DictReader(landmark_file)
        if -95.495 < float(row['lon']) < -95.328 and 29.705 < float(row['lat']) < 29.793
    ]
rows = []
for feature in json.loads(Path(sys.argv[1]).read_text()):
    for ring in rings(feature):
        xy = project(ring[:-1])
        if len(xy) < 3:
            continue
        center = xy.mean(axis=0)
        nxt = np.roll(xy,-1,axis=0)
        area = abs((xy[:,0]*nxt[:,1]-xy[:,1]*nxt[:,0]).sum()) * .5
        delta = center - road
        t = np.clip((delta * edges).sum(axis=1)/edge_lengths, 0, 1)
        gap = np.sqrt(((delta - t[:,None] * edges)**2).sum(axis=1).min())
        if gap < 28 or gap > 900 or area < (108 if gap < 180 else 320):
            continue
        seed = feature['properties']['OBJECTID']
        commercial = area > 600
        form = (seed % 3 if commercial else 3)
        h = (5.5 + (seed % 11)*.66) if commercial else (4 + (seed % 7)*.5)
        for point, height in survey:
            if np.linalg.norm(point - center) < 16:
                h, form = height, 0 if height > 35 else form
        rows.append([h, form, xy.tolist(), center.tolist()])
used = set()
for place, height, form, design in sites:
    # Use the matching survey outline when available. Buildings missing from
    # the lidar sample get a coordinate-accurate massing approximation.
    candidates = [(float(np.linalg.norm(np.array(row[3])-place)), i) for i,row in enumerate(rows) if i not in used and min(np.ptp(np.array(row[2]),axis=0)) > 18]
    distance, row = min(candidates)
    if distance < 44:
        rows[row][0:2] = [height, form]
        rows[row].append(design)
        used.add(row)
    else:
        width = 18 + height * .085
        ring = np.array([[-1,-.7],[-1,.7],[-.72,1],[.75,1],[1,.7],[1,-.7],[.75,-1],[-.72,-1]])
        rows.append([height, form, np.round(place + ring * width, 1).tolist(), place.tolist(), design])
        used.add(len(rows)-1)

dest = root / 'src/world/houstonFootprints.js'
with dest.open('w') as out:
    out.write('// Derived from Houston-area aerial LiDAR and building height records. See README.\nexport const footprints = [\n')
    for height, form, ring, _, *design in rows:
        # Landmarks end with their look and outline, e.g. "curtainWall wedge" (see cityPlan.js).
        out.write(json.dumps([round(height,1),form,ring,*filter(None,design)], separators=(',',':'))+',\n')
    out.write('];\n')
print(f'Exported {len(rows)} building footprints')
