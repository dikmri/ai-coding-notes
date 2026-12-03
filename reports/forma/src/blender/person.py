# リアルな人物: 作業着の大人（Forma の person.forma と同じ身長 1.75 m・関節の位置。実在の人に似せない一般的な体つき）
# 体は「スキン」修飾子で芯の点と線から肉付けし、細分化してから形に焼き込む。
# 骨組みを作り、重みは Blender の自動の重み（骨からの熱の広がり）で付ける。30 コマ（1 秒）で 1 周の歩き。
import math

import bmesh
import bpy
from mathutils import Vector

from common import curve_tube, join, link, loft_rings, material, mesh_object, prim, select_only

# 体の芯の点: 名前 → (位置, 半径)。左右は +X の側だけ書いて写す
CORE = {
    'pelvis': ((0, 0.008, 0.93), 0.148), 'waist': ((0, 0.004, 1.06), 0.128), 'chest': ((0, -0.004, 1.24), 0.15),
    'upper': ((0, 0.004, 1.385), 0.152), 'neck0': ((0, 0.008, 1.47), 0.056), 'neck1': ((0, 0.012, 1.56), 0.05),
}
SIDE = {
    'shoulder': ((0.185, 0.008, 1.415), 0.058), 'elbow': ((0.225, 0.016, 1.14), 0.042), 'wrist': ((0.245, 0.0, 0.885), 0.031),
    'hand': ((0.252, -0.006, 0.79), 0.03), 'tip': ((0.252, -0.008, 0.745), 0.02), 'thumb': ((0.24, -0.03, 0.835), 0.012),
    'hip': ((0.095, 0.004, 0.88), 0.088), 'thigh': ((0.096, -0.004, 0.70), 0.075), 'knee': ((0.096, 0.0, 0.49), 0.054),
    'calf': ((0.096, 0.016, 0.33), 0.056), 'ankle': ((0.096, 0.004, 0.095), 0.037),
}
LINKS = [('pelvis', 'waist'), ('waist', 'chest'), ('chest', 'upper'), ('upper', 'neck0'), ('neck0', 'neck1')]
SIDE_LINKS = [('upper', 'shoulder'), ('shoulder', 'elbow'), ('elbow', 'wrist'), ('wrist', 'hand'), ('hand', 'tip'), ('wrist', 'thumb'),
              ('pelvis', 'hip'), ('hip', 'thigh'), ('thigh', 'knee'), ('knee', 'calf'), ('calf', 'ankle')]
# 骨: 名前, 根元, 先, 親
BONES = [('hips', (0, 0.004, 0.90), (0, 0.004, 1.05), None), ('spine', (0, 0.004, 1.05), (0, 0.004, 1.45), 'hips'),
         ('neck', (0, 0.008, 1.45), (0, 0.012, 1.54), 'spine'), ('head', (0, 0.012, 1.54), (0, 0.012, 1.76), 'neck')]
SIDE_BONES = [('upper_arm', 'shoulder', 'elbow', 'spine'), ('forearm', 'elbow', 'wrist', 'upper_arm'), ('hand', 'wrist', 'tip', 'forearm'),
              ('thigh', 'hip', 'knee', 'hips'), ('shin', 'knee', 'ankle', 'thigh')]
HEAD_C = Vector((0, 0.0, 1.635))
HEAD_R = (0.078, 0.097, 0.115)


def mirror(p):
    return (-p[0], p[1], p[2])


def fabric(mat, scale, strength):
    """布や髪の細かい凹凸（撮る絵だけに効く。glb には入らない）。"""
    nt = mat.node_tree
    tex = nt.nodes.new('ShaderNodeTexNoise')
    tex.inputs['Scale'].default_value = scale
    tex.inputs['Detail'].default_value = 8.0
    bump = nt.nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = strength
    bump.inputs['Distance'].default_value = 0.002
    nt.links.new(tex.outputs['Fac'], bump.inputs['Height'])
    nt.links.new(bump.outputs['Normal'], nt.nodes['Principled BSDF'].inputs['Normal'])
    return mat


def skin_body():
    pts, rad = {}, {}
    for n, (p, r) in CORE.items():
        pts[n], rad[n] = p, r
    for n, (p, r) in SIDE.items():
        pts[n + '.L'], rad[n + '.L'] = p, r
        pts[n + '.R'], rad[n + '.R'] = mirror(p), r
    names = list(pts)
    idx = {n: i for i, n in enumerate(names)}
    edges = [(idx[a], idx[b]) for a, b in LINKS]
    for s in ('.L', '.R'):
        for a, b in SIDE_LINKS:
            edges.append((idx[a if a in CORE else a + s], idx[b + s]))
    me = bpy.data.meshes.new('body')
    me.from_pydata([pts[n] for n in names], edges, [])
    ob = link(bpy.data.objects.new('body', me))
    sk = ob.modifiers.new('skin', 'SKIN')
    sk.branch_smoothing = 0.6
    for n, i in idx.items():
        sv = me.skin_vertices[0].data[i]
        r = rad[n]
        # 胴は横に広く前後に薄い
        sv.radius = (r, r * 0.66) if n in ('pelvis', 'waist', 'chest', 'upper') else (r, r)
        sv.use_root = n == 'pelvis'
    sub = ob.modifiers.new('sub', 'SUBSURF')
    sub.levels = 2
    select_only(ob)
    bpy.ops.object.modifier_apply(modifier='skin')
    bpy.ops.object.modifier_apply(modifier='sub')
    for poly in ob.data.polygons:
        poly.use_smooth = True
    return ob


def head_point(u):
    """単位球の点 u を顔の形へ動かす（あご・鼻・目のくぼみ・眉の張り）。"""
    x, y, z = u
    X, Y, Z = x * HEAD_R[0], y * HEAD_R[1], z * HEAD_R[2]
    if z < 0:  # あごへ向かって細く
        t = -z
        X *= 1 - 0.34 * t ** 1.6
        if y < 0:
            Y *= 1 - 0.12 * t ** 2
    if y > 0:  # 後頭部は少し大きく
        Y *= 1 + 0.05 * y
    if y < 0:
        f = -y
        nose = math.exp(-(x / 0.09) ** 2 - ((z + 0.2) / 0.2) ** 2) * (0.6 + 0.4 * max(0.0, -(z + 0.05) / 0.3))
        Y -= 0.021 * nose * f ** 3
        for s in (1, -1):
            Y += 0.0065 * math.exp(-((x - 0.42 * s) / 0.16) ** 2 - ((z - 0.17) / 0.11) ** 2) * f ** 2
        Y -= 0.004 * math.exp(-(x / 0.55) ** 2 - ((z - 0.33) / 0.07) ** 2) * f ** 2  # 眉の張り
        Y -= 0.005 * math.exp(-(x / 0.28) ** 2 - ((z + 0.8) / 0.14) ** 2) * f ** 2  # あご先
        Y += 0.0018 * math.exp(-(x / 0.2) ** 2 - ((z + 0.52) / 0.03) ** 2) * f ** 2  # 口の線
    return Vector((X, Y, Z)) + HEAD_C


def head_mesh(skin):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=56, v_segments=36, radius=1.0)
    for v in bm.verts:
        v.co = head_point(v.co.copy())
    head = mesh_object('head', bm, skin)
    ears = [prim('uv_sphere', f'ear{s}', skin, location=(0.079 * s, 0.006, 1.628), rotation=(0, 0, -12 * s), scale=(0.011, 0.022, 0.031), segments=20, ring_count=12) for s in (1, -1)]
    head = join('head', [head] + ears)
    md = head.modifiers.new('sub', 'SUBSURF')
    md.levels = 1
    select_only(head)
    bpy.ops.object.modifier_apply(modifier='sub')
    return head


def hairline(y):
    # 前（y = -1）から後ろ（y = 1）までの生え際の高さ（単位球の z）
    table = [(-1.0, 0.44), (-0.6, 0.36), (-0.42, -0.05), (-0.22, 0.24), (0.15, 0.22), (0.42, -0.42), (1.0, -0.6)]
    for (y0, z0), (y1, z1) in zip(table, table[1:]):
        if y <= y1:
            t = (y - y0) / (y1 - y0)
            return z0 + (z1 - z0) * t
    return table[-1][1]


def hair_mesh(mat):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=56, v_segments=36, radius=1.0)
    units = {v: v.co.copy() for v in bm.verts}
    drop = [f for f in bm.faces if (lambda c: c.z < hairline(c.y))(sum((units[v] for v in f.verts), Vector()) / len(f.verts))]
    bmesh.ops.delete(bm, geom=drop, context='FACES')
    for v in bm.verts:
        u = units[v]
        p = head_point(u)
        out = (p - HEAD_C).normalized()
        v.co = p + out * (0.006 + 0.012 * max(0.0, u.z) + 0.004 * max(0.0, u.y))
    hair = mesh_object('hair', bm, mat)
    sol = hair.modifiers.new('sol', 'SOLIDIFY')
    sol.thickness, sol.offset = 0.008, -1
    sub = hair.modifiers.new('sub', 'SUBSURF')
    sub.levels = 1
    select_only(hair)
    bpy.ops.object.modifier_apply(modifier='sol')
    bpy.ops.object.modifier_apply(modifier='sub')
    return hair


def surface(body, x, z, front=True):
    """体の前（または後ろ）の面の位置を、光線を当てて求める。"""
    o = Vector((x, -1.0 if front else 1.0, z))
    ok, loc, nor, _ = body.ray_cast(o, Vector((0, 1 if front else -1, 0)))
    return (loc, nor) if ok else (None, None)


def belt_ring(body, z, n=48, push=0.004):
    pts = []
    c = Vector((0, 0.004, z))
    for i in range(n):
        a = math.tau * i / n
        d = Vector((math.cos(a), math.sin(a), 0))
        ok, loc, _, _ = body.ray_cast(c, d)  # 体の中から外へ当てる（外から当てると先に腕へ当たる）
        pts.append(loc + d * push if ok else c + d * 0.13)
    return pts


# 靴の断面: (y, 半分の幅, 高さ)。かかと（+Y）からつま先（-Y）へ
SHOE = [(0.088, 0.03, 0.06), (0.075, 0.038, 0.085), (0.04, 0.045, 0.098), (0.0, 0.048, 0.095), (-0.05, 0.051, 0.072),
        (-0.1, 0.052, 0.058), (-0.14, 0.048, 0.05), (-0.17, 0.036, 0.042), (-0.186, 0.018, 0.032)]


def shoe_mesh(name, x, mat, sole):
    rings = []
    for y, w, h in SHOE:
        ring = []
        for i in range(24):
            a = math.tau * i / 24
            c, s = math.cos(a), math.sin(a)
            # 角の丸い四角（指数 4 の超楕円）。底は平ら
            ring.append((x + w * math.copysign(abs(c) ** 0.5, c), y, h / 2 + h / 2 * math.copysign(abs(s) ** 0.5, s)))
        rings.append(ring)
    sh = loft_rings(name, rings, mat)
    sh.data.materials.append(sole)
    for poly in sh.data.polygons:
        poly.material_index = 1 if poly.center.z < 0.014 else 0
    md = sh.modifiers.new('sub', 'SUBSURF')
    md.levels = 2
    select_only(sh)
    bpy.ops.object.modifier_apply(modifier='sub')
    return sh


def build():
    skin = material('skin', (0.86, 0.66, 0.54), 0.0, 0.5, Subsurface_Weight=0.2)
    jacket = fabric(material('jacket', (0.16, 0.22, 0.34), 0.0, 0.8), 260, 0.25)
    trousers = fabric(material('trousers', (0.33, 0.34, 0.36), 0.0, 0.85), 260, 0.25)
    shoe_m = material('shoe', (0.10, 0.08, 0.07), 0.0, 0.45)
    hair_m = fabric(material('hair', (0.12, 0.09, 0.07), 0.0, 0.6), 900, 0.4)
    metal = material('buckle', (0.62, 0.60, 0.55), 1.0, 0.3)

    # 体: 上着・ズボン・肌を面の位置で塗り分ける
    body = skin_body()
    me = body.data
    for m in (jacket, trousers, skin):
        me.materials.append(m)
    for poly in me.polygons:
        c = poly.center
        if c.z > 1.475 or (c.z < 0.885 and abs(c.x) > 0.17):
            poly.material_index = 2
        elif c.z < 0.985 and abs(c.x) < 0.2:
            poly.material_index = 1
        else:
            poly.material_index = 0
    bpy.context.view_layer.update()

    # ベルト・ファスナー・胸ポケット・襟（体の面に光線を当てて置く）
    belt = loft_rings('belt', [[p + Vector((0, 0, dz)) for p in belt_ring(body, 0.975)] for dz in (-0.018, 0.018)], material('belt', (0.12, 0.10, 0.09), 0, 0.5))
    p, _ = surface(body, 0, 0.975)
    buckle = prim('cube', 'buckle', metal, location=(0, p.y - 0.005, 0.975), scale=(0.05, 0.008, 0.036), size=1)
    zip_pts = [surface(body, 0, z)[0] + Vector((0, -0.003, 0)) for z in (1.0, 1.12, 1.24, 1.34, 1.42)]
    zipper = curve_tube('zipper', zip_pts, 0.0035, metal)
    pockets = []
    for s in (1, -1):
        loc, nor = surface(body, 0.075 * s, 1.30)
        pk = prim('cube', f'pocket{s}', jacket, location=loc + nor * 0.002, scale=(0.075, 0.006, 0.085), size=1)
        pk.rotation_euler = nor.to_track_quat('-Y', 'Z').to_euler()
        pk.modifiers.new('bevel', 'BEVEL').width = 0.004
        pockets.append(pk)
    collar = prim('torus', 'collar', jacket, location=(0, 0.01, 1.468), rotation=(-8, 0, 0), major_radius=0.066, minor_radius=0.017, major_segments=40, minor_segments=12)
    collar.scale = (1.15, 1.0, 1.0)

    # 頭・顔の部品・髪
    head = head_mesh(skin)
    sclera_m = material('sclera', (0.93, 0.92, 0.89), 0.0, 0.25)
    iris_m = material('iris', (0.22, 0.14, 0.09), 0.0, 0.15, Coat_Weight=1.0)
    brow_m = material('brow', (0.14, 0.10, 0.08), 0.0, 0.8)
    face = []
    for s in (1, -1):
        face.append(prim('uv_sphere', f'sclera{s}', sclera_m, location=(0.033 * s, -0.0745, 1.655), radius=0.0115, segments=24, ring_count=12))
        face.append(prim('uv_sphere', f'iris{s}', iris_m, location=(0.033 * s, -0.082, 1.655), radius=0.0068, segments=20, ring_count=10))
        face.append(prim('uv_sphere', f'lid{s}', skin, location=(0.033 * s, -0.0738, 1.6585), scale=(1.0, 1.0, 0.62), radius=0.0128, segments=24, ring_count=12))
        face.append(curve_tube(f'brow{s}', [(0.016 * s, -0.087, 1.676), (0.034 * s, -0.088, 1.681), (0.052 * s, -0.082, 1.678)], 0.0035, brow_m))
    lips = prim('uv_sphere', 'lips', material('lips', (0.66, 0.40, 0.36), 0.0, 0.45), location=(0, -0.0815, 1.575), scale=(0.021, 0.006, 0.0055), segments=20, ring_count=10)
    head = join('head', [head, lips] + face)
    hair = hair_mesh(hair_m)

    # 靴
    sole = material('sole', (0.05, 0.05, 0.05), 0.0, 0.7)
    shoes = {side: shoe_mesh(f'shoe.{side}', 0.096 * s, shoe_m, sole) for side, s in (('L', 1), ('R', -1))}

    # 骨組み
    arm = bpy.data.armatures.new('person_rig')
    rig = link(bpy.data.objects.new('person_rig', arm))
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
        foot = arm.edit_bones.new(f'foot.{side}')
        foot.head, foot.tail = at('ankle'), (0.096 * s, -0.15, 0.03)
        foot.parent, foot.use_connect = arm.edit_bones[f'shin.{side}'], True
    bpy.ops.object.mode_set(mode='OBJECT')

    # 体は自動の重み、ほかの部品は骨に固定
    select_only(body, rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.parent_set(type='ARMATURE_AUTO')
    clothes = join('clothes', [belt, buckle, zipper, collar] + pockets)
    for ob, bone in ((head, 'head'), (hair, 'head'), (clothes, 'spine'), (shoes['L'], 'foot.L'), (shoes['R'], 'foot.R')):
        mw = ob.matrix_world.copy()
        ob.parent, ob.parent_type, ob.parent_bone = rig, 'BONE', bone
        bpy.context.view_layer.update()
        ob.matrix_world = mw

    # 歩き: 30 コマで 1 周（その場で歩く）。左足が前に着く所から始める
    pose = rig.pose.bones
    for pb in pose:
        pb.rotation_mode = 'XYZ'
    for f in range(1, 32, 2):
        p = math.tau * (f - 1) / 30
        ang = {}
        for side, ph in (('L', p), ('R', p + math.pi)):
            th = -22 * math.cos(ph)
            sh = 4 + 55 * max(0.0, -math.sin(ph)) ** 1.5 + 8 * max(0.0, math.sin(ph + 0.4)) ** 2
            ang[f'thigh.{side}'] = (th, 0, 0)
            ang[f'shin.{side}'] = (sh, 0, 0)
            ang[f'foot.{side}'] = (-0.8 * (th + sh) + 6, 0, 0)
            ang[f'upper_arm.{side}'] = (16 * math.cos(ph), 0, 0)
            ang[f'forearm.{side}'] = (-(10 + 16 * max(0.0, -math.cos(ph))), 0, 0)
        ang['hips'] = (0, 5 * math.cos(p), 0)
        ang['spine'] = (3, -8 * math.cos(p), 0)
        ang['neck'] = (0, 3 * math.cos(p), 0)
        for name, e in ang.items():
            pose[name].rotation_euler = [math.radians(a) for a in e]
            pose[name].keyframe_insert('rotation_euler', frame=f)
        pose['hips'].location = (0.008 * math.sin(p), -0.012 * math.cos(2 * p), 0)
        pose['hips'].keyframe_insert('location', frame=f)
    return {'frames': (1, 31), 'animated': True, 'still_frame': 5,
            'studio': {'azimuth': -30, 'elevation': 6, 'fit': 1.3}}
