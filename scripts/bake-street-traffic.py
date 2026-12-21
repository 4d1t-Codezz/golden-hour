"""Prepare open-licensed traffic meshes. Inputs are the original glTF source directories."""
import math
import sys
from pathlib import Path

import bpy

sources = Path(sys.argv[1]).resolve()
dest = Path(__file__).resolve().parents[1] / 'assets/traffic'
for name, length, yaw, output in [('accord18',4.88,-90,'saloon'),('crv25',4.70,0,'suv'),('model3',4.69,0,'electric')]:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(sources / name / 'scene.gltf'))
    roles = {n:bpy.data.materials.new(n) for n in
             ('paint','trim','glass','alloy','rubber','tail','lamps','lightAmber','interior','plate')}
    meshes = [o for o in bpy.context.scene.objects if o.type=='MESH']
    for ob in meshes:
        material = (ob.active_material.name if ob.active_material else '').lower()
        node = ob.name.lower()
        role = 'trim'
        if name == 'crv25':
            if len(ob.data.polygons)<20 and ('paint' in material or 'rim.001' in node):
                bpy.data.objects.remove(ob,do_unlink=True)
                continue
            if material == 'glassclear':
                bpy.data.objects.remove(ob,do_unlink=True)
                continue
            if 'paintblue' in material or 'blue.001' in material: role='paint'
            elif 'winshield' in material: role='glass'
            elif 'redlamp' in material: role='tail'
            elif 'drl' in node: role='lamps'
            elif 'tyre' in material: role='rubber'
            elif 'rim' in material or 'chrome' in material: role='alloy'
            elif 'license' in material: role='plate'
        elif name == 'model3':
            if 'interior' in material or material in ('blacksuade','wood','licenseplatetext'):
                bpy.data.objects.remove(ob,do_unlink=True)
                continue
            if 'carpaint' in material: role='paint'
            elif 'glass' in material: role='glass'
            elif material == 'redlight': role='tail'
            elif material == 'orangelights': role='lightAmber'
            elif material == 'innerlights': role='lamps'
            elif material == 'tirerubber': role='rubber'
            elif material in ('tire_rims','silver','mirror'): role='alloy'
            elif material.startswith('licenseplate'): role='plate'
        if name != 'accord18':
            if material == 'tire_rims' or 'rim' in node:
                ob.name = 'Traffic rim ' + ob.name
            ob.data.materials.clear()
            ob.data.materials.append(roles[role])
        else:
            ob.active_material.name='scan'
            for image in bpy.data.images:
                if max(image.size)>1024:
                    image.scale(1024,1024)
        bpy.context.view_layer.objects.active=ob
        bpy.ops.object.select_all(action='DESELECT')
        ob.select_set(True)
        count=sum(len(face.vertices)-2 for face in ob.data.polygons)
        target = 5200 if name == 'accord18' else 4800 if role in ('paint', 'glass', 'tail') else 1250
        if count > target:
            dec=ob.modifiers.new('Traffic mesh reduction','DECIMATE')
            dec.ratio=target/count
            bpy.ops.object.modifier_apply(modifier=dec.name)
    from mathutils import Vector, Matrix
    transforms={ob:ob.matrix_world.copy() for ob in bpy.context.scene.objects if ob.type=='MESH'}
    rotation=Matrix.Rotation(math.radians(yaw),4,'Z')
    points=[rotation @ mx @ Vector(corner) for ob,mx in transforms.items() for corner in ob.bound_box]
    mn=[min(p[i] for p in points) for i in range(3)]
    mx=[max(p[i] for p in points) for i in range(3)]
    fit=Matrix.Scale(length/(mx[1]-mn[1]),4) @ Matrix.Translation((-(mn[0]+mx[0])/2,-(mn[1]+mx[1])/2,-mn[2]))
    for ob,matrix in transforms.items():
        ob.parent=None
        ob.matrix_world=fit @ rotation @ matrix
    bpy.ops.export_scene.gltf(filepath=str(dest / f'{output}.glb'),export_format='GLB',export_animations=False,export_image_format='JPEG')
