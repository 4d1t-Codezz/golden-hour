"""Turn a downloaded car into the GLB the game draws.

    blender -b --factory-startup -P scripts/prepare-car.py -- <car> <source.glb> <output.glb>

The output stands in the game's car space (metres, ground at y 0, origin midway between the axles,
nose toward +z) and holds one mesh per role. A role is how src/world/car.js draws a surface:
'paint', 'accent', 'glass', 'lens' or a PART name. The source's textures and materials are dropped.
Sources and licences are listed in src/world/carModels.js.
"""
import math
import re
import sys
import time
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree
from mathutils.geometry import barycentric_transform, convex_hull_2d

# These turn with the wheels, so nothing they cover counts as hidden.
WHEEL_ROLES = {'TYRE', 'RIM', 'RIM_CENTRE', 'DISC', 'CALIPER', 'BRAKE_SHIELD'}
SEE_THROUGH_ROLES = {'glass', 'lens'}


# Splitters: each gets the middle of a face and the lowest and highest corner of the loose part it
# belongs to, all in car space, and returns the face's role.
def front_or_rear(front, rear):
    return lambda p, low, high: front if p.y < 0 else rear


def below_or_above(z, below, above):
    return lambda p, low, high: below if p.z < z else above


def round_lamp(x, z, inner):
    """The middle of each round tail lamp is its brake light."""
    return lambda p, low, high: 'BRAKE_LIGHT' if math.hypot(abs(p.x) - x, p.z - z) < inner else 'TAIL_LIGHT'


# The Koenigsegg comes as one mesh per material, so its loose parts are told apart by where they are.
def koenigsegg_glass(p, low, high):
    if high.y < -1.6 or low.y > 1.6:
        return 'lens'
    windscreen = low.y < -1.6
    side_window = min(abs(low.x), abs(high.x)) > .5 and low.z > .55 and high.z > .9
    return 'glass' if windscreen or side_window else 'INTERIOR'


def koenigsegg_metal(p, low, high):
    if high.y < -1.6:
        return 'HEADLIGHT_HOUSING'
    if low.y > 1.8 and abs(p.x) < .2:
        return 'EXHAUST'
    if low.y > 1.6:
        ring, bulbs = high.z < .69 and high.y - low.y > .15, high.y < 1.84
        return 'BRAKE_LIGHT' if bulbs else 'TAIL_LIGHT' if ring and low.z > .6 else 'SATIN_BLACK'
    if min(abs(low.x), abs(high.x)) > .9 and low.z > .75:
        return 'MIRROR_GLASS'
    return 'DARK_CHROME' if min(abs(low.x), abs(high.x)) > .75 else 'INTERIOR'


def koenigsegg_lamps(p, low, high):
    return 'DRL' if high.y < -1.6 else 'TAIL_LIGHT' if low.y > 1.6 else 'INTERIOR'


def koenigsegg_brakes(p, low, high):
    is_disc = high.z - low.z > .3
    return 'CALIPER' if not is_disc and low.z + high.z > .72 else 'DISC'


# Car space here is Blender's: metres, nose toward -y, z up, the car's left at +x. Each car:
#   wheelbase  real wheelbase in metres; it sets the scale
#   roles      (pattern, role) pairs tried in order on "parent/object/material", lower case. None
#              drops the mesh, a splitter divides it. 'GAP' is for strips laid in the gaps between
#              panels.
#   budget     most triangles a role may keep; a role that is not listed keeps them all
#   lathe      rebuild the tyres from their outline: modelled tread costs more triangles than the
#              rest of the car and does not show in dark rubber
#   cabin      for a model without an interior: where to build a simple one, in car-space metres
#              from the middle of the wheelbase. dash: rear edge of the dashboard, hip: the seats'
#              hip point, back: rear bulkhead, sill: bottom of the side windows, floor: cabin
#              floor, half_width: inner width at the doors / 2, deck: (y, z) of the far end of the
#              shelf under the rear window
CARS = {
    'mercedes-amg-one': {
        'wheelbase': 2.72,
        'roles': [
            (r'/body_color', 'paint'),
            (r'rubber', 'TYRE'),
            (r'brake_disc', 'DISC'),
            (r'rim1?_piano_black', 'RIM_CENTRE'),
            (r'rim1?_wheel_d|semi_cover', 'RIM'),
            (r'rim1?_wheel', 'RIM'),
            (r'light_line_metalic', 'DRL'),
            (r'light_block', 'HEADLIGHT_HOUSING'),
            (r'light_glass|rear_panel1', 'lens'),
            (r'body_window_b', 'SATIN_BLACK'),
            (r'body_window', 'glass'),
            (r'brake_lamp_glow', 'BRAKE_LIGHT'),
            (r'brake_lamp', 'TAIL_LIGHT'),
            (r'rear_light_center_metalic', 'THIRD_BRAKE_LIGHT'),
            (r'rear_ex2', 'EXHAUST'),
            (r'mirror_glass', 'MIRROR_GLASS'),
            (r'int_seat', 'SEAT'),
            (r'int_', 'INTERIOR'),
            (r'mizo', 'GAP'),
            (r'mesh_|rear_mesh|black_under', 'SATIN_BLACK'),
            (r'carbon|piano_black|black|metalic', 'GLOSS_BLACK'),
        ],
        'budget': {},
    },
    'mclaren-720s': {
        'wheelbase': 2.67,
        'lathe': True,
        'roles': [
            # The display plinth and its caption.
            (r'^(plane|text)', None),
            (r'^tire', 'TYRE'),
            (r'^circle', 'RIM_CENTRE'),
            (r'^(rim|nuts)', 'RIM'),
            (r'^cylinder', 'EXHAUST'),
            (r'/car_paint', 'paint'),
            (r'^backmirror.*/material', 'MIRROR_GLASS'),
            (r'^glass', 'glass'),
            (r'^headlight glass', 'lens'),
            (r'^light_', front_or_rear('DRL', 'REFLECTOR_RED')),
            (r'/light\.002', 'TAIL_LIGHT'),
            (r'/light\.001', 'BRAKE_LIGHT'),
            (r'^(bottom|rear wheel|front wheel|rear exhaust|aero\.001|wipers|front bumper)', 'SATIN_BLACK'),
            (r'', 'GLOSS_BLACK'),
        ],
        'cabin': {'dash': -.55, 'hip': .16, 'back': .60, 'sill': .80, 'floor': .16, 'half_width': .68, 'deck': (1.72, .80)},
        'budget': {'paint': 80000, 'GLOSS_BLACK': 18000, 'SATIN_BLACK': 11000, 'RIM': 16000, 'glass': 5000,
                   'DRL': 2000, 'REFLECTOR_RED': 500, 'INTERIOR': 8000},
    },
    'corvette-c8': {
        'wheelbase': 2.722,
        'lathe': True,
        'roles': [
            # The rear grille's wires: 136k triangles that read as the dark panel behind them.
            (r'^circle_22', None),
            (r'^wheel.*/tire', 'TYRE'),
            (r'^wheel.*/disc', 'RIM'),
            (r'^wheel.*/screw', 'RIM_CENTRE'),
            (r'/break1|^cube\.012.*/screw', 'CALIPER'),
            (r'/break', 'DISC'),
            (r'/main', 'paint'),
            (r'^cube_0/.*/window', 'glass'),
            (r'^cube\.007.*/(light|flash)', 'DRL'),
            (r'/redlight', 'TAIL_LIGHT'),
            (r'^cube\.013.*/flash', 'BRAKE_LIGHT'),
            (r'^cube\.013.*/dark', 'LAMP'),
            (r'/signallight', 'REFLECTOR_RED'),
            (r'/glass|^cube\.013.*/window', 'lens'),
            (r'/mirror', 'MIRROR_GLASS'),
            (r'/metal', 'EXHAUST'),
            (r'/plastic|^cube\.010', 'GLOSS_BLACK'),
            (r'', 'SATIN_BLACK'),
        ],
        'cabin': {'dash': -.42, 'hip': .20, 'back': .64, 'sill': .80, 'floor': .16, 'half_width': .70, 'deck': (1.56, .74)},
        'budget': {'paint': 62000, 'SATIN_BLACK': 24000, 'GLOSS_BLACK': 10000, 'INTERIOR': 8000, 'RIM': 12000, 'DISC': 6000,
                   'CALIPER': 5000, 'glass': 5000, 'EXHAUST': 2500, 'LAMP': 1000, 'lens': 3000, 'DRL': 2500, 'TAIL_LIGHT': 3000,
                   'BRAKE_LIGHT': 3000, 'REFLECTOR_RED': 1500, 'MIRROR_GLASS': 800},
    },
    'ferrari-488': {
        'wheelbase': 2.65,
        'lathe': True,
        'roles': [
            (r'/tyre_(thread|rest)', 'TYRE'),
            (r'/(tire_rim|tyre_nuts)', 'RIM'),
            (r'/(wheel_logo|default_material)', 'RIM_CENTRE'),
            (r'/tire_disc', 'DISC'),
            (r'/tyre_caliper', 'CALIPER'),
            (r'/material', 'paint'),
            (r'/rear_view_mirror', 'MIRROR_GLASS'),
            (r'/headlight_rounds|object_62/', 'DRL'),
            # Each of these also holds one of the main beams.
            (r'object_60/', below_or_above(.55, 'SATIN_BLACK', 'DRL')),
            (r'object_61/', below_or_above(.685, 'DRL', 'HEADLIGHT_HOUSING')),
            (r'/headlight_glass', 'lens'),
            (r'/glass', 'glass'),
            (r'/lambert10', round_lamp(.77, .813, .033)),
            (r'/(lambert11|pasted__)', 'BADGE'),
            (r'/exhaust$', 'EXHAUST'),
            (r'/(exhaust_cover|grill|tyre_cover|front_grill)|object_63/', 'SATIN_BLACK'),
            (r'', 'GLOSS_BLACK'),
        ],
        'cabin': {'dash': -.58, 'hip': .10, 'back': .52, 'sill': .80, 'floor': .16, 'half_width': .68, 'deck': (1.72, .78)},
        'budget': {'paint': 66000, 'GLOSS_BLACK': 20000, 'SATIN_BLACK': 12000, 'RIM': 16000, 'INTERIOR': 8000, 'RIM_CENTRE': 3000,
                   'DISC': 4000, 'CALIPER': 8000, 'BADGE': 3000, 'EXHAUST': 5000, 'glass': 6000, 'DRL': 3000,
                   'HEADLIGHT_HOUSING': 3000, 'TAIL_LIGHT': 4000},
    },
    'koenigsegg-one': {
        'wheelbase': 2.662,
        'lathe': True,
        'roles': [
            (r'/kop_body', 'paint'),
            (r'/kop_tyre', 'TYRE'),
            (r'/kop_rims', 'RIM'),
            (r'/kop_diskbrake', koenigsegg_brakes),
            (r'/kop_cockpit', koenigsegg_glass),
            (r'/kop_steel', koenigsegg_metal),
            (r'/kop_emissive', koenigsegg_lamps),
            (r'/kop_seats', 'SEAT'),
            (r'/kop_incarbonfiber', 'INTERIOR'),
            (r'/kop_outcarbonfiber', 'GLOSS_BLACK'),
            (r'/kop_(base|grills)', 'SATIN_BLACK'),
        ],
        'budget': {'GLOSS_BLACK': 24000, 'SATIN_BLACK': 24000, 'RIM': 18000, 'DISC': 5000, 'CALIPER': 6000,
                   'SEAT': 5000, 'INTERIOR': 14000, 'TAIL_LIGHT': 3000, 'BRAKE_LIGHT': 1200, 'DRL': 1500,
                   'HEADLIGHT_HOUSING': 3000, 'glass': 5000, 'lens': 2000, 'EXHAUST': 1200, 'DARK_CHROME': 4000},
    },
}


def role_of(key, rules):
    for pattern, role in rules:
        if re.search(pattern, key):
            return role
    raise SystemExit(f'No role for {key}')


def bake(obj, matrix):
    """The object's mesh alone, unparented, with its placement baked in."""
    mesh = obj.data.copy()
    mesh.transform(matrix)
    if matrix.determinant() < 0:
        mesh.flip_normals()
    return mesh


def keep_faces(mesh, wanted):
    """Drops the faces whose index is not wanted."""
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bm.faces.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[face for face in bm.faces if not wanted(face)], context='FACES')
    bm.to_mesh(mesh)
    bm.free()


def join(meshes, role):
    objects = []
    for mesh in meshes:
        while len(mesh.uv_layers):
            mesh.uv_layers.remove(mesh.uv_layers[0])
        for colour in list(mesh.color_attributes):
            mesh.color_attributes.remove(colour)
        mesh.materials.clear()
        mesh.polygons.foreach_set('material_index', [0] * len(mesh.polygons))
        obj = bpy.data.objects.new(role, mesh)
        bpy.context.scene.collection.objects.link(obj)
        objects.append(obj)
    select(objects)
    if len(objects) > 1:
        bpy.ops.object.join()
    joined = bpy.context.view_layer.objects.active
    joined.name = role
    joined.data.materials.clear()
    joined.data.materials.append(bpy.data.materials.get(role) or bpy.data.materials.new(role))
    return joined


def select(objects):
    bpy.ops.object.select_all(action='DESELECT')
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]


def load(source, car):
    """The source's meshes in car space, joined by role."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(source))
    bpy.context.view_layer.update()
    found = []
    for obj in [obj for obj in bpy.context.scene.objects if obj.type == 'MESH']:
        material = obj.active_material.name if obj.active_material else ''
        role = role_of(f'{obj.parent.name if obj.parent else ""}/{obj.name}/{material}'.lower(), car['roles'])
        if role is not None:
            found.append((role, bake(obj, obj.matrix_world)))
    for obj in list(bpy.context.scene.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    place = to_car_space([v.co for role, mesh in found if role == 'TYRE' for v in mesh.vertices], car['wheelbase'])
    meshes = {}
    for role, mesh in found:
        mesh.transform(place)
        for role, piece in split(mesh, role) if callable(role) else [(role, mesh)]:
            meshes.setdefault(role, []).append(piece)
    return {role: join(pieces, role) for role, pieces in meshes.items()}


def split(mesh, role_at):
    boxes = loose_parts(mesh)
    roles = [role_at(polygon.center, *boxes[polygon.index]) for polygon in mesh.polygons]
    for role in set(roles) - {None}:
        piece = mesh.copy()
        keep_faces(piece, lambda face: roles[face.index] == role)
        yield role, piece


def loose_parts(mesh):
    """For every face, the bounds of the connected surface it belongs to."""
    # glTF splits vertices along seams, so vertices count as connected when they share a place.
    leaders = {}
    leader = [leaders.setdefault(tuple(round(c, 5) for c in v.co), v.index) for v in mesh.vertices]

    def find(v):
        while leader[v] != v:
            leader[v] = leader[leader[v]]
            v = leader[v]
        return v

    for polygon in mesh.polygons:
        first = find(polygon.vertices[0])
        for v in polygon.vertices[1:]:
            leader[find(v)] = first
    members = {}
    for v in mesh.vertices:
        members.setdefault(find(v.index), []).append(v.co)
    boxes = {part: bounds(points) for part, points in members.items()}
    return [boxes[find(polygon.vertices[0])] for polygon in mesh.polygons]


def bounds(points):
    points = list(points)
    return (Vector(min(p[i] for p in points) for i in range(3)), Vector(max(p[i] for p in points) for i in range(3)))


def hubs(points):
    """Bounds of each tyre, keyed by (is_left, is_front)."""
    low, high = bounds(points)
    middle = (low + high) / 2
    corners = {}
    for p in points:
        corners.setdefault((p.x > middle.x, p.y < middle.y), []).append(p)
    if len(corners) != 4:
        raise SystemExit(f'Expected 4 tyres, found {len(corners)}')
    return {corner: bounds(part) for corner, part in corners.items()}


def to_car_space(tyre_points, wheelbase):
    boxes = hubs(tyre_points)
    axle = {front: sum((boxes[left, front][0].y + boxes[left, front][1].y) / 4 for left in (True, False)) for front in (True, False)}
    middle_x = sum((low.x + high.x) / 8 for low, high in boxes.values())
    ground = min(low.z for low, _ in boxes.values())
    scale = wheelbase / (axle[False] - axle[True])
    return Matrix.Scale(scale, 4) @ Matrix.Translation((-middle_x, -(axle[True] + axle[False]) / 2, -ground))


def fill_gaps(mesh, width=.009, raised=.0025):
    """
    Brings the dark strips between panels up to the paint and widens them: a true 5 mm gap is
    thinner than a pixel from the chase camera and breaks up into dashes.
    """
    weld(mesh)
    nearest = {}
    for edge in mesh.edges:
        a, b = edge.vertices
        across = mesh.vertices[b].co - mesh.vertices[a].co
        for v, away in ((a, -across), (b, across)):
            if v not in nearest or across.length < nearest[v].length:
                nearest[v] = away
    moves = [(v, nearest[v.index].normalized() * (width - nearest[v.index].length) / 2 + v.normal * raised)
             for v in mesh.vertices if v.index in nearest and nearest[v.index].length < width]
    for vertex, move in moves:
        vertex.co += move


def surface_tree(objects):
    vertices, faces = [], []
    for obj in objects:
        start = len(vertices)
        vertices += [v.co.copy() for v in obj.data.vertices]
        faces += [[start + i for i in polygon.vertices] for polygon in obj.data.polygons]
    return BVHTree.FromPolygons(vertices, faces)


def seen_from_outside(polygons, tree, rays=64):
    """Indices of the faces a camera above the road could see past the surfaces in the tree."""
    # A Fibonacci sphere without the directions that would look up through the road.
    golden = math.pi * (3 - math.sqrt(5))
    directions = []
    for i in range(rays):
        z = 1 - 2 * (i + .5) / rays
        if z > -.25:
            r = math.sqrt(1 - z * z)
            directions.append(Vector((r * math.cos(i * golden), r * math.sin(i * golden), z)))
    # Neighbouring faces tend to be seen from the same side, so the last direction that worked is
    # tried first; only truly hidden faces cost every ray.
    last = 0
    seen = set()
    for polygon in polygons:
        for step in range(len(directions)):
            i = (last + step) % len(directions)
            if tree.ray_cast(polygon.center + directions[i] * .0015, directions[i], 8)[0] is None:
                last = i
                seen.add(polygon.index)
                break
    return seen


def cull_hidden(parts):
    """Deletes faces nobody can see: engine internals, inner skins, duplicates."""
    solid = [obj for role, obj in parts.items() if role not in WHEEL_ROLES | SEE_THROUGH_ROLES]
    tree = surface_tree(solid)
    visible = [seen_from_outside(obj.data.polygons, tree) for obj in solid]
    for obj, seen in zip(solid, visible):
        mesh = obj.data
        # Faces touching a visible one stay: a gap may show them from an angle no ray had.
        touched = {v for i in seen for v in mesh.polygons[i].vertices}
        before = len(mesh.polygons)
        keep_faces(mesh, lambda face: any(v.index in touched for v in face.verts))
        print(f'  {obj.name}: hid {before - len(mesh.polygons)} of {before} faces')


def lathe_tyres(obj, segments=64, detail=.012):
    """Replaces each tyre by its outer cross-section turned about the axle."""
    points = [v.co.copy() for v in obj.data.vertices]
    bm = bmesh.new()
    for (left, front), (low, high) in hubs(points).items():
        hub = (low + high) / 2
        section = [Vector((p.x, math.hypot(p.y - hub.y, p.z - hub.z))) for p in points
                   if (p.x > 0) == left and (p.y < 0) == front]
        hull = []
        for i in convex_hull_2d(section):
            if not hull or (section[i] - hull[-1]).length > detail:
                hull.append(section[i])
        # The hull closes the tyre across the rim; the gap between the beads stays open.
        bore = min(range(len(hull)), key=lambda i: hull[i - 1].y + hull[i].y)
        hull = hull[bore:] + hull[:bore]
        rings = []
        for s in range(segments):
            angle = 2 * math.pi * s / segments
            rings.append([bm.verts.new((x, hub.y + r * math.sin(angle), hub.z + r * math.cos(angle))) for x, r in hull])
        for ring, after in zip(rings, rings[1:] + rings[:1]):
            for i in range(len(hull) - 1):
                bm.faces.new((ring[i], ring[i + 1], after[i + 1], after[i])).smooth = True
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if 'custom_normal' in obj.data.attributes:
        obj.data.attributes.remove(obj.data.attributes['custom_normal'])
    bm.to_mesh(obj.data)
    bm.free()


def grid(bm, rows, closed=False):
    """Skins rows of points into quads; closed joins the last row to the first."""
    verts = [[bm.verts.new(p) for p in row] for row in rows]
    pairs = list(zip(verts, verts[1:])) + ([(verts[-1], verts[0])] if closed else [])
    for a, b in pairs:
        for i in range(len(a) - 1):
            bm.faces.new((a[i], a[i + 1], b[i + 1], b[i])).smooth = True


def bucket_seat(bm, x, hip, floor):
    # Side profile from the cushion's front edge over the hip to the top of the headrest:
    # back from the hip, up from the floor, half width, how far the bolsters stand proud.
    profile = [(-.46, .27, .23, .02), (-.42, .31, .25, .05), (-.25, .27, .25, .06), (-.06, .21, .25, .07),
               (.03, .24, .25, .09), (.09, .38, .24, .11), (.16, .56, .25, .10), (.21, .69, .23, .05),
               (.235, .75, .15, .02), (.27, .84, .14, .03), (.30, .92, .11, .02)]
    across = [i / 5 for i in range(-5, 6)]
    front, rear = [], []
    for i, (y, z, half, bolster) in enumerate(profile):
        before, after = profile[max(i - 1, 0)], profile[min(i + 1, len(profile) - 1)]
        along = Vector((0, after[0] - before[0], after[1] - before[1])).normalized()
        out = Vector((0, -along.z, along.y))
        middle = Vector((x, hip + y, floor + z))
        front.append([middle + Vector((v * half, 0, 0)) + out * bolster * abs(v) ** 3 for v in across])
        rear.append([middle + Vector((v * half * .96, 0, 0)) - out * .07 * (1 - .5 * v * v) for v in across])
    # Around the shell: up the front, down the back.
    grid(bm, front + rear[::-1], closed=True)


def add_cabin(parts, dash, hip, back, sill, floor, half_width, deck):
    """Seats, dashboard and a dark lining, so clear glass does not look into an empty shell."""
    interior, seats = bmesh.new(), bmesh.new()
    for x in (-.37, .37):
        bucket_seat(seats, x, hip, floor)
    # Tub: door cards, floor and bulkhead, open at the top.
    low = [(-half_width, sill), (-half_width, floor), (half_width, floor), (half_width, sill)]
    grid(interior, [[(x, y, z) for x, z in low] for y in (dash - .5, back)])
    grid(interior, [[(x, y, z) for x in (-half_width, half_width)] for y, z in ((back, floor), (back + .12, sill + .06), deck)])
    top = sill + .02
    section = [(-.45, -.04), (-.2, .01), (-.03, .0), (.0, -.05), (-.02, -.18), (-.12, -.3), (-.3, -.34)]
    grid(interior, [[(x, dash + y, top + z - .03 * (x / half_width) ** 2) for y, z in section]
                    for x in [half_width * i / 4 for i in range(-4, 5)]])
    # Centre console.
    console = [(-.13, floor), (-.11, floor + .26), (.11, floor + .26), (.13, floor)]
    grid(interior, [[(x, y, z) for x, z in console] for y in (dash - .1, back)])
    # Steering wheel, on the left, tipped back.
    tilt = Matrix.Translation((.37, dash + .2, top - .05)) @ Matrix.Rotation(math.radians(68), 4, 'X')
    turn = [2 * math.pi * i / 28 for i in range(28)]
    grid(interior, [[tilt @ Vector((math.cos(a) * (.175 + .015 * math.cos(b)), math.sin(a) * (.175 + .015 * math.cos(b)), .015 * math.sin(b)))
                     for b in [2 * math.pi * i / 8 for i in range(9)]] for a in turn], closed=True)
    grid(interior, [[tilt @ Vector((x, y, -.01)) for x in (-.17, .17)] for y in (-.03, .03)])
    # Through the glass the body's inner side would show in its outside colour: what only the cabin
    # can see becomes trim, and a panel without an inner skin gets a dark one just behind it.
    body = surface_tree(obj for role, obj in parts.items() if role not in WHEEL_ROLES)
    end = max(back, deck[0])
    for role in {'paint', 'GLOSS_BLACK', 'SATIN_BLACK'} & parts.keys():
        mesh = parts[role].data
        around = [polygon for polygon in mesh.polygons if dash - .7 < polygon.center.y < end
                  and polygon.center.z > sill - .02 and abs(polygon.center.x) < half_width + .12]
        outside = seen_from_outside(around, body)
        inner = {polygon.index for polygon in around} - outside
        for polygon in around:
            outward = polygon.center - Vector((0, min(max(polygon.center.y, dash), back), sill))
            if polygon.index in inner:
                interior.faces.new([interior.verts.new(mesh.vertices[v].co) for v in polygon.vertices]).smooth = True
            elif polygon.normal.dot(outward.normalized()) > .15:
                corners = [interior.verts.new(mesh.vertices[v].co - mesh.vertices[v].normal * .006) for v in polygon.vertices]
                interior.faces.new(corners[::-1]).smooth = True
        keep_faces(mesh, lambda face: face.index not in inner)
    bmesh.ops.remove_doubles(interior, verts=interior.verts, dist=1e-4)
    for role, bm in (('INTERIOR', interior), ('SEAT', seats)):
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        mesh = bpy.data.meshes.new(role)
        bm.to_mesh(mesh)
        bm.free()
        merge(parts, role, mesh)


def merge(parts, role, mesh):
    meshes = [mesh]
    if role in parts:
        meshes.append(parts[role].data)
        bpy.data.objects.remove(parts[role], do_unlink=True)
    parts[role] = join(meshes, role)


def triangles(mesh):
    return sum(len(polygon.vertices) - 2 for polygon in mesh.polygons)


def weld(mesh, distance=4e-5):
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=distance)
    bm.to_mesh(mesh)
    bm.free()


def simplify(obj, budget):
    count = triangles(obj.data)
    if not budget or count <= budget:
        return
    original = obj.data.copy()
    if 'custom_normal' in obj.data.attributes:
        obj.data.attributes.remove(obj.data.attributes['custom_normal'])
    # glTF splits vertices at every hard edge; unwelded, each panel would tear along them.
    weld(obj.data)
    modifier = obj.modifiers.new('fewer', 'DECIMATE')
    modifier.ratio = budget / count
    select([obj])
    bpy.ops.object.modifier_apply(modifier=modifier.name)
    copy_normals(original, obj.data)
    bpy.data.meshes.remove(original)


def copy_normals(source, mesh, reach=.012):
    """
    Shades a simplified mesh like its original: reflections show every wobble that simplifying puts
    into a panel. Blender's own transfer takes the nearest face, which at a panel's edge is often
    the flange behind it, so this one only looks at faces that point the same way.
    """
    source.calc_loop_triangles()
    corners = [tuple(source.vertices[v].co for v in triangle.vertices) for triangle in source.loop_triangles]
    shading = [tuple(source.corner_normals[loop].vector for loop in triangle.loops) for triangle in source.loop_triangles]
    tree = BVHTree.FromPolygons([v.co for v in source.vertices], [triangle.vertices for triangle in source.loop_triangles])
    normals = [None] * len(mesh.loops)
    around = {}
    for polygon in mesh.polygons:
        polygon.use_smooth = True
        for loop, v in zip(polygon.loop_indices, polygon.vertices):
            # A little inside the face, so a corner on a hard edge finds its own side of it.
            point = mesh.vertices[v].co.lerp(polygon.center, .08)
            normal = polygon.normal
            nearest = reach
            for spot, facing, i, distance in tree.find_nearest_range(point, reach):
                if distance < nearest and facing.dot(polygon.normal) > .6:
                    shaded = barycentric_transform(spot, *corners[i], *shading[i]).normalized()
                    if shaded.dot(polygon.normal) > .3:
                        nearest, normal = distance, shaded
            normals[loop] = normal.copy()
            around.setdefault(v, []).append(loop)
    # Faces that meet in a smooth surface share one normal per corner, as before.
    shared = list(normals)
    for loops in around.values():
        for loop in loops:
            shared[loop] = sum((normals[i] for i in loops if normals[i].dot(normals[loop]) > .9), Vector()).normalized()
    mesh.normals_split_custom_set(shared)


def main():
    started = time.monotonic()
    name, source, output = sys.argv[sys.argv.index('--') + 1:]
    car = CARS[name]
    parts = load(Path(source).resolve(), car)
    if 'GAP' in parts:
        strips = parts.pop('GAP')
        mesh = strips.data
        fill_gaps(mesh)
        bpy.data.objects.remove(strips, do_unlink=True)
        merge(parts, 'SATIN_BLACK', mesh)
    if car.get('lathe'):
        lathe_tyres(parts['TYRE'])
    cull_hidden(parts)
    for role, obj in parts.items():
        simplify(obj, car['budget'].get(role))
    if 'cabin' in car:
        add_cabin(parts, **car['cabin'])
        simplify(parts['INTERIOR'], car['budget'].get('INTERIOR'))

    low, high = bounds(v.co for obj in parts.values() for v in obj.data.vertices)
    print(f'size: length {high.y - low.y:.3f}, width {high.x - low.x:.3f}, height {high.z - low.z:.3f}, nose {-low.y:.3f}')
    for (left, front), (a, b) in hubs([v.co for v in parts['TYRE'].data.vertices]).items():
        print(f'{"front" if front else "rear"} {"left" if left else "right"} tyre: x {a.x:.3f}..{b.x:.3f}, radius {(b.z - a.z) / 2:.3f}, ground {a.z:.3f}')
    for role, obj in sorted(parts.items()):
        print(f'{role}: {triangles(obj.data)} triangles')
    print(f'total: {sum(triangles(obj.data) for obj in parts.values())} triangles in {time.monotonic() - started:.0f} s')

    bpy.ops.export_scene.gltf(filepath=str(Path(output).resolve()), export_format='GLB', export_animations=False,
                              export_vertex_color='NONE', export_extras=False)


main()
