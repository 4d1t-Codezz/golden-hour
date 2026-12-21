"""Build the lightweight traffic M4 from the attributed uncompressed source GLB."""
import sys
from pathlib import Path

import bpy

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(Path(sys.argv[1]).resolve()))
slots = ('paint', 'glass', 'rubber', 'alloy', 'tail', 'lamps', 'trim')
materials = {name:bpy.data.materials.new(name) for name in slots}
for obj in list(bpy.context.scene.objects):
    if obj.type != 'MESH':
        continue
    source = obj.active_material.name.lower()
    if any(name in source for name in ('engine','dash')):
        bpy.data.objects.remove(obj, do_unlink=True)
        continue
    role = 'trim'
    for fragment,name in [('body15','paint'),('livery','paint'),('zx1','paint'),('windows','glass'),('rim001','rubber'),
                          ('rim1','alloy'),('redlight','tail'),('led','lamps'),('logo','alloy')]:
        if fragment in source:
            role = name
            break
    obj.data.materials.clear()
    obj.data.materials.append(materials[role])
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    triangles = sum(len(p.vertices)-2 for p in obj.data.polygons)
    target = 2200 if role == 'paint' else 320
    if triangles > target:
        decimate = obj.modifiers.new('Traffic triangle budget','DECIMATE')
        decimate.ratio = max(.032, target / triangles)
        bpy.ops.object.modifier_apply(modifier=decimate.name)

bpy.ops.export_scene.gltf(filepath=str(Path(sys.argv[2]).resolve()),export_format='GLB')
