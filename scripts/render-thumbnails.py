"""Garage pictures: each car from its game model in its factory paint, on a clear background.

Run by scripts/thumbnails.sh. Renders on the processor.
"""
import json
import math
import re
import sys
from pathlib import Path

import bpy
from mathutils import Vector

LISTING, MODELS, OUT = (Path(p) for p in sys.argv[sys.argv.index('--') + 1:])
SIZE = (560, 250)
# Role, or the 911's own material names: base colour, metallic, roughness, glow. First match wins.
LOOKS = [
    (r'^(paint|body)$|carpaint\.003', 'paint'),
    (r'^accent$', 'accent'),
    (r'caliper|brake_2|brake_wire', 'caliper'),
    (r'taillight|tail_light|brake_light|brakelight|red', ((0.45, 0.0, 0.0), 0, 0.2, 1.2)),
    (r'^(drl|lamp)$|front_light$|headlight_high|^orange', ((0.9, 0.95, 1), 0, 0.2, 1.6)),
    (r'^rim|wheels_chrome|hubcap|wheel_screw', 'wheel'),
    (r'tyre|tires', ((0.012, 0.012, 0.012), 0, 0.75, 0)),
    (r'disc|disk|amdb11_brake', ((0.35, 0.35, 0.36), 1, 0.35, 0)),
    (r'glass|lens', ((0.012, 0.014, 0.017), 0, 0.03, 0)),
    (r'chrome|exhaust|badge|gold|alumin|mirror', ((0.45, 0.45, 0.47), 1, 0.2, 0)),
    (r'gloss_black|carbon', ((0.012, 0.012, 0.013), 0, 0.15, 0)),
    (r'', ((0.018, 0.018, 0.02), 0, 0.5, 0)),
]


def linear(hex_colour):
    channels = [int(hex_colour[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return tuple(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in channels)


def dress(material, livery):
    # A printed part (see prepare-car.py) shows its own picture.
    if material.name.startswith('printed-'):
        return
    look = next(look for pattern, look in LOOKS if re.search(pattern, re.sub(r'^twixer_992_', '', material.name.lower())))
    coat = 0
    if look in ('paint', 'accent'):
        coat, look = 1, (linear(livery[look]), 0.35 if livery['finish'] != 'gloss' else 0, 0.32, 0)
    elif look == 'wheel':
        look = (linear(livery['wheelColor']), 0.8, 0.3, 0)
    elif look == 'caliper':
        look = (linear(livery['caliperColor']), 0, 0.3, 0)
    colour, metallic, roughness, glow = look
    material.use_nodes = True  # Blender before 6 needs it
    tree = material.node_tree
    tree.nodes.clear()
    shader, output = tree.nodes.new('ShaderNodeBsdfPrincipled'), tree.nodes.new('ShaderNodeOutputMaterial')
    tree.links.new(shader.outputs[0], output.inputs[0])
    for name, value in {'Base Color': (*colour, 1), 'Metallic': metallic, 'Roughness': roughness, 'Coat Weight': coat, 'Coat Roughness': 0.03, 'Emission Color': (*colour, 1), 'Emission Strength': glow}.items():
        shader.inputs[name].default_value = value


def bounds(objects):
    points = [o.matrix_world @ Vector(corner) for o in objects for corner in o.bound_box]
    return Vector(map(min, zip(*points))), Vector(map(max, zip(*points)))


def softbox(scene, at, target, size, power):
    light = bpy.data.objects.new('softbox', bpy.data.lights.new('softbox', 'AREA'))
    light.data.shape, light.data.size, light.data.size_y, light.data.energy = 'RECTANGLE', *size, power
    light.location = at
    light.rotation_euler = (target - at).to_track_quat('-Z', 'Y').to_euler()
    scene.collection.objects.link(light)


def render(model, entry):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(MODELS / entry['file']))
    scene = bpy.context.scene
    meshes = [o for o in scene.objects if o.type == 'MESH']
    lamps = [o for o in meshes if any(re.search('brake_?light|red_lights', s.name.lower()) for s in o.material_slots if s.material)]
    for material in {s.material for o in meshes for s in o.material_slots if s.material}:
        dress(material, entry['livery'])
    low, high = bounds(meshes)
    size, middle = high - low, (low + high) / 2
    metre = max(size) / 4.6
    along = Vector((1, 0, 0)) if size.x > size.y else Vector((0, 1, 0))
    rear = sum((sum(bounds([o]), Vector()) / 2 for o in lamps), Vector()) / len(lamps) - middle
    front = -along if rear.dot(along) > 0 else along
    side = Vector((-front.y, front.x, 0))
    up = Vector((0, 0, 1))

    softbox(scene, middle + up * 4 * metre + side * metre, middle, (5 * metre, 1.6 * metre), 420 * metre ** 2)
    softbox(scene, middle + side * 5 * metre + up * 1.2 * metre + front * 2 * metre, middle, (5 * metre, 0.7 * metre), 260 * metre ** 2)
    softbox(scene, middle + front * 6 * metre + up * 2 * metre, middle, (2 * metre, 2 * metre), 160 * metre ** 2)
    scene.world = bpy.data.worlds.new('dark')
    scene.world.use_nodes = True
    scene.world.node_tree.nodes['Background'].inputs[0].default_value = (0.045, 0.05, 0.06, 1)

    camera = bpy.data.objects.new('camera', bpy.data.cameras.new('camera'))
    scene.collection.objects.link(camera)
    scene.camera = camera
    turn = math.radians(34)
    look = side * math.cos(turn) + front * math.sin(turn) + up * 0.16
    camera.data.lens, camera.data.clip_end = 95, 200 * metre
    camera.location = middle + look.normalized() * 14 * metre
    camera.rotation_euler = (middle - camera.location).to_track_quat('-Z', 'Y').to_euler()
    scene.render.resolution_x, scene.render.resolution_y = SIZE
    bpy.context.view_layer.update()
    bpy.ops.object.select_all(action='DESELECT')
    for mesh in meshes:
        mesh.select_set(True)
    bpy.ops.view3d.camera_to_view_selected()
    camera.data.lens *= 0.96

    scene.render.engine = 'CYCLES'
    scene.cycles.device, scene.cycles.samples, scene.cycles.use_denoising = 'CPU', 40, True
    scene.render.threads_mode, scene.render.threads = 'FIXED', 5
    scene.render.film_transparent = True
    scene.view_settings.view_transform = 'Standard'
    settings = scene.render.image_settings
    settings.file_format, settings.color_mode, settings.quality = 'WEBP', 'RGBA', 82
    scene.render.filepath = str(OUT / f'{model}.webp')
    bpy.ops.render.render(write_still=True)


for model, entry in json.loads(LISTING.read_text()).items():
    render(model, entry)
    print('PICTURE', model)
