# 有機物: 金魚（Forma の fish.forma と同じ大きさ。頭は +X、Z が上）
# 胴は断面の輪をつないで細分化し、腹から背へ色を変える頂点の色を付ける。
# 背骨の骨 5 本と胸びれの骨 2 本で、尾まで波打つ泳ぎをキーフレームで付ける。
import math

import bpy

from common import (ellipse, join, link, loft_rings, material, plate, prim, select_only, srgb)

SECTIONS = [  # (x, Y の半径, Z の半径, 中心の Z)
    (-0.098, 0.0035, 0.008, 0.0), (-0.085, 0.005, 0.011, -0.001), (-0.07, 0.008, 0.016, -0.002), (-0.05, 0.016, 0.028, -0.002),
    (-0.03, 0.024, 0.037, 0.0), (-0.005, 0.0285, 0.042, 0.002), (0.02, 0.029, 0.041, 0.002), (0.04, 0.025, 0.034, 0.002),
    (0.052, 0.019, 0.024, 0.0), (0.059, 0.011, 0.013, -0.003), (0.063, 0.004, 0.005, -0.005)]
# 骨: 名前, 根元, 先, 親（背骨は頭から尾へ -X の向き）
BONES = [('head', (0.065, 0, 0.002), (0.02, 0, 0.002), None), ('spine1', (0.02, 0, 0.002), (-0.03, 0, 0.0), 'head'),
         ('spine2', (-0.03, 0, 0.0), (-0.07, 0, -0.002), 'spine1'), ('spine3', (-0.07, 0, -0.002), (-0.098, 0, 0.0), 'spine2'),
         ('tail', (-0.098, 0, 0.0), (-0.165, 0, 0.0), 'spine3'),
         ('fin.L', (0.016, 0.024, -0.015), (-0.004, 0.044, -0.028), 'spine1'), ('fin.R', (0.016, -0.024, -0.015), (-0.004, -0.044, -0.028), 'spine1')]
CENTERS = [('head', 0.042), ('spine1', -0.005), ('spine2', -0.05), ('spine3', -0.084), ('tail', -0.13)]


def lerp(a, b, t):
    return tuple(a[i] + (b[i] - a[i]) * t for i in range(len(a)))


def paint(ob, fn):
    """頂点の色（角ごと）を fn(位置) で塗る。"""
    me = ob.data
    attr = me.color_attributes.new('Col', 'BYTE_COLOR', 'CORNER')
    for loop in me.loops:
        attr.data[loop.index].color = fn(me.vertices[loop.vertex_index].co)
    me.color_attributes.active_color = attr
    me.color_attributes.render_color_index = me.color_attributes.active_color_index


def spine_weights(x):
    if x >= CENTERS[0][1]:
        return {CENTERS[0][0]: 1.0}
    for (a, xa), (b, xb) in zip(CENTERS, CENTERS[1:]):
        if xb <= x <= xa:
            t = (xa - x) / (xa - xb)
            return {a: 1 - t, b: t}
    return {CENTERS[-1][0]: 1.0}


def build():
    # 胴: 断面の輪 → 細分化 2 回を形に焼き込む
    body = loft_rings('body', [ellipse(x, 0, cz, ry, rz, 20, 'x') for x, ry, rz, cz in SECTIONS])
    sub = body.modifiers.new('sub', 'SUBSURF')
    sub.levels = 2
    select_only(body)
    bpy.ops.object.modifier_apply(modifier='sub')
    skin = material('kingyo', (1, 1, 1), 0.05, 0.3, Subsurface_Weight=0.15)
    nodes, links = skin.node_tree.nodes, skin.node_tree.links
    col = nodes.new('ShaderNodeAttribute')
    col.attribute_name = 'Col'
    links.new(col.outputs['Color'], nodes['Principled BSDF'].inputs['Base Color'])
    body.data.materials.append(skin)
    belly, side, back = (1.0, 0.86, 0.70), (0.97, 0.42, 0.10), (0.80, 0.18, 0.04)

    def gradient(co):
        t = max(0.0, min(1.0, (co.z + 0.035) / 0.075))
        c = lerp(belly, side, t / 0.55) if t < 0.55 else lerp(side, back, (t - 0.55) / 0.45)
        return srgb(c)
    paint(body, gradient)

    # ひれ: 輪郭の板（半透明）。曲げられるよう、単純な細分化で面を細かくしておく
    fin_m = material('fin', (0.98, 0.60, 0.36), 0.0, 0.3, Alpha=0.72, Transmission_Weight=0.3)
    fin_m.surface_render_method = 'BLENDED'

    def fin(name, outline, sub_levels=2):
        p = plate(name, outline, 0.0016, fin_m)
        p.rotation_euler = (math.radians(90), 0, 0)
        md = p.modifiers.new('sub', 'SUBSURF')
        md.subdivision_type, md.levels = 'CATMULL_CLARK', sub_levels  # 輪郭の角も丸める
        select_only(p)
        bpy.ops.object.transform_apply(rotation=True)
        bpy.ops.object.modifier_apply(modifier='sub')
        return p
    dorsal = fin('dorsal', [(0.028, 0.028), (0.006, 0.066), (-0.018, 0.074), (-0.04, 0.06), (-0.056, 0.03), (-0.04, 0.022), (0.0, 0.024)])
    anal = fin('anal', [(-0.03, -0.028), (-0.05, -0.05), (-0.072, -0.052), (-0.07, -0.03), (-0.055, -0.015)])
    tail = fin('tail', [(-0.092, 0.008), (-0.108, 0.040), (-0.138, 0.064), (-0.166, 0.064), (-0.160, 0.036), (-0.136, 0.012), (-0.150, 0.0),
                        (-0.136, -0.012), (-0.160, -0.036), (-0.166, -0.064), (-0.138, -0.064), (-0.108, -0.040), (-0.092, -0.008)], 3)
    pelvic = [prim('uv_sphere', f'pelvic{s}', fin_m, location=(0.008, 0.012 * s, -0.04), rotation=(0, -35, 0), scale=(0.016, 0.002, 0.009), segments=20, ring_count=10) for s in (1, -1)]
    pect = {}
    for side, s in (('L', 1), ('R', -1)):
        pect[side] = prim('uv_sphere', f'fin.{side}', fin_m, location=(0.008, 0.034 * s, -0.022), rotation=(0, 25, -30 * s), scale=(0.016, 0.002, 0.0095), segments=20, ring_count=10)

    # 目と口
    iris = material('iris', (0.95, 0.78, 0.30), 0.3, 0.2)
    pupil = material('pupil', (0.03, 0.03, 0.04), 0.0, 0.08, Coat_Weight=1.0)
    eyes = []
    for s in (1, -1):
        eyes.append(prim('uv_sphere', f'iris{s}', iris, location=(0.042, 0.021 * s, 0.010), radius=0.0095, segments=24, ring_count=12))
        eyes.append(prim('uv_sphere', f'pupil{s}', pupil, location=(0.045, 0.026 * s, 0.011), radius=0.0062, segments=20, ring_count=10))
    mouth = prim('torus', 'mouth', material('mouth', (0.70, 0.22, 0.14), 0, 0.4), location=(0.062, 0, -0.005), rotation=(0, 90, 0), major_radius=0.004, minor_radius=0.0016, major_segments=24, minor_segments=8)
    for o in [dorsal, anal, tail, mouth] + pelvic + list(pect.values()) + eyes:
        paint(o, lambda co: (1, 1, 1, 1))  # 頂点の色を持たない部品は白（glTF では基本の色に掛かるので、白なら色は変わらない）

    # 胸びれだけ骨を分けるため、まとめる前に印を付ける
    for side, o in pect.items():
        vg = o.vertex_groups.new(name=f'fin.{side}')
        vg.add(list(range(len(o.data.vertices))), 1.0, 'REPLACE')
    fish = join('fish', [body, dorsal, anal, tail, mouth] + pelvic + list(pect.values()) + eyes)

    # 骨組み
    arm = bpy.data.armatures.new('fish_rig')
    rig = link(bpy.data.objects.new('fish_rig', arm))
    select_only(rig)
    bpy.ops.object.mode_set(mode='EDIT')
    for name, h, t, parent in BONES:
        b = arm.edit_bones.new(name)
        b.head, b.tail, b.roll = h, t, 0.0
        if parent:
            b.parent = arm.edit_bones[parent]
    bpy.ops.object.mode_set(mode='OBJECT')

    # 重み: 胸びれは自分の骨だけ、ほかは X の位置で隣り合う背骨の骨に分ける
    groups = {n: (fish.vertex_groups.get(n) or fish.vertex_groups.new(name=n)) for n, *_ in BONES}
    fin_idx = {side: {v.index for v in fish.data.vertices if any(g.group == groups[f'fin.{side}'].index for g in v.groups)} for side in ('L', 'R')}
    for v in fish.data.vertices:
        if v.index in fin_idx['L'] or v.index in fin_idx['R']:
            continue
        for name, w in spine_weights(v.co.x).items():
            groups[name].add([v.index], w, 'REPLACE')
    fish.parent = rig
    md = fish.modifiers.new('rig', 'ARMATURE')
    md.object = rig

    # 泳ぎ: 2 秒（60 コマ）。尾に近い骨ほど大きく、少し遅れて振る。胸びれはあおぐ
    amp = {'head': 3, 'spine1': 4, 'spine2': 8, 'spine3': 13, 'tail': 20}
    lag = {'head': 0, 'spine1': 35, 'spine2': 75, 'spine3': 115, 'tail': 155}
    for f in range(1, 62, 3):
        ph = math.tau * (f - 1) / 60
        for name, a in amp.items():
            pb = rig.pose.bones[name]
            pb.rotation_mode = 'XYZ'
            pb.rotation_euler = (0, 0, math.radians(a * math.sin(ph - math.radians(lag[name]))))
            pb.keyframe_insert('rotation_euler', frame=f)
        for side, s in (('L', 1), ('R', -1)):
            pb = rig.pose.bones[f'fin.{side}']
            pb.rotation_mode = 'XYZ'
            pb.rotation_euler = (math.radians(22 * math.sin(2 * ph) * s), 0, 0)
            pb.keyframe_insert('rotation_euler', frame=f)
        rig.location = (0, 0, 0.003 * math.sin(ph))
        rig.keyframe_insert('location', frame=f)
    return {'frames': (1, 61), 'animated': True, 'still_frame': 1, 'vertex_color': True,
            'studio': {'azimuth': -28, 'elevation': 10, 'fit': 1.5, 'ground_offset': 0.035}}
