# 無機物: 卓上扇風機（Forma の fan.forma と同じ寸法。Z が上、正面は -Y）
# 部品は重ねたまま 1 つにまとめる（ブール演算はしない）。首振りと羽根の回転はキーフレームで付ける。
import math

from common import (curve_tube, empty, join, key_rot, lathe, material, parent_keep, plate, prim, set_linear,
                    smooth_by_angle)


def build():
    white = material('white_abs', (0.92, 0.92, 0.90), 0.0, 0.32)
    blue = material('button', (0.30, 0.55, 0.85), 0.0, 0.35)
    steel = material('steel', (0.80, 0.82, 0.85), 0.9, 0.22)
    badge = material('badge', (0.20, 0.45, 0.80), 0.2, 0.3)
    blade_m = material('blade_pc', (0.62, 0.78, 0.92), 0.0, 0.08, Transmission_Weight=0.7, IOR=1.58)

    # 台・ボタン・支柱
    base = lathe('base', [(0, 0), (0.11, 0), (0.116, 0.006), (0.112, 0.02), (0.09, 0.03), (0.03, 0.034), (0, 0.034)], 64, white)
    smooth_by_angle(base, 40)
    buttons = [prim('cube', f'button{i}', blue, location=(x, -0.082, 0.027), scale=(0.018, 0.012, 0.012), size=1)
               for i, x in enumerate((-0.03, 0, 0.03))]
    for b in buttons:
        b.modifiers.new('bevel', 'BEVEL').width = 0.002
    pole = prim('cylinder', 'pole', white, location=(0, 0.045, 0.155), radius=0.012, depth=0.25, vertices=32)
    collar = prim('cylinder', 'collar', white, location=(0, 0.045, 0.278), radius=0.016, depth=0.02, vertices=32)
    for o in (pole, collar):
        smooth_by_angle(o, 40)
    join('body', [base, pole, collar] + buttons)

    # 首振りの頭（支柱の上を軸に Z のまわりで回す）
    head = empty('head_pivot', (0, 0.045, 0.29))
    yoke = prim('cube', 'yoke', white, location=(0, 0.045, 0.302), scale=(0.03, 0.04, 0.04), size=1)
    yoke.modifiers.new('bevel', 'BEVEL').width = 0.004
    motor = lathe('motor', [(0, 0), (0.035, 0), (0.048, 0.012), (0.05, 0.05), (0.044, 0.075), (0.025, 0.088), (0, 0.09)], 48, white)
    motor.rotation_euler = (math.radians(-90), 0, 0)
    motor.location = (0, 0, 0.335)
    smooth_by_angle(motor, 40)

    # ガード: リングとワイヤーを重ねて並べるだけ（ワイヤーは Python のくり返しで 16 本ずつ）
    rings = []
    for name, R, r, y in (('ring_front', 0.15, 0.004, -0.062), ('ring_mid', 0.10, 0.003, -0.072), ('ring_in', 0.05, 0.003, -0.075), ('ring_rear', 0.15, 0.004, -0.008)):
        rings.append(prim('torus', name, steel, location=(0, y, 0.335), rotation=(90, 0, 0), major_radius=R, minor_radius=r, major_segments=96, minor_segments=10))
    wires = []
    for k in range(16):
        a = math.tau * k / 16
        c, s = math.cos(a), math.sin(a)
        front = [(0.028, -0.075), (0.075, -0.0745), (0.12, -0.069), (0.151, -0.061)]
        rear = [(0.03, 0.006), (0.10, -0.002), (0.151, -0.008)]
        wires.append(curve_tube(f'wf{k}', [(r * c, y, 0.335 + r * s) for r, y in front], 0.002, steel))
        wires.append(curve_tube(f'wr{k}', [(r * c, y, 0.335 + r * s) for r, y in rear], 0.002, steel))
    for k in range(4):  # 前後のガードをつなぐ留め具
        a = math.tau * (k + 0.5) / 4
        wires.append(curve_tube(f'clip{k}', [(0.15 * math.cos(a), -0.0615, 0.335 + 0.15 * math.sin(a)), (0.15 * math.cos(a), -0.0085, 0.335 + 0.15 * math.sin(a))], 0.0025, steel))
    disc = prim('cylinder', 'badge', badge, location=(0, -0.076, 0.335), rotation=(90, 0, 0), radius=0.03, depth=0.008, vertices=48)
    smooth_by_angle(disc, 40)
    head_mesh = join('head', [yoke, motor, disc] + rings + wires)
    parent_keep(head_mesh, head)

    # 羽根 3 枚（20 度のピッチに、根元から先へ 12 度のひねりを足す）とハブ
    spin = empty('blades_pivot', (0, -0.03, 0.335), parent=None)
    parent_keep(spin, head)
    outline = [(0.022, -0.010), (0.045, -0.022), (0.075, -0.032), (0.102, -0.036), (0.120, -0.030), (0.130, -0.015), (0.131, 0.002),
               (0.124, 0.018), (0.108, 0.028), (0.082, 0.030), (0.055, 0.022), (0.035, 0.013), (0.022, 0.008)]
    blades = []
    for k in range(3):
        b = plate(f'blade{k}', outline, 0.004, blade_m)
        sub = b.modifiers.new('sub', 'SUBSURF')
        sub.levels = sub.render_levels = 2
        tw = b.modifiers.new('twist', 'SIMPLE_DEFORM')
        tw.deform_method, tw.deform_axis, tw.angle = 'TWIST', 'X', math.radians(12)
        b.rotation_euler = (math.radians(110), math.radians(120 * k), 0)
        b.location = (0, -0.03, 0.335)
        blades.append(b)
    hub = lathe('hub', [(0, 0), (0.028, 0), (0.028, 0.012), (0.02, 0.025), (0, 0.03)], 48, material('hub', (0.62, 0.78, 0.92), 0.0, 0.3))
    hub.rotation_euler = (math.radians(90), 0, 0)
    hub.location = (0, -0.015, 0.335)
    smooth_by_angle(hub, 40)
    shaft = prim('cylinder', 'shaft', steel, location=(0, 0.0, 0.335), rotation=(90, 0, 0), radius=0.006, depth=0.03, vertices=16)
    for b in blades:  # ひねりと細分化を形に焼き込んでからまとめる
        import bpy
        bpy.context.view_layer.objects.active = b
        for md in list(b.modifiers):
            bpy.ops.object.modifier_apply(modifier=md.name)
    blade_mesh = join('blades', [hub, shaft] + blades)
    parent_keep(blade_mesh, spin)

    # 動き: 4 秒（120 コマ）で首を左右 30 度、羽根は 6 回転（等速）
    for f, deg in ((1, 0), (31, 30), (61, 0), (91, -30), (121, 0)):
        key_rot(head, f, (0, 0, deg))
    key_rot(spin, 1, (0, 0, 0))
    key_rot(spin, 121, (0, -360 * 6, 0))
    set_linear(spin)
    return {'frames': (1, 121), 'animated': True, 'still_frame': 1, 'studio': {'azimuth': -32, 'elevation': 12}}
