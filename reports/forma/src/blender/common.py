# Blender のサンプルで共通に使う部品（Blender 5.3、画面なしの Python）。
# 単位はメートル、Z が上、正面は -Y（Forma の台本とそろえる）。
import math
import bmesh
import bpy
from mathutils import Euler, Matrix, Vector


def srgb(c):
    """画面の色（sRGB, 0..1）を Blender の線形の色へ直す。"""
    def f(x):
        return x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4
    return (f(c[0]), f(c[1]), f(c[2]), 1.0)


def clear_scene():
    for ob in list(bpy.data.objects):
        bpy.data.objects.remove(ob, do_unlink=True)
    for coll in (bpy.data.meshes, bpy.data.materials, bpy.data.curves, bpy.data.armatures, bpy.data.cameras, bpy.data.lights, bpy.data.actions):
        for d in list(coll):
            coll.remove(d)


def material(name, color, metallic=0.0, roughness=0.5, **extra):
    """Principled BSDF の材質。extra は入力名（例: Transmission Weight）と値。"""
    m = bpy.data.materials.get(name)
    if m:
        return m
    m = bpy.data.materials.new(name)
    p = m.node_tree.nodes['Principled BSDF']
    p.inputs['Base Color'].default_value = srgb(color)
    p.inputs['Metallic'].default_value = metallic
    p.inputs['Roughness'].default_value = roughness
    for k, v in extra.items():
        p.inputs[k.replace('_', ' ')].default_value = v
    m.diffuse_color = srgb(color)
    return m


def link(ob):
    bpy.context.scene.collection.objects.link(ob)
    return ob


def mesh_object(name, bm, mat=None, smooth=True):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    if smooth:
        for poly in me.polygons:
            poly.use_smooth = True
    ob = link(bpy.data.objects.new(name, me))
    if mat:
        me.materials.append(mat)
    return ob


def assign(ob, *mats):
    for m in mats:
        ob.data.materials.append(m)
    return ob


def prim(kind, name, mat=None, location=(0, 0, 0), rotation=(0, 0, 0), scale=(1, 1, 1), smooth=True, **kw):
    """bpy.ops の基本形を作り、名前・材質・位置をそろえる。kind: cube / uv_sphere / cylinder / cone / torus / ico_sphere"""
    getattr(bpy.ops.mesh, f'primitive_{kind}_add')(location=location, rotation=[math.radians(a) for a in rotation], **kw)
    ob = bpy.context.active_object
    ob.name = name
    ob.data.name = name
    ob.scale = scale
    if mat:
        ob.data.materials.append(mat)
    if smooth and kind != 'cube':
        for poly in ob.data.polygons:
            poly.use_smooth = True
    return ob


def lathe(name, profile, segs=48, mat=None):
    """(r, z) の点の並びを Z 軸のまわりに回した回転体。"""
    bm = bmesh.new()
    verts = [bm.verts.new((r, 0, z)) for r, z in profile]
    edges = [bm.edges.new((verts[i], verts[i + 1])) for i in range(len(verts) - 1)]
    bmesh.ops.spin(bm, geom=verts + edges, cent=(0, 0, 0), axis=(0, 0, 1), angle=math.tau, steps=segs, use_merge=True)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return mesh_object(name, bm, mat)


def plate(name, outline, thickness, mat=None, smooth=False):
    """XY の輪郭を面で埋め、Z の方向へ厚みを付けた板。"""
    bm = bmesh.new()
    vs = [bm.verts.new((x, y, -thickness / 2)) for x, y in outline]
    f = bm.faces.new(vs)
    ext = bmesh.ops.extrude_face_region(bm, geom=[f])
    for v in [e for e in ext['geom'] if isinstance(e, bmesh.types.BMVert)]:
        v.co.z += thickness
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return mesh_object(name, bm, mat, smooth)


def loft_rings(name, rings, mat=None, cap=True):
    """断面の輪（同じ点の数の (x, y, z) の並び）を順につないだ筒。端は面でふさぐ。"""
    bm = bmesh.new()
    rows = [[bm.verts.new(p) for p in ring] for ring in rings]
    n = len(rings[0])
    for a, b in zip(rows, rows[1:]):
        for i in range(n):
            bm.faces.new((a[i], a[(i + 1) % n], b[(i + 1) % n], b[i]))
    if cap:
        bm.faces.new(list(reversed(rows[0])))
        bm.faces.new(rows[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return mesh_object(name, bm, mat)


def ellipse(cx, cy, cz, rx, ry, n=16, axis='x'):
    """軸 axis に垂直な楕円の点（axis='x' なら YZ 面に rx=Y 半径, ry=Z 半径）。"""
    pts = []
    for i in range(n):
        a = math.tau * i / n
        u, v = rx * math.cos(a), ry * math.sin(a)
        if axis == 'x':
            pts.append((cx, cy + u, cz + v))
        elif axis == 'z':
            pts.append((cx + u, cy + v, cz))
        else:
            pts.append((cx + u, cy, cz + v))
    return pts


def modifier(ob, kind, name=None, **props):
    md = ob.modifiers.new(name or kind.lower(), kind)
    for k, v in props.items():
        setattr(md, k, v)
    return md


def apply_all(ob):
    bpy.context.view_layer.objects.active = ob
    for md in list(ob.modifiers):
        if md.type != 'ARMATURE':
            bpy.ops.object.modifier_apply(modifier=md.name)


def empty(name, location=(0, 0, 0), parent=None):
    ob = link(bpy.data.objects.new(name, None))
    ob.location = location
    ob.empty_display_size = 0.05
    if parent:
        ob.parent = parent
    return ob


def parent_keep(child, parent):
    """世界の位置を保ったまま親を付ける。"""
    bpy.context.view_layer.update()
    mw = child.matrix_world.copy()
    child.parent = parent
    child.matrix_parent_inverse = parent.matrix_world.inverted()
    child.matrix_world = mw


def key_rot(ob, frame, euler_deg, interp='BEZIER'):
    ob.rotation_mode = 'XYZ'
    ob.rotation_euler = Euler([math.radians(a) for a in euler_deg], 'XYZ')
    ob.keyframe_insert('rotation_euler', frame=frame)


def set_linear(ob):
    ad = ob.animation_data
    if not ad or not ad.action:
        return
    for fc in iter_fcurves(ad.action):
        for kp in fc.keyframe_points:
            kp.interpolation = 'LINEAR'


def iter_fcurves(action):
    # Blender 5 の階層化された Action（layer → strip → channelbag）と、以前の action.fcurves の両方に対応する
    if hasattr(action, 'layers') and len(action.layers):
        for layer in action.layers:
            for strip in layer.strips:
                for bag in getattr(strip, 'channelbags', []):
                    yield from bag.fcurves
    elif hasattr(action, 'fcurves'):
        yield from action.fcurves


def scene_bounds(objs=None):
    bpy.context.view_layer.update()
    lo = Vector((1e9, 1e9, 1e9))
    hi = Vector((-1e9, -1e9, -1e9))
    deps = bpy.context.evaluated_depsgraph_get()
    for ob in objs or bpy.context.scene.objects:
        if ob.type != 'MESH' or ob.hide_render:
            continue
        ev = ob.evaluated_get(deps)
        for c in ev.bound_box:
            w = ev.matrix_world @ Vector(c)
            lo = Vector(map(min, lo, w))
            hi = Vector(map(max, hi, w))
    return lo, hi


def studio(frame=1, azimuth=-32, elevation=14, lens=55, width=1024, height=768, samples=48, fit=1.4, target_z=None, world=(0.78, 0.80, 0.84), ground=True, ground_offset=0.0, sun_z=-35, sun_energy=3.2):
    """撮影の準備: 見る向き（正面 -Y から azimuth 度）・太陽と面の光・床。外接箱に合わせて距離を決める。"""
    sc = bpy.context.scene
    sc.frame_set(frame)
    lo, hi = scene_bounds()
    center = (lo + hi) / 2
    if target_z is not None:
        center.z = target_z
    size = (hi - lo).length
    cam_data = bpy.data.cameras.new('cam')
    cam_data.lens = lens
    cam = link(bpy.data.objects.new('cam', cam_data))
    az, el = math.radians(azimuth), math.radians(elevation)
    fov = 2 * math.atan(36 / 2 / lens)
    dist = size / 2 / math.tan(fov / 2) * fit * (1.0 if width >= height else height / width)
    d = Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el)))
    cam.location = center + d * dist
    cam.rotation_euler = (center - cam.location).to_track_quat('-Z', 'Y').to_euler()
    cam_data.clip_end = dist * 10
    cam_data.clip_start = max(0.001, dist / 1000)
    sc.camera = cam
    sun = link(bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN')))
    sun.data.energy = sun_energy
    sun.data.angle = math.radians(4)
    sun.rotation_euler = Euler((math.radians(50), 0, math.radians(sun_z)), 'XYZ')  # sun_z: 太陽の向き（Z のまわり）
    fill = link(bpy.data.objects.new('fill', bpy.data.lights.new('fill', 'AREA')))
    fill.data.energy = 40 * size * size
    fill.data.size = size
    fill.location = center + Vector((-size, -size, size * 0.8))
    fill.rotation_euler = (center - fill.location).to_track_quat('-Z', 'Y').to_euler()
    if ground:
        g = prim('plane', 'ground', material('ground', (0.70, 0.71, 0.73), 0, 0.85), location=(center.x, center.y, lo.z - 0.0005 - ground_offset), size=size * 6)
        g.hide_select = True
    w = bpy.data.worlds.new('world') if not sc.world else sc.world
    sc.world = w
    bg = w.node_tree.nodes.get('Background')
    if bg:
        bg.inputs['Color'].default_value = srgb(world)
        bg.inputs['Strength'].default_value = 0.7
    r = sc.render
    r.engine = 'BLENDER_EEVEE'
    r.resolution_x, r.resolution_y = width, height
    r.resolution_percentage = 100
    r.image_settings.file_format = 'PNG'
    try:
        sc.eevee.taa_render_samples = samples
        sc.eevee.use_shadows = True
    except AttributeError:
        pass
    try:
        sc.view_settings.view_transform = 'AgX'
        sc.view_settings.look = 'AgX - Base Contrast'
    except TypeError:
        pass
    return cam


def gltf_kwargs(**want):
    props = {p.identifier for p in bpy.ops.export_scene.gltf.get_rna_type().properties}
    return {k: v for k, v in want.items() if k in props}


def select_only(*obs):
    bpy.ops.object.select_all(action='DESELECT')
    for ob in obs:
        ob.select_set(True)
    bpy.context.view_layer.objects.active = obs[0]


def smooth_by_angle(ob, deg=35):
    """面の角度が deg より大きい所だけ角を立て、ほかはなめらかに見せる（修飾子を残さない）。"""
    select_only(ob)
    bpy.ops.object.shade_smooth_by_angle(angle=math.radians(deg))


def join(name, obs):
    """いくつかのメッシュを 1 つにまとめる（重なっていてよい。ブール演算はしない）。"""
    select_only(*obs)
    bpy.context.view_layer.objects.active = obs[0]
    bpy.ops.object.join()
    ob = bpy.context.active_object
    ob.name = name
    ob.data.name = name
    return ob


def curve_tube(name, points, radius, mat=None, segs=8):
    """点の並びを通る細い管（曲線に太さを付けて、メッシュへ直す）。"""
    cu = bpy.data.curves.new(name, 'CURVE')
    cu.dimensions = '3D'
    cu.bevel_depth = radius
    cu.bevel_resolution = max(1, segs // 4 - 1)
    cu.use_fill_caps = True
    sp = cu.splines.new('POLY')
    sp.points.add(len(points) - 1)
    for p, co in zip(sp.points, points):
        p.co = (co[0], co[1], co[2], 1)
    ob = link(bpy.data.objects.new(name, cu))
    select_only(ob)
    bpy.ops.object.convert(target='MESH')
    ob = bpy.context.active_object
    if mat:
        ob.data.materials.append(mat)
    return ob


def apply_transform(ob):
    select_only(ob)
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
