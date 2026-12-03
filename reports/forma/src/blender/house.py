# リアルな建物: 2 階建ての木造住宅（Forma の house.forma と同じ寸法: 間口 8 m × 奥行 6 m、切妻屋根。Z が上、正面は -Y）
# 窓の穴は「ブール演算」修飾子で 1 度に開け、瓦の筋と手すりの棒は「配列」修飾子で並べる。
# 外壁の板張りの段は、波の模様の凹凸で描く（撮る絵だけに効く。glb には入らない）。玄関の引き戸はキーフレームで開け閉めする。
import math

import bpy

from common import curve_tube, join, link, material, plate, prim, select_only

FRONT = [((2.4, 0.4, 1.8), (-1.8, -3.0, 1.95)), ((1.2, 0.4, 1.0), (2.7, -3.0, 2.1)),
         ((1.6, 0.4, 1.2), (-2.4, -3.0, 4.65)), ((1.6, 0.4, 1.2), (0.0, -3.0, 4.65)), ((1.6, 0.4, 1.2), (2.4, -3.0, 4.65))]
SIDE = [((0.4, 1.4, 1.0), (x, 0.0, z)) for x in (-4.0, 4.0) for z in (2.1, 4.7)]
BACK = [((1.6, 0.4, 1.2), (-2.0, 3.0, 2.1)), ((1.6, 0.4, 1.2), (2.0, 3.0, 4.7))]
DOOR_HOLE = ((1.0, 0.8, 2.05), (0.9, -3.0, 1.425))


def box(name, size, at, mat=None, bevel=0.0):
    ob = prim('cube', name, mat, location=at, scale=size, size=1)
    select_only(ob)
    bpy.ops.object.transform_apply(scale=True)
    if bevel:
        md = ob.modifiers.new('bevel', 'BEVEL')
        md.width, md.segments = bevel, 2
        bpy.ops.object.modifier_apply(modifier='bevel')
    return ob


def cut_all(target, cutters):
    """穴をあける箱をまとめて 1 つのコレクションに入れ、ブール演算（差）で 1 度に引く。"""
    coll = bpy.data.collections.new('cutters')
    bpy.context.scene.collection.children.link(coll)
    for c in cutters:
        for uc in list(c.users_collection):
            uc.objects.unlink(c)
        coll.objects.link(c)
        c.hide_render = True
    md = target.modifiers.new('holes', 'BOOLEAN')
    md.operation, md.operand_type, md.collection, md.solver = 'DIFFERENCE', 'COLLECTION', coll, 'EXACT'
    select_only(target)
    bpy.ops.object.modifier_apply(modifier='holes')
    for c in cutters:
        bpy.data.objects.remove(c, do_unlink=True)
    bpy.data.collections.remove(coll)


def array(ob, count, offset):
    md = ob.modifiers.new('array', 'ARRAY')
    md.count, md.use_relative_offset, md.use_constant_offset = count, False, True
    md.constant_offset_displace = offset
    select_only(ob)
    bpy.ops.object.modifier_apply(modifier='array')
    return ob


def bumpy(mat, kind, **opt):
    """板張り（波の帯）やコンクリート（ノイズ）の凹凸。"""
    nt = mat.node_tree
    coord = nt.nodes.new('ShaderNodeTexCoord')
    if kind == 'siding':
        tex = nt.nodes.new('ShaderNodeTexWave')
        tex.wave_type, tex.bands_direction, tex.wave_profile = 'BANDS', 'Z', 'SAW'
        tex.inputs['Scale'].default_value = math.tau / (20 * opt['pitch'])  # 帯の間隔 pitch [m]
        out = tex.outputs['Fac']
    else:
        tex = nt.nodes.new('ShaderNodeTexNoise')
        tex.inputs['Scale'].default_value = opt.get('scale', 40)
        tex.inputs['Detail'].default_value = 10
        out = tex.outputs['Fac']
    nt.links.new(coord.outputs['Object'], tex.inputs['Vector'])
    bump = nt.nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = opt.get('strength', 0.5)
    bump.inputs['Distance'].default_value = opt.get('distance', 0.01)
    nt.links.new(out, bump.inputs['Height'])
    nt.links.new(bump.outputs['Normal'], nt.nodes['Principled BSDF'].inputs['Normal'])
    if kind == 'siding':  # 板の重なりの影: 帯の下の端ほど色を濃くする
        bsdf = nt.nodes['Principled BSDF']
        mr = nt.nodes.new('ShaderNodeMapRange')
        mr.inputs['To Min'].default_value, mr.inputs['To Max'].default_value = 1.0, 0.78
        nt.links.new(out, mr.inputs['Value'])
        mix = nt.nodes.new('ShaderNodeMix')
        mix.data_type, mix.blend_type = 'RGBA', 'MULTIPLY'
        mix.inputs['Factor'].default_value = 1.0
        a = next(i for i in mix.inputs if i.name == 'A' and i.type == 'RGBA')
        b = next(i for i in mix.inputs if i.name == 'B' and i.type == 'RGBA')
        a.default_value = bsdf.inputs['Base Color'].default_value[:]
        nt.links.new(mr.outputs['Result'], b)
        nt.links.new(next(o for o in mix.outputs if o.type == 'RGBA'), bsdf.inputs['Base Color'])
    return mat


def window_frame(name, size, at, mat, mullion):
    """アルミの枠（上下左右の 4 本と、引き違いの真ん中の縦枠）と、下の水切り。"""
    (w, _, h), (x, y, z) = size, at
    t, d = 0.06, 0.08
    yy = y
    if abs(x) > 3.9:  # 側面の窓は X の向きに並ぶ
        w = size[1]
        parts = [box(f'{name}t', (d, w + 2 * t, t), (x, y, z + h / 2 + t / 2), mat), box(f'{name}b', (d, w + 2 * t, t), (x, y, z - h / 2 - t / 2), mat),
                 box(f'{name}l', (d, t, h), (x, y - w / 2 - t / 2, z), mat), box(f'{name}r', (d, t, h), (x, y + w / 2 + t / 2, z), mat),
                 box(f'{name}s', (0.12, w + 0.16, 0.03), (x + math.copysign(0.05, x), y, z - h / 2 - t - 0.015), mat)]
    else:
        parts = [box(f'{name}t', (w + 2 * t, d, t), (x, yy, z + h / 2 + t / 2), mat), box(f'{name}b', (w + 2 * t, d, t), (x, yy, z - h / 2 - t / 2), mat),
                 box(f'{name}l', (t, d, h), (x - w / 2 - t / 2, yy, z), mat), box(f'{name}r', (t, d, h), (x + w / 2 + t / 2, yy, z), mat),
                 box(f'{name}s', (w + 0.16, 0.12, 0.03), (x, y + math.copysign(0.05, y), z - h / 2 - t - 0.015), mat)]
        if mullion:
            parts.append(box(f'{name}m', (0.05, 0.06, h), (x, y - math.copysign(0.02, y), z), mat))  # 引き違いの真ん中
    return parts


def build():
    concrete = bumpy(material('concrete', (0.62, 0.62, 0.60), 0.0, 0.9), 'noise', scale=60, strength=0.25)
    siding = bumpy(material('siding', (0.86, 0.82, 0.73), 0.0, 0.85), 'siding', pitch=0.2, strength=1.0, distance=0.04)
    trim = material('trim', (0.30, 0.22, 0.16), 0.0, 0.7)
    glass = material('glass', (0.10, 0.13, 0.16), 0.0, 0.04, IOR=1.5)
    alu = material('aluminum', (0.74, 0.75, 0.77), 0.8, 0.35)
    kawara = material('kawara', (0.24, 0.26, 0.29), 0.2, 0.45)
    dark = material('genkan', (0.08, 0.07, 0.06), 0.0, 0.9)

    # 基礎と外壁（中身の詰まった箱に窓とドアの穴をまとめて引く）と妻壁
    base = box('base', (8.1, 6.1, 0.4), (0, 0, 0.2), concrete)
    walls = box('walls', (8.0, 6.0, 5.3), (0, 0, 3.05), siding)
    cut_all(walls, [box(f'hole{i}', s, a) for i, (s, a) in enumerate(FRONT + SIDE + BACK + [DOOR_HOLE])])
    gable = plate('gable', [(-3.0, 0), (3.0, 0), (0, 1.2)], 8.0, siding)
    gable.rotation_euler = (math.radians(90), 0, math.radians(90))
    gable.location = (0, 0, 5.7)
    select_only(gable)
    bpy.ops.object.transform_apply(location=True, rotation=True)
    band = box('band', (8.06, 6.06, 0.12), (0, 0, 3.30), trim, bevel=0.01)

    # 窓: 奥のガラスと枠
    parts = []
    for i, ((w, d, h), (x, y, z)) in enumerate(FRONT + SIDE + BACK):
        gy = y - math.copysign(0.18, y) if abs(x) < 3.9 else y
        gx = x - math.copysign(0.18, x) if abs(x) > 3.9 else x
        size = (0.04, d, h) if abs(x) > 3.9 else (w, 0.04, h)
        parts.append(box(f'glass{i}', size, (gx, gy, z), glass))
        parts += window_frame(f'frame{i}', (w, d, h), (x, y, z), alu, mullion=(w >= 1.6))
    genkan = box('genkan', (1.0, 0.02, 2.05), (0.9, -2.62, 1.425), dark)

    # 屋根: 板 1 枚に瓦の筋（円柱 1 本を配列で 30 本）を載せ、前後に 21.8 度ずつ傾ける。棟と雨どい
    roofs = []
    for name, sign in (('roof_front', -1), ('roof_back', 1)):
        slab = box(f'{name}_slab', (8.9, 3.85, 0.15), (0, 0, 0), kawara)
        tile = prim('cylinder', f'{name}_tile', kawara, location=(-4.35, 0, 0.075), rotation=(90, 0, 0), radius=0.035, depth=3.85, vertices=10)
        select_only(tile)
        bpy.ops.object.transform_apply(location=False, rotation=True)
        array(tile, 30, (0.3, 0, 0))
        roof = join(name, [slab, tile])
        roof.rotation_euler = (math.radians(-21.8 * sign), 0, 0)
        roof.location = (0, 1.80 * sign, 6.30)
        roofs.append(roof)
    ridge = prim('cylinder', 'ridge', kawara, location=(0, 0, 7.03), rotation=(0, 90, 0), radius=0.13, depth=8.95, vertices=24)
    gutters = [curve_tube(f'gutter{s}', [(-4.45, 3.62 * s, 5.52), (4.45, 3.62 * s, 5.52)], 0.06, alu, segs=12) for s in (1, -1)]
    downspout = curve_tube('downspout', [(4.3, -3.62, 5.5), (4.3, -3.62, 5.3), (4.05, -3.1, 5.1), (4.05, -3.1, 0.45)], 0.04, alu, segs=12)

    # 玄関のひさし・踏み段・明かり、2 階のベランダ（手すりの棒は配列で 11 本）、室外機
    canopy = box('canopy', (1.8, 0.9, 0.1), (0.9, -3.45, 2.75), trim, bevel=0.01)
    step = box('step', (1.6, 0.6, 0.18), (0.9, -3.35, 0.09), concrete, bevel=0.01)
    lamp = box('lamp', (0.12, 0.08, 0.18), (1.65, -3.04, 2.3), material('lamp', (1.0, 0.85, 0.6), 0.0, 0.3, Emission_Color=(1.0, 0.78, 0.5, 1.0), Emission_Strength=4.0))
    deck = box('deck', (3.2, 1.0, 0.12), (-1.8, -3.5, 3.42), alu)
    rail = [box('rail_f', (3.2, 0.05, 0.06), (-1.8, -3.97, 4.45), alu), box('rail_l', (0.05, 1.0, 0.06), (-3.37, -3.5, 4.45), alu),
            box('rail_r', (0.05, 1.0, 0.06), (-0.23, -3.5, 4.45), alu)]
    bars = array(box('bars', (0.03, 0.03, 0.97), (-3.3, -3.97, 3.96), alu), 11, (0.3, 0, 0))
    ac_body = box('ac', (0.8, 0.3, 0.6), (3.2, -3.35, 0.7), material('ac', (0.90, 0.90, 0.88), 0.1, 0.5), bevel=0.02)
    ac_dark = material('ac_dark', (0.18, 0.19, 0.20), 0.3, 0.6)
    grill = [prim('cylinder', 'grill', ac_dark, location=(3.05, -3.505, 0.7), rotation=(90, 0, 0), radius=0.19, depth=0.01, vertices=32)]
    grill += [prim('torus', f'grill{r}', alu, location=(3.05, -3.512, 0.7), rotation=(90, 0, 0), major_radius=r, minor_radius=0.006, major_segments=40, minor_segments=6) for r in (0.07, 0.13, 0.19)]

    house = join('house', [base, walls, gable, band, genkan, ridge, downspout, canopy, step, lamp, deck, bars, ac_body] + parts + roofs + gutters + rail + grill)

    # 玄関の引き戸: 木の框にガラスと横の桟（配列で 5 本）、取っ手
    door_m = material('door', (0.36, 0.27, 0.20), 0.1, 0.6)
    door = box('door', (0.98, 0.05, 2.0), (0.9, -2.86, 1.42), door_m, bevel=0.006)
    cut_all(door, [box('door_hole', (0.7, 0.2, 1.4), (0.9, -2.86, 1.6))])
    pane = box('pane', (0.72, 0.02, 1.42), (0.9, -2.86, 1.6), glass)
    rails = array(box('kumiko', (0.7, 0.03, 0.02), (0.9, -2.87, 1.07), door_m), 5, (0, 0, 0.265))
    handle = box('handle', (0.03, 0.04, 0.3), (0.48, -2.9, 1.3), alu, bevel=0.005)
    door = join('door', [door, pane, rails, handle])
    select_only(door)
    bpy.ops.object.origin_set(type='ORIGIN_GEOMETRY', center='BOUNDS')

    # 4 秒で開けて閉める（左の壁の中へ 0.95 m 引き込む）
    x0 = door.location.x
    for f, dx in ((1, 0), (25, 0), (55, -0.95), (85, -0.95), (115, 0), (121, 0)):
        door.location.x = x0 + dx
        door.keyframe_insert('location', index=0, frame=f)
    door.location.x = x0
    return {'frames': (1, 121), 'animated': True, 'still_frame': 1,
            'studio': {'azimuth': -35, 'elevation': 14, 'fit': 1.15, 'lens': 50, 'sun_z': 50, 'sun_energy': 7.0}}
