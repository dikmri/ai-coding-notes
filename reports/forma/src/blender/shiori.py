# アニメ風の萌えキャラ: このサイトのオリジナルキャラ「シオリ」（Forma の shiori.forma と同じ設定・寸法。身長 1.55 m、6.2 頭身。Z が上、正面は -Y、本人の左は +X）
# 体はスキン修飾子で作り、スカートはひだの断面をつなぎ、目は Python で描いた画像を顔の面に貼る。
# 骨で、手を振る・まばたき（目の骨を縦に縮める）・首をかしげる・リボンが揺れる動きを付ける。
# 撮る絵だけ、2 段の陰影のアニメ調の材質と、裏返した殻の輪郭線に替える（glb は普通の材質のまま書き出す）。
import math

import bmesh
import bpy
import numpy as np
from mathutils import Vector

from common import curve_tube, join, link, loft_rings, material, mesh_object, plate, prim, select_only, srgb

NAVY, WHITE, SKIN = (0.12, 0.15, 0.25), (0.96, 0.96, 0.97), (0.99, 0.89, 0.82)
AMBER, SKY, GRAY = (0.95, 0.66, 0.23), (0.55, 0.78, 0.95), (0.29, 0.32, 0.41)
CORE = {'pelvis': ((0, 0.004, 0.80), (0.105, 0.072)), 'waist': ((0, 0.0, 0.92), (0.08, 0.056)), 'chest': ((0, -0.004, 1.06), (0.096, 0.066)),
        'upper': ((0, 0.004, 1.18), (0.098, 0.06)), 'neck0': ((0, 0.006, 1.235), (0.033, 0.033)), 'neck1': ((0, 0.01, 1.33), (0.03, 0.03))}
SIDE = {'shoulder': ((0.128, 0.006, 1.20), 0.04), 'elbow': ((0.168, 0.012, 0.98), 0.03), 'wrist': ((0.18, 0.0, 0.775), 0.022),
        'hand': ((0.184, -0.004, 0.715), 0.022), 'tip': ((0.185, -0.006, 0.678), 0.014), 'thumb': ((0.176, -0.02, 0.735), 0.008),
        'hip': ((0.066, 0.002, 0.76), 0.068), 'thigh': ((0.068, -0.002, 0.60), 0.056), 'knee': ((0.068, 0.0, 0.42), 0.04),
        'calf': ((0.068, 0.012, 0.29), 0.041), 'ankle': ((0.068, 0.004, 0.08), 0.026)}
LINKS = [('pelvis', 'waist'), ('waist', 'chest'), ('chest', 'upper'), ('upper', 'neck0'), ('neck0', 'neck1')]
SIDE_LINKS = [('upper', 'shoulder'), ('shoulder', 'elbow'), ('elbow', 'wrist'), ('wrist', 'hand'), ('hand', 'tip'), ('wrist', 'thumb'),
              ('pelvis', 'hip'), ('hip', 'thigh'), ('thigh', 'knee'), ('knee', 'calf'), ('calf', 'ankle')]
BONES = [('hips', (0, 0.004, 0.76), (0, 0.004, 0.92), None), ('spine', (0, 0.004, 0.92), (0, 0.004, 1.21), 'hips'),
         ('neck', (0, 0.008, 1.21), (0, 0.01, 1.30), 'spine'), ('head', (0, 0.01, 1.30), (0, 0.01, 1.55), 'neck'),
         ('eye.L', (0.042, -0.08, 1.405), (0.042, -0.08, 1.44), 'head'), ('eye.R', (-0.042, -0.08, 1.405), (-0.042, -0.08, 1.44), 'head'),
         ('ribbon1', (0, 0.19, 1.09), (0, 0.19, 0.92), 'spine'), ('ribbon2', (0, 0.19, 0.92), (0, 0.19, 0.74), 'ribbon1')]
SIDE_BONES = [('upper_arm', 'shoulder', 'elbow', 'spine'), ('forearm', 'elbow', 'wrist', 'upper_arm'), ('hand', 'wrist', 'tip', 'forearm'),
              ('thigh', 'hip', 'knee', 'hips'), ('shin', 'knee', 'ankle', 'thigh')]
HEAD_C, HEAD_R = Vector((0, 0.005, 1.43)), (0.088, 0.093, 0.104)
TOON = []  # 撮る前にアニメ調へ替える材質: (材質, 陰の色, 平らに塗るか)
LINES = []  # 輪郭線を付ける部品: (物, 太さ)


def mirror(p):
    return (-p[0], p[1], p[2])


def mat(name, color, metallic=0.0, roughness=0.5, shade=(0.72, 0.70, 0.86), flat=False, **extra):
    m = material(name, color, metallic, roughness, **extra)
    TOON.append((m, shade, flat))
    return m


# ---- 形 ----

def skin_body():
    pts, rad = {}, {}
    for n, (p, r) in CORE.items():
        pts[n], rad[n] = p, r
    for n, (p, r) in SIDE.items():
        pts[n + '.L'], rad[n + '.L'] = p, (r, r)
        pts[n + '.R'], rad[n + '.R'] = mirror(p), (r, r)
    names = list(pts)
    idx = {n: i for i, n in enumerate(names)}
    edges = [(idx[a], idx[b]) for a, b in LINKS]
    for s in ('.L', '.R'):
        edges += [(idx[a if a in CORE else a + s], idx[b + s]) for a, b in SIDE_LINKS]
    me = bpy.data.meshes.new('body')
    me.from_pydata([pts[n] for n in names], edges, [])
    ob = link(bpy.data.objects.new('body', me))
    sk = ob.modifiers.new('skin', 'SKIN')
    sk.branch_smoothing = 0.6
    for n, i in idx.items():
        sv = me.skin_vertices[0].data[i]
        sv.radius, sv.use_root = rad[n], n == 'pelvis'
    ob.modifiers.new('sub', 'SUBSURF').levels = 2
    select_only(ob)
    bpy.ops.object.modifier_apply(modifier='skin')
    bpy.ops.object.modifier_apply(modifier='sub')
    for poly in ob.data.polygons:
        poly.use_smooth = True
    return ob


def head_point(u):
    """単位球の点を、丸い頭と細いあごの形へ動かす。"""
    x, y, z = u
    X, Y, Z = x * HEAD_R[0], y * HEAD_R[1], z * HEAD_R[2]
    if z < 0:
        t = -z
        X *= 1 - 0.42 * t ** 1.5
        Z *= 1 + 0.16 * t  # あご先を少し下げる
        if y < 0:
            Y *= 1 - 0.16 * t ** 2
    if y > 0:
        Y *= 1 + 0.06 * y
    if y < 0:
        Y -= 0.003 * math.exp(-(x / 0.07) ** 2 - ((z + 0.22) / 0.08) ** 2) * (-y) ** 3  # 小さな鼻
    return Vector((X, Y, Z)) + HEAD_C


def sphere_bm(u=56, v=36):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=u, v_segments=v, radius=1.0)
    return bm


def head_mesh(skin):
    bm = sphere_bm()
    for vt in bm.verts:
        vt.co = head_point(vt.co.copy())
    head = mesh_object('head', bm, skin)
    head.modifiers.new('sub', 'SUBSURF').levels = 1
    select_only(head)
    bpy.ops.object.modifier_apply(modifier='sub')
    return head


def hair_point(u):
    """髪の殻: 上は頭より少し大きく、耳から下はまっすぐ下ろしてあご下で切りそろえる（ボブ）。"""
    x, y, z = u
    zc = max(z, 0.12)
    p = head_point(Vector((x, y, zc)).normalized() if z < 0.12 else u)
    out = Vector((p.x - HEAD_C.x, p.y - HEAD_C.y, 0)).normalized() if z < 0.12 else (p - HEAD_C).normalized()
    p = p + (p - HEAD_C).normalized() * (0.013 + 0.012 * max(0.0, z))
    if z < 0.12:  # まっすぐ下へ。毛先は少し内へ入れる
        s = (0.12 - z) / 1.12
        p.z = p.z + (1.30 - p.z) * s
        p += out * (0.006 * math.sin(s * math.pi) - 0.012 * max(0.0, s - 0.85) / 0.15)
    return p


def hair_mesh(hair_m, tip_m):
    bm = sphere_bm(64, 40)
    units = {vt: vt.co.copy() for vt in bm.verts}

    def drop(c):
        a = math.atan2(c.x, -c.y)
        fringe = 0.3 + 0.07 * abs(math.sin(9 * a))  # 前髪の毛先のぎざぎざ
        return c.y < -0.42 and c.z < fringe and abs(c.x) < 0.84

    bmesh.ops.delete(bm, geom=[f for f in bm.faces if drop(sum((units[vt] for vt in f.verts), Vector()) / len(f.verts))], context='FACES')
    for vt in bm.verts:
        vt.co = hair_point(units[vt])
    hair = mesh_object('hair', bm, hair_m)
    hair.data.materials.append(tip_m)
    sol = hair.modifiers.new('sol', 'SOLIDIFY')
    sol.thickness, sol.offset = 0.007, -1
    hair.modifiers.new('sub', 'SUBSURF').levels = 1
    select_only(hair)
    bpy.ops.object.modifier_apply(modifier='sol')
    bpy.ops.object.modifier_apply(modifier='sub')
    # 毛先の内側だけ空色
    for poly in hair.data.polygons:
        c = poly.center
        radial = Vector((c.x, c.y - HEAD_C.y, 0)).normalized()
        if c.z < 1.318 and poly.normal.dot(radial) < 0.2:
            poly.material_index = 1
    return hair


def skirt_mesh(m):
    rings = []
    for k in range(8):
        s = k / 7
        z = 0.87 - 0.29 * s
        r0 = 0.098 + 0.122 * s ** 0.8
        depth = 0.006 + 0.05 * s
        ring = []
        for i in range(96):
            a = math.tau * i / 96
            f = (16 * a / math.tau) % 1.0
            tri = 1 - 4 * abs(f - 0.5)  # -1..1 の三角の波 = ひだ 16 本
            r = r0 * (1 + depth * tri)
            ring.append((r * math.sin(a), -r * math.cos(a) + 0.004, z))
        rings.append(ring)
    sk = loft_rings('skirt', rings, m, cap=False)
    sol = sk.modifiers.new('sol', 'SOLIDIFY')
    sol.thickness = 0.004
    select_only(sk)
    bpy.ops.object.modifier_apply(modifier='sol')
    for poly in sk.data.polygons:
        poly.use_smooth = False
    return sk


def cape_mesh(m):
    rings = []
    for k in range(10):
        t = k / 9
        r = 0.062 + 0.123 * min(1.0, t * 3.2) ** 0.5
        ring = []
        for i in range(64):
            a = math.tau * i / 64
            front = abs(math.atan2(math.sin(a), math.cos(a)))  # 正面 (-Y) からの角
            zhem = 1.07 + 0.10 * max(0.0, 1 - front / 0.88)  # 前で V 字に切り上げる（栞の形）
            z = 1.25 + (zhem - 1.25) * t
            ring.append((r * math.sin(a), -r * math.cos(a) + 0.004, z))
        rings.append(ring)
    cape = loft_rings('cape', rings, m, cap=False)
    sol = cape.modifiers.new('sol', 'SOLIDIFY')
    sol.thickness = 0.006
    cape.modifiers.new('sub', 'SUBSURF').levels = 1
    select_only(cape)
    bpy.ops.object.modifier_apply(modifier='sol')
    bpy.ops.object.modifier_apply(modifier='sub')
    return cape


BOOT = [(0.07, 0.024, 0.05), (0.06, 0.03, 0.07), (0.03, 0.035, 0.075), (0.0, 0.037, 0.07), (-0.04, 0.039, 0.055),
        (-0.08, 0.038, 0.045), (-0.11, 0.032, 0.038), (-0.13, 0.016, 0.028)]


def boot_mesh(name, x, m):
    rings = []
    for y, w, h in BOOT:
        ring = []
        for i in range(24):
            a = math.tau * i / 24
            c, s = math.cos(a), math.sin(a)
            ring.append((x + w * math.copysign(abs(c) ** 0.5, c), y + 0.004, h / 2 + h / 2 * math.copysign(abs(s) ** 0.5, s)))
        rings.append(ring)
    foot = loft_rings(name, rings, m)
    shaft = prim('cylinder', name + '_shaft', m, location=(x, 0.01, 0.085), radius=0.04, depth=0.15, vertices=24)
    cuff = prim('torus', name + '_cuff', m, location=(x, 0.01, 0.158), major_radius=0.04, minor_radius=0.006, major_segments=24, minor_segments=8)
    b = join(name, [foot, shaft, cuff])
    b.modifiers.new('sub', 'SUBSURF').levels = 1
    select_only(b)
    bpy.ops.object.modifier_apply(modifier='sub')
    return b


def on_surface(ob, x, z, lift=0.0015, y0=-0.5):
    ok, loc, nor, _ = ob.ray_cast(Vector((x, y0, z)), Vector((0, 1 if y0 < 0 else -1, 0)))
    if not ok:  # 輪郭の外へはみ出す点は、面のいちばん近い点へ置く（仮の位置に置くと顔の前に浮く）
        ok, loc, nor, _ = ob.closest_point_on_mesh(Vector((x, -0.09, z)))
    return loc + nor * lift


def decal(name, cx, cz, w, h, target, m, flip=False, n=10, lift=0.0012):
    """顔の面に沿わせた小さな格子（UV 付き）。画像を貼る目と頬の赤み。"""
    bm = bmesh.new()
    uvl = bm.loops.layers.uv.new('UVMap')
    grid = []
    for j in range(n + 1):
        row = []
        for i in range(n + 1):
            u, v = i / n, j / n
            row.append((bm.verts.new(on_surface(target, cx + (u - 0.5) * w, cz + (v - 0.5) * h, lift)), (1 - u if flip else u, v)))
        grid.append(row)
    for j in range(n):
        for i in range(n):
            q = [grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]]
            f = bm.faces.new([p[0] for p in q])
            for loop, p in zip(f.loops, q):
                loop[uvl].uv = p[1]
    return mesh_object(name, bm, m)


def eye_image():
    """アニメ風の目を 1 枚の画像に描く（白目・琥珀色の瞳・瞳孔・光・まつげ）。"""
    W, H = 128, 144
    v, u = np.mgrid[0:H, 0:W].astype(np.float32)
    u, v = (u + 0.5) / W, (v + 0.5) / H  # v は下から上
    lid = 0.86 - 0.55 * (u - 0.56) ** 2
    ell = lambda cu, cv, ru, rv: ((u - cu) / ru) ** 2 + ((v - cv) / rv) ** 2
    white = (ell(0.5, 0.47, 0.46, 0.42) < 1) & (v < lid)
    iris_d = ell(0.5, 0.45, 0.30, 0.37)
    iris = (iris_d < 1) & (v < lid)
    pupil = (ell(0.5, 0.48, 0.12, 0.18) < 1) & (v < lid)
    shine = (ell(0.62, 0.66, 0.075, 0.075) < 1) | (ell(0.39, 0.30, 0.035, 0.035) < 1)
    lash = ((v >= lid - 0.075) & (v <= lid + 0.035) & (u > 0.03) & (u < 0.99)) | ((u > 0.86) & (u < 0.99) & (v > lid - 0.17) & (v < lid))
    img = np.zeros((H, W, 4), np.float32)
    img[white] = (1.0, 1.0, 1.0, 1.0)
    t = np.clip((v - 0.12) / 0.72, 0, 1)[..., None]
    grad = np.array((1.0, 0.80, 0.36)) * (1 - t) + np.array((0.58, 0.32, 0.08)) * t
    rim = (iris_d > 0.72)[..., None]
    grad = np.where(rim, grad * 0.62, grad)
    img[iris, :3] = grad[iris]
    img[pupil, :3] = (0.24, 0.12, 0.05)
    img[shine & iris] = (1.0, 1.0, 1.0, 1.0)
    img[lash] = (0.10, 0.11, 0.18, 1.0)
    im = bpy.data.images.new('shiori_eye', W, H, alpha=True)
    im.pixels.foreach_set(img.ravel())
    im.pack()
    return im


def blush_image():
    W, H = 64, 40
    v, u = np.mgrid[0:H, 0:W].astype(np.float32)
    d = ((u + 0.5) / W - 0.5) ** 2 / 0.25 + ((v + 0.5) / H - 0.5) ** 2 / 0.25
    img = np.zeros((H, W, 4), np.float32)
    img[..., :3] = (0.98, 0.62, 0.62)
    img[..., 3] = np.clip(1 - d, 0, 1) * 0.55
    im = bpy.data.images.new('shiori_blush', W, H, alpha=True)
    im.pixels.foreach_set(img.ravel())
    im.pack()
    return im


def image_mat(name, image):
    m = mat(name, (1, 1, 1), 0.0, 0.4, flat=True)
    nt = m.node_tree
    tex = nt.nodes.new('ShaderNodeTexImage')
    tex.image = image
    bsdf = nt.nodes['Principled BSDF']
    nt.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
    nt.links.new(tex.outputs['Alpha'], bsdf.inputs['Alpha'])
    m.surface_render_method = 'BLENDED'
    return m


def tapered_curve(name, points, radius, m, radii):
    cu = bpy.data.curves.new(name, 'CURVE')
    cu.dimensions, cu.bevel_depth, cu.bevel_resolution, cu.use_fill_caps = '3D', radius, 2, True
    sp = cu.splines.new('BEZIER')
    sp.bezier_points.add(len(points) - 1)
    for bp, co, r in zip(sp.bezier_points, points, radii):
        bp.co, bp.radius = co, r
        bp.handle_left_type = bp.handle_right_type = 'AUTO'
    ob = link(bpy.data.objects.new(name, cu))
    select_only(ob)
    bpy.ops.object.convert(target='MESH')
    ob = bpy.context.active_object
    ob.data.materials.append(m)
    return ob


# ---- 撮る絵だけの設定 ----

def toonify(m, shade, flat):
    nt = m.node_tree
    bsdf = nt.nodes['Principled BSDF']
    out = nt.nodes['Material Output']
    base_src = bsdf.inputs['Base Color'].links[0].from_socket if bsdf.inputs['Base Color'].is_linked else None
    alpha_src = bsdf.inputs['Alpha'].links[0].from_socket if bsdf.inputs['Alpha'].is_linked else None
    emit = nt.nodes.new('ShaderNodeEmission')
    if flat:
        color_out = base_src
        if color_out is None:
            emit.inputs['Color'].default_value = bsdf.inputs['Base Color'].default_value[:]
    else:
        diff = nt.nodes.new('ShaderNodeBsdfDiffuse')
        s2r = nt.nodes.new('ShaderNodeShaderToRGB')
        ramp = nt.nodes.new('ShaderNodeValToRGB')
        cr = ramp.color_ramp
        cr.interpolation = 'CONSTANT'
        cr.elements[0].color = srgb(shade)
        cr.elements[1].position, cr.elements[1].color = 0.42, (1, 1, 1, 1)
        nt.links.new(diff.outputs['BSDF'], s2r.inputs['Shader'])
        nt.links.new(s2r.outputs['Color'], ramp.inputs['Fac'])
        mix = nt.nodes.new('ShaderNodeMix')
        mix.data_type, mix.blend_type = 'RGBA', 'MULTIPLY'
        mix.inputs['Factor'].default_value = 1.0
        a = next(i for i in mix.inputs if i.name == 'A' and i.type == 'RGBA')
        b = next(i for i in mix.inputs if i.name == 'B' and i.type == 'RGBA')
        if base_src:
            nt.links.new(base_src, a)
        else:
            a.default_value = bsdf.inputs['Base Color'].default_value[:]
        nt.links.new(ramp.outputs['Color'], b)
        color_out = next(o for o in mix.outputs if o.type == 'RGBA')
    if color_out is not None:
        nt.links.new(color_out, emit.inputs['Color'])
    shader = emit.outputs['Emission']
    if alpha_src is not None:
        tr = nt.nodes.new('ShaderNodeBsdfTransparent')
        mx = nt.nodes.new('ShaderNodeMixShader')
        nt.links.new(alpha_src, mx.inputs['Fac'])
        nt.links.new(tr.outputs['BSDF'], mx.inputs[1])
        nt.links.new(shader, mx.inputs[2])
        shader = mx.outputs['Shader']
    nt.links.new(shader, out.inputs['Surface'])


def before_render():
    sc = bpy.context.scene
    for m, shade, flat in TOON:
        toonify(m, shade, flat)
    line = bpy.data.materials.new('outline')
    nt = line.node_tree
    em = nt.nodes.new('ShaderNodeEmission')
    em.inputs['Color'].default_value = srgb((0.10, 0.10, 0.17))
    nt.links.new(em.outputs['Emission'], nt.nodes['Material Output'].inputs['Surface'])
    line.use_backface_culling = True
    line.use_backface_culling_shadow = True  # 殻が中の物に影を落とさないように、影を作るときも裏を消す
    for ob, th in LINES:  # 裏返した殻: 少し外へ膨らませ、表を消して裏だけを見せる
        ob.data.materials.append(line)
        md = ob.modifiers.new('outline', 'SOLIDIFY')
        md.thickness, md.offset, md.use_flip_normals, md.use_rim = th, 1.0, True, False
        md.material_offset = len(ob.data.materials)
    sc.view_settings.view_transform = 'Standard'
    sc.view_settings.look = 'None'
    sc.world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.45
    for ob in sc.objects:
        if ob.type == 'LIGHT':  # 影の縁をくっきりさせる（光源の広がり 0）
            ob.data.energy = 4.0 if ob.data.type == 'SUN' else 0.0
            if ob.data.type == 'SUN':
                ob.data.angle = 0.0
                ob.rotation_euler = (math.radians(52), 0, math.radians(-30))


# ---- 組み立て ----

def build():
    skin = mat('skin', SKIN, 0.0, 0.5, shade=(0.93, 0.74, 0.74))
    shirt = mat('shirt', WHITE, 0.0, 0.6, shade=(0.74, 0.76, 0.90))
    tights = mat('tights', (0.16, 0.17, 0.24), 0.0, 0.6)
    vest = mat('vest', NAVY, 0.0, 0.6)
    skirt_m = mat('skirt', GRAY, 0.0, 0.7)
    boots_m = mat('boots', GRAY, 0.1, 0.45)
    hair_m = mat('hair', NAVY, 0.0, 0.45, shade=(0.62, 0.66, 0.85))
    tip_m = mat('hair_tip', SKY, 0.0, 0.45)
    pin_m = mat('pin', AMBER, 0.4, 0.3)
    ribbon_m = mat('ribbon', AMBER, 0.0, 0.5)

    body = skin_body()
    me = body.data
    for m in (shirt, tights, skin):
        me.materials.append(m)
    for poly in me.polygons:
        c = poly.center
        if c.z > 1.232 or (c.z < 0.765 and abs(c.x) > 0.15):
            poly.material_index = 2  # 首と手
        elif abs(c.x) > 0.13:
            poly.material_index = 0  # 袖（腕は脚より先に見分ける）
        elif c.z < 0.86:
            poly.material_index = 1  # 脚（タイツ）
        else:
            poly.material_index = 0  # シャツ（袖まで）
    bpy.context.view_layer.update()

    skirt = skirt_mesh(skirt_m)
    cape = cape_mesh(vest)
    collar = prim('torus', 'collar', shirt, location=(0, 0.006, 1.245), major_radius=0.039, minor_radius=0.011, major_segments=32, minor_segments=10)
    ties = []
    for x, col in ((-0.016, (0.95, 0.55, 0.20)), (0.0, (0.25, 0.50, 0.90)), (0.016, (0.98, 0.82, 0.25))):
        p = on_surface(body, x, 1.20, 0.004)
        ties.append(prim('cube', f'tie{x}', mat(f'tie{x}', col, 0.0, 0.5), location=p, scale=(0.012, 0.006, 0.07), size=1))
    boots = {side: boot_mesh(f'boot.{side}', 0.068 * s, boots_m) for side, s in (('L', 1), ('R', -1))}

    # 頭・顔・髪
    head = head_mesh(skin)
    bpy.context.view_layer.update()
    eye_m = image_mat('eye', eye_image())
    blush_m = image_mat('blush', blush_image())
    eyes = {side: decal(f'eye.{side}', 0.042 * s, 1.405, 0.05, 0.058, head, eye_m, flip=s < 0) for side, s in (('L', 1), ('R', -1))}
    blush = [decal(f'blush{s}', 0.05 * s, 1.372, 0.026, 0.015, head, blush_m, lift=0.0008, n=6) for s in (1, -1)]
    brow_m = mat('brow', NAVY, 0.0, 0.6, flat=True)
    mouth_m = mat('mouth', (0.70, 0.30, 0.30), 0.0, 0.5, flat=True)
    brows = [curve_tube(f'brow{s}', [on_surface(head, x * s, z, 0.002) for x, z in ((0.022, 1.449), (0.042, 1.455), (0.062, 1.45))], 0.0018, brow_m) for s in (1, -1)]
    mouth = curve_tube('mouth', [on_surface(head, x, z, 0.0012) for x, z in ((-0.011, 1.352), (0.0, 1.347), (0.011, 1.352))], 0.0015, mouth_m)
    face = join('face', blush + brows + [mouth])
    hair = hair_mesh(hair_m, tip_m)
    bpy.context.view_layer.update()
    ahoge = tapered_curve('ahoge', [(0.0, 0.01, 1.54), (0.012, -0.004, 1.585), (0.034, -0.016, 1.592), (0.046, -0.024, 1.572)], 0.007, hair_m, (1.0, 0.8, 0.45, 0.1))
    pins = []
    for k, (y, outline) in enumerate(((-0.06, [(0, 0), (0.03, 0.018), (0.03, 0.008), (0.012, 0), (0.03, -0.008), (0.03, -0.018)]),
                                      (0.02, [(0, 0), (-0.03, -0.018), (-0.03, -0.008), (-0.012, 0), (-0.03, 0.008), (-0.03, 0.018)]))):
        ok, loc, _, _ = hair.ray_cast(Vector((0.4, y + (0.015 if k == 0 else -0.015), 1.43)), Vector((-1, 0, 0)))
        pin = plate(f'pin{k}', outline, 0.004, pin_m)
        pin.rotation_euler = (math.radians(90), 0, math.radians(90))
        pin.location = (loc.x + 0.002 if ok else 0.108, y, 1.43)
        select_only(pin)
        bpy.ops.object.transform_apply(location=True, rotation=True)
        pins.append(pin)
    hair = join('hair', [hair, ahoge] + pins)

    # 背中の栞のリボン（先が二股）。曲げられるよう細かく割る
    ribbon = plate('ribbon', [(-0.022, 1.09), (0.022, 1.09), (0.026, 0.74), (0.0, 0.775), (-0.026, 0.74)], 0.004, ribbon_m)
    ribbon.rotation_euler = (math.radians(90), 0, 0)
    ribbon.location = (0, 0.19, 0)
    select_only(ribbon)
    bpy.ops.object.transform_apply(location=True, rotation=True)
    md = ribbon.modifiers.new('sub', 'SUBSURF')
    md.subdivision_type, md.levels = 'SIMPLE', 4
    bpy.ops.object.modifier_apply(modifier='sub')

    # 骨組み
    arm = bpy.data.armatures.new('shiori_rig')
    rig = link(bpy.data.objects.new('shiori_rig', arm))
    select_only(rig)
    bpy.ops.object.mode_set(mode='EDIT')
    for name, h, t, parent in BONES:
        b = arm.edit_bones.new(name)
        b.head, b.tail = h, t
        if parent:
            b.parent = arm.edit_bones[parent]
    for side, s in (('L', 1), ('R', -1)):
        def at(n):
            p = SIDE[n][0]
            return p if s > 0 else mirror(p)
        for name, a, b_, parent in SIDE_BONES:
            b = arm.edit_bones.new(f'{name}.{side}')
            b.head, b.tail = at(a), at(b_)
            b.parent = arm.edit_bones[parent if parent in ('spine', 'hips') else f'{parent}.{side}']
            b.use_connect = parent not in ('spine', 'hips')
    bpy.ops.object.mode_set(mode='OBJECT')

    # 体は自動の重み（目とリボンの骨は除く）、目とリボンは自分の骨、ほかの部品は骨に固定
    for n in ('eye.L', 'eye.R', 'ribbon1', 'ribbon2'):
        arm.bones[n].use_deform = False
    select_only(body, rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.parent_set(type='ARMATURE_AUTO')
    for n in ('eye.L', 'eye.R', 'ribbon1', 'ribbon2'):
        arm.bones[n].use_deform = True

    def skin_to(ob, weights):
        for vt in ob.data.vertices:
            for g, w in weights(vt.co).items():
                (ob.vertex_groups.get(g) or ob.vertex_groups.new(name=g)).add([vt.index], w, 'REPLACE')
        ob.parent = rig
        ob.modifiers.new('rig', 'ARMATURE').object = rig
    for side in ('L', 'R'):
        skin_to(eyes[side], lambda co, sd=side: {f'eye.{sd}': 1.0})
    eyes_ob = join('eyes', [eyes['L'], eyes['R']])

    def ribbon_w(co):
        t = max(0.0, min(1.0, (1.09 - co.z) / 0.35))
        return {'spine': max(0.0, 1 - 4 * t), 'ribbon1': max(0.0, 1 - abs(t - 0.4) / 0.4), 'ribbon2': max(0.0, (t - 0.4) / 0.6)}
    skin_to(ribbon, ribbon_w)
    upper = join('clothes', [cape, collar] + ties)
    for ob, bone in ((head, 'head'), (face, 'head'), (hair, 'head'), (upper, 'spine'), (skirt, 'hips'), (boots['L'], 'shin.L'), (boots['R'], 'shin.R')):
        mw = ob.matrix_world.copy()
        ob.parent, ob.parent_type, ob.parent_bone = rig, 'BONE', bone
        bpy.context.view_layer.update()
        ob.matrix_world = mw
    LINES.extend([(body, 0.0025), (head, 0.0022), (hair, 0.003), (upper, 0.003), (skirt, 0.003), (boots['L'], 0.003), (boots['R'], 0.003), (ribbon, 0.002)])

    # 動き: 3 秒（90 コマ）。右手を上げて 3 回振る・首を少しかしげる・2 秒目にまばたき・リボンが揺れる
    pose = rig.pose.bones
    for pb in pose:
        pb.rotation_mode = 'XYZ'
    for f in range(1, 92, 3):
        t = (f - 1) / 90
        w = math.sin(math.tau * 3 * t)
        rot = {'upper_arm.R': (0, 0, 72 + 4 * w), 'forearm.R': (-8, 0, 78 + 22 * w), 'hand.R': (0, 0, 10 * w),
               'upper_arm.L': (4, 0, -6), 'forearm.L': (-12, 0, 0),
               'head': (2, 0, -7 + 3 * math.sin(math.tau * t)), 'neck': (0, 0, -2),
               'spine': (1.5 * math.sin(math.tau * t), 0, 0),
               'ribbon1': (4 * math.sin(math.tau * t), 0, 9 * math.sin(math.tau * t)),
               'ribbon2': (5 * math.sin(math.tau * t - 0.9), 0, 13 * math.sin(math.tau * t - 0.9))}
        for name, e in rot.items():
            pose[name].rotation_euler = [math.radians(a) for a in e]
            pose[name].keyframe_insert('rotation_euler', frame=f)
    for f, sy in ((1, 1.0), (55, 1.0), (58, 0.1), (61, 1.0), (91, 1.0)):
        for side in ('L', 'R'):
            pose[f'eye.{side}'].scale = (1, sy, 1)
            pose[f'eye.{side}'].keyframe_insert('scale', frame=f)
    return {'frames': (1, 91), 'animated': True, 'still_frame': 10, 'before_render': before_render,
            'studio': {'azimuth': -22, 'elevation': 6, 'fit': 1.25}}
