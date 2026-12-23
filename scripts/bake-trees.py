"""Photograph trees from all sides for the freeway's roadside (src/world/roadsideTrees.js).

usage: blender -b -t 4 -P scripts/bake-trees.py -- <models> <out> <species>

<models> holds the unpacked 1K glTFs of the Poly Haven (CC0) trees, each with the leaf mask saved as
alpha.jpg. Pines and palms are grown here. Every view becomes two square pictures in <out>:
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
# source file, objects to keep, views
SPECIES = {
    'oak-a': ('jacaranda_tree', '', 6),
    'oak-b': ('island_tree_01', '', 6),
    'myrtle': ('island_tree_02', '', 4),
    'shrub-a': ('searsia_lucida', '_a_', 2),
    'shrub-b': ('searsia_lucida', '_b_', 2),
    'shrub-c': ('searsia_burchellii', '_large', 2),
    'pine': (None, 0, 5),
    'palm': (None, 0, 3),
}
rng = np.random.default_rng(1836)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def material(name, color, mask=None, foliage=False):
    """An unlit material that shows either its colour or its normal and occlusion."""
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
        away = node('ShaderNodeVectorMath', operation='SUBTRACT')
        away.name = 'away'
        links.new(geometry.outputs['Position'], away.inputs[0])
        crown = node('ShaderNodeVectorMath', operation='NORMALIZE')
        links.new(away.outputs[0], crown.inputs[0])
        blend = node('ShaderNodeMix', data_type='VECTOR')
        blend.inputs['Factor'].default_value = 0.6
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
    bpy.ops.import_scene.gltf(filepath=str(base / f'{folder}.gltf'))
    made = {}
    for o in [o for o in scene.objects if o.type == 'MESH']:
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
                cut = part in ('leaves', 'twigs')
                made[name] = material(name + ' unlit', picture, base / 'alpha.jpg' if cut else None, part == 'leaves')
            slot.material = made[name]


class Mesh:
    """Triangles with a colour per vertex, gathered in bulk."""

    def __init__(self):
        self.points, self.faces, self.tints, self.count = [], [], [], 0

    def add(self, points, faces, tint):
        self.points.append(points)
        self.faces.append(np.asarray(faces) + self.count)
        self.tints.append(np.broadcast_to([*tint, 1], (len(points), 4)))
        self.count += len(points)

    def tube(self, path, radii, tint, sides=8):
        path = np.asarray(path, float)
        rings = []
        for i, p in enumerate(path):
            along = path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)]
            along /= np.linalg.norm(along)
            side = np.cross(along, [0.31, 0.95, 0.05])
            side /= np.linalg.norm(side)
            up = np.cross(side, along)
            a = np.arange(sides) / sides * math.tau
            rings.append(p + radii[i] * (np.cos(a)[:, None] * side + np.sin(a)[:, None] * up))
        faces = []
        for i in range(len(path) - 1):
            for k in range(sides):
                a, b = i * sides + k, i * sides + (k + 1) % sides
                faces += [(a, b, a + sides), (b, b + sides, a + sides)]
        self.add(np.concatenate(rings), faces, tint)

    def blade(self, base, direction, length, width, droop, tint, bends=3):
        """A long thin leaf that sags toward its tip."""
        direction = direction / np.linalg.norm(direction)
        side = np.cross(direction, rng.normal(0, 1, 3))
        side *= width / 2 / np.linalg.norm(side)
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
        self.add(np.array(points), faces, tint)

    def build(self, name, foliage):
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(np.concatenate(self.points), [], np.concatenate(self.faces).tolist())
        mesh.attributes.new('tint', 'FLOAT_COLOR', 'POINT').data.foreach_set('color', np.concatenate(self.tints).ravel())
        mesh.materials.append(material(name, None, foliage=foliage))
        scene.collection.objects.link(bpy.data.objects.new(name, mesh))


def shade(tint, amount=0.22):
    return np.clip(np.array(tint) * (1 + rng.normal(0, amount)), 0, 1)


def unit(v):
    return v / np.linalg.norm(v)


def pine():
    """Loblolly pine: a tall bare trunk under an open crown of needle tufts."""
    wood, needles = Mesh(), Mesh()
    height = 21
    lean = rng.normal(0, 0.5, 2)
    trunk = lambda t: np.array([lean[0] * t * t + 0.12 * math.sin(4 * t), lean[1] * t * t, height * t])
    steps = np.linspace(0, 0.98, 18)
    wood.tube([trunk(t) for t in steps], [0.27 * (1 - t) ** 0.7 + 0.03 for t in steps], (0.115, 0.075, 0.052), 12)
    for i in range(62):
        t = 0.45 + 0.53 * (i / 61) ** 0.85
        spread = (3.9 * math.sin(math.pi * min(1, (t - 0.36) / 0.66) ** 0.8) + 0.5) * rng.uniform(0.6, 1.1)
        if t < 0.55 and rng.random() < 0.45:
            continue
        angle = i * 2.4 + rng.normal(0, 0.4)
        out_ = np.array([math.cos(angle), math.sin(angle), 0])
        start = trunk(t)
        rise = rng.uniform(0.05, 0.5) + 0.7 * max(0, t - 0.7)
        limb = [start + out_ * spread * k + np.array([0, 0, spread * (rise * k * k - 0.12 * k)]) for k in np.linspace(0, 1, 6)]
        wood.tube(limb, np.linspace(0.055, 0.014, 6), (0.13, 0.09, 0.065), 5)
        for _ in range(int(9 + spread * 7)):
            k = rng.uniform(0.35, 1)
            j = min(4, int(k * 5))
            anchor = limb[j] + (limb[j + 1] - limb[j]) * (k * 5 - j)
            twig = unit(out_ * 0.6 + rng.normal(0, 0.55, 3) + [0, 0, 0.45]) * rng.uniform(0.25, 0.8) * (0.5 + 0.12 * spread)
            tip = anchor + twig
            wood.tube([anchor, tip], [0.012, 0.007], (0.14, 0.1, 0.07), 3)
            green = shade((0.068, 0.105, 0.032), 0.25)
            for _ in range(58):
                direction = unit(unit(twig) * 0.75 + rng.normal(0, 0.62, 3))
                needles.blade(tip - twig * rng.uniform(0, 0.4), direction, rng.uniform(0.2, 0.34), 0.014, 0.25, green, 1)
    wood.build('pine wood', False)
    needles.build('pine needles', True)


def palm():
    """Fan palm of the kind planted along Houston's frontage roads."""
    wood, leaves = Mesh(), Mesh()
    height = 9.6
    steps = np.linspace(0, 1, 40)
    trunk = [np.array([0.35 * t * t, 0.1 * math.sin(3 * t), height * t]) for t in steps]
    radii = [0.24 - 0.07 * t + 0.1 * max(0, 0.06 - t) / 0.06 + 0.012 * (i % 2) for i, t in enumerate(steps)]
    wood.tube(trunk, radii, (0.2, 0.165, 0.125), 14)
    top = trunk[-1]
    for i in range(64):
        age = i / 63
        angle = i * 2.39996 + rng.normal(0, 0.15)
        # Young fronds stand up in the middle; old ones hang, and the oldest are brown.
        pitch = 1.35 - 2.35 * age + rng.normal(0, 0.09)
        out_ = np.array([math.cos(angle) * math.cos(pitch), math.sin(angle) * math.cos(pitch), math.sin(pitch)])
        base = top + np.array([0, 0, 0.25 - 0.75 * age])
        reach = rng.uniform(0.95, 1.35)
        stem = [base + out_ * reach * k - np.array([0, 0, 0.22 * k * k]) for k in np.linspace(0, 1, 5)]
        dead = age > 0.86
        wood.tube(stem, np.linspace(0.026, 0.013, 5), (0.24, 0.17, 0.09) if dead else (0.16, 0.2, 0.07), 4)
        heading = unit(stem[-1] - stem[-2])
        across = unit(np.cross(heading, [0, 0, 1]) + rng.normal(0, 0.1, 3))
        green = shade((0.3, 0.215, 0.12) if dead else (0.085, 0.135, 0.045), 0.15)
        for blade in np.linspace(-2.0, 2.0, 38):
            direction = heading * math.cos(blade) + across * math.sin(blade) + rng.normal(0, 0.04, 3)
            leaves.blade(stem[-1], direction, rng.uniform(0.75, 0.95) * (1 - 0.14 * abs(blade) / 2), 0.05, 0.35 + 0.3 * age, green, 3)
    wood.build('palm wood', False)
    leaves.build('palm leaves', True)


folder, only, views = SPECIES[species]
if folder:
    load(folder, only)
else:
    {'pine': pine, 'palm': palm}[species]()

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
        m.node_tree.nodes['occlusion'].inputs['Distance'].default_value = frame * 0.16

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
    angle = math.tau * view / views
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
