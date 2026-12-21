"""Build an original, photo-referenced 720S body for Golden Hour."""
import bpy
import math
from pathlib import Path
from mathutils import Vector

bpy.ops.wm.read_factory_settings(use_empty=True)
parts = {name:bpy.data.materials.new(name) for name in
         ('paint','accent','glass','trim','tail','drl','exhaust','alloy')}

def mesh(name, verts, faces, material):
    geo = bpy.data.meshes.new(name)
    # Work in game-space coordinates. glTF export converts Blender's Z-up to Y-up.
    geo.from_pydata([(x,-z,y) for x,y,z in verts], [], faces)
    geo.update()
    ob = bpy.data.objects.new(name, geo)
    bpy.context.collection.objects.link(ob)
    geo.materials.append(parts[material])
    for face in geo.polygons:
        face.use_smooth = True
    return ob

def sample(keys, steps):
    out = []
    for i,(a,b) in enumerate(zip(keys,keys[1:])):
        prior=keys[max(0,i-1)]
        after=keys[min(len(keys)-1,i+2)]
        for j in range(steps):
            t=j/steps
            out.append([a[0]+(b[0]-a[0])*t, *[
                .5*((2*p)+(q-u)*t+(2*u-5*p+4*q-v)*t*t+(-u+3*p-3*q+v)*t*t*t)
                for u,p,q,v in zip(prior[1:],a[1:],b[1:],after[1:])]])
    return out+[keys[-1]]

def loft(name, rings, material):
    verts=[p for section in rings for p in section]
    n=len(rings[0])
    faces=[]
    for j in range(len(rings)-1):
        for i in range(n):
            a=j*n+i
            b=j*n+(i+1)%n
            faces.append((a,a+n,b+n,b))
    faces.extend([tuple(reversed(range(n))),tuple(range(len(verts)-n,len(verts)))])
    return mesh(name,verts,faces,material)

def pair(half,z):
    return [(x,y,z) for x,y in half]+[(-x,y,z) for x,y in reversed(half)]

def rounded(name,loc,size,material,r=.03):
    x,y,z=loc
    bpy.ops.mesh.primitive_cube_add(size=1,location=(x,-z,y))
    ob=bpy.context.object
    ob.name=name
    ob.dimensions=(size[0],size[2],size[1])
    bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
    ob.data.materials.append(parts[material])
    bevel=ob.modifiers.new('Rounded panel edges','BEVEL')
    bevel.width=r
    bevel.segments=3
    return ob

def line(name,points,r,material):
    curve=bpy.data.curves.new(name,'CURVE')
    curve.dimensions='3D'
    curve.resolution_u=12
    curve.bevel_depth=r
    curve.bevel_resolution=3
    bez=curve.splines.new('BEZIER')
    bez.bezier_points.add(len(points)-1)
    for node,(x,y,z) in zip(bez.bezier_points,points):
        node.co=(x,-z,y)
        node.handle_left_type=node.handle_right_type='AUTO'
    obj=bpy.data.objects.new(name,curve)
    bpy.context.collection.objects.link(obj)
    curve.materials.append(parts[material])

body=[]
for z,w,top,scoop in sample([
    (-2.31,.76,.63,0),(-2.22,.90,.74,0),(-1.88,.992,.86,0),
    (-1.32,1.011,.871,.02),(-.80,.969,.763,.13),(-.30,.921,.674,.15),
    (.24,.949,.674,.10),(.80,.992,.756,.015),(1.25,1.005,.743,0),
    (1.75,.982,.651,0),(2.16,.908,.493,0),(2.30,.78,.411,0)],12):
    d=abs(abs(z)-1.228)
    arch=.34+math.sqrt(max(0,.402**2-d**2)) if d<.402 else .14
    lower=min(arch,top-.025)
    body.append(pair([(0,.12),(.58,.137),(w-.08-scoop*.55,.154),(w-.02-scoop,lower),
                      (w-scoop*.72,(lower+top)*.50),(w-.012,top-.031),
                      (w-.084,top+.013),(w*.73,top-.022),(.42,top-.052),(0,top-.063)],z))
loft('Sculpted aluminium body',body,'paint')

cabin=[]
for z,w,roof,belt in sample([
    (-1.77,.67,.77,.72),(-1.48,.65,.90,.75),(-.92,.61,1.057,.74),
    (-.58,.56,1.192,.72),(-.05,.56,1.197,.67),(.26,.57,1.154,.66),
    (.58,.65,1.012,.656),(.93,.729,.77,.651),(1.15,.740,.717,.657)],8):
    cabin.append(pair([(0,belt),(.74,belt),(w+.08,belt+.05),(w,roof-.047),
                       (w*.83,roof-.014),(.34,roof+.013),(0,roof+.022)],z))
loft('Panoramic canopy',cabin,'glass')
rounded('Carbon roof', (0,1.194,-.3),(1.04,.055,.72),'accent',.027)
rounded('Rear radiator opening',(0,.59,-2.287),(1.54,.22,.07),'trim')
rounded('Rear diffuser',(0,.19,-2.25),(1.54,.14,.21),'trim')
rounded('Front splitter',(0,.159,2.231),(1.68,.06,.265),'trim')
rounded('Front center intake',(0,.32,2.282),(.56,.135,.081),'trim')
for sign in (-1,1):
    def side_line(name,points,r,mat):
        line(name,[(sign*x,y,z) for x,y,z in points],r,mat)
    side_line('Daytime running light',[(.36,.485,2.254),(.57,.551,2.17),(.775,.652,1.94),(.87,.693,1.72)],.011,'drl')
    side_line('Headlight socket',[(.41,.472,2.21),(.64,.54,2.15),(.793,.613,1.96),(.887,.668,1.69)],.043,'trim')
    side_line('Red tail lamp',[(.34,.642,-2.333),(.61,.650,-2.33),(.803,.681,-2.282),(.894,.704,-2.203)],.013,'tail')
    side_line('Side intake',[(.802,.381,.45),(.817,.434,-.04),(.831,.512,-.53),(.904,.622,-.90)],.052,'trim')
    side_line('Door shutline',[(.852,.702,.71),(.91,.48,.56),(.879,.23,.35),
                              (.861,.242,-.52),(.922,.49,-.82),(.937,.723,-.79)],.0037,'trim')
    side_line('Sail panel',[(.71,1.013,-.588),(.795,.876,-.89),(.902,.786,-1.24),(.922,.744,-1.59)],.032,'paint')
    side_line('Mirror arm',[(.72,.819,.59),(.946,.865,.55)],.018,'trim')
    rounded('Mirror housing',(sign*1.015,.872,.547),(.2,.075,.139),'paint',.036)
    rounded('Side skirt',(sign*.863,.158,-.04),(.11,.06,1.61),'trim')
    rounded('High-mounted exhaust',(sign*.29,.644,-2.303),(.172,.103,.091),'alloy')
    rounded('Exhaust bore',(sign*.29,.644,-2.353),(.134,.067,.03),'exhaust',.012)
for x in (-.51,-.3,-.10,.10,.3,.51):
    rounded('Diffuser strake',(x,.181,-2.202),(.016,.145,.28),'trim',.006)
rounded('Airbrake',(0,.770,-2.04),(1.65,.043,.26),'paint',.021)
out=Path(__file__).resolve().parents[1]/'assets/car/road-720s.glb'
bpy.ops.export_scene.gltf(filepath=str(out),export_format='GLB')
