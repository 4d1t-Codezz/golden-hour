"""Convert the four L17 OBJ patches of Helsinki tile 672495a1 into a local GLB."""
from pathlib import Path
import sys

import bpy
from mathutils import Vector

source = Path(sys.argv[1])
target = Path(sys.argv[2])
bpy.ops.wm.read_factory_settings(use_empty=True)
for patch in sorted(source.glob('Tile_+027_+017_L17_000?.obj')):
    bpy.ops.wm.obj_import(filepath=str(patch), forward_axis='NEGATIVE_Y', up_axis='Z')
meshes = [obj for obj in bpy.context.scene.objects if obj.type == 'MESH']
if len(meshes) != 4:
    raise ValueError('Expected four OBJ patches')
points = [obj.matrix_world @ Vector(corner) for obj in meshes for corner in obj.bound_box]
west, east = min(p.x for p in points), max(p.x for p in points)
south, north = min(p.y for p in points), max(p.y for p in points)
anchor = Vector(((west + east) / 2, (south + north) / 2, 0))
for obj in meshes:
    transform = obj.matrix_world.copy()
    inverse = transform.inverted()
    # Sink the cut edges below the surrounding ground for an isolated roadside tile.
    for vertex in obj.data.vertices:
        point = transform @ vertex.co
        edge = min(point.x - west, east - point.x, point.y - south, north - point.y)
        fade = max(0, min(1, edge / 26))
        point.z = -3 + (point.z + 3) * fade * fade * (3 - 2 * fade)
        vertex.co = inverse @ point
    obj.data.validate()
    obj.location -= anchor
    bpy.context.view_layer.objects.active = obj
    modifier = obj.modifiers.new('Web mesh reduction', 'DECIMATE')
    modifier.ratio = .68
    bpy.ops.object.modifier_apply(modifier=modifier.name)
bpy.ops.export_scene.gltf(filepath=str(target.resolve()), export_format='GLB')
