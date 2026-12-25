"""Turn a downloaded helmet into the drivers of the racing cars: a helmet and shoulders for each.

    blender -b --factory-startup -P scripts/prepare-helmet.py -- <helmet.glb> <output directory>

Source: "Helmet Redbull - Max Verstappen" by Maubian (Fabianmml), CC BY 4.0. The other driver's helmet is the same
shell in paint of our own. Output in metres, x to the driver's left, y up, nose toward +z, origin between
the eyes; its roles are those of scripts/prepare-car.py.
"""
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix

# From the source's units and axes (x right, y ahead, z up) to metres and Blender's (the exporter turns z up into y up).
SCALE = 0.066
TO_METRES = Matrix.Rotation(np.pi, 4, 'Z') @ Matrix.Diagonal((SCALE, SCALE, SCALE, 1))
SHELL, VISOR, TRIM = 'aiStandardSurface6SG', 'aiStandardSurface7SG', 'aiStandardSurface8SG'
VISOR_TRIANGLES = 2500
# The band over the visor in the picture of the trim, u from and to.
BAND = (0.735, 0.815)
# Height of the number, in the source's units.
NUMBER = 0.62

YELLOW, RED, WHITE, BLACK = (0.95, 0.76, 0.02), (0.72, 0.03, 0.05), (0.92, 0.92, 0.9), (0.02, 0.02, 0.022)
DRIVERS = {
    'verstappen': {'suit': (0.02, 0.035, 0.12)},
    'hamilton': {'suit': RED, 'repaint': True},
}


def pixels_of(image, size):
    copy = image.copy()
    copy.scale(size, size)
    return np.array(copy.pixels[:], dtype=np.float32).reshape(size, size, 4)


def positions_in_picture(mesh, size):
    """For each pixel of the picture the place on the mesh that shows it, or NaN."""
    places = np.full((size, size, 3), np.nan)
    uv = mesh.uv_layers.active.data
    mesh.calc_loop_triangles()
    for triangle in mesh.loop_triangles:
        at = np.array([uv[i].uv[:] for i in triangle.loops]) * size - 0.5
        corners = np.array([mesh.vertices[i].co[:] for i in triangle.vertices])
        # A pixel more on every side, or the paint would not reach the seams.
        low, high = np.floor(at.min(0)).astype(int) - 1, np.ceil(at.max(0)).astype(int) + 2
        x, y = np.meshgrid(np.arange(low[0], high[0]), np.arange(low[1], high[1]))
        (ax, ay), (bx, by), (cx, cy) = at
        area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay)
        if abs(area) < 1e-9:
            continue
        v = ((x - ax) * (cy - ay) - (cx - ax) * (y - ay)) / area
        w = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / area
        reach = 1.5 / max(np.sqrt(abs(area)), 1.0)
        inside = (v >= -reach) & (w >= -reach) & (v + w <= 1 + reach)
        places[y[inside] % size, x[inside] % size] = (corners[0] + v[..., None] * (corners[1] - corners[0]) + w[..., None] * (corners[2] - corners[0]))[inside]
    return places


def stroke(x, y, start, end, width):
    """Where a straight stroke covers the plane."""
    along = np.subtract(end, start)
    t = np.clip(((x - start[0]) * along[0] + (y - start[1]) * along[1]) / (along @ along), 0, 1)
    return np.hypot(x - start[0] - t * along[0], y - start[1] - t * along[1]) < width


def forty_four(x, y, reach):
    """The number, about 1.5 units wide and one high around the origin, of strokes that reach so far to each side."""
    covered = np.zeros(x.shape, bool)
    for left in (-0.42, 0.42):
        for start, end in (((0.16, -0.5), (0.16, 0.5)), ((0.16, 0.5), (-0.3, -0.12)), ((-0.3, -0.12), (0.32, -0.12))):
            covered |= stroke(x - left, y, start, end, reach)
    return covered


def repainted(shell_mesh, original):
    """Yellow with red and white bands, and the number where the camera behind the driver sees it."""
    # Painted larger than it is kept, for smooth edges.
    finer = 2
    size = original.shape[0] * finer
    x, y, z = np.moveaxis(positions_in_picture(shell_mesh, size), -1, 0)
    paint = np.empty((size, size, 3), np.float32)
    paint[:] = YELLOW
    side = np.abs(x)
    # The bands start over the visor and part toward the back.
    middle = 1.02 + 0.16 * np.clip(-y, -1.5, 2.5)
    for color, width in ((WHITE, 0.25), (RED, 0.18)):
        paint[(np.abs(side - middle) < width) & (z > -0.2)] = color
    for color, below in ((WHITE, -0.72), (RED, -0.84)):
        paint[z < below + 0.18 * y] = color
    for color, reach in ((WHITE, 0.125), (BLACK, 0.075)):
        paint[forty_four(x / NUMBER, (y + 0.8) / NUMBER, reach) & (z > 0.4)] = color
    paint = paint.reshape(size // finer, finer, size // finer, finer, 3).mean((1, 3))
    out = original.copy()
    # Seals, vents and the lining are black in the source and stay so.
    livery = original[..., :3].max(-1) > 0.16
    out[livery, :3] = paint[livery]
    return out


def picture(name, pixels):
    image = bpy.data.images.new(name, pixels.shape[1], pixels.shape[0])
    image.pixels = pixels.ravel()
    image.pack()
    return image


def material(role, image=None):
    made = bpy.data.materials.new(role)
    made.use_nodes = True
    if image:
        node = made.node_tree.nodes.new('ShaderNodeTexImage')
        node.image = image
        made.node_tree.links.new(node.outputs['Color'], made.node_tree.nodes['Principled BSDF'].inputs['Base Color'])
    return made


def base_picture(mat):
    return next(node.image for node in mat.node_tree.nodes if node.type == 'TEX_IMAGE' and any(
        link.to_socket.name == 'Base Color' for link in node.outputs['Color'].links))


def add(role, mesh, image=None):
    obj = bpy.data.objects.new(role, mesh)
    mesh.materials.clear()
    mesh.materials.append(material(role, image))
    bpy.context.scene.collection.objects.link(obj)
    return obj


def shoulders():
    """What the walls of the tub leave to be seen of the driver: the shoulders, and the collar that holds the helmet."""
    pieces = []
    for place, size in (((0, 0.05, -0.33), (0.225, 0.13, 0.13)), ((0, 0.035, -0.18), (0.115, 0.1, 0.09))):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=28, ring_count=14, location=place, scale=size)
        bpy.ops.object.transform_apply()
        pieces.append(bpy.context.object)
    bpy.ops.object.select_all(action='DESELECT')
    for piece in pieces:
        piece.select_set(True)
    bpy.context.view_layer.objects.active = pieces[0]
    bpy.ops.object.join()
    bpy.ops.object.shade_smooth()
    mesh = pieces[0].data.copy()
    bpy.data.objects.remove(pieces[0])
    return mesh


def main():
    source, output = sys.argv[sys.argv.index('--') + 1:]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(Path(source).resolve()))
    meshes, pictures = {}, {}
    for obj in list(bpy.data.objects):
        if obj.type == 'MESH':
            name = obj.data.materials[0].name
            meshes[name] = obj.data.copy()
            meshes[name].transform(obj.matrix_world)
            pictures[name] = base_picture(obj.data.materials[0])
        bpy.data.objects.remove(obj)
    corners = np.array([v.co[:] for v in meshes[SHELL].vertices])
    print('shell', corners.min(0), corners.max(0))
    shell_picture, trim_picture = pixels_of(pictures[SHELL], 1024), pixels_of(pictures[TRIM], 512)
    body = shoulders()
    for driver, look in DRIVERS.items():
        for obj in list(bpy.data.objects):
            bpy.data.objects.remove(obj)
        # Or the next driver's would be numbered to tell them apart.
        for used in list(bpy.data.materials):
            bpy.data.materials.remove(used)
        shell, trim = shell_picture, trim_picture
        if look.get('repaint'):
            shell = repainted(meshes[SHELL], shell_picture)
            trim = trim_picture.copy()
            trim[:, int(BAND[0] * 512):int(BAND[1] * 512), :3] = RED
        suit = np.ones((4, 4, 4), np.float32)
        suit[..., :3] = look['suit']
        made = [add('printed-helmet', meshes[SHELL].copy(), picture('shell', shell)), add('printed-helmet-trim', meshes[TRIM].copy(), picture('trim', trim)),
                add('GLOSS_BLACK', meshes[VISOR].copy())]
        thin = made[2].modifiers.new('fewer', 'DECIMATE')
        thin.ratio = VISOR_TRIANGLES / sum(len(p.vertices) - 2 for p in made[2].data.polygons)
        for obj in made:
            obj.data.transform(TO_METRES)
        add('printed-suit', body.copy(), picture('suit', suit))
        bpy.ops.export_scene.gltf(filepath=str((Path(output) / f'driver-{driver}.glb').resolve()), export_format='GLB', export_animations=False,
                                  export_apply=True, export_image_format='WEBP', export_image_quality=88)


main()
