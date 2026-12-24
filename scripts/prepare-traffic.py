"""Turn a downloaded vehicle into the body that src/world/roadVehicles.js builds a traffic vehicle on.

    blender -b --factory-startup --disable-autoexec -P scripts/prepare-traffic.py -- <vehicle> <source.blend> <output.glb>

The output stands in the game's space (metres, ground at y 0, middle at z 0, nose toward +z). Materials
are named after the parts that src/world/fleet.js draws. Wheels are left out: the game adds its own.
Sources and licences are listed in README.md.
"""
import re
import sys
from pathlib import Path

import bpy
from mathutils import Matrix, Vector

# Each vehicle:
#   parts     (pattern, part) pairs tried in order on "object/material"; None leaves the mesh out
#   forward   the direction its nose points in the source (Blender space, z up)
#   size      metres: width, length, height of the parts that are kept
#   nose      where the nose ends up on the z axis
#   subdivide levels of smoothing the source's own subdivision may keep
#   budget    most triangles a part may keep
#   outward   parts of which the source has some faces inside out: all are turned away from the middle
VEHICLES = {
    # The tractor of the semi. Its trailer comes from roadVehicles.js.
    'tractor': {
        'forward': (0, -1),
        'scale': .762,
        'nose': 9.5,
        'subdivide': 1,
        'parts': [
            (r'^(Plane\.005|Circle\.00[23]|Cube\.003)/', None),
            (r'/window', 'glass'),
            (r'/lamp orange', 'amber'),
            (r'/lamp white', 'lamps'),
            (r'/Red truc', 'paint'),
            (r'^Plane\.001/', 'trim'),
            (r'', 'chrome'),
        ],
        'budget': {'paint': 7000, 'chrome': 5500},
    },
    'bus': {
        'forward': (1, 0),
        'size': (2.54, 12.2, 3.0),
        'nose': 6.1,
        'subdivide': 1,
        'parts': [
            (r'^wheel', None),
            (r'/Body', 'paint'),
            (r'/Windows', 'glass'),
            (r'/RearLights', 'tail'),
            (r'/(FrontLights|FogLights)', 'lamps'),
            (r'/Indicators', 'amber'),
            (r'/Metal', 'alloy'),
            (r'', 'trim'),
        ],
        'budget': {},
    },
    'classic': {
        'forward': (-1, 0),
        'scale': 1.53,
        'nose': 2.37,
        'subdivide': 1,
        'parts': [
            (r'^Circle', None),
            (r'^Cube\.001/', 'glass'),
            (r'^Cube\.0(02|08|10)/', 'trim'),
            (r'^Cylinder', 'lamps'),
            (r'^Cube\.0(03|04|05|06|07|09)/', 'chrome'),
            (r'', 'paint'),
        ],
        'budget': {},
        'outward': {'glass'},
    },
}
# Where a corner is shaded this much off its face (cosine), it takes the face's own direction: bent
# shading on flat panels looks like a stain.
BENT = .9


def main():
    name, source, output = sys.argv[sys.argv.index('--') + 1:]
    vehicle = VEHICLES[name]
    bpy.ops.wm.open_mainfile(filepath=str(Path(source).resolve()), load_ui=False, use_scripts=False)
    x, y = vehicle['forward']
    # Blender's space here: the nose toward -y, which the export turns into +z.
    turn = Matrix(((-y, x, 0, 0), (-x, -y, 0, 0), (0, 0, 1, 0), (0, 0, 0, 1)))
    for obj in bpy.data.objects:
        for modifier in obj.modifiers:
            if modifier.type == 'SUBSURF':
                modifier.levels = min(modifier.levels, vehicle['subdivide'])

    faces = {}
    graph = bpy.context.evaluated_depsgraph_get()
    wheels = []
    for obj in list(bpy.data.objects):
        if obj.type != 'MESH':
            continue
        evaluated = obj.evaluated_get(graph)
        mesh = evaluated.to_mesh()
        mesh.calc_loop_triangles()
        matrix = turn @ evaluated.matrix_world
        points = [matrix @ v.co for v in mesh.vertices]
        facing = matrix.to_3x3().inverted_safe().transposed()
        flipped = matrix.determinant() < 0
        for triangle in mesh.loop_triangles:
            slot = obj.material_slots[triangle.material_index].material if obj.material_slots else None
            key = f'{obj.name}/{slot.name if slot else ""}'
            part = next(part for pattern, part in vehicle['parts'] if re.search(pattern, key))
            corners = [(points[v], (facing @ mesh.corner_normals[loop].vector).normalized()) for v, loop in zip(triangle.vertices, triangle.loops)]
            if part is None:
                wheels.extend(point for point, _ in corners if 'Plane' not in obj.name and 'Cube' not in obj.name)
            else:
                faces.setdefault(part, []).append(corners[::-1] if flipped else corners)
        evaluated.to_mesh_clear()

    kept = [point for triangles in faces.values() for corners in triangles for point, _ in corners]
    low, high = [Vector(pick(point[axis] for point in kept) for axis in range(3)) for pick in (min, max)]
    ground = min(point.z for point in wheels)
    if 'size' in vehicle:
        width, length, height = vehicle['size']
        scale = Vector((width / (high.x - low.x), length / (high.y - low.y), height / (high.z - ground)))
    else:
        scale = Vector((vehicle['scale'],) * 3)
    origin = Vector(((low.x + high.x) / 2, low.y, ground))
    place = lambda p: Vector(((p.x - origin.x) * scale.x, (p.y - origin.y) * scale.y - vehicle['nose'], (p.z - origin.z) * scale.z))

    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj)
    for part, triangles in faces.items():
        # Corners that meet at one place are joined again, so that decimating leaves no gaps.
        index = {}
        polygons, normals = [], []
        middle = Vector((0, 0, (low.z + high.z) / 2 * scale.z - origin.z * scale.z))
        for corners in triangles:
            if part in vehicle.get('outward', ()):
                a, b, c = (place(point) for point, _ in corners)
                if (b - a).cross(c - a).dot((a + b + c) / 3 - middle) < 0:
                    corners = [(point, -normal) for point, normal in corners[::-1]]
            ids = [index.setdefault(tuple(round(c, 5) for c in place(point)), len(index)) for point, _ in corners]
            if len(set(ids)) == 3:
                polygons.append(ids)
                a, b, c = (place(point) for point, _ in corners)
                face = (b - a).cross(c - a).normalized()
                shaded = [Vector(n[i] / scale[i] for i in range(3)).normalized() for _, n in corners]
                normals.extend(face if n.dot(face) < BENT else n for n in shaded)
        mesh = bpy.data.meshes.new(part)
        mesh.from_pydata(list(index), [], polygons)
        if len(mesh.polygons) != len(polygons):
            raise SystemExit(f'{part}: faces were lost')
        for polygon in mesh.polygons:
            polygon.use_smooth = True
        mesh.normals_split_custom_set(normals)
        mesh.materials.append(bpy.data.materials.new(part))
        obj = bpy.data.objects.new(part, mesh)
        bpy.context.scene.collection.objects.link(obj)
        budget = vehicle['budget'].get(part)
        if budget and len(polygons) > budget:
            decimate = obj.modifiers.new('decimate', 'DECIMATE')
            decimate.ratio = budget / len(polygons)
        xs, ys, zs = zip(*index)
        print(f'PART {part}: {len(polygons)} triangles, budget {budget}, x {min(xs):.2f}..{max(xs):.2f}, z {-max(ys):.2f}..{-min(ys):.2f}, y {min(zs):.2f}..{max(zs):.2f}')
    hubs = [place(point) for point in wheels]
    print('WHEELS z', sorted({round(-p.y, 1) for p in hubs}), 'height', round(max(p.z for p in hubs), 3))
    bpy.ops.export_scene.gltf(filepath=str(Path(output).resolve()), export_format='GLB', export_apply=True, export_animations=False, export_extras=False)


main()
