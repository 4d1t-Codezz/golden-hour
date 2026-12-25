"""Photograph trees from all sides for the freeway's roadside (src/world/roadsideTrees.js).

usage: blender -b -t 4 -P scripts/bake-trees.py -- <models> <out> <species>

<models> holds the unpacked 1K glTFs of the Poly Haven (CC0) plants named in SPECIES, each with the leaf
mask saved as alpha.jpg. Live oaks, pines and palms are grown here. Every view becomes two square pictures in <out>:
<species>-<view>-color.png, and -data.png with the camera-space normal in red and green and ambient
occlusion in blue. Pack them with scripts/pack-trees.py.
"""
import math
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix, Vector

models, out, species = Path(sys.argv[-3]), Path(sys.argv[-2]), sys.argv[-1]
SIZE = 512
rng = np.random.default_rng([1836, *species.encode()])
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def material(name, color, mask=None, foliage=None):
    """An unlit material that shows either its colour or its normal and occlusion.

    foliage says where the outward direction of a leaf's surroundings comes from: 'bulge', stored
    with a tree grown here, or 'centre', away from the middle of the crown.
    """
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nodes, links = m.node_tree.nodes, m.node_tree.links
    nodes.clear()

    def node(kind, **settings):
        n = nodes.new(kind)
        for key, value in settings.items():
            setattr(n, key, value)
        return n

    if isinstance(color, Path):
        tint = node('ShaderNodeTexImage', image=bpy.data.images.load(str(color))).outputs['Color']
    else:
        tint = node('ShaderNodeVertexColor', layer_name='tint').outputs['Color']
    # Normal, turned to face the viewer. Leaves borrow most of theirs from the shape of the crown,
    # which is what makes a tree shade as one soft volume.
    geometry = node('ShaderNodeNewGeometry')
    facing = node('ShaderNodeMath', operation='MULTIPLY_ADD')
    links.new(geometry.outputs['Backfacing'], facing.inputs[0])
    facing.inputs[1].default_value, facing.inputs[2].default_value = -2, 1
    leaf = node('ShaderNodeVectorMath', operation='SCALE')
    links.new(geometry.outputs['Normal'], leaf.inputs[0])
    links.new(facing.outputs[0], leaf.inputs['Scale'])
    normal = leaf.outputs[0]
    if foliage:
        if foliage == 'bulge':
            outward = node('ShaderNodeAttribute', attribute_name='bulge').outputs['Vector']
        else:
            away = node('ShaderNodeVectorMath', operation='SUBTRACT')
            away.name = 'away'
            links.new(geometry.outputs['Position'], away.inputs[0])
            outward = away.outputs[0]
        crown = node('ShaderNodeVectorMath', operation='NORMALIZE')
        links.new(outward, crown.inputs[0])
        blend = node('ShaderNodeMix', data_type='VECTOR')
        blend.inputs['Factor'].default_value = 0.72
        links.new(normal, blend.inputs[4])
        links.new(crown.outputs[0], blend.inputs[5])
        unit = node('ShaderNodeVectorMath', operation='NORMALIZE')
        links.new(blend.outputs[1], unit.inputs[0])
        normal = unit.outputs[0]
    view = node('ShaderNodeVectorTransform', vector_type='NORMAL', convert_from='WORLD', convert_to='CAMERA')
    links.new(normal, view.inputs[0])
    split = node('ShaderNodeSeparateXYZ')
    links.new(view.outputs[0], split.inputs[0])
    occlusion = node('ShaderNodeAmbientOcclusion', samples=6)
    occlusion.name = 'occlusion'
    join = node('ShaderNodeCombineXYZ')
    for axis in range(2):
        half = node('ShaderNodeMath', operation='MULTIPLY_ADD')
        half.inputs[1].default_value = half.inputs[2].default_value = 0.5
        links.new(split.outputs[axis], half.inputs[0])
        links.new(half.outputs[0], join.inputs[axis])
    links.new(occlusion.outputs['AO'], join.inputs[2])
    choose = node('ShaderNodeMix', data_type='RGBA')
    choose.name = 'choose'
    links.new(tint, choose.inputs[6])
    links.new(join.outputs[0], choose.inputs[7])
    glow = node('ShaderNodeEmission')
    links.new(choose.outputs[2], glow.inputs['Color'])
    surface = glow.outputs[0]
    if mask:
        image = bpy.data.images.load(str(mask))
        image.colorspace_settings.name = 'Non-Color'
        cut = node('ShaderNodeMixShader')
        links.new(node('ShaderNodeTexImage', image=image).outputs['Color'], cut.inputs[0])
        links.new(node('ShaderNodeBsdfTransparent').outputs[0], cut.inputs[1])
        links.new(surface, cut.inputs[2])
        surface = cut.outputs[0]
    links.new(surface, node('ShaderNodeOutputMaterial').inputs['Surface'])
    return m


def load(folder, only):
    base = models / folder
    before = set(scene.objects)
    bpy.ops.import_scene.gltf(filepath=str(base / f'{folder}.gltf'))
    made = {}
    kept = []
    for o in [o for o in scene.objects if o.type == 'MESH' and o not in before]:
        if only and only not in o.name:
            bpy.data.objects.remove(o)
            continue
        for slot in o.material_slots:
            name = slot.material.name.split('.')[0]
            if name not in made:
                part = name[len(folder):].strip('_')
                picture = base / 'textures' / f'{folder}{"_" + part if part else ""}_diff_1k.jpg'
                if not picture.exists():
                    picture = base / 'textures' / f'{folder}_diff_1k.jpg'
                # Small plants have one picture for stems and leaves alike.
                leafy = part == 'leaves' or folder in ONE_PICTURE
                made[name] = material(name + ' unlit', picture, base / 'alpha.jpg' if leafy or part == 'twigs' else None, 'centre' if leafy else None)
            slot.material = made[name]
        kept.append(o)
    return kept


ONE_PICTURE = ('didelta_spinosa', 'grass_medium_02')


def clump(radius, kinds):
    """Plants standing close together on a round patch: `kinds` lists (folder, only, how many, sizes)."""
    for folder, only, count, sizes in kinds:
        models_ = load(folder, only)
        for i in range(count):
            source = models_[i % len(models_)]
            # The plants of one model lie side by side, each away from its own origin.
            corners_ = np.array(source.bound_box)
            middle = (corners_.min(0) + corners_.max(0)) / 2
            root = Matrix.Translation((-middle[0], -middle[1], -corners_[:, 2].min()))
            twin = bpy.data.objects.new('twin', source.data)
            angle, reach = rng.uniform(0, math.tau), radius * math.sqrt((i + rng.random()) / count)
            size = rng.uniform(*sizes)
            # glTF counts height along y; the importer has turned the meshes upright.
            twin.matrix_world = Matrix.LocRotScale(
                Vector((reach * math.cos(angle), reach * math.sin(angle), 0)),
                Matrix.Rotation(rng.uniform(0, math.tau), 3, 'Z').to_quaternion(), Vector((size,) * 3)) @ root
            scene.collection.objects.link(twin)
        for o in models_:
            bpy.data.objects.remove(o)


def unit(v):
    return v / np.linalg.norm(v, axis=-1, keepdims=True)


class Mesh:
    """Triangles with a colour and an outward direction per vertex, gathered in bulk."""

    def __init__(self):
        self.points, self.faces, self.tints, self.bulges, self.count = [], [], [], [], 0

    def add(self, points, faces, tint, bulge=(0, 0, 1)):
        self.points.append(points)
        self.faces.append(np.asarray(faces) + self.count)
        self.tints.append(np.column_stack([np.broadcast_to(tint, (len(points), 3)), np.ones(len(points))]))
        self.bulges.append(np.broadcast_to(bulge, (len(points), 3)))
        self.count += len(points)

    def tube(self, path, radii, tint, sides=8):
        path = np.asarray(path, float)
        rings = []
        for i, p in enumerate(path):
            along = unit(path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)])
            side = unit(np.cross(along, [0.31, 0.95, 0.05]))
            up = np.cross(side, along)
            a = np.arange(sides) / sides * math.tau
            rings.append(p + radii[i] * (np.cos(a)[:, None] * side + np.sin(a)[:, None] * up))
        faces = []
        for i in range(len(path) - 1):
            for k in range(sides):
                a, b = i * sides + k, i * sides + (k + 1) % sides
                faces += [(a, b, a + sides), (b, b + sides, a + sides)]
        points = np.concatenate(rings)
        self.add(points, faces, np.clip(np.array(tint) * (1 + rng.normal(0, 0.16, (len(points), 1))), 0, 1))

    def leaves(self, base, direction, length, width, tint, bulge):
        """One flat pointed leaf or needle for every row of the arguments."""
        direction = unit(direction)
        side = unit(np.cross(direction, rng.normal(0, 1, direction.shape))) * width / 2
        middle = base + direction * length * 0.45
        points = np.stack([base, middle - side, base + direction * length, middle + side], 1).reshape(-1, 3)
        first = np.arange(len(base))[:, None] * 4
        self.add(points, np.concatenate([first + [0, 1, 2], first + [0, 2, 3]]), tint.repeat(4, 0), bulge.repeat(4, 0))

    def blade(self, base, direction, length, width, droop, tint, bulge, bends=3):
        """A long thin leaf that sags toward its tip."""
        direction = unit(direction)
        side = unit(np.cross(direction, rng.normal(0, 1, 3))) * width / 2
        points = []
        for i in range(bends + 1):
            t = i / bends
            middle = base + direction * length * t - np.array([0, 0, droop * length * t * t])
            taper = max(0.08, 1 - t ** 2.5)
            points += [middle - side * taper, middle + side * taper]
        faces = []
        for i in range(bends):
            a = i * 2
            faces += [(a, a + 1, a + 2), (a + 1, a + 3, a + 2)]
        self.add(np.array(points), faces, tint, bulge)

    def build(self, name, foliage=None):
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(np.concatenate(self.points), [], np.concatenate(self.faces).tolist())
        mesh.attributes.new('tint', 'FLOAT_COLOR', 'POINT').data.foreach_set('color', np.concatenate(self.tints).ravel())
        mesh.attributes.new('bulge', 'FLOAT_VECTOR', 'POINT').data.foreach_set('vector', np.concatenate(self.bulges).ravel())
        mesh.materials.append(material(name, None, foliage=foliage))
        scene.collection.objects.link(bpy.data.objects.new(name, mesh))


def shades(tint, count, amount):
    """`count` variations of a colour, lighter and darker."""
    return np.clip(np.array(tint) * (1 + rng.normal(0, amount, (count, 1))), 0, 1)


def live_oak(height, radius, lobes, lopsided):
    """Southern live oak: a short trunk under a wide dome of leaf clusters with dark gaps between them."""
    wood, foliage = Mesh(), Mesh()
    bark = (0.088, 0.076, 0.064)
    fork = np.array([0.12, -0.08, 0.17 * height])
    wood.tube([fork * k for k in np.linspace(0, 1, 6)], [0.44, 0.37, 0.34, 0.33, 0.33, 0.36], bark, 12)
    middle = np.array([0, 0, 0.42 * height])
    flat = np.array([1, 1, 0.74])
    for i in range(lobes):
        # Boughs cover the dome evenly from its skirt to its top; every sixth one fills the inside.
        climb = -0.45 + 1.45 * (i + 0.5) / lobes
        angle = i * 2.39996 + rng.normal(0, 0.3)
        inside = 0.45 if i % 6 == 0 else 1
        reach = math.sqrt(1 - climb * climb) * radius * rng.uniform(0.5, 1.0) * inside * (1 + lopsided * math.cos(angle))
        centre = np.array([reach * math.cos(angle), reach * math.sin(angle), height * (0.5 + 0.36 * climb * rng.uniform(0.7, 1.16))])
        size = radius * rng.uniform(0.1, 0.27)
        if i % 8 == 1:
            # Limbs leave the fork nearly level and turn up toward the light.
            steps = np.linspace(0, 1, 7)[:, None]
            limb = fork + (centre - fork) * np.concatenate([steps, steps, steps ** 1.7], 1)
            wood.tube(limb, np.linspace(0.17, 0.035, 7), bark, 6)
        clusters, each = int(8 + 36 * size * size), 48
        way = unit(rng.normal(0, 1, (clusters, 3)))
        # Most clusters sit near the outside, some stand out from it on a twig, and the rest lie deep.
        out_ = 1 - 0.6 * rng.random((clusters, 1)) ** 2 + rng.exponential(0.09, (clusters, 1))
        hearts = centre + way * flat * size * out_
        for heart, away, far in zip(hearts, way, out_[:, 0]):
            if far > 1.12:
                wood.tube([heart - away * flat * size * 0.5, heart, heart + away * 0.16], [0.014, 0.01, 0.005], bark, 3)
        green = shades((0.122, 0.152, 0.05), clusters, 0.16) * np.clip(0.16 + 2.6 * (out_ - 0.66), 0.16, 1.1)
        count = clusters * each
        scatter = rng.normal(0, 1, (count, 3)) * rng.uniform(0.05, 0.15, (clusters, 1)).repeat(each, 0)
        foliage.leaves(
            hearts.repeat(each, 0) + scatter, way.repeat(each, 0) * 0.5 + rng.normal(0, 0.7, (count, 3)),
            rng.uniform(0.07, 0.12, (count, 1)), 0.05, green.repeat(each, 0) * rng.uniform(0.82, 1.2, (count, 1)),
            (way * 0.4 + unit(hearts - middle) * 0.4).repeat(each, 0) + unit(scatter) * 0.6)
    wood.build('oak wood')
    foliage.build('oak leaves', 'bulge')


def pine(height, bare, radius, widest, lopsided):
    """Loblolly pine: a tall trunk, bare up to a share of its height, under a crown of needle tufts."""
    wood, needles = Mesh(), Mesh()
    lean = rng.normal(0, 0.5, 2)
    trunk = lambda t: np.array([lean[0] * t * t + 0.12 * math.sin(4 * t), lean[1] * t * t, height * t])
    steps = np.linspace(0, 0.98, 18)
    wood.tube([trunk(t) for t in steps], [0.26 * (1 - t) ** 0.7 + 0.03 for t in steps], (0.13, 0.108, 0.092), 12)
    limbs = 66
    for i in range(limbs):
        u = (i / (limbs - 1)) ** 0.9
        t = bare + (0.985 - bare) * u
        angle = i * 2.39996 + rng.normal(0, 0.4)
        profile = (u / widest) ** 0.6 if u < widest else ((1 - u) / (1 - widest)) ** 0.65
        spread = (radius * profile * (1 + lopsided * math.cos(angle)) + 0.45) * rng.uniform(0.72, 1.12)
        out_ = np.array([math.cos(angle), math.sin(angle), 0])
        start = trunk(t)
        rise = rng.uniform(0.05, 0.45) + 0.7 * max(0, u - 0.6)
        limb = np.array([start + out_ * spread * k + np.array([0, 0, spread * (rise * k * k - 0.12 * k)]) for k in np.linspace(0, 1, 6)])
        wood.tube(limb, np.linspace(0.055, 0.014, 6), (0.13, 0.105, 0.085), 5)
        # Tufts sit toward the tips; those near the trunk are few and in the dark.
        tufts, each = int(14 + spread * 17), 34
        k = np.append(rng.uniform(0.22, 1, tufts - 2) ** 0.8, [1, 1]) * 5
        joint = np.minimum(4, k.astype(int))
        anchor = limb[joint] + (limb[joint + 1] - limb[joint]) * (k - joint)[:, None]
        twig = unit(out_ * 0.5 + rng.normal(0, 0.6, (tufts, 3)) + [0, 0, 0.35]) * rng.uniform(0.15, 0.95, (tufts, 1)) * (0.5 + 0.1 * spread)
        tips = anchor + twig
        green = shades((0.142, 0.17, 0.054), tufts, 0.16) * np.clip(0.27 * k - 0.25, 0.16, 1.1)[:, None]
        count = tufts * each
        way = unit(unit(twig).repeat(each, 0) * 0.7 + rng.normal(0, 0.62, (count, 3)))
        axis = tips * [0, 0, 1] - [0, 0, 0.9]
        needles.leaves(
            tips.repeat(each, 0) - twig.repeat(each, 0) * rng.uniform(0, 0.5, (count, 1)), way,
            rng.uniform(0.15, 0.27, (count, 1)), 0.026, green.repeat(each, 0) * rng.uniform(0.82, 1.2, (count, 1)),
            unit(tips - axis).repeat(each, 0) * 0.55 + way * 0.6)
    wood.build('pine wood')
    needles.build('pine needles', 'bulge')


def palm(height, fronds, skirt):
    """Fan palm of the kind planted along Houston's frontage roads. The skirt is of dead fronds."""
    wood, leaves = Mesh(), Mesh()
    steps = np.linspace(0, 1, 40)
    trunk = [np.array([0.35 * t * t, 0.1 * math.sin(3 * t), height * t]) for t in steps]
    radii = [0.2 - 0.05 * t + 0.1 * max(0, 0.06 - t) / 0.06 + 0.012 * (i % 2) for i, t in enumerate(steps)]
    wood.tube(trunk, radii, (0.2, 0.165, 0.125), 14)
    top = trunk[-1]
    for i in range(fronds + skirt):
        dead = i >= fronds
        age = i / (fronds - 1)
        angle = i * 2.39996 + rng.normal(0, 0.2)
        # Young fronds stand up in the middle and old ones droop. Dead ones hang against the trunk.
        pitch = rng.uniform(-1.4, -1.1) if dead else 1.4 - 2.0 * age ** 0.85 + rng.normal(0, 0.12)
        out_ = np.array([math.cos(angle) * math.cos(pitch), math.sin(angle) * math.cos(pitch), math.sin(pitch)])
        base = top - np.array([0, 0, rng.uniform(0.2, 1.1) if dead else 0.45 * age - 0.1])
        reach = rng.uniform(0.5, 0.8) if dead else rng.uniform(1.05, 1.6)
        stem = [base + out_ * reach * k - np.array([0, 0, 0.3 * k * k]) for k in np.linspace(0, 1, 6)]
        wood.tube(stem, np.linspace(0.028, 0.014, 6), (0.22, 0.165, 0.1) if dead else (0.17, 0.2, 0.08), 4)
        heading = unit(stem[-1] - stem[-2])
        across = unit(np.cross(heading, [0, 0, 1]) + rng.normal(0, 0.25, 3))
        green = shades((0.27, 0.2, 0.125) if dead else (0.105, 0.138, 0.05), 1, 0.2)[0]
        # The blades of a fan are joined near the stem and part toward their tips, which hang.
        for blade in np.linspace(-1.5, 1.5, 30) * (0.45 if dead else 1):
            direction = heading * math.cos(blade) + across * math.sin(blade) + rng.normal(0, 0.03, 3)
            leaves.blade(stem[-1], direction, rng.uniform(0.7, 0.92) * (1 - 0.2 * abs(blade) / 1.5), 0.05, 0.25 + 0.35 * age, green, out_ + [0, 0, 0.35])
    wood.build('palm wood')
    leaves.build('palm leaves', 'bulge')


# How to make each tree, and how many views of it to take. Must match VIEWS in scripts/pack-trees.py.
SPECIES = {
    'oak-a': (live_oak, (9.6, 5.9, 72, 0.0), 2),
    'oak-b': (live_oak, (10.6, 5.2, 64, 0.12), 2),
    'oak-c': (live_oak, (8.6, 6.0, 76, 0.18), 2),
    'small-oak': (load, ('island_tree_01', ''), 6),
    'myrtle': (load, ('island_tree_02', ''), 4),
    'shrub-a': (load, ('searsia_lucida', '_a_'), 2),
    'shrub-b': (load, ('searsia_lucida', '_b_'), 2),
    'pine-a': (pine, (21, 0.42, 3.5, 0.32, 0.0), 3),
    'pine-b': (pine, (16, 0.24, 3.0, 0.1, 0.0), 2),
    'pine-c': (pine, (23, 0.55, 4.3, 0.5, 0.25), 2),
    'palm-a': (palm, (9.6, 44, 0), 2),
    'palm-b': (palm, (9.2, 38, 34), 1),
    'grass-a': (clump, (0.85, [('grass_medium_02', '', 260, (0.9, 1.7))]), 2),
    'grass-b': (clump, (0.6, [('grass_medium_02', '', 150, (1.1, 2.4))]), 2),
    'weeds': (clump, (0.7, [('grass_medium_02', '', 150, (1.1, 2.6)), ('othonna_cerarioides', '', 6, (0.3, 0.5)), ('didelta_spinosa', 'small', 5, (0.6, 1.0))]), 3),
    'hedge': (clump, (0.55, [('othonna_cerarioides', '', 7, (0.8, 1.15))]), 3),
    'bush': (clump, (0.75, [('didelta_spinosa', 'large', 2, (0.75, 0.95)), ('didelta_spinosa', 'medium', 4, (0.8, 1.2)), ('didelta_spinosa', 'small', 8, (0.7, 1.2)), ('grass_medium_02', '', 70, (0.9, 1.8))]), 3),
    'elm': (load, ('tree_small_02', ''), 3),
    'spreading': (load, ('jacaranda_tree', ''), 2),
}
grow, details, views = SPECIES[species]
grow(*details)

bpy.context.view_layer.update()
meshes = [o for o in scene.objects if o.type == 'MESH']
corners = []
for o in meshes:
    raw = np.empty(len(o.data.vertices) * 3, np.float32)
    o.data.vertices.foreach_get('co', raw)
    m = np.array(o.matrix_world)
    corners.append(raw.reshape(-1, 3) @ m[:3, :3].T + m[:3, 3])
corners = np.concatenate(corners)
low, high = corners.min(0), corners.max(0)
centre = Vector(((low[0] + high[0]) / 2, (low[1] + high[1]) / 2, 0))
reach = np.hypot(corners[:, 0] - centre.x, corners[:, 1] - centre.y).max()
frame = max(high[2] - low[2], 2 * reach) * 1.01
print(f'{species}: {high[2] - low[2]:.2f} m tall, {2 * reach:.2f} m wide, frame {frame:.2f} m')
for m in bpy.data.materials:
    if m.node_tree and 'away' in m.node_tree.nodes:
        m.node_tree.nodes['away'].inputs[1].default_value = (centre.x, centre.y, low[2] + (high[2] - low[2]) * 0.55)
    if m.node_tree and 'occlusion' in m.node_tree.nodes:
        m.node_tree.nodes['occlusion'].inputs['Distance'].default_value = frame * 0.12

camera = bpy.data.objects.new('camera', bpy.data.cameras.new('camera'))
camera.data.type = 'ORTHO'
camera.data.ortho_scale = frame
camera.data.clip_end = frame * 4
scene.collection.objects.link(camera)
scene.camera = camera
scene.render.engine = 'CYCLES'
scene.cycles.samples = 14
scene.cycles.use_denoising = False
scene.cycles.max_bounces = 0
scene.cycles.transparent_max_bounces = 24
scene.render.resolution_x = scene.render.resolution_y = SIZE
scene.render.film_transparent = True
scene.render.image_settings.file_format = 'PNG'
scene.render.image_settings.color_mode = 'RGBA'
scene.render.use_persistent_data = True
scene.world = bpy.data.worlds.new('dark')
out.mkdir(parents=True, exist_ok=True)
for view in range(views):
    # Half a turn is enough: from behind, a tree has the same outline mirrored, and the game mirrors them.
    angle = math.pi * view / views
    away = Vector((math.cos(angle), math.sin(angle), 0))
    camera.matrix_world = Matrix.LocRotScale(
        centre + away * frame * 2 + Vector((0, 0, low[2] + frame / 2)), away.to_track_quat('Z', 'Y'), None)
    for kind in ('color', 'data'):
        for m in bpy.data.materials:
            if m.node_tree and 'choose' in m.node_tree.nodes:
                m.node_tree.nodes['choose'].inputs['Factor'].default_value = float(kind == 'data')
        scene.view_settings.view_transform = 'Standard' if kind == 'color' else 'Raw'
        scene.render.filepath = str(out / f'{species}-{view}-{kind}.png')
        bpy.ops.render.render(write_still=True)
