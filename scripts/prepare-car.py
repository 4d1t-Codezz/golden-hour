"""Turn a downloaded car, or its steering wheel or cabin alone, into the GLB the game draws.

    blender -b --factory-startup -P scripts/prepare-car.py -- <car, wheel or cabin> <source.glb> <output.glb>

The output stands in the game's car space (metres, ground at y 0, origin midway between the axles,
nose toward +z) and holds one mesh per role. A role is how src/world/car.js draws a surface:
'paint', 'accent', 'gap', 'accent_gap', 'glass', 'lens' or a PART name. The source's textures and materials are dropped,
except in roles that start with 'printed-': those keep their colour picture and its coordinates, for a racing car's livery.
Sources and licences are listed in src/world/carModels.js.

A steering wheel comes from the same source as its car and goes to assets/cockpit. It is seen from the seat:
x to the driver's right, y up, z toward the driver, origin in the middle of the rim. Its roles are the names
in COCKPIT_PART (src/world/cockpitParts.js), with metres as texture coordinates for the grain, and 'BADGE'
for a sign that is a picture, the only one kept.

A cabin goes there too and is what the driver and the cabin camera see, in car space, with the same roles and
'PICTURE' for what keeps its texture. Its vertex colours say how much light from outside reaches a place.
"""
import math
import re
import sys
import time
from itertools import product
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree
from mathutils.geometry import barycentric_transform, convex_hull_2d, intersect_point_line
from mathutils.kdtree import KDTree

# These turn with the wheels, so nothing they cover counts as hidden.
WHEEL_ROLES = {'TYRE', 'RIM', 'RIM_CENTRE', 'DISC', 'CALIPER', 'BRAKE_SHIELD'}
SEE_THROUGH_ROLES = {'glass', 'lens'}


# Splitters: each gets the middle of a face and the lowest and highest corner of the loose part it
# belongs to, all in car space, and returns the face's role. Where a splitter takes a role for the
# faces around its own, that may be another splitter.
def settle(role, p, low, high):
    return role(p, low, high) if callable(role) else role


def front_or_rear(front, rear, y=0):
    return lambda p, low, high: front if p.y < y else rear


def below_or_above(z, below, above):
    return lambda p, low, high: below if p.z < z else above


def round_pair(x, z, radius, inner, outer):
    """For a pair of round lamps at -x and +x: one role within the radius, another around it."""
    return lambda p, low, high: inner if math.hypot(abs(p.x) - x, p.z - z) < radius else settle(outer, p, low, high)


def within(corner, opposite, inside, outside):
    """One role inside a box, another elsewhere."""
    return lambda p, low, high: inside if all(a <= c <= b for a, c, b in zip(corner, p, opposite)) else settle(outside, p, low, high)


def amg_gaps(p, low, high):
    """
    The chase camera looks so flatly over the tail, the roof and the front wings that a gap across
    them is thinner than a pixel and breaks up into dashes. Those are closed.
    """
    on_wing = p.y < -.85 and abs(p.x) > (.6 if p.y < -1.15 else .65)
    return 'CLOSED_GAP' if p.y > 1.4 or p.z > .9 or on_wing else 'gap'


def in_wheel_arch(p, axle, hub):
    """Whether it lies inside the body over a wheel; axle: metres from the middle of the wheelbase, hub: its height."""
    return abs(p.x) < .86 and math.hypot(abs(p.y) - axle, p.z - hub) < .42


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


# Of the Huayra's "exhaust" metal only what lies in the tail belongs to it; the rest are fittings of the cabin.
def huayra_metal(p, low, high):
    if p.y < 1.2:
        return 'DARK_CHROME:cabin'
    if abs(p.x) > .67 or high.z - low.z < .1 and abs(p.x) > .2:
        return 'DARK_CHROME:lamps'
    return 'EXHAUST' if abs(p.x) < .16 and p.y > 1.9 else 'DARK_CHROME:pipes'


# The flaps set into the big panels, whose thin edges fray when they share the panels' budget.
def huayra_paint(p, low, high):
    return 'paint:flaps' if high.x - low.x < .5 and .3 < high.y - low.y < 1 else 'paint'


def huayra_carbon(p, low, high):
    is_grille = low.y > 1.8 and abs(p.x) < .74 and high.x - low.x < .7 and high.z < .82
    return 'SATIN_BLACK:grille' if is_grille else 'CARBON'


# The Supra too comes as one mesh per material, down to the lamps under their covers.
def supra_white_lamps(p, low, high):
    if low.y > 1.6:
        # The reversing light, innermost of the four round lamps.
        return 'LAMP'
    if high.x - low.x < .3:
        # The two round reflectors shine, not the small bulb of the parking light beside them.
        return 'DRL' if high.x - low.x > .05 else 'DARK_CHROME'
    return 'DARK_CHROME' if high.y > -1.81 else 'lens'


def supra_red_lamps(p, low, high):
    if low.z > .85:
        return 'BRAKE_LIGHT'
    if high.x - low.x > .3:
        return 'SATIN_BLACK' if low.y < 2.03 else 'lens'
    return 'DARK_CHROME:rings' if high.y - low.y > .04 else 'TAIL_BRAKE_LIGHT'


def supra_amber_lamps(p, low, high):
    is_rear_marker = low.y > 1.6 and min(abs(low.x), abs(high.x)) > .7
    return 'REFLECTOR_RED' if is_rear_marker else 'REFLECTOR_AMBER'


def supra_metal(p, low, high):
    if low.z > .8:
        return 'MIRROR_GLASS' if min(abs(low.x), abs(high.x)) > .7 else 'INTERIOR' if p.y < 1.5 else 'GLOSS_BLACK'
    return 'EXHAUST' if low.y > 2 else 'DARK_CHROME'


def supra_lining(p, low, high):
    if high.z > .9 and .5 < high.x - low.x < .6 and low.y > -.4:
        return 'SEAT'
    # The same material lines the wheel arches and closes the car underneath.
    return 'SATIN_BLACK' if low.y < -1.45 or low.y > 1.9 or high.z < .3 else 'INTERIOR'


def koenigsegg_brakes(p, low, high):
    is_disc = high.z - low.z > .3
    return 'CALIPER' if not is_disc and low.z + high.z > .72 else 'DISC'


# The Shelby has one paint for the body and for what lies under it, and one black for all of its trim.
def shelby_body(p, low, high):
    if in_wheel_arch(p, 1.36, .34) or p.z < .3 and abs(p.x) < .74 or p.y < -.8 and abs(p.x) < .8:
        return 'SATIN_BLACK:floor'
    return 'paint'


def shelby_nose(p, low, high):
    """The frame of the grille, and the honeycomb set back in it and in the intakes beside it."""
    if high.x - low.x < .1 and low.z > .5:
        return 'LAMP'
    set_back = p.y > .35 * p.x ** 2 - 2.21
    in_grille = abs(p.x) < .5 and (.235 < p.z < .37 or .556 < p.z < .71)
    in_intake = .58 < abs(p.x) < .86 and .245 < p.z < .405 and p.y > -2.1
    return 'MESH' if in_grille and set_back or in_intake else 'GLOSS_BLACK:nose'


def shelby_tail_lamp(p, low, high):
    """Each of the three bars is a tooth: its rear face is the tail lamp, the one turned outward the brake light."""
    from_middle = (abs(p.x) - min(abs(low.x), abs(high.x))) / (high.x - low.x)
    return 'TAIL_LIGHT' if from_middle < .5 else 'BRAKE_LIGHT'


# The Audi's floor and wheel arches wear the body's paint too.
def audi_body(p, low, high):
    inside = abs(p.x) < .8 and (in_wheel_arch(p, 1.325, .32) or p.z < .2 and abs(p.y) < 1.7)
    return 'SATIN_BLACK:floor' if inside else 'paint'


def audi_tail_lamp(p, low, high):
    """Two blocks on each side; the inner ones flare up under braking."""
    return 'BRAKE_LIGHT' if abs(p.x) < .61 else 'TAIL_LIGHT'


def audi_disc(p, low, high):
    return 'DISC' if high.z - low.z > .3 else 'RIM_CENTRE'


def audi_rim(p, low, high):
    """Without the hexagons on the hat of the brake disc."""
    return 'RIM' if high.z - low.z > .1 else None


# Car space here is Blender's: metres, nose toward -y, z up, the car's left at +x. Each car:
#   wheelbase  real wheelbase in metres; it sets the scale
#   heading    degrees to turn the source so that its nose points along -y
#   roles      (pattern, role) pairs tried in order on "parent/object/material", lower case. None
#              drops the mesh, a splitter divides it. 'gap' is for the channels between panels,
#              'CLOSED_GAP' for those to fill with paint. A name after a colon gives some of a role's meshes a budget of their own:
#              grille wires hardly simplify, so next to them everything else would be torn apart.
#   budget     most triangles a role may keep; a role that is not listed keeps them all
#   flat       {role: degrees}: first merge faces that bend less than this, which thins out wires without tearing them
#   lathe      rebuild the tyres from their outline: modelled tread costs more triangles than the
#              rest of the car and does not show in dark rubber
#   cabin      for a model without an interior: where to build a simple one, in car-space metres
#              from the middle of the wheelbase. dash: rear edge of the dashboard, hip: the seats'
#              hip point, back: rear bulkhead, sill: bottom of the side windows, floor: cabin
#              floor, half_width: inner width at the doors / 2, deck: (y, z) of the far end of the
#              shelf under the rear window
#   panels     blank panels laid on the paint where a number plate or a badge would be: role, -1 for
#              the nose or 1 for the tail, half width, lowest and highest z, how much the corners are cut
#   tyre       real tyre radius in metres, for a source whose wheels are too big: they shrink and
#              the body comes down with their hubs
#   turned     degrees the source's front wheels are steered to the car's right, to straighten them
#   seated     the source's wheels stand a little to one side or above the ground: centre each axle
#              under the body and put it down
#   lined      the source's own cabin shows the panels' painted insides: make them trim
#   curved     the source is coarse: bend its edges into the curves its shading suggests
#   dark_glass drop what lies behind the windows: the game draws them opaque
#   seams      close the joints between the panels with ribbons of this role: 'gap' draws them as lines,
#              'paint' hides them
#   seals      the windows are bare sheets of glass: lay a rubber seal over the gap around them
#   lids       panel gaps to paint over because the chase camera sees them thinner than a pixel, which
#              breaks them up into dashes: the (x, y) of both ends, mirrored to both sides
#   backing    dark panels behind open grilles, for a body that is empty inside, mirrored to both
#              sides: innermost and outermost x, lowest and highest z, y
#   patches    pieces the body lacks, mirrored to both sides: the corners of each, seen from outside on the left
#   thin       {role: triangles}, the most that each object of a role brings, for a source of millions
#   without    roles to leave out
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
            (r'mizo', amg_gaps),
            (r'/.*_mesh_[fr]_', 'MESH'),
            (r'rear_mesh|black_under', 'SATIN_BLACK'),
            (r'carbon', 'CARBON'),
            (r'piano_black|black|metalic', 'GLOSS_BLACK'),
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
        'cabin': {'dash': -.55, 'hip': .16, 'back': .60, 'sill': .80, 'floor': .16, 'half_width': .68, 'deck': (1.79, .855)},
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
            (r'^cube\.007.*/light', 'DRL'),
            # Projectors.
            (r'^cube\.007.*/flash', 'GLOSS_BLACK'),
            (r'/redlight', 'TAIL_LIGHT'),
            (r'^cube\.013.*/flash', 'BRAKE_LIGHT'),
            (r'^cube\.013.*/dark', 'LAMP'),
            (r'/signallight', front_or_rear('GLOSS_BLACK', 'REFLECTOR_RED')),
            (r'/glass|^cube\.013.*/window', 'lens'),
            (r'/mirror', 'MIRROR_GLASS'),
            (r'/metal', 'EXHAUST'),
            (r'/fence', 'SATIN_BLACK:grille'),
            # Mirror housings, engine cover and the panels that close the quarter windows.
            (r'/plastic|^cube\.0(09|10)', 'GLOSS_BLACK'),
            (r'', 'SATIN_BLACK'),
        ],
        'panels': [('SATIN_BLACK', 1, .265, .575, .715, .012), ('BADGE', -1, .05, .508, .548, .016)],
        'cabin': {'dash': -.42, 'hip': .20, 'back': .64, 'sill': .80, 'floor': .16, 'half_width': .70, 'deck': (1.57, .87)},
        'budget': {'paint': 74000, 'SATIN_BLACK': 44000, 'GLOSS_BLACK': 12000, 'INTERIOR': 8000, 'RIM': 12000, 'DISC': 6000,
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
            # The bumper's lower lip shows between the halves of the carbon splitter bolted over it.
            (r'/material', within((-.78, -2.6, .19), (.78, -1.95, .262), 'GLOSS_BLACK', 'paint')),
            (r'/rear_view_mirror', 'MIRROR_GLASS'),
            (r'/headlight_rounds|object_62/', 'DRL'),
            # Each of these also holds one of the main beams.
            (r'object_60/', below_or_above(.55, 'SATIN_BLACK', 'DRL')),
            (r'object_61/', below_or_above(.685, 'DRL', 'HEADLIGHT_HOUSING')),
            (r'/headlight_glass', 'lens'),
            (r'/glass', 'glass'),
            # The back of the lamps, which the cabin looks at through the rear window, must not glow.
            # Seen from behind each is a ring of light around a smoked centre, which is the brake light.
            (r'/lambert10', within((-1, 1.6, .7), (1, 1.75, .95), 'SATIN_BLACK',
                                   round_pair(.77, .813, .045, 'BRAKE_LIGHT', front_or_rear('REFLECTOR_RED', 'TAIL_LIGHT', 1.862)))),
            (r'/(lambert11|pasted__)', 'BADGE'),
            (r'/exhaust$', 'EXHAUST'),
            (r'/grill', 'SATIN_BLACK:grille'),
            (r'/(tyre_cover|front_grill)', 'SATIN_BLACK:plain'),
            (r'/exhaust_cover|object_63/', 'SATIN_BLACK'),
            # The source has a carbon bonnet; painted, it takes the garage's stripes like the rest.
            (r'/body_carbon_fiber', front_or_rear('paint', 'GLOSS_BLACK')),
            (r'', 'GLOSS_BLACK'),
        ],
        'cabin': {'dash': -.58, 'hip': .10, 'back': .52, 'sill': .80, 'floor': .16, 'half_width': .68, 'deck': (1.78, .88)},
        'tyre': .343,
        'panels': [('SATIN_BLACK', 1, .235, .524, .622, .012)],
        'seals': True,
        # Between the engine cover and the haunch.
        'lids': [((.38, 1.498), (.757, 1.726))],
        'backing': [(0, .80, .20, .52, -1.93), (.70, .90, .70, .91, 1.04)],
        'budget': {'paint': 68000, 'GLOSS_BLACK': 28000, 'SATIN_BLACK': 18000, 'SATIN_BLACK:grille': 18000, 'RIM': 16000,
                   'INTERIOR': 8000, 'RIM_CENTRE': 3000, 'DISC': 2500, 'CALIPER': 4000, 'BADGE': 2500, 'EXHAUST': 3000,
                   'glass': 4000, 'lens': 2500, 'DRL': 3000, 'TAIL_LIGHT': 4000},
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
            (r'/kop_grills', 'SATIN_BLACK:grille'),
            (r'/kop_base', 'SATIN_BLACK'),
        ],
        'budget': {'GLOSS_BLACK': 24000, 'SATIN_BLACK': 22000, 'SATIN_BLACK:grille': 18000, 'RIM': 16000, 'DISC': 5000, 'CALIPER': 6000,
                   'SEAT': 5000, 'INTERIOR': 14000, 'TAIL_LIGHT': 3000, 'BRAKE_LIGHT': 1200, 'DRL': 1500,
                   'HEADLIGHT_HOUSING': 3000, 'glass': 5000, 'lens': 2000, 'EXHAUST': 1200, 'DARK_CHROME': 4000},
    },
    'bmw-m4': {
        'wheelbase': 2.857,
        'lathe': True,
        'turned': 20,
        'curved': True,
        'seams': 'gap',
        'roles': [
            (r'/object002_.*_692$', 'paint'),
            (r'/platebolts', None),
            (r'/(dashboard|steering wheel|plds|box003|plane003|interior|seatbelt|sunvisors|object002)', 'INTERIOR'),
            (r'/(seats|rearseats|rear_seatbackrest)', 'SEAT'),
            (r'/tire.*_75[12]$', 'TYRE'),
            (r'/tire', 'RIM_CENTRE'),
            (r'/rim', 'RIM'),
            (r'/brake disc', 'DISC'),
            (r'/brake', 'CALIPER'),
            (r'/glsslight.*_716$', 'DRL'),
            (r'/glsslight.*_717$', 'DARK_CHROME'),
            # A second skin and a cover in front of the daytime lights.
            (r'/glsslight', None),
            (r'/headlight_.*#701_', 'HEADLIGHT_HOUSING'),
            (r'/headlight_.*_706$', 'SATIN_BLACK'),
            # The strip along the top of the headlight.
            (r'/laser', 'DARK_CHROME:strip'),
            (r'/headglass', 'lens'),
            # Seen flat along the side it mirrors the sky and hides the red lamp.
            (r'/tailglass', None),
            (r'/tailpiece_.*_7(39|40)$', 'TAIL_LIGHT'),
            (r'/tailpiece_.*_738$', 'BRAKE_LIGHT'),
            (r'/tailpiece_.*#701_', 'LAMP'),
            (r'/tailpiece_.*_717$', 'DARK_CHROME'),
            (r'_(738|279)$', 'REFLECTOR_RED'),
            (r'/(cylinder|front_?logo|sidelogos|rear_logo)', 'BADGE'),
            (r'/exhausts', 'EXHAUST'),
            (r'_692$', 'paint'),
            (r'/(glass|\w+_door)_.*_699$', 'glass'),
            (r'_door_.*_932$', 'MIRROR_GLASS'),
            (r'/(body|grilles|fgrllpiece|spoiler|headlight|\w+_door)_.*_694$|/(grilles|fgrllpiece|headlight)|_698$', 'GLOSS_BLACK'),
            (r'_door_', 'INTERIOR'),
            (r'', 'SATIN_BLACK'),
        ],
        # Through the open grille you would look into the cabin.
        'backing': [(0, .44, .3, .79, -1.95)],
        'budget': {'RIM': 20000, 'RIM_CENTRE': 4000, 'DISC': 5000, 'CALIPER': 4000, 'EXHAUST': 3000,
                   'SATIN_BLACK': 16000, 'GLOSS_BLACK': 20000, 'DARK_CHROME:strip': 1000,
                   'INTERIOR': 12000, 'SEAT': 10000, 'BADGE': 2500},
    },
    'bugatti-chiron': {
        'wheelbase': 2.711,
        'heading': -90,
        'lathe': True,
        'curved': True,
        'seams': 'gap',
        'roles': [
            (r'/seats$', 'SEAT'),
            (r'^(interior|steering-wheel)/|^door.*/interior', 'INTERIOR'),
            (r'/tire$', 'TYRE'),
            (r'/rims$', 'RIM'),
            (r'/caliper$', 'CALIPER'),
            (r'/brake_rotor$', 'DISC'),
            (r'/body$', 'paint'),
            # Most of these cars are ordered in two colours, with the C-line between them.
            (r'/darker_parts$', 'accent'),
            (r'/windshield$', 'glass'),
            # The indicators under the mirrors.
            (r'^door.*/(glass|turning_lights)', None),
            (r'/mirror$', 'MIRROR_GLASS'),
            # The oval in the horseshoe is red enamel.
            (r'/logo$', 'REFLECTOR_RED'),
            (r'^engine/.*/silver$|/steel$|/tail-light_holder$', 'DARK_CHROME'),
            # The C-line and the frame of the horseshoe: LAMP is the game's bright metal.
            (r'/silver$|/headlights(-light)?$|/reverse-light', 'LAMP'),
            (r'/headlights-lights$', 'DRL'),
            (r'/headlight-1$', 'HEADLIGHT_HOUSING'),
            (r'/turning_lights', front_or_rear('HEADLIGHT_HOUSING', 'REFLECTOR_RED')),
            (r'^headlight/.*glass$|/tail-light-glass', 'lens'),
            (r'/tail-light-light$', 'TAIL_LIGHT'),
            (r'/tail-light-insides$', 'REFLECTOR_RED'),
            (r'/brake-lights$', 'BRAKE_LIGHT'),
            # The wipers have it too.
            (r'/exhaust$', front_or_rear('SATIN_BLACK', 'EXHAUST')),
            (r'/carbon$', 'CARBON'),
            # The horseshoe, the intakes beside it and the panel across the tail.
            (r'/vents-texture$', 'MESH'),
            (r'', 'SATIN_BLACK'),
        ],
        'budget': {'RIM': 28000, 'DISC': 9000, 'CALIPER': 8000},
    },
    'pagani-huayra': {
        'wheelbase': 2.795,
        'lathe': True,
        'roles': [
            # The maker's badges and signature.
            (r'/(logo(_2)?|horacio_pagani|pagani_brand.*|indicator)$', None),
            # The indicators inside the headlights, and the net on the floor.
            (r'/(glass_orange|fabric_blue)$', lambda p, low, high: 'SEAT' if high.z > .3 and p.y > -.6 else None),
            (r'/tread$', 'TYRE'),
            (r'wheel.*/material$', 'RIM'),
            (r'wheel.*/rim_blac_shade$', 'RIM_CENTRE'),
            (r'/caliper_2k$', 'DISC'),
            (r'/brake_caliper$', 'CALIPER'),
            (r'/carbon_fuber_blue$', huayra_paint),
            (r'/side_mirror_carbon$', 'paint'),
            (r'/side_mirror$', 'MIRROR_GLASS'),
            (r'/carbon_fiber$', huayra_carbon),
            (r'/carbon_fiber_interipr\.00[23]$', 'CARBON:tail'),
            (r'/carbon_fiber_interipr$', 'SATIN_BLACK:tub'),
            (r'/carbon_black$', 'SATIN_BLACK:grille'),
            (r'/exhaust$', huayra_metal),
            (r'/interior_metal_shade$', front_or_rear('DARK_CHROME:lamps', 'DARK_CHROME:cabin', -1.5)),
            (r'/eng9ne_logo$', 'DARK_CHROME:engine'),
            (r'/glass$', lambda p, low, high: 'glass' if -1.45 < p.y < 1.45 else 'lens'),
            (r'/glass_emission$', 'DRL'),
            (r'/(reflector|carbon_white)$', 'HEADLIGHT_HOUSING'),
            (r'/glass_red$', 'TAIL_LIGHT'),
            (r'/tail_light_red$', 'BRAKE_LIGHT'),
            (r'/rearreflector$', 'REFLECTOR_RED'),
            (r'/black_shade_glass$', 'GLOSS_BLACK'),
            (r'/(fence|rim_blac_shade|carbon_fiber\.001)$', 'SATIN_BLACK'),
            (r'', 'INTERIOR'),
        ],
        'flat': {'SATIN_BLACK:grille': 50, 'SEAT': 30},
        # Behind the four pipes, or bare metal of the engine bay shines through them.
        'backing': [(.012, .1, .63, .82, 1.95)],
        'budget': {'paint': 80000, 'CARBON': 12000, 'CARBON:tail': 4500, 'SATIN_BLACK:tub': 4000, 'SATIN_BLACK': 1500, 'GLOSS_BLACK': 2500,
                   'RIM': 13500, 'RIM_CENTRE': 1600, 'DISC': 3000, 'EXHAUST': 2000, 'DARK_CHROME:pipes': 4500, 'DARK_CHROME:engine': 2000,
                   'DARK_CHROME:lamps': 1500, 'DARK_CHROME:cabin': 2000, 'HEADLIGHT_HOUSING': 1500, 'INTERIOR': 7000, 'SEAT': 4000,
                   'glass': 3000, 'lens': 2000},
    },
    'tesla-roadster': {
        # Tesla has not published it; this is the source's own size, 4.63 m long.
        'wheelbase': 2.92,
        'lathe': True,
        'seated': True,
        'lined': True,
        'roles': [
            # Lamps inside the side markers, and the numbers' two small lights: the game draws its own.
            (r'/(indicator_(left|right)|licence_plate_light)$', None),
            (r'/(thread|sidewall)$', 'TYRE'),
            (r'/rims$', 'RIM'),
            (r'^tr\.def-wheel\.', 'RIM_CENTRE'),
            (r'/brake_disc$', 'DISC'),
            (r'/calipers$', 'CALIPER'),
            # The glass panel of the roof lies over a painted one.
            (r'roadster\.05[67]_|roadster\.082_', 'GLOSS_BLACK:roof'),
            (r'/car_main_paint$', 'paint'),
            (r'/glass_mid_tint$', 'glass'),
            (r'/headlights_(aho|main)$', 'DRL'),
            (r'/glass_rear_lights_dho$', 'TAIL_LIGHT'),
            (r'roadster\.064_', 'THIRD_BRAKE_LIGHT'),
            (r'roadster\.050_|roadster\.051_glass', 'REFLECTOR_RED'),
            (r'/glass_rear_lights_main$', 'BRAKE_LIGHT'),
            (r'/(glass_clear|ior_1|glass_amber)$', 'lens'),
            # LAMP is bright metal, but behind the rear axle it shines as a reversing light.
            (r'roadster\.039_', 'DARK_CHROME'),
            (r'/chrome$', 'LAMP'),
            (r'/seats$', 'SEAT'),
            (r'/(interior|mirror)$|roadster\.01[24]_', 'INTERIOR'),
            (r'roadster\.0(24|40|43)_', 'CARBON'),
            (r'roadster\.03[0-6]_', 'GLOSS_BLACK:lamps'),
            (r'/grill$', 'SATIN_BLACK:grille'),
            (r'', 'SATIN_BLACK'),
        ],
        'budget': {'paint': 84000, 'RIM': 16000, 'RIM_CENTRE': 3000, 'DISC': 3000, 'CALIPER': 5000, 'CARBON': 14000, 'GLOSS_BLACK:roof': 3000,
                   'GLOSS_BLACK:lamps': 7000, 'SATIN_BLACK': 14000, 'SATIN_BLACK:grille': 3000, 'INTERIOR': 14000, 'SEAT': 6000,
                   'glass': 6000, 'lens': 4000, 'DRL': 5000, 'TAIL_LIGHT': 3000, 'BRAKE_LIGHT': 2500, 'REFLECTOR_RED': 1500, 'LAMP': 2000},
    },
    'nissan-gtr': {
        'wheelbase': 2.78,
        'heading': 90,
        'lathe': True,
        'roles': [
            # Blank, and the lamps' bare insides.
            (r'^license plate/|^cylinder/|ledstript/ledstript_metal', None),
            (r'^brakes/.*/plastic\.001$', 'TYRE'),
            (r'^brakes/.*/metal\.001$', 'RIM'),
            (r'^brakes/.*/metal$', 'DISC'),
            (r'^brakes/', 'CALIPER'),
            (r'^exhausts/', 'EXHAUST'),
            (r'/carpaint$', 'paint'),
            (r'^(ledstript(\.001)?/.*/light|front light/.*/metal)$', 'DRL'),
            (r'^ledstript\.00[12]/', 'HEADLIGHT_HOUSING'),
            (r'^headlights\.001/', None),
            (r'^(headlights|front light|tailightsglass)/.*/glass(\.001)?$', 'lens'),
            (r'^taillights\.001/.*/red_light$', 'TAIL_LIGHT'),
            (r'^taillights\.00[23]/.*/light(\.001)?$', 'BRAKE_LIGHT'),
            (r'^taillights\.', 'DARK_CHROME:lamps'),
            (r'^rear bumper light/|^sideblinker/', 'REFLECTOR_RED'),
            (r'/glass$', 'glass'),
            (r'/mirror$', 'MIRROR_GLASS'),
            (r'logo|^front bumper\.005/', 'BADGE'),
            (r'^front bumper\.001/|^door handle/', 'DARK_CHROME'),
            (r'/carbon_fiber$', 'CARBON'),
            (r'/reflective_plastic$', 'GLOSS_BLACK'),
            (r'^(side|bottom bumper|top bumper) grid/', 'SATIN_BLACK:grille'),
            (r'/window_shading$', 'GLOSS_BLACK:border'),
            (r'', 'SATIN_BLACK'),
        ],
        'cabin': {'dash': -.52, 'hip': .16, 'back': 1.0, 'sill': .94, 'floor': .2, 'half_width': .70, 'deck': (1.66, 1.03)},
        'tyre': .356,
        'budget': {'paint': 80000, 'GLOSS_BLACK': 12000, 'GLOSS_BLACK:border': 1500, 'SATIN_BLACK': 14000, 'SATIN_BLACK:grille': 26000,
                   'RIM': 18000, 'DISC': 4000, 'CALIPER': 5000, 'BADGE': 6000, 'DARK_CHROME': 5000, 'DARK_CHROME:lamps': 5000, 'EXHAUST': 5000,
                   'HEADLIGHT_HOUSING': 5000, 'TAIL_LIGHT': 3800, 'INTERIOR': 8000, 'CARBON': 5000, 'glass': 4000, 'lens': 3000},
    },
    'red-bull-rb22': {
        'wheelbase': 3.4,
        'roles': [
            (r'/redbull_paint', 'printed-body'),
            (r'/redbull_decals', 'printed-decals'),
            (r'/redbull_number', 'printed-number'),
            (r'/redbull_detail', 'printed-detail'),
            (r'/generics2', 'printed-fittings'),
            (r'/redbull_wheel_hub', 'printed-RIM'),
            (r'/sidewall', 'printed-TYRE'),
            (r'/redbull_carbon', 'CARBON'),
            (r'/discs', 'DISC'),
            # One picture holds the lamp at the tail, those on the wing and bits of the cockpit.
            (r'/rear_light', front_or_rear('SATIN_BLACK', 'BRAKE_LIGHT', 1.5)),
            (r'/(glass|redbull_mirror)', 'MIRROR_GLASS'),
            (r'/(redbull_steeringwheel|sw_decals|gp21_lcd|clearled|kers_blue)', None),
            (r'/gp21_cinture', 'SEAT'),
            (r'/chrome', 'DARK_CHROME'),
            # The camera over the airbox: black on a team's first car.
            (r'/redbull_color', 'GLOSS_BLACK'),
            (r'/black_s', 'SATIN_BLACK'),
        ],
        # Prints lie on the paint, which has to go on under them; the wheels turn.
        'kept': {'printed-decals', 'printed-number', 'printed-RIM', 'printed-TYRE'},
        'budget': {'CARBON': 70000, 'printed-detail': 19000, 'printed-RIM': 13000, 'printed-TYRE': 11000, 'SEAT': 4500},
    },
    'ferrari-sf26': {
        'wheelbase': 3.4,
        'roles': [
            (r'/sf25_paints', 'printed-body'),
            (r'/sf25_decals2', 'printed-marks'),
            (r'/sf25_decals', 'printed-decals'),
            (r'/numbers', 'printed-number'),
            (r'/sf25_details', 'printed-detail'),
            (r'/sf25_generics', 'printed-fittings'),
            (r'/sf25_wheel_hub', 'printed-RIM'),
            (r'/tyre_', 'printed-TYRE'),
            (r'/sf25_carbon', 'CARBON'),
            (r'/discs', 'DISC'),
            (r'/rear_light', front_or_rear('SATIN_BLACK', 'BRAKE_LIGHT', 1.5)),
            (r'/sf25_mirrorl', 'MIRROR_GLASS'),
            # The steering wheel is a file of its own.
            (r'/(sf25_sw|sf25_lcd|cle?a?r?e?led|clared|kers_|plastic_interior|chrome_ao|mirrorlight)', None),
            (r'/glass', 'glass'),
            (r'/gp21_cinture', 'SEAT'),
            (r'/chrome', 'DARK_CHROME'),
            # The camera over the airbox: yellow on a team's second car.
            (r'/driver_color', 'printed-camera'),
            (r'/black_s', 'SATIN_BLACK'),
        ],
        'kept': {'printed-decals', 'printed-marks', 'printed-number', 'printed-RIM', 'printed-TYRE', 'printed-camera'},
        'budget': {'CARBON': 70000, 'printed-detail': 14000, 'printed-RIM': 13000, 'printed-TYRE': 11000, 'SEAT': 4500, 'printed-body': 30900},
    },
    'ford-mustang-gt500': {
        'wheelbase': 2.72,
        'lathe': True,
        'roles': [
            # Under the bonnet and the floor, and the cage, which the road car does not have.
            (r'gt500\.(spring.*|stut.*|subframe.*|hub.*|radiator.*|swaybar.*|lowerarm.*|halfshaft.*|tierod.*|transmission|shock.*|steeringbox.*'
             r'|supercharger|engine.*|strutbar.*|rollcage|diff|fueltank|exhaust\.[lr]|upperarm.*|lowrarm.*|wipers|pedal.*)/', None),
            (r'wheel\..*/.*tire$', 'TYRE'),
            (r'wheel\..*glossblack$', 'RIM'),
            (r'wheel\..*lambert1$', 'RIM_CENTRE'),
            (r'wheel\..*plate$', 'DISC'),
            (r'wheelbrake', 'CALIPER'),
            (r'exhausttip', 'EXHAUST'),
            (r'badge\.rr/', 'MIRROR_GLASS'),
            (r'badge\.', 'LAMP'),
            (r'bumper\.ft/.*glossblack$', shelby_nose),
            (r'white_gloss$', 'LAMP'),
            (r'bumper\.ft/.*orange$', 'DARK_CHROME'),
            (r'/orange$', None),
            (r'headlightglass', 'lens'),
            (r'headlight\..*light$', 'DRL'),
            # Not a housing that glows: the three bars have to stand out from it.
            (r'headlight\..*mirror$', 'DARK_CHROME'),
            (r'headlight\.', 'GLOSS_BLACK:headlight'),
            (r'taillightglass', shelby_tail_lamp),
            (r'rearlight$', 'BRAKE_LIGHT'),
            (r'mirror\..*mirror$', 'MIRROR_GLASS'),
            (r'tinted_glass$', 'glass'),
            (r'gt500\.seat', 'SEAT'),
            (r'leather$|gt500\.(gauges|screen|shifter|stalk.*|mirror\.int)/', 'INTERIOR'),
            (r'/gt500\.body_carpaint', shelby_body),
            # The letters along the splitter.
            (r'bumper\.ft/.*carpaint$', lambda p, low, high: 'BADGE' if high.z < .2 and high.x - low.x < .07 else 'paint'),
            (r'carpaint$', 'paint'),
            # The source's roof is black; the garage's paint and stripes want it whole.
            (r'/gt500\.body_glossblack', within((-.66, -.09, 1.2), (.66, 1.12, 1.4), 'paint', 'GLOSS_BLACK')),
            (r'glossblack$', 'GLOSS_BLACK'),
            (r'', None),
        ],
        'budget': {'paint': 70000, 'GLOSS_BLACK': 26000, 'GLOSS_BLACK:nose': 9000, 'SATIN_BLACK:floor': 3000, 'RIM': 14000, 'RIM_CENTRE': 6000,
                   'DISC': 4000, 'CALIPER': 5000, 'INTERIOR': 14000, 'SEAT': 6000, 'EXHAUST': 3000},
    },
    'toyota-supra': {
        'wheelbase': 2.55,
        'heading': 180,
        'lathe': True,
        'curved': True,
        'roles': [
            (r'/licence_plate$', None),
            (r'/tire$', 'TYRE'),
            (r'/rims$', 'RIM'),
            (r'/disk$', 'DISC'),
            (r'/caliper$', 'CALIPER'),
            (r'/paint$', 'paint'),
            (r'/windows$', 'glass'),
            (r'/white_lights$', supra_white_lamps),
            (r'/red_lights$', supra_red_lamps),
            (r'/orange_lights$', supra_amber_lamps),
            (r'/chrome$', supra_metal),
            (r'/interior$', supra_lining),
            (r'/black$', 'SATIN_BLACK'),
        ],
        # A piece of the bumper that the source lacks under each side marker.
        'patches': [((.831, -1.799, .442), (.84, -1.782, .414), (.847, -1.765, .385), (.849, -1.76, .416), (.848, -1.754, .446))],
        'budget': {'INTERIOR': 20000},
    },
    'audi-r8': {
        'wheelbase': 2.65,
        'lathe': True,
        'roles': [
            # The number plates, and the slats beside the rear window, which it has on one side only.
            (r'^license_plate|^back_ailerons\.001/', None),
            (r'wheel_0/', 'TYRE'),
            (r'wheel_1/', audi_rim),
            (r'wheel_2/', 'BADGE'),
            (r'wheel_3/', audi_disc),
            (r'^audi_front/', 'LAMP'),
            (r'^audi_back', 'MIRROR_GLASS'),
            (r'^front_plate_metal/', 'DARK_CHROME'),
            (r'^exhaust_pipes/', 'EXHAUST'),
            (r'^gas_supply_sides/', 'accent'),
            (r'/material\.001$', 'lens'),
            (r'^front_.*_glass_lights.*/material\.005$', 'DRL'),
            (r'^front_.*glass.*/(glass_lights|material\.009|material\.003)$', 'DRL'),
            (r'^front_.*_glass_lights.*/material\.007$', 'HEADLIGHT_HOUSING:reflector'),
            (r'^front_.*_glass.*/material\.007$', 'HEADLIGHT_HOUSING'),
            (r'^front_.*_glass', 'SATIN_BLACK:headlight'),
            (r'^back_lights_glass/', 'lens'),
            (r'^(back_roof_lights|break_lights)', 'BRAKE_LIGHT'),
            # Behind the fog lamp's opaque cover.
            (r'^bottom_back_lights', None),
            (r'^back_bottom_light', 'REFLECTOR_RED'),
            (r'^back_lights.*/backlight\.001$', 'BRAKE_LIGHT'),
            (r'^back_lights.*/(backlight|back_lights)$', audi_tail_lamp),
            (r'^back_lights.*/(backlight\.002|back_lights\.002)$', 'REFLECTOR_RED'),
            (r'^back_lights', 'DARK_CHROME:lamp'),
            (r'^(light_nets|back_bottom_net|net_front|back_nets)', 'SATIN_BLACK:grille'),
            (r'/material\.011$', 'GLOSS_BLACK:slats'),
            (r'^back_ailerons_support/', 'SATIN_BLACK:vents'),
            (r'/mirror$', 'MIRROR_GLASS'),
            (r'/glass$', 'glass'),
            (r'/material$', audi_body),
            (r'^back_plate_bottom/', 'GLOSS_BLACK:diffuser'),
            (r'', 'SATIN_BLACK'),
        ],
        'flat': {'SATIN_BLACK:grille': 40, 'HEADLIGHT_HOUSING:reflector': 40},
        'cabin': {'dash': -.56, 'hip': .10, 'back': .50, 'sill': .82, 'floor': .16, 'half_width': .68, 'deck': (1.5, .88)},
        'budget': {'paint': 74000, 'accent': 4000, 'GLOSS_BLACK:slats': 9000, 'GLOSS_BLACK:diffuser': 2000, 'SATIN_BLACK:floor': 2500,
                   'SATIN_BLACK:vents': 3000, 'SATIN_BLACK:headlight': 5000, 'RIM': 18000, 'RIM_CENTRE': 1500, 'DISC': 2500, 'BADGE': 2000,
                   'INTERIOR': 8000, 'HEADLIGHT_HOUSING': 3000, 'HEADLIGHT_HOUSING:reflector': 5000, 'DRL': 4000, 'TAIL_LIGHT': 5000, 'DARK_CHROME:lamp': 4000,
                   'glass': 3000, 'lens': 4500, 'EXHAUST': 1200},
    },
}
# The M4 again, for traffic, where it is drawn many times over (src/world/fleet.js). Its windows are opaque.
# The panels, the roof and the glass keep the source's own faces: simplified one by one, their shared
# borders fray. Lines along the joints would break up into dashes, so these are filled with paint.
CARS['bmw-m4-traffic'] = CARS['bmw-m4'] | {
    'without': {'INTERIOR', 'SEAT', 'lens', 'DISC'},
    'dark_glass': True,
    'curved': False,
    'seams': 'paint',
    'roles': [
        (r'^plate/', 'PLATE'),
        # Under the car, where no one looks.
        (r'/(exhaust muffler|bottom)_', None),
        # The inner wall of the pipes in black spares the soot (blacken_bores), which costs 2000 triangles.
        (r'/exhausts_.*_717$', 'SATIN_BLACK:bore'),
        (r'/exhausts_', 'DARK_CHROME:pipe'),
        (r'/rooffin_|_door_.*_698$', 'GLOSS_BLACK:mirror'),
        (r'/(grilles|fgrllpiece)', 'GLOSS_BLACK:grille'),
        (r'/headlight_.*_70[78]$', 'GLOSS_BLACK:headlight'),
        # The surrounds of the daytime lights shine too: the thin tubes alone do not show from a few metres.
        (r'/glsslight.*_717$', 'DRL'),
        *CARS['bmw-m4']['roles'],
    ],
    'budget': {'TYRE': 700, 'RIM': 1200, 'RIM_CENTRE': 60, 'CALIPER': 80, 'SATIN_BLACK:bore': 200, 'DARK_CHROME:pipe': 700,
               'GLOSS_BLACK:mirror': 600, 'GLOSS_BLACK:grille': 1400, 'GLOSS_BLACK:headlight': 600,
               'DARK_CHROME:strip': 100, 'BRAKE_LIGHT': 300, 'BADGE': 200, 'PLATE': 120},
}


# The Model 3 comes as one mesh per material, so its loose parts are told apart by where they are.
def bmw_wheel_plastic(p, low, high):
    """The M4's wheel has one material for the leather of rim and hub, the lower spokes, the keys and the back."""
    if high.z < .034 and low.z < -.05:
        return 'SOFT'
    if high.x - low.x > .12:
        return 'LEATHER'
    return 'GLOSS' if high.y - low.y > .08 else 'SOFT'


def bugatti_wheel_leather(p, low, high):
    """The Chiron's hub, which carries the raised sign, apart from the rim."""
    return 'LEATHER:hub' if abs(low.x + high.x) < .01 and high.x - low.x < .15 else 'LEATHER'


def bugatti_wheel_metal(p, low, high):
    """The raised EB and the ring around it, apart from spokes and paddles."""
    return 'SIGN' if abs(low.x + high.x) < .01 and abs(low.y + high.y) < .06 else 'METAL'


def pagani_wheel_carbon(p, low, high):
    """The cover of the column behind the wheel does not turn with it."""
    return None if high.z < -.02 and high.x - low.x > .1 else 'CARBON'


def corvette_wheel(p, low, high):
    """Rim and hub are one surface; the cover under the sign and the pads on the spokes lie on it."""
    if high.x - low.x > .2:
        return 'LEATHER'
    if abs(low.x + high.x) < .02:
        return 'LEATHER:hub'
    return 'GLOSS' if high.x - low.x > .06 else 'SOFT'


def lamborghini_wheel_leather(p, low, high):
    return 'SUEDE' if high.x - low.x > .3 else 'LEATHER'


def mclaren_wheel_leather(p, low, high):
    return 'SUEDE' if high.x - low.x > .3 else 'LEATHER:hub'


def mclaren_wheel_metal(p, low, high):
    """The round cover in the middle is black on the real one, or the sign on it could not be read."""
    return 'METAL:hub' if high.x - low.x > .1 else 'GLOSS:hub'


def shelby_wheel(p, low, high):
    """The Shelby's wheel is one material throughout."""
    if .05 < high.x - low.x < .08 and high.y - low.y < .04:
        return None  # The running horse on the hub, where the Shelby has its snake.
    if high.x - low.x < .06:
        return 'METAL'  # The paddles.
    # The hub sits below the middle of the rim.
    if math.hypot(p.x, p.y + .019) < .0768:
        return 'LEATHER:hub'
    if math.hypot(p.x, p.y) > .15:
        return 'LEATHER'
    if abs(p.x) > .07 and -.03 < p.y < .035:
        return 'GLOSS'
    return 'METAL' if p.y < -.07 and abs(p.x) < .045 else 'SOFT'


# How to read a steering wheel:
#   node      its name, in a source with more than the wheel, or
#   around    for a wheel that is part of a larger mesh: the lowest and highest corner of the space that holds
#             it, in the source's scene. What reaches out of it belongs to the car.
#   right, up, toward  the driver's directions in the source's scene (glTF: y up), or in the node's own axes
#   diameter  of the real wheel, metres
#   low       lower than it is wide, and turned about its middle: others are round at the top
#   pivot     how far under its upper edge it turns, in the source's units, for one that is no circle
#   depth     what lies further than this behind its front, in the source's units, is cut off
#   roles     as for a car; a function gets places in the wheel's own frame. ':hub' marks a surface that stays
#             as coarse as it is: rounded off, it would rise over the sign on it
#   inside_out  parts of the source show the driver their inner side: turn those
#             'PICTURE' keeps the textures, and 'LED' makes shift lights, which come on from left to right
#   pictures  as for a cabin
#   budget    as for a car, for a source that is fine enough not to need rounding off
CARS['ferrari-sf90'] = {
    'wheelbase': 2.65,
    'heading': 180,
    'lathe': True,
    'roles': [
        # Pictures without their picture, the maker's animation helpers, and small things nobody can see.
        (r'^(front decal|logo plants|wheel ani|wheel 2 ani|vavle|brake lining|engine texture|dialer for air|press|buckle)', None),
        (r'^(passenger air vents\.001|logo imprint|center console detor|foots|steering/|buttons|logo pod|middle holster|tripod|wheel steering)', None),
        # The red covers would hide the light behind them.
        (r'^(tail lights cover|tail light perpex cover glassy/)', None),
        (r'^new wheels', 'TYRE'),
        (r'^wheel rim', 'RIM'),
        (r'^(wheel nuts|main board)', 'RIM_CENTRE'),
        (r'^disls', 'DISC'),
        (r'^calliper', 'CALIPER'),
        (r'^conceal(\.\d+)?/', 'BRAKE_SHIELD'),
        (r'/car_paint$', 'paint'),
        (r'^(top roof|top winglet|light foundation|tail lights base/|glas engine cover)', 'GLOSS_BLACK'),
        (r'^(blocker|bumper rails|air intake fittings)', 'CARBON'),
        (r'^(guide wraer|net mesh)', 'MESH'),
        (r'^(glass panels|glass/)', 'glass'),
        (r'^light covers', 'lens'),
        (r'^main illumaiting', 'DRL'),
        (r'^main luminating', 'HEADLIGHT_HOUSING'),
        (r'^tail lights base emmiters', 'TAIL_LIGHT'),
        (r'^tail light perpex cover glassy\.002', 'BRAKE_LIGHT'),
        (r'^tail lights middle', 'THIRD_BRAKE_LIGHT'),
        (r'^reflector', 'REFLECTOR_RED'),
        (r'^(stallion/|ferrari decals|side ferrari logo)', 'BADGE'),
        (r'^side mirror', 'MIRROR_GLASS'),
        (r'^exhaust pipes', 'EXHAUST'),
        (r'^(side lat rests|bottom padding|bottom  padding|bottom frame|stallion seats)', 'SEAT'),
        (r'^(main body panels|concealer|floors|main engine|wiper|cow panel|inner black)', 'SATIN_BLACK'),
        (r'', 'INTERIOR'),
    ],
    'tyre': .345,
    'thin': {'TYRE': 5000, 'RIM': 9000, 'CALIPER': 3000, 'SEAT': 6000, 'INTERIOR': 6000, 'EXHAUST': 4000, 'SATIN_BLACK': 12000},
    'budget': {'paint': 64000, 'GLOSS_BLACK': 14000, 'SATIN_BLACK': 12000, 'CARBON': 12000, 'MESH': 3000, 'RIM': 22000, 'RIM_CENTRE': 3000,
               'DISC': 3000, 'CALIPER': 6000, 'glass': 5000, 'lens': 3000, 'DRL': 4000, 'HEADLIGHT_HOUSING': 2000, 'TAIL_LIGHT': 4000,
               'BADGE': 5000, 'EXHAUST': 3000, 'SEAT': 11000, 'INTERIOR': 16000, 'MIRROR_GLASS': 600},
}

WHEELS = {
    'bmw-m4-wheel': {
        'node': 'Steering Wheel', 'right': (1, 0, 0), 'up': (0, 1, 0), 'toward': (0, 0, 1), 'diameter': .37,
        'roles': [
            (r'#706', bmw_wheel_plastic),
            (r'#1063', 'BADGE'),
            (r'#698', 'CARBON'),
            (r'#694', 'GLOSS'),
            (r'#805', 'RED'),
        ],
    },
    'bugatti-chiron-wheel': {
        'node': 'Steering-wheel', 'right': (0, -1, 0), 'up': (0, 0, 1), 'toward': (-1, 0, 0), 'diameter': .36,
        'roles': [
            (r'silver', bugatti_wheel_metal),
            (r'interior 1 darker', 'GLOSS'),
            (r'interior 1', bugatti_wheel_leather),
            (r'interior 3|plastic', 'SOFT'),
        ],
    },
    # It stands in its car, 16.4 degrees from upright.
    'pagani-huayra-wheel': {
        'around': ((.08, .48, .34), (.52, .9, .56)),
        'right': (-1, 0, 0), 'up': (0, .9593, .2823), 'toward': (0, .2823, -.9593), 'diameter': .35,
        'roles': [
            (r'carbon fiber interipr_', pagani_wheel_carbon),
            (r'leather dark|pagani brand', 'LEATHER'),
            (r'_wheel_|exhaust|interior metal shade_', 'METAL'),
            (r'buttons black', 'SOFT'),
            (r'red button', 'RED'),
            (r'', None),
        ],
        'budget': {'METAL': 6500, 'RED': 300, 'CARBON': 2400, 'LEATHER': 2200, 'SOFT': 1000},
    },
    # A yoke, 9 degrees from upright, whose width stands for the diameter. It turns on its column, which stands
    # close under its upper edge and is cut off behind the hub: it is one piece with it.
    'tesla-roadster-wheel': {
        'around': ((.14, .54, .36), (.56, .75, .8)),
        'right': (-1, 0, 0), 'up': (0, .9877, .1564), 'toward': (0, .1564, -.9877), 'diameter': .39,
        'pivot': .045, 'depth': .125,
        'roles': [(r'roadster\.014_', 'LEATHER'), (r'', None)],
    },
    # It stands in its car, 16.7 degrees from upright.
    'corvette-c8-wheel': {
        'right': (1, 0, 0), 'up': (0, .9579, -.2872), 'toward': (0, .2872, .9579), 'diameter': .36,
        'roles': [
            (r'steering wheel decals.*badge', 'BADGE'),
            (r'steering wheel_interior aluminium', 'METAL'),
            (r'steering wheel_interior', corvette_wheel),
            (r'steering wheel_black', 'GLOSS'),
            (r'', None),
        ],
    },
    'porsche-911-wheel': {
        'right': (-1, 0, 0), 'up': (0, 1, 0), 'toward': (0, 0, -1), 'diameter': .36, 'inside_out': True,
        'roles': [
            (r'/material\.010', 'BADGE'),
            (r'/material\.00[49]', 'CARBON'),
            (r'/material\.007', 'METAL'),
            (r'/material\.006|/molette', 'SOFT'),
            (r'/(sans_)?trou|/material\.008', 'LEATHER'),
        ],
        'budget': {'CARBON': 2600, 'METAL': 3600, 'SOFT': 3600, 'LEATHER': 4400},
    },
    'lamborghini-wheel': {
        'right': (0, 0, -1), 'up': (0, 1, 0), 'toward': (1, 0, 0), 'diameter': .36,
        'roles': [
            (r'/leather', lamborghini_wheel_leather),
            (r'/material\.00[13]', 'GLOSS'),
            (r'/material\.002', 'RED'),
            (r'/metalgoldenlogo', 'SIGN'),
        ],
        'budget': {'SUEDE': 5200, 'LEATHER': 2000, 'GLOSS': 1800, 'RED': 300, 'SIGN': 3400},
    },
    # It leans 13.1 degrees. Every surface is there twice, the second time inside out.
    'mclaren-wheel': {
        'right': (-1, 0, 0), 'up': (0, .974, .2263), 'toward': (0, .2263, -.974), 'diameter': .36,
        'roles': [
            (r'charcoal', mclaren_wheel_leather),
            (r'silver', mclaren_wheel_metal),
            (r'', None),
        ],
    },
    # It stands in its car. The places of its GLOSS are those of the screen, for the car's module.
    'red-bull-rb22-wheel': {
        'right': (-1, 0, 0), 'up': (0, 1, 0), 'toward': (0, 0, -1), 'diameter': .268, 'low': True,
        'roles': [
            (r'redbull_steeringwheel|sw_decals', 'PICTURE'),
            (r'gp21_lcd', 'GLOSS'),
            (r'clearled', 'LED'),
            (r'kers_blue', 'LIGHT'),
            (r'', None),
        ],
        'pictures': {},
        'budget': {'PICTURE': 19300},
    },
    'ferrari-sf26-wheel': {
        'right': (-1, 0, 0), 'up': (0, 1, 0), 'toward': (0, 0, -1), 'diameter': .28, 'low': True,
        'roles': [
            (r'/(sf25_sw|sf25_sw_decals)$', 'PICTURE'),
            (r'/sf25_sw_carbon$', 'CARBON'),
            (r'/sf25_lcd', 'GLOSS'),
            (r'/(clearled|clared)', 'LED'),
            (r'/kers_', 'LIGHT'),
            (r'/plastic_interior', 'SOFT'),
            (r'', None),
        ],
        'pictures': {},
        'budget': {'PICTURE': 14000, 'CARBON': 5300},
    },
    # 16.9 degrees from upright.
    'ford-mustang-gt500-wheel': {
        'around': ((.15, .62, 2.38), (.58, 1.08, 2.68)),
        'right': (-1, 0, 0), 'up': (0, .9567, .2909), 'toward': (0, .2909, -.9567), 'diameter': .37,
        'roles': [(r'steer_', shelby_wheel), (r'', None)],
    },
    # Leans 18.5 degrees; the stalks behind it stay with the column.
    'toyota-supra-wheel': {
        'around': ((-.21, .24, -.092), (-.04, .4, -.005)),
        'right': (1, 0, 0), 'up': (0, .9483, -.3173), 'toward': (0, .3173, .9483), 'diameter': .37,
        'roles': [
            (r'^object_11$', 'LEATHER'),
            (r'', None),
        ],
    },
    # Leans 15 degrees. The pod in its middle is where the sign goes.
    'ferrari-sf90-wheel': {
        'around': ((-.61, .58, -.27), (-.2, .96, -.08)),
        'right': (1, 0, 0), 'up': (0, .9659, -.2588), 'toward': (0, .2588, .9659), 'diameter': .37,
        'roles': [
            (r'^wheel steering sleeves', 'LEATHER'),
            (r'^middle holster', 'CARBON'),
            (r'^(tripod holder|logo pod)', 'GLOSS'),
            (r'^buttons', 'SOFT'),
            (r'', None),
        ],
        'budget': {'LEATHER': 6500, 'CARBON': 3500, 'GLOSS': 3000, 'SOFT': 3000},
    },
}


def model_3_glass(p, low, high):
    covers_lamp = high.y < -1.4 or low.y > 1.85
    return None if covers_lamp else 'glass'


def model_3_body(p, low, high):
    is_grille_bar = high.x - low.x < .03 and high.z < .45
    return 'SATIN_BLACK' if is_grille_bar else 'paint'


def model_3_white_lamps(p, low, high):
    return 'DRL' if p.y < 0 else 'SATIN_BLACK'


# For traffic: no cabin behind the dark windows, no covers over the lamps.
CARS['tesla-model-3-traffic'] = {
    # The source's wheels stand 2 % too close together for its length, and the length shows more.
    'wheelbase': 2.93,
    'tyre': .334,
    'lathe': True,
    'seams': 'gap',
    'roles': [
        (r'/(licenseplate.*|white|wood|blacksuade|.*interior|interiorgray)$', None),
        (r'/carpaint$', model_3_body),
        (r'/glass(dark)?$', model_3_glass),
        (r'/orangelights$', None),
        (r'/redlight$', 'TAIL_LIGHT'),
        (r'/innerlights$', model_3_white_lamps),
        (r'/innerlightmetals$', 'HEADLIGHT_HOUSING'),
        (r'/mirror$', 'MIRROR_GLASS'),
        (r'/tirerubber$', 'TYRE'),
        (r'/tire_rims$', 'RIM'),
        (r'/breaks$', 'CALIPER'),
        (r'/carbrand$', 'BADGE'),
        (r'/silver$', 'GLOSS_BLACK'),
        (r'/blackwash$', within((-.17, -2.6, .3), (.17, -2.2, .52), None, within((-.17, 2.2, .6), (.17, 2.6, .85), None, 'SATIN_BLACK'))),
    ],
    'budget': {'paint': 8000, 'glass': 500, 'TYRE': 900, 'RIM': 1300, 'CALIPER': 160, 'SATIN_BLACK': 1500, 'GLOSS_BLACK': 800,
               'HEADLIGHT_HOUSING': 300, 'DRL': 700, 'TAIL_LIGHT': 900, 'MIRROR_GLASS': 80, 'BADGE': 200},
    'panels': [('PLATE', -1, .152, .39, .542, 0), ('PLATE', 1, .152, .67, .822, 0)],
}

def in_cabin(role, half_width, front):
    """Keeps what a cabin has of a material that the body wears too: within half_width and behind front (z in the game)."""
    return lambda p, low, high: settle(role, p, low, high) if abs(p.x) < half_width and -p.y < front else None


def behind_huayra_glass(role):
    """Up to where the game shows the body's own parts, by `fit.screen` of the car: twice the same surface flickers."""
    return lambda p, low, high: role if abs(p.x) < (.67 if p.z > .64 else .95) and -p.y < 1.38 - .36 * min(abs(p.x) / .62, 1.05) ** 2.3 else None


# The Huayra's steering wheel is spread over the materials of the whole cabin.
def beside_huayra_wheel(role):
    return lambda p, low, high: 'WHEEL' if .09 < low.x and high.x < .53 and .48 < low.z and high.z < .9 and .42 < -high.y and -low.y < .66 else settle(role, p, low, high)


# Cabins for the view from the driver's seat, in the same car space as the bodies. Each names its source's
#   wheelbase, heading  as for a car, and tyre: a pattern for its tyres, to tell where the car stands
#   eye        the driver's eye, as `fit.eye` of the car in src/world/cockpits/ has it. What cannot be seen
#              from there is left out, and what can is turned to face it.
#   roles      as for a car, but the role is a COCKPIT_PART. 'WHEEL' drops the steering wheel, which has a file
#              of its own, and 'GLASS' the windows, through which the light comes in; whatever else is
#              dropped (None) still stands in the light's way. 'PICTURE' keeps the texture. 'SCREEN:name'
#              is black glass whose place is printed, to be copied into the car's module.
#   pictures   {image: longest side in pixels}, for textures that need less than they come with
CABINS = {
    'bmw-m4-cabin': {
        'wheelbase': 2.857, 'tyre': r'/tire.*_75[12]$', 'eye': (.39, 1.158, -.26), 'curved': True,
        'roles': [
            (r'^steering wheel/', 'WHEEL'),
            (r'/glass_|_door_.*#699', 'GLASS'),
            (r'/dashboard_.*#699', 'SCREEN:centre'),
            (r'/dashboard_.*#775', 'SCREEN:cluster'),
            (r'/interior_mirror_.*#999', 'SCREEN:mirror'),
            (r'#692', None),
            (r'/body_', in_cabin('SOFT', .8, .75)),
            (r'#850|/sunvisors_', 'SUEDE'),
            (r'#849', 'SECOND'),
            (r'#698', 'CARBON'),
            # The cover of the lamp in the roof, which is off.
            (r'#1860_', 'LINING'),
            (r'#(847|848|1001|1082|1824|1046|1069)_', 'PICTURE'),
            (r'#(700|695)_', 'METAL'),
            (r'/(dashboard|driver_door|passenger_door|seats)_.*#706', 'LEATHER'),
            (r'/(dashboard|driver_door|passenger_door|seats|interioralcntr|interior_mirror|object002|plds|box003)_', 'SOFT'),
            (r'', None),
        ],
    },
    'bugatti-chiron-cabin': {
        'wheelbase': 2.711, 'heading': -90, 'tyre': r'/tire$', 'eye': (.39, 1, .13), 'curved': True,
        'roles': [
            (r'^steering-wheel/', 'WHEEL'),
            (r'glass|window|windshield', 'GLASS'),
            (r'^interior/.*/speedo', 'SCREEN:cluster'),
            (r'^interior/.*/mirror', 'SCREEN:mirror'),
            (r'^interior/.*/interior-light', 'LIGHT'),
            (r'interior[ _]1[ _]darker', 'SUEDE'),
            (r'interior[ _]3', 'LEATHER'),
            (r'interior[ _][12]|/seats', 'SECOND'),
            (r'^interior/.*/(silver|buttons)', 'METAL'),
            (r'^interior/.*/carbon', 'CARBON'),
            (r'^(interior|door-(left|right))/.*/plastic', in_cabin('SOFT', .8, 1.2)),
            (r'^body/.*/darker', in_cabin('SOFT', .8, .95)),
            (r'^interior/', 'SOFT'),
            (r'', None),
        ],
    },
    'pagani-huayra-cabin': {
        'wheelbase': 2.795, 'tyre': r'/tread$', 'eye': (.31, 1.01, .1),
        'roles': [
            (r'glass', 'GLASS'),
            (r'/side_mirror|/wheel$|pagani_brand', beside_huayra_wheel(None)),
            (r'/leather_dark', beside_huayra_wheel('LEATHER')),
            (r'/(leather_light|fabric_blue)', beside_huayra_wheel('SECOND')),
            # The inside of the doors shows the body's own carbon.
            (r'/carbon_fuber_blue', behind_huayra_glass('CARBON')),
            (r'/carbon_fib(er|re)', beside_huayra_wheel(behind_huayra_glass('CARBON'))),
            (r'/(interior_metal_shade|exhaust|material$)', beside_huayra_wheel(in_cabin('METAL', .67, 1.2))),
            (r'/hazard|/red_button', beside_huayra_wheel(in_cabin('RED', .67, 1.2))),
            (r'/(buttons_black|dark_interiro)', beside_huayra_wheel(in_cabin('SOFT', .67, 1.2))),
            (r'', None),
        ],
        'budget': {'METAL': 26000, 'RED': 700},
    },
    'corvette-c8-cabin': {
        'wheelbase': 2.722, 'heading': 180, 'tyre': r'tire_treads', 'eye': (.355, .962, 0),
        'roles': [
            (r'^steering wheel|^speedo needle', 'WHEEL'),
            (r'glass|window|windshield', 'GLASS'),
            (r'digitals_gauges', 'SCREEN:cluster'),
            (r'digitals_interior display', 'SCREEN:centre'),
            (r'^main chassis/.*/mirror', 'SCREEN:mirror'),
            (r'body color|/mirror$|wiper|frunk|invisible|decals', None),
            (r'interior aluminium|^(left|right) door/.*/aluminium', 'METAL'),
            (r'stitches', 'STITCHING'),
            (r'speakers', 'GRILLE'),
            (r'carpet', 'SUEDE'),
            (r'interior trim', 'LEATHER'),
            (r'^(interior|roof|left door|right door).*_interior(_| buttons)|^seats', 'PICTURE'),
            (r'painted black', 'GLOSS'),
            (r'^(left|right) door/.*/(black|plastic)|^interior/', 'SOFT'),
            (r'^main chassis/.*/(black|plastic)', in_cabin('SOFT', .62, .8)),
            (r'', None),
        ],
        'pictures': {'Image_13': 512},
    },
    'ferrari-sf90-cabin': {
        'wheelbase': 2.65, 'heading': 180, 'tyre': r'/new wheels.*tyres', 'eye': (.395, .98, .1),
        'roles': [
            (r'^(wheel steering|tripod holder|logo pod|middle holster|buttons)', 'WHEEL'),
            (r'^glass panels', 'GLASS'),
            (r'^speedo screen', 'SCREEN:cluster'),
            (r'^screen/', 'SCREEN:strip'),
            (r'^rear view.*/mirrors$', 'SCREEN:mirror'),
            # What the car's own body shows, and the maker's animation helpers.
            (r'^(main body|top roof|top winglet|wip|cow panel|blocker/|bumper|air intake|concealer|floors|exhaust|main engine|glas engine|glass/)', None),
            (r'^(wheel|new wheels|disls|calliper|conceal|main board|vavle|brake lining|logo plants|tail|light|main illum|main lumin|reflector)', None),
            (r'^(ferrari decals|side ferrari|side mirror|stallion/|front decal|guide wraer|net mesh|engine texture|back starter|dialer)', None),
            (r'/(accents|int_decor2)$', 'ACCENT'),
            (r'/(warning_button|seat_belt_buton)$', 'RED'),
            (r'/net_mesh$', 'GRILLE'),
            (r'/carbon_fiber$', 'CARBON'),
            (r'/(decor|lights_interor|window_riser|selectors)', 'METAL'),
            (r'/(center_cocnsole_cover|dash_screen_cover)$', 'GLOSS'),
            (r'^(inner holster|inner rubbers|sun shields)', 'SUEDE'),
            (r'/(dash_flats|dash_flats_2|leather|car_seats|side_armers_plastic)$', 'LEATHER'),
            (r'/(vent_plastics|wiper_plastics|matte_blacks|drawer_componets|seat_plasric_back|car_back|belts)$', 'SOFT'),
            (r'', None),
        ],
        'thin': {'LEATHER': 22000, 'METAL': 20000, 'SOFT': 8000, 'CARBON': 9000, 'GLOSS': 12000, 'SUEDE': 9000},
        'budget': {'LEATHER': 42000, 'SOFT': 26000, 'METAL': 16000, 'CARBON': 8000, 'ACCENT': 10000, 'SUEDE': 9000, 'GLOSS': 9000, 'RED': 800, 'GRILLE': 1200},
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


def is_tyre(role):
    return role.removeprefix('printed-') == 'TYRE'


def print_of(material, role):
    """A material that holds only the picture of another one, and the shape it cuts out."""
    picture = next(node.image for node in material.node_tree.nodes if node.type == 'TEX_IMAGE' and any(
        link.to_socket.name == 'Base Color' for link in node.outputs['Color'].links))
    printed = bpy.data.materials.new(role)
    printed.use_nodes = True
    tree = printed.node_tree
    node = tree.nodes.new('ShaderNodeTexImage')
    node.image = picture
    shader = next(node for node in tree.nodes if node.type == 'BSDF_PRINCIPLED')
    tree.links.new(node.outputs['Color'], shader.inputs['Base Color'])
    if material.surface_render_method == 'BLENDED':
        tree.links.new(node.outputs['Alpha'], shader.inputs['Alpha'])
    return printed


def join(meshes, role, keep_layers=False):
    """One object of all the meshes; keep_layers: with the coordinates for its texture."""
    objects = []
    printed = print_of(meshes[0].materials[0], role) if role.startswith('printed-') else None
    for mesh in meshes:
        while len(mesh.uv_layers) > (1 if keep_layers or printed else 0):
            mesh.uv_layers.remove(mesh.uv_layers[-1 if printed else 0])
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
    joined.data.materials.append(printed or bpy.data.materials.get(role) or bpy.data.materials.new(role))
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
    turn = Matrix.Rotation(math.radians(car.get('heading', 0)), 4, 'Z')
    found = []
    for obj in [obj for obj in bpy.context.scene.objects if obj.type == 'MESH']:
        material = obj.active_material.name if obj.active_material else ''
        role = role_of(f'{obj.parent.name if obj.parent else ""}/{obj.name}/{material}'.lower(), car['roles'])
        if role is not None and role not in car.get('without', ()):
            found.append((role, thinned(bake(obj, turn @ obj.matrix_world), car.get('thin', {}).get(role))))
    for obj in list(bpy.context.scene.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    place = to_car_space([v.co for role, mesh in found if not callable(role) and is_tyre(role) for v in mesh.vertices], car['wheelbase'])
    meshes = {}
    for role, mesh in found:
        mesh.transform(place)
        for role, piece in split(mesh, role) if callable(role) else [(role, mesh)]:
            meshes.setdefault(role, []).append(piece)
    return {role: join(pieces, role) for role, pieces in meshes.items()}


def thinned(mesh, most):
    """The mesh with at most that many triangles: roughly but fast, before the slow steps that go face by face."""
    count = triangles(mesh)
    if not most or count <= most:
        return mesh
    obj = bpy.data.objects.new('thinned', mesh)
    bpy.context.scene.collection.objects.link(obj)
    if 'custom_normal' in mesh.attributes:
        mesh.attributes.remove(mesh.attributes['custom_normal'])
    weld(mesh)
    obj.modifiers.new('fewer', 'DECIMATE').ratio = most / count
    select([obj])
    bpy.ops.object.modifier_apply(modifier='fewer')
    mesh = obj.data
    bpy.data.objects.remove(obj, do_unlink=True)
    mesh.shade_smooth()
    mesh.set_sharp_from_angle(angle=math.radians(35))
    return mesh


def split(mesh, role_at, keep_rest=False):
    """The mesh by role; keep_rest: with the faces that have none."""
    boxes = loose_parts(mesh)
    roles = [role_at(polygon.center, *boxes[polygon.index]) for polygon in mesh.polygons]
    for role in set(roles) if keep_rest else set(roles) - {None}:
        piece = mesh.copy()
        keep_faces(piece, lambda face: roles[face.index] == role)
        yield role, piece


def turned_out(mesh):
    """The mesh in up to two pieces, all of whose loose parts show their outside."""
    boxes = loose_parts(mesh)
    volumes = {}
    for polygon, (low, high) in zip(mesh.polygons, boxes):
        part = (*low, *high)
        volumes[part] = volumes.get(part, 0) + (polygon.center - (low + high) / 2).dot(polygon.normal) * polygon.area
    for inside_out in (False, True):
        piece = mesh.copy()
        keep_faces(piece, lambda face: (volumes[(*boxes[face.index][0], *boxes[face.index][1])] < 0) == inside_out)
        if inside_out:
            piece.flip_normals()
        if piece.polygons:
            yield piece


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


def straighten(parts, degrees):
    """Points the front wheels straight ahead and puts the middle of the rear axle on the centre line."""
    middles = {corner: (low + high) / 2 for corner, (low, high) in hubs([v.co for v in parts['TYRE'].data.vertices]).items()}
    centre = (middles[True, False].x + middles[False, False].x) / 2
    # Steering moved the hubs too: around the pivot, one forward and one back.
    half_track = (middles[True, True].x - middles[False, True].x) / 2
    axle = (middles[True, True].y + middles[False, True].y) / 2
    turn = {}
    for left, side in ((True, 1), (False, -1)):
        hub = middles[left, True]
        straight = Vector((centre + side * half_track, axle, hub.z))
        turn[left] = Matrix.Translation(straight) @ Matrix.Rotation(math.radians(degrees), 4, 'Z') @ Matrix.Translation(-hub)
    for role in WHEEL_ROLES & parts.keys():
        for v in parts[role].data.vertices:
            if v.co.y < 0:
                v.co = turn[v.co.x > centre] @ v.co
    for obj in parts.values():
        obj.data.transform(Matrix.Translation((-centre, 0, 0)))


def seat_wheels(parts):
    """Puts the middle of the body and of each axle on the centre line, and every tyre on the ground."""
    low, high = bounds(v.co for v in parts['paint'].data.vertices)
    boxes = hubs([v.co for v in parts['TYRE'].data.vertices])
    move = {}
    for front in (True, False):
        (left_low, left_high), (right_low, right_high) = boxes[True, front], boxes[False, front]
        middle = (left_low.x + left_high.x + right_low.x + right_high.x) / 4
        move[front] = Vector((-middle, 0, -min(left_low.z, right_low.z)))
    for role, obj in parts.items():
        for v in obj.data.vertices:
            v.co += move[v.co.y < 0] if role in WHEEL_ROLES else Vector((-(low.x + high.x) / 2, 0, 0))


def curve_edges(objects, step=.0005, rounds=3):
    """
    Rounds off a coarse body. The normals at both ends of an edge say how the surface between them
    curves; where that leaves the straight edge by more than step, the edge gets a corner there and
    its faces are split. Faces that share an edge, of whichever part, share that corner, so none tear.
    """
    place = lambda co: tuple(round(c, 4) for c in co)
    for _ in range(rounds):
        bends = {}
        for obj in objects:
            mesh = obj.data
            for polygon in mesh.polygons:
                loops = polygon.loop_indices
                for one, two in zip(loops, [*loops[1:], loops[0]]):
                    a, b = (mesh.vertices[mesh.loops[loop].vertex_index].co for loop in (one, two))
                    m, n = (mesh.corner_normals[loop].vector for loop in (one, two))
                    bend = ((a - b).dot(m) * m + (b - a).dot(n) * n) / 8
                    bends.setdefault(frozenset((place(a), place(b))), []).append(bend)
        bends = {edge: sum(found, Vector()) / len(found) for edge, found in bends.items()}
        bends = {edge: bend for edge, bend in bends.items() if bend.length > step}
        for obj in objects:
            split_edges(obj.data, lambda a, b: bends.get(frozenset((place(a), place(b)))))


def split_edges(mesh, bend_of):
    """Splits the edges of a triangle mesh that have a bend, and its triangles with them."""
    points = [v.co.copy() for v in mesh.vertices]
    middles, faces, normals = {}, [], []
    for polygon in mesh.polygons:
        corners = [(v, mesh.corner_normals[loop].vector.copy()) for v, loop in zip(polygon.vertices, polygon.loop_indices)]
        halves = []
        for (a, m), (b, n) in zip(corners, corners[1:] + corners[:1]):
            edge = frozenset((a, b))
            if edge not in middles:
                bend = bend_of(points[a], points[b])
                middles[edge] = bend and len(points)
                if bend:
                    points.append((points[a] + points[b]) / 2 + bend)
            halves.append(middles[edge] and (middles[edge], (m + n).normalized()))
        # Start at the corner after an edge that stays whole or, if all or none do, anywhere.
        first = next((i for i in range(3) if halves[i] and not halves[i - 1]), 0)
        a, b, c = corners[first:] + corners[:first]
        ab, bc, ca = halves[first:] + halves[:first]
        if ab and bc and ca:
            pieces = [(a, ab, ca), (ab, b, bc), (ca, bc, c), (ab, bc, ca)]
        elif ab and bc:
            pieces = [(ab, b, bc), (a, ab, bc), (a, bc, c)]
        elif ab:
            pieces = [(a, ab, c), (ab, b, c)]
        else:
            pieces = [(a, b, c)]
        for piece in pieces:
            faces.append([v for v, _ in piece])
            normals += [normal for _, normal in piece]
    mesh.clear_geometry()
    mesh.from_pydata(points, [], faces)
    mesh.polygons.foreach_set('use_smooth', [True] * len(faces))
    mesh.normals_split_custom_set(normals)


def fill_gaps(mesh, width=.012, raised=.0025):
    """
    Brings the strips between panels up to the paint and widens them: a true 5 mm gap is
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


def close_gaps(parts, depth=.02):
    """Moves the floor of the channels to close up to the edges of the paint right above it, and shades it like that paint."""
    mesh, paint = parts['CLOSED_GAP'].data, parts['paint'].data
    edges = KDTree(len(paint.vertices))
    for v in paint.vertices:
        edges.insert(v.co, v.index)
    edges.balance()
    surface = surface_tree([parts['paint']])
    channels = mesh.copy()
    moved = set()
    for v in mesh.vertices:
        edge, _, distance = edges.find(v.co)
        # Along a straight edge the next corner of the paint may be far away.
        spot = edge if distance < depth else surface.find_nearest(v.co, depth)[0]
        if spot:
            v.co = spot
            moved.add(v.index)
    # What borders on black trim instead of paint stays a gap; the walls of the rest have no height left.
    closed = {polygon.index for polygon in mesh.polygons if moved.issuperset(polygon.vertices)}
    open_part = mesh.copy()
    keep_faces(open_part, lambda face: face.index not in closed)
    keep_faces(mesh, lambda face: face.index in closed and face.calc_area() > 1e-9)
    for polygon in mesh.polygons:
        if polygon.normal.dot(surface.find_nearest(polygon.center)[1]) < 0:
            polygon.flip()
    mesh.update()
    copy_normals(paint, mesh)
    # The old channel stays below, in paint too: the strip does not share every corner with the panels
    # beside it, and through a hairline crack the dark wheel arch would show.
    keep_faces(channels, lambda face: face.index in closed)
    channels.normals_split_custom_set([surface.find_nearest(channels.vertices[loop.vertex_index].co)[1] for loop in channels.loops])
    merge(parts, 'CLOSED_GAP', channels)
    merge(parts, 'gap', open_part)
    rename(parts, 'CLOSED_GAP', 'paint')


def surface_tree(objects):
    return mesh_tree([obj.data for obj in objects])


def mesh_tree(meshes):
    vertices, faces = [], []
    for mesh in meshes:
        start = len(vertices)
        vertices += [v.co.copy() for v in mesh.vertices]
        faces += [[start + i for i in polygon.vertices] for polygon in mesh.polygons]
    return BVHTree.FromPolygons(vertices, faces)


def seen_from_outside(polygons, tree, rays=64, spots=lambda polygon: [polygon.center]):
    """Indices of the faces with a spot a camera above the road could see past the surfaces in the tree."""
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
        for spot, step in product(spots(polygon), range(len(directions))):
            i = (last + step) % len(directions)
            if tree.ray_cast(spot + directions[i] * .0015, directions[i], 8)[0] is None:
                last = i
                seen.add(polygon.index)
                break
    return seen


def cull_hidden(parts, see_through=SEE_THROUGH_ROLES):
    """Deletes faces nobody can see: engine internals, inner skins, duplicates."""
    solid = [obj for role, obj in parts.items() if role not in WHEEL_ROLES | see_through]
    tree = surface_tree(solid)
    visible = [seen_from_outside(obj.data.polygons, tree) for obj in solid]
    for obj, seen in zip(solid, visible):
        mesh = obj.data
        # Faces touching a visible one stay: a gap may show them from an angle no ray had.
        touched = {v for i in seen for v in mesh.polygons[i].vertices}
        before = len(mesh.polygons)
        keep_faces(mesh, lambda face: any(v.index in touched for v in face.verts))
        print(f'  {obj.name}: hid {before - len(mesh.polygons)} of {before} faces')


def line_paint(parts):
    """What only the cabin sees of the painted panels becomes trim: the far door's inside would shine red through the windows."""
    mesh = parts['paint'].data
    outside = seen_from_outside(mesh.polygons, surface_tree(obj for role, obj in parts.items() if role not in WHEEL_ROLES))
    # Faces along the edge of the outer skin stay paint, whichever way they face.
    edge = {v for i in outside for v in mesh.polygons[i].vertices}
    is_inner = lambda vertices: not any(v in edge for v in vertices)
    lining = mesh.copy()
    keep_faces(lining, lambda face: is_inner(v.index for v in face.verts))
    keep_faces(mesh, lambda face: not is_inner(v.index for v in face.verts))
    print(f'  lining: {len(lining.polygons)} painted faces')
    merge(parts, 'INTERIOR', lining)


def fit_wheels(parts, radius):
    """Scales each wheel about its hub to the real tyre size and lowers the car onto the smaller tyres."""
    boxes = hubs([v.co for v in parts['TYRE'].data.vertices])
    size = max(high.z - low.z for low, high in boxes.values()) / 2
    for role in WHEEL_ROLES & parts.keys():
        for v in parts[role].data.vertices:
            low, high = boxes[v.co.x > 0, v.co.y < 0]
            hub = (low + high) / 2
            v.co.y = hub.y + (v.co.y - hub.y) * radius / size
            v.co.z = hub.z + (v.co.z - hub.z) * radius / size
    for obj in parts.values():
        obj.data.transform(Matrix.Translation((0, 0, radius - size)))


def lathe_tyres(obj, segments=64, detail=.012):
    """Replaces each tyre by its outer cross-section turned about the axle."""
    points = [v.co.copy() for v in obj.data.vertices]
    bm = bmesh.new()
    for (left, front), (low, high) in hubs(points).items():
        hub = (low + high) / 2
        section = [Vector((p.x, math.hypot(p.y - hub.y, p.z - hub.z))) for p in points
                   if (p.x > 0) == left and (p.y < 0) == front]
        # A rubber hub cap is not part of the tyre: the outline would close over the rim.
        outer = max(p.y for p in section)
        section = [p for p in section if p.y > outer / 2]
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
    grid(interior, [[(x, y, z) for x, z in low] for y in (dash - .3, back)])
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
                  and polygon.center.z > sill - .02 and abs(polygon.center.x) < half_width + .25]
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


def trim_lining(parts):
    """Deletes what sticks out of the body or its glass after the cabin's lining was simplified."""
    body = surface_tree(obj for role, obj in parts.items() if role not in WHEEL_ROLES | {'INTERIOR'})
    mesh = parts['INTERIOR'].data
    lining = [polygon for polygon in mesh.polygons if body.find_nearest(polygon.center, .02)[0]]
    corners = lambda polygon: [polygon.center, *(mesh.vertices[v].co.lerp(polygon.center, .1) for v in polygon.vertices)]
    outside = seen_from_outside(lining, body, spots=corners)
    print(f'  lining: {len(outside)} of {len(lining)} faces stuck out')
    keep_faces(mesh, lambda face: face.index not in outside)


def add_seams(parts, panels, role, reach=.008, half_width=.004, proud=.0012):
    """
    A ribbon over every joint between two of the panels, resting on the panels beside it. The joints
    themselves are 1 to 3 mm wide, less than a pixel, and their lit edges break up into dashes.
    """
    paint = bmesh.new()
    paint.from_mesh(parts[panels].data)
    bmesh.ops.remove_doubles(paint, verts=paint.verts, dist=4e-5)
    paint.normal_update()
    rims = [edge for edge in paint.edges if edge.is_boundary]
    spots = [(edge.verts[0].co.lerp(edge.verts[1].co, i / steps), edge)
             for edge in rims for steps in [math.ceil(edge.calc_length() / .005)] for i in range(steps + 1)]
    near = KDTree(len(spots))
    for i, (spot, _) in enumerate(spots):
        near.insert(spot, i)
    near.balance()
    surface = surface_tree([parts[panels]])
    faces = parts[panels].data.polygons

    def row_at(v):
        """Both ends of the ribbon across the joint at v; None where no other panel is that close."""
        along = Vector()
        for edge in v.link_edges:
            if edge.is_boundary:
                way = (edge.other_vert(v).co - v.co).normalized()
                along += way if along.dot(way) >= 0 else -way
        opposite = []
        for _, i, _ in near.find_range(v.co, reach + .003):
            edge = spots[i][1]
            a, b = (end.co for end in edge.verts)
            spot, share = intersect_point_line(v.co, a, b)
            gap = spot - v.co
            if v not in edge.verts and -.01 < share < 1.01 and gap.length < reach and abs(gap.dot(along)) <= .5 * gap.length * along.length:
                opposite.append(spot)
        if not opposite:
            return None
        middle = v.co.lerp(min(opposite, key=lambda spot: (spot - v.co).length), .5)
        # Which way the skin looks here: the panels' folded edges and the door frames behind them do
        # not face away from the middle of the car.
        away = (middle - Vector((0, max(-1.6, min(1.6, middle.y)), .5))).normalized()
        out = sum((normal * faces[i].area * max(0, normal.dot(away)) ** 2
                   for _, normal, i, _ in surface.find_nearest_range(middle, .02)), Vector()).normalized()
        across = along.cross(out).normalized() * half_width
        ends = [surface.ray_cast(middle + side + out * .02, -out, .04)[0] for side in (across, -across)]
        return None if None in ends else [end + out * proud for end in ends] + [out]

    rows = {v: row_at(v) for v in {v for edge in rims for v in edge.verts}}
    joints = [(rows[a], rows[b]) for a, b in (edge.verts for edge in rims) if rows[a] and rows[b]]
    paint.free()
    corners, quads = [], []
    for (a, b, out), (c, d, _) in joints:
        # The ends of neighbouring rows may lie the other way round.
        if (c - a).length > (d - a).length:
            c, d = d, c
        quad = [a, b, d, c]
        if (b - a).cross(d - a).dot(out) < 0:
            quad.reverse()
        quads.append(range(len(corners), len(corners) + 4))
        corners += quad
    mesh = bpy.data.meshes.new('seams')
    mesh.from_pydata(corners, [], quads)
    mesh.update()
    merge(parts, role, mesh)


def add_seals(parts, inner=.022, outer=.004, proud=.003):
    """
    A dark ribbon around every sheet of glass, just above its surface. The body's flanges cut through
    the glass near its edge, and simplifying leaves that cut ragged: the ribbon covers it.
    """
    glass = bmesh.new()
    glass.from_mesh(parts['glass'].data)
    bmesh.ops.remove_doubles(glass, verts=glass.verts, dist=4e-5)
    glass.normal_update()
    outward = {}
    for edge in glass.edges:
        if edge.is_boundary:
            a, b = edge.verts
            face = edge.link_faces[0]
            away = (b.co - a.co).cross(face.normal).normalized()
            if away.dot(face.calc_center_median() - a.co) > 0:
                away.negate()
            for v in edge.verts:
                outward[v] = outward.get(v, Vector()) + away
    seals = bmesh.new()
    for edge in glass.edges:
        if edge.is_boundary:
            a, b = edge.verts
            corners = [seals.verts.new(v.co + outward[v].normalized() * reach + v.normal * proud)
                       for v, reach in ((a, -inner), (b, -inner), (b, outer), (a, outer))]
            ribbon = seals.faces.new(corners)
            ribbon.normal_update()
            if ribbon.normal.dot(edge.link_faces[0].normal) < 0:
                ribbon.normal_flip()
    glass.free()
    mesh = bpy.data.meshes.new('seals')
    seals.to_mesh(mesh)
    seals.free()
    merge(parts, 'SATIN_BLACK', mesh)


def blacken_bores(parts, reach=.3, depth=.12):
    """
    Soot: the inside of an exhaust pipe has its own outer wall behind it and the far wall in front.
    Both ways are tried because some sources have their pipes inside out. Far in, all is black.
    """
    pipes = parts['EXHAUST']
    tip = max(v.co.y for v in pipes.data.vertices)
    # In rings, or the soot would end in teeth as long as the triangles.
    bm = bmesh.new()
    bm.from_mesh(pipes.data)
    for ring in range(1, 9):
        cut = Vector((0, tip - depth * ring / 8, 0))
        bmesh.ops.bisect_plane(bm, geom=[*bm.verts, *bm.edges, *bm.faces], plane_co=cut, plane_no=Vector((0, 1, 0)))
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bm.to_mesh(pipes.data)
    bm.free()
    tree = surface_tree([pipes])
    inside = {polygon.index for polygon in pipes.data.polygons
              if polygon.center.y < tip - depth
              or all(tree.ray_cast(polygon.center + way * .0005, way, reach)[0] for way in (polygon.normal, -polygon.normal))}
    bore = pipes.data.copy()
    keep_faces(bore, lambda face: face.index in inside)
    keep_faces(pipes.data, lambda face: face.index not in inside)
    merge(parts, 'SATIN_BLACK', bore)


def add_panel(parts, role, end, half_width, low, high, cut, proud=.006):
    """A flat panel that follows the paint of the nose or the tail."""
    paint = surface_tree([parts['paint']])
    out = Vector((0, end * proud, 0))
    rows = []
    for step in range(13):
        z = low + (high - low) * step / 12
        half = half_width - max(0, cut - (z - low), cut - (high - z))
        spots = [paint.ray_cast(Vector((half * i / 6, end * 4, z)), Vector((0, -end, 0)))[0] for i in range(-6, 7)]
        # The panel's ends turn in to the paint, so it does not float.
        rows.append([spots[0], *(spot + out for spot in spots), spots[-1]])
    rows = [[p - out for p in rows[0]], *rows, [p - out for p in rows[-1]]]
    bm = bmesh.new()
    grid(bm, rows)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if sum(face.normal.y for face in bm.faces) * end < 0:
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new('panel')
    bm.to_mesh(mesh)
    bm.free()
    merge(parts, role, mesh)


def add_lid(parts, start, end, half_width=.007, steps=20):
    """A strip of paint over a gap in the upper side of the body, resting on the panels beside it."""
    paint = surface_tree([parts['paint']])
    bm = bmesh.new()
    for side in (-1, 1):
        a, b = Vector((side * start[0], start[1], 3)), Vector((side * end[0], end[1], 3))
        across = (b - a).cross(Vector((0, 0, side))).normalized() * half_width
        rows = [[paint.ray_cast(a.lerp(b, i / steps) + shift, Vector((0, 0, -1)))[0] for shift in (across, -across)] for i in range(steps + 1)]
        grid(bm, [row for row in rows if None not in row])
    bm.normal_update()
    bmesh.ops.reverse_faces(bm, faces=[face for face in bm.faces if face.normal.z < 0])
    mesh = bpy.data.meshes.new('lid')
    bm.to_mesh(mesh)
    bm.free()
    merge(parts, 'paint', mesh)


def merge(parts, role, mesh):
    meshes = [mesh]
    if role in parts:
        meshes.append(parts[role].data)
        bpy.data.objects.remove(parts[role], do_unlink=True)
    parts[role] = join(meshes, role)


def rename(parts, name, role):
    mesh = parts[name].data
    bpy.data.objects.remove(parts.pop(name), do_unlink=True)
    merge(parts, role, mesh)


def triangles(mesh):
    return sum(len(polygon.vertices) - 2 for polygon in mesh.polygons)


def weld(mesh, distance=4e-5):
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=distance)
    bm.to_mesh(mesh)
    bm.free()


def simplify(obj, reduce):
    original = obj.data.copy()
    if 'custom_normal' in obj.data.attributes:
        obj.data.attributes.remove(obj.data.attributes['custom_normal'])
    # glTF splits vertices at every hard edge; unwelded, each panel would tear along them.
    weld(obj.data)
    modifier = obj.modifiers.new('fewer', 'DECIMATE')
    reduce(modifier)
    select([obj])
    bpy.ops.object.modifier_apply(modifier=modifier.name)
    copy_normals(original, obj.data)
    bpy.data.meshes.remove(original)


def keep_within(obj, budget):
    count = triangles(obj.data)
    if budget and count > budget:
        simplify(obj, lambda modifier: setattr(modifier, 'ratio', budget / count))


def merge_flat(obj, degrees):
    def reduce(modifier):
        modifier.decimate_type = 'DISSOLVE'
        modifier.angle_limit = math.radians(degrees)
    simplify(obj, reduce)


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


def grain_coordinates(mesh):
    """Metres along the surface, seen along whichever axis a face lies across."""
    layer = mesh.uv_layers.new(name='grain')
    for polygon in mesh.polygons:
        across = max(range(3), key=lambda axis: abs(polygon.normal[axis]))
        first, second = [axis for axis in range(3) if axis != across]
        for loop, v in zip(polygon.loop_indices, polygon.vertices):
            layer.data[loop].uv = mesh.vertices[v].co[first], mesh.vertices[v].co[second]


def light_order(mesh):
    """Where in the row each of the shift lights is: 0 at the driver's left, 1 at the right."""
    boxes = loose_parts(mesh)
    middles = [(boxes[polygon.index][0].x + boxes[polygon.index][1].x) / 2 for polygon in mesh.polygons]
    first, last = min(middles), max(middles)
    layer = mesh.uv_layers.new(name='order')
    for polygon, middle in zip(mesh.polygons, middles):
        for loop in polygon.loop_indices:
            layer.data[loop].uv = (middle - first) / (last - first), 0


def load_wheel(source, wheel):
    """The meshes of a steering wheel in its own frame, joined by role."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(source))
    bpy.context.view_layer.update()
    # Blender turns glTF's (x, y, z) into (x, -z, y), within every mesh too.
    axes = [Vector((x, -z, y)) for x, y, z in (wheel['right'], wheel['up'], wheel['toward'])]
    into_frame = Matrix(axes).to_4x4()
    found = []
    for obj in [obj for obj in bpy.context.scene.objects if obj.type == 'MESH']:
        if 'node' in wheel and not (obj.parent and obj.parent.name == wheel['node']):
            continue
        role = role_of(f'{obj.name}/{obj.active_material.name}'.lower(), wheel['roles'])
        if role is None:
            continue
        if 'node' in wheel:
            mesh = bake(obj, into_frame @ Matrix.Diagonal(obj.matrix_world.to_scale()).to_4x4())
        else:
            mesh = bake(obj, obj.matrix_world)
            if 'around' in wheel:
                (left, floor, back), (right, roof, front) = wheel['around']
                lowest, highest = (left, -front, floor), (right, -back, roof)
                boxes = loose_parts(mesh)
                keep_faces(mesh, lambda face: all(lowest[i] < boxes[face.index][0][i] and boxes[face.index][1][i] < highest[i] for i in range(3)))
            mesh.transform(into_frame)
        if 'depth' in wheel and mesh.polygons:
            front = max(v.co.z for v in mesh.vertices)
            keep_faces(mesh, lambda face: front - face.calc_center_median().z < wheel['depth'])
        pieces = turned_out(mesh) if wheel.get('inside_out') else [mesh]
        found += [(role, piece) for piece in pieces if piece.polygons]
    points = [v.co for _, mesh in found for v in mesh.vertices]
    low, high = bounds(points)
    radius = (high.x - low.x) / 2
    pivot = (high.y - low.y) / 2 if wheel.get('low') else wheel.get('pivot', radius)
    middle = Vector(((low.x + high.x) / 2, high.y - pivot, 0))
    rim = [p.z for p in points if (p - middle).to_2d().length > .9 * radius]
    middle.z = (min(rim) + max(rim)) / 2
    place = Matrix.Scale(wheel['diameter'] / 2 / radius, 4) @ Matrix.Translation(-middle)
    meshes = {}
    for role, mesh in found:
        mesh.transform(place)
        for role, piece in split(mesh, role) if callable(role) else [(role, mesh)]:
            meshes.setdefault(role, []).append(piece)
    badge = meshes.pop('BADGE', None)
    pictures = [(mesh, mesh.materials[0]) for mesh in meshes.pop('PICTURE', [])]
    for obj in list(bpy.context.scene.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    parts = {role: join(pieces, role) for role, pieces in meshes.items()}
    if 'budget' in wheel:
        for role, obj in parts.items():
            keep_within(obj, wheel['budget'].get(role))
    else:
        curve_edges([obj for role, obj in parts.items() if not role.endswith(':hub')])
    for name in [name for name in parts if ':' in name]:
        rename(parts, name, name.split(':')[0])
    for role, obj in parts.items():
        (light_order if role == 'LED' else grain_coordinates)(obj.data)
    if pictures:
        parts['PICTURE'] = in_one_picture(pictures, wheel['pictures'])
    if badge:
        sign = parts['BADGE'] = bpy.data.objects.new('BADGE', badge[0])
        bpy.context.scene.collection.objects.link(sign)
        sign.active_material.name = 'BADGE'
        for node in sign.active_material.node_tree.nodes:
            if node.type == 'TEX_IMAGE':
                # As large as the game paints it, see SIGN in src/world/cockpitDisplays.js.
                node.image.scale(320, 320)
    return parts


def load_cabin(source, cabin):
    """The meshes of a cabin in car space, joined by role, each corner with the light that reaches it."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(source))
    bpy.context.view_layer.update()
    turn = Matrix.Rotation(math.radians(cabin.get('heading', 0)), 4, 'Z')
    found, tyres = [], []
    for obj in [obj for obj in bpy.context.scene.objects if obj.type == 'MESH']:
        material = obj.active_material
        key = f'{obj.parent.name if obj.parent else ""}/{obj.name}/{material.name if material else ""}'.lower()
        mesh = bake(obj, turn @ obj.matrix_world)
        if re.search(cabin['tyre'], key):
            tyres += [v.co for v in mesh.vertices]
        role = role_of(key, cabin['roles'])
        found.append((role, thinned(mesh, cabin.get('thin', {}).get(role)), material))
    place = to_car_space(tyres, cabin['wheelbase'])
    for obj in list(bpy.context.scene.objects):
        bpy.data.objects.remove(obj, do_unlink=True)

    pieces = []
    for role, mesh, material in found:
        mesh.transform(place)
        pieces += [(piece_role, piece, material) for piece_role, piece in (split(mesh, role, keep_rest=True) if callable(role) else [(role, mesh)])]
    solid = [(role, mesh, material) for role, mesh, material in pieces if role not in ('WHEEL', 'GLASS')]
    tree = mesh_tree([mesh for _, mesh, _ in solid])
    x, y, z = cabin['eye']
    # The driver looks around; the cabin camera, at cabinSeat() of src/game/chaseCamera.js, never looks up.
    eyes = [(Vector((x, -z, y)), math.pi / 2), (Vector((-.4 * x, -(z + .3), y + .01)), CAMERA_TOP)]
    meshes, pictures = {}, []
    for role, mesh, material in solid:
        if role and role.startswith('SCREEN:'):
            for _, screen in split(mesh, lambda p, low, high: (*low, *high)):
                print_place(role, screen)
            # Dark glass around the picture that the game lays over it.
            role = 'GLOSS'
        if role:
            for piece in seen_from_seats(mesh, tree, eyes):
                if role == 'PICTURE':
                    pictures.append((piece, material))
                else:
                    meshes.setdefault(role, []).append(piece)
    parts = {role: join(found, role) for role, found in meshes.items()}
    for role, obj in parts.items():
        if cabin.get('curved'):
            curve_edges([obj])
        keep_within(obj, cabin.get('budget', {}).get(role))
    for name in [name for name in parts if ':' in name]:
        rename(parts, name, name.split(':')[0])
    for obj in parts.values():
        grain_coordinates(obj.data)
    if pictures:
        parts['PICTURE'] = in_one_picture(pictures, cabin.get('pictures', {}))
    for obj in parts.values():
        record_openness(obj.data, tree)
    return parts


def print_place(role, mesh):
    """Where a flat screen lies, in the game's axes."""
    normal = sum((polygon.normal * polygon.area for polygon in mesh.polygons), Vector()).normalized()
    if normal.y < 0:
        normal.negate()
    right = normal.cross(Vector((0, 0, 1))).normalized() * -1
    up = normal.cross(right)
    corners = [Vector((v.co.dot(right), v.co.dot(up), v.co.dot(normal))) for v in mesh.vertices]
    low, high = bounds(corners)
    middle = (low + high) / 2
    at = right * middle.x + up * middle.y + normal * high.z
    print(f'{role}: middle ({at.x:.4f}, {at.z:.4f}, {-at.y:.4f}), {high.x - low.x:.4f} by {high.y - low.y:.4f}, '
          f'lean {math.asin(normal.z):.4f}, yaw {math.atan2(-normal.x, normal.y):.4f}')


# How far a head moves about, and how far to the side the widest screen shows, with the look into a bend.
HEAD = [Vector(p) for p in ((0, 0, 0), (.07, 0, 0), (-.07, 0, 0), (0, -.06, .03), (0, .06, -.03))]
WIDEST_LOOK = math.radians(75)
# The upper edge of the cabin camera's picture at its widest, above the horizon.
CAMERA_TOP = math.radians(30)


def seen_from_seats(mesh, tree, eyes):
    """What is seen of a mesh from `eyes`, pairs of a place and how far up it looks, in up to two pieces: as
    modelled, and what was modelled facing away."""
    heads = [(eye + moved, top) for eye, top in eyes for moved in HEAD]
    facing = {}
    for polygon in mesh.polygons:
        corners = [mesh.vertices[v].co for v in polygon.vertices]
        # Of a large face, a part may show.
        steps = min(12, 1 + math.ceil(math.sqrt(polygon.area) / .04))
        spots = [corners[0].lerp(corners[i].lerp(corners[i + 1], b / steps), a / steps).lerp(polygon.center, .1)
                 for i in range(1, len(corners) - 1) for a in range(1, steps + 1) for b in range(steps + 1)]
        toward = 0
        for spot, (head, top) in product([polygon.center, *spots], heads):
            ray = spot - head
            if ray.angle(Vector((0, -1, 0)), 0) > WIDEST_LOOK or math.atan2(ray.z, -ray.y) > top:
                continue
            if tree.ray_cast(head, ray.normalized(), ray.length - .002)[0] is None:
                toward = -polygon.normal.dot(ray.normalized()) or 1
                break
        if toward:
            facing[polygon.index] = toward > 0
    touched = {v for i in facing for v in mesh.polygons[i].vertices}
    for polygon in mesh.polygons:
        if polygon.index not in facing and any(v in touched for v in polygon.vertices):
            facing[polygon.index] = polygon.normal.dot(eyes[0][0] - polygon.center) > 0
    for faces_driver in (True, False):
        piece = mesh.copy()
        keep_faces(piece, lambda face: facing.get(face.index) == faces_driver)
        if not faces_driver:
            piece.flip_normals()
        if piece.polygons:
            yield piece


def in_one_picture(pictures, sizes):
    """Joins textured meshes and puts their textures into one image, side by side on shelves."""
    images = {}
    for mesh, material in pictures:
        image = next(node.image for node in material.node_tree.nodes if node.type == 'TEX_IMAGE' and node.image)
        images.setdefault(image, []).append(mesh)
    for image in images:
        limit = sizes.get(image.name)
        if limit and max(image.size) > limit:
            share = limit / max(image.size)
            image.scale(round(image.size[0] * share), round(image.size[1] * share))
    ordered = sorted(images, key=lambda image: -image.size[1])
    width = max(2 ** math.ceil(math.log2(max(image.size[0] for image in ordered))),
                2 ** math.ceil(math.log2(math.sqrt(sum(image.size[0] * image.size[1] for image in ordered)))))
    places, x, y, shelf = {}, 0, 0, 0
    for image in ordered:
        if x + image.size[0] > width:
            x, y, shelf = 0, y + shelf, 0
        places[image] = x, y
        x, shelf = x + image.size[0], max(shelf, image.size[1])
    height = 2 ** math.ceil(math.log2(y + shelf))
    pixels = np.zeros((height, width, 4), np.float32)
    for image, (x, y) in places.items():
        across, up = image.size
        own = np.empty(across * up * 4, np.float32)
        image.pixels.foreach_get(own)
        pixels[y:y + up, x:x + across] = own.reshape(up, across, 4)
        for mesh in images[image]:
            layer = mesh.uv_layers.active
            layer.name = 'picture'
            for polygon in mesh.polygons:
                corners = [layer.data[loop] for loop in polygon.loop_indices]
                # Whole turns of a texture that repeats.
                turns = [math.floor(sum(corner.uv[i] for corner in corners) / len(corners)) for i in (0, 1)]
                for corner in corners:
                    # Half a pixel in from the edge, to keep the neighbour out.
                    u = min(max((corner.uv[0] - turns[0]) * across, .5), across - .5)
                    v = min(max((corner.uv[1] - turns[1]) * up, .5), up - .5)
                    corner.uv = (x + u) / width, (y + v) / height
    atlas = bpy.data.images.new('picture', width, height)
    atlas.pixels.foreach_set(pixels.ravel())
    atlas.pack()
    material = bpy.data.materials.new('PICTURE')
    texture = material.node_tree.nodes.new('ShaderNodeTexImage')
    texture.image = atlas
    shader = material.node_tree.nodes['Principled BSDF']
    material.node_tree.links.new(texture.outputs['Color'], shader.inputs['Base Color'])
    if any(image.depth == 32 for image in images):
        # Decals, whose clear parts the game cuts out.
        material.node_tree.links.new(texture.outputs['Alpha'], shader.inputs['Alpha'])
    return join([mesh for mesh, _ in pictures], 'PICTURE', keep_layers=True)


# Spread over a hemisphere around z, denser near its pole, as a matt surface weighs the light.
SKY_RAYS = [Vector((math.cos(i * 2.399963) * math.sqrt((i + .5) / 64), math.sin(i * 2.399963) * math.sqrt((i + .5) / 64), math.sqrt(1 - (i + .5) / 64)))
            for i in range(64)]


def record_openness(mesh, tree):
    """
    As a colour for each corner: in red, green and blue the mean direction (game axes, -1..1 as 0..1) in
    which it sees out of the car, in alpha the share of the light in the open that arrives.
    """
    normals = [corner.vector.copy() for corner in mesh.corner_normals]
    known, colours = {}, []
    for loop, normal in zip(mesh.loops, normals):
        key = loop.vertex_index, *(round(c, 2) for c in normal)
        if key not in known:
            turn = Vector((0, 0, 1)).rotation_difference(normal)
            start = mesh.vertices[loop.vertex_index].co + normal * .004
            out = [ray for ray in (turn @ ray for ray in SKY_RAYS) if ray.z > -.1 and tree.ray_cast(start, ray, 4)[0] is None]
            mean = sum(out, Vector()).normalized() if out else normal
            known[key] = mean.x * .5 + .5, mean.z * .5 + .5, -mean.y * .5 + .5, len(out) / len(SKY_RAYS)
        colours += known[key]
    layer = mesh.color_attributes.new('openness', 'FLOAT_COLOR', 'CORNER')
    layer.data.foreach_set('color', colours)
    mesh.color_attributes.active_color = layer


def export(parts, output, y_up=True, openness=False):
    """y_up: turn Blender's axes into glTF's; a wheel already has its own. openness: keep what record_openness() found."""
    for obj in parts.values():
        obj.data.validate()
    bpy.ops.export_scene.gltf(filepath=str(Path(output).resolve()), export_format='GLB', export_animations=False,
                              export_vertex_color='ACTIVE' if openness else 'NONE', export_meshopt_compression_enable=openness,
                              export_image_format='JPEG' if openness else 'WEBP', export_image_quality=85, export_extras=False, export_yup=y_up)


def main():
    started = time.monotonic()
    name, source, output = sys.argv[sys.argv.index('--') + 1:]
    if name in WHEELS or name in CABINS:
        parts = load_wheel(Path(source).resolve(), WHEELS[name]) if name in WHEELS else load_cabin(Path(source).resolve(), CABINS[name])
        for role, obj in sorted(parts.items()):
            print(f'{role}: {triangles(obj.data)} triangles, {bounds(v.co for v in obj.data.vertices)}')
        export(parts, output, y_up=name in CABINS, openness=name in CABINS)
        return
    car = CARS[name]
    parts = load(Path(source).resolve(), car)
    if 'turned' in car:
        straighten(parts, car['turned'])
    if car.get('seated'):
        seat_wheels(parts)
    if 'gap' in parts:
        close_gaps(parts)
        fill_gaps(parts['gap'].data)
    if car.get('lathe'):
        lathe_tyres(parts['TYRE'])
    cull_hidden(parts, set() if car.get('dark_glass') else SEE_THROUGH_ROLES | car.get('kept', set()))
    if car.get('lined'):
        line_paint(parts)
    if car.get('curved'):
        curve_edges([obj for role, obj in parts.items() if role not in {'TYRE', 'INTERIOR', 'SEAT', 'BADGE'}])
    for role, obj in parts.items():
        if role in car.get('flat', {}):
            merge_flat(obj, car['flat'][role])
        keep_within(obj, car['budget'].get(role))
    for name in [name for name in parts if ':' in name]:
        rename(parts, name, name.split(':')[0])
    if 'EXHAUST' in parts:
        blacken_bores(parts)
    for inner, outer, low, high, y in car.get('backing', []):
        for side in (-1, 1):
            panel = bpy.data.meshes.new('backing')
            panel.from_pydata([(side * x, y, z) for x, z in ((inner, low), (outer, low), (outer, high), (inner, high))], [], [(0, 1, 2, 3)])
            panel.update()
            merge(parts, 'SATIN_BLACK', panel)
    for corners in car.get('patches', []):
        for side in (1, -1):
            patch = bpy.data.meshes.new('patch')
            patch.from_pydata([(side * x, y, z) for x, y, z in corners], [], [tuple(range(len(corners)))[::side]])
            merge(parts, 'paint', patch)
    if 'cabin' in car:
        add_cabin(parts, **car['cabin'])
        keep_within(parts['INTERIOR'], car['budget'].get('INTERIOR'))
        trim_lining(parts)
    if car.get('seams'):
        add_seams(parts, 'paint', car['seams'])
        if 'accent' in parts:
            add_seams(parts, 'accent', 'accent_gap')
    if car.get('seals'):
        add_seals(parts)
    for start, end in car.get('lids', []):
        add_lid(parts, start, end)
    for panel in car.get('panels', []):
        add_panel(parts, *panel)
    if 'tyre' in car:
        fit_wheels(parts, car['tyre'])

    low, high = bounds(v.co for obj in parts.values() for v in obj.data.vertices)
    print(f'size: length {high.y - low.y:.3f}, width {high.x - low.x:.3f}, height {high.z - low.z:.3f}, nose {-low.y:.3f}')
    for (left, front), (a, b) in hubs([v.co for role, obj in parts.items() if is_tyre(role) for v in obj.data.vertices]).items():
        print(f'{"front" if front else "rear"} {"left" if left else "right"} tyre: x {a.x:.3f}..{b.x:.3f}, radius {(b.z - a.z) / 2:.3f}, ground {a.z:.3f}')
    for role, obj in sorted(parts.items()):
        print(f'{role}: {triangles(obj.data)} triangles')
    print(f'total: {sum(triangles(obj.data) for obj in parts.values())} triangles in {time.monotonic() - started:.0f} s')

    export(parts, output)


main()
