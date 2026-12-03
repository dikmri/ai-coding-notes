# 組んで作る歩き（2026-12-03 作者の指摘「左右にぴょこぴょこ跳ねる」「家の中・縁側はすり足で、頭をほとんど動かさない」）
#
# 前は歩きの記録（walk_feminine）の揺れを骨ごとに縮めて使った。腰の左右（0.35 倍）と脚の傾き（0.6 倍）の割合がそろわず、
# 床に着いている足が体に対して横へずれた。体の進む道は「床の足を動かさない」ように積むので、体全体が 1 歩ごとに左右へ動き、
# 頭の左右の振れ幅は 7-01 で 12.8 cm、7-04 で 11.5 cm あった（調べ物の目標は外 1.5〜2 cm、すり足 0.5〜1 cm）。
# すり足は周期の作りもふつうの歩きと違う（体重を乗せる段階と、足を床に着けたまま滑らせる段階）。
# そこで、足の床の点・高さ・傾きを先に決め、腿とすねの回転は腰の関節と足首の位置から計算で出す（2 本の骨の IK）。
# 数値は調べ物（MyWiki の suriashi-walk.md の表）から選んだ。
#
# 空間はアーマチュアの空間（X = キャラの左、Y = 後ろ、Z = 上。キャラは -Y を向く）。足の「床の点」は、足首とつま先の
# 付け根の中点の xy（scene7.foot_table と同じ決め方）。
import math
import numpy as np
import bpy
from mathutils import Vector, Quaternion

import rig
import anim

GAITS = {
    # 外の着物の歩き: 小股（1 歩 30 cm）、1 秒に 1.8 歩（0.54 m/秒）。腰は上下 1.6 cm の滑らかな波、左右 2.8 cm（頭の左右は約 1.7 cm）。
    # つま先を 6 度上げて着き、離れる前にかかとを 14 度上げる。足は床から 2.2 cm 上げる
    "out": dict(step=0.30, cadence=1.8, stance=0.6, drop=0.010, bob=0.016, sway=0.028, gap=0.090, inward=0.008,
                lift=0.022, toe_in=5.0, knee_in=0.05, heel_off=14.0, toe_up=6.0, pelvis_yaw=6.0, pelvis_roll=3.0,
                lean=(3.0, 2.0), arm_swing=1.0, fk_lift=0.7),
    # 室内のすり足: 1 歩 27 cm、1 秒に 1.75 歩（0.47 m/秒）。腰は立ち姿から 2.5 cm 下げたまま、上下 0.4 cm・左右 1.2 cm（頭の左右は約 0.6 cm）。
    # 足の裏は床から離さず（0.2 cm）、かかとを上げない。前へ出る終わりにつま先を 5 度上げ、着いたら下ろす。膝は内へ寄せる
    "suri": dict(step=0.27, cadence=1.75, stance=0.6, drop=0.025, bob=0.004, sway=0.012, gap=0.096, inward=0.012,
                 lift=0.002, toe_in=3.0, knee_in=0.10, heel_off=0.0, toe_up=5.0, pelvis_yaw=3.0, pelvis_roll=1.5,
                 lean=(1.0, 1.0), arm_swing=0.35, fk_lift=0.15),
}
# tt = 0 の左足の位相（0 で着き、stance で離れる）。0.3 は左足が床の真ん中、右足が宙の真ん中で、両足が立ち姿に近い。
# 立ち姿から歩き出す時（scene7.walk_and_turn の start）に体が後ろへ戻らない
PHASE0 = 0.3
# 床に着いている間の、床の点の前後の中心（立ち姿の床の点からの前へのずれ、m）。後ろの足で脚が伸び切らないように少し前へ
C0_FWD = 0.012

_GEO = {}


def geo(key):
    """休みの姿勢の脚の骨の位置と長さ（アーマチュアの空間）"""
    if key not in _GEO:
        B = bpy.data.objects["arm_" + key].data.bones
        g = {"hips": B["J_Bip_C_Hips"].head_local.copy()}
        for s in "LR":
            H = B[f"J_Bip_{s}_UpperLeg"].head_local.copy()
            K = B[f"J_Bip_{s}_LowerLeg"].head_local.copy()
            A = B[f"J_Bip_{s}_Foot"].head_local.copy()
            T = B[f"J_Bip_{s}_ToeBase"].head_local.copy()
            g[s] = {"H": H, "K": K, "A": A, "T": T, "l1": (K - H).length, "l2": (A - K).length,
                    "F": Vector(((A.x + T.x) / 2, (A.y + T.y) / 2, 0.0))}
        _GEO[key] = g
    return _GEO[key]


def speed(name):
    p = GAITS[name]
    return p["step"] * p["cadence"]


def phase(name, tt):
    """左足の位相（0〜1）"""
    return (tt * GAITS[name]["cadence"] / 2 + PHASE0) % 1.0


def mid_swing(name, tt):
    """tt にいちばん近い、片方の足が宙の真ん中（床の足の横を通る所）に来る時刻。止まる時刻に使う"""
    p = GAITS[name]
    c = p["cadence"]
    # 左足の宙の真ん中は位相 (1 + stance) / 2、右足はそこから半周期ずれる
    m = ((1 + p["stance"]) / 2 - PHASE0) % 0.5
    k = round(tt * c - 2 * m)
    return (2 * m + k) / c


def _smooth(s):
    """最小躍度の曲線（0〜1、両端で速さも加速度も 0）"""
    s = min(1.0, max(0.0, s))
    return s * s * s * (10 - 15 * s + 6 * s * s)


def foot_state(p, phi, c0):
    """片足の位相 phi（0 で着く）での、床の点の前後（y）・床からの高さ・宙の割合（床なら -1）・足の甲の傾き（度、+ はかかとが上がる）・
    「どれだけ床から離れかけているか」（0〜1、床の足を決めるのに使う）"""
    st = p["stance"]
    half = st * p["step"]                 # 床に着いている間に体に対して動く距離の半分（2 * stance * step の半分）
    if phi < st:
        u = phi / st
        y = c0 - half + 2 * half * u      # 前（-Y）で着き、体が進むにつれて後ろへ
        pitch = 0.0
        if p["toe_up"] > 0 and u < 0.12:  # 着いた直後: 上げていたつま先を下ろす
            pitch = -p["toe_up"] * (1 - _smooth(u / 0.12))
        off = 0.0
        if p["heel_off"] > 0 and u > 0.85:    # 離れる前: かかとを上げる（つま先の付け根を軸に回す）
            off = (u - 0.85) / 0.15
            pitch = p["heel_off"] * _smooth(off)
        return y, 0.0, -1.0, pitch, off
    s = (phi - st) / (1 - st)
    y = c0 + half - 2 * half * _smooth(s)
    z = p["lift"] * math.sin(math.pi * s)
    pitch = 0.0
    if p["heel_off"] > 0 and s < 0.4:
        pitch = p["heel_off"] * (1 - _smooth(s / 0.4))
    if p["toe_up"] > 0 and s > 0.75:      # 前へ出る終わり: つま先を上げる
        pitch = -p["toe_up"] * _smooth((s - 0.75) / 0.25)
    return y, z, s, pitch, 1.0


def place_foot(g, s, x, y, z, yaw, pitch):
    """休みの足を、傾け（かかとを上げる時はつま先の付け根、つま先を上げる時はかかとを軸に）、向きを変え、床の点 (x, y) へ動かして z 上げる。
    足首とつま先の付け根の位置と、足の回転（休みからの、アーマチュアの空間での回転）を返す"""
    A0, T0, F0 = g[s]["A"], g[s]["T"], g[s]["F"]
    piv = Vector((T0.x, T0.y, 0.0)) if pitch >= 0 else Vector((A0.x, A0.y + 0.03, 0.0))
    Rp = Quaternion(Vector((1, 0, 0)), math.radians(pitch))
    Ry = Quaternion(Vector((0, 0, 1)), math.radians(yaw))

    def P(v):
        q = piv + Rp @ (v - piv)
        q = F0 + Ry @ (q - F0)
        return q + Vector((x - F0.x, y - F0.y, z))
    return P(A0), P(T0), Ry @ Rp, Ry


def leg_ik(g, s, Hj, A, kdir):
    """腰の関節 Hj から足首 A へ、膝を kdir の向きへ曲げて届かせる。膝の位置と、実際に届いた足首を返す（遠すぎる時は伸び切る）"""
    l1, l2 = g[s]["l1"], g[s]["l2"]
    dv = A - Hj
    d = min(dv.length, l1 + l2 - 1e-5)
    u = dv.normalized()
    a = (l1 * l1 - l2 * l2 + d * d) / (2 * d)
    h = math.sqrt(max(0.0, l1 * l1 - a * a))
    kp = kdir - u * kdir.dot(u)
    kp.normalize()
    return Hj + u * a + kp * h, Hj + u * d


_STAND = None


def _stand_pose():
    global _STAND
    if _STAND is None:
        _STAND = anim.pose_q(rig.stand())
    return _STAND


def pose(key, name, tt):
    """組んだ歩きの tt 秒（繰り返す）の姿勢。({骨: L}, 腰の頭の位置, 左右の床の点 (2, 2), 左右の「床から離れている度合い」 (2,))"""
    p = GAITS[name]
    g = geo(key)
    phL = phase(name, tt)
    c0 = g["L"]["F"].y - C0_FWD
    HP0 = g["hips"]
    # 腰: 床の足の側へ寄り（2 歩に 1 回）、床の足の真上で高く、両足が着く所で低い（1 歩に 1 回）
    x = p["sway"] / 2 * math.cos(2 * math.pi * (phL - 0.3))
    z = HP0.z - p["drop"] + p["bob"] / 2 * (math.cos(4 * math.pi * (phL - 0.3)) - 1)
    hp = Vector((x, HP0.y, z))
    # 骨盤: 前へ出る足の側の腰が前へ（上から見て回る）、宙の足の側の腰がわずかに下がる
    yaw_p = -p["pelvis_yaw"] / 2 * math.cos(2 * math.pi * phL)
    roll_p = -p["pelvis_roll"] / 2 * math.cos(2 * math.pi * (phL - 0.3))
    Dh = rig.chain(("y", roll_p), ("z", yaw_p))
    bones = dict(_stand_pose())
    bones["J_Bip_C_Hips"] = Dh
    # 胸は骨盤と逆へ回し、肩の向きを保つ。前かがみは少しだけ
    lean_s, lean_n = p["lean"]
    bones["J_Bip_C_Spine"] = rig.chain(("y", -0.7 * roll_p), ("z", -0.6 * yaw_p), ("x", lean_s))
    bones["J_Bip_C_Chest"] = rig.chain(("z", -0.4 * yaw_p))
    bones["J_Bip_C_Neck"] = rig.chain(("x", lean_n))
    pts = np.zeros((2, 2))
    hz = np.zeros(2)
    for i, (s, sg) in enumerate((("L", 1), ("R", -1))):
        phi = phL if s == "L" else (phL - 0.5) % 1.0
        y, lz, sw, pitch, off = foot_state(p, phi, c0)
        fx = sg * p["gap"] / 2
        if sw >= 0:
            fx -= sg * p["inward"] * math.sin(math.pi * sw)       # 床の足の横を通る時は内へ寄せる
        yaw = -sg * p["toe_in"]                                   # つま先を内へ
        A, T, Df, Dyaw = place_foot(g, s, fx, y, lz, yaw, pitch)
        Hj = hp + Dh @ (g[s]["H"] - HP0)
        kdir = Dyaw @ Vector((0, -1, 0)) + Vector((-sg * p["knee_in"], 0, 0))
        K, Ar = leg_ik(g, s, Hj, A, kdir)
        T = T + (Ar - A)
        H0, K0, A0 = g[s]["H"], g[s]["K"], g[s]["A"]
        Dup = (K0 - H0).rotation_difference(K - Hj)
        Dlo = (Dup @ (A0 - K0)).rotation_difference(Ar - K) @ Dup
        bones[f"J_Bip_{s}_UpperLeg"] = Dh.inverted() @ Dup
        bones[f"J_Bip_{s}_LowerLeg"] = Dup.inverted() @ Dlo
        bones[f"J_Bip_{s}_Foot"] = Dlo.inverted() @ Df
        # かかとを上げる時は、指を床に沿わせる（足の甲だけ傾ける）
        bones[f"J_Bip_{s}_ToeBase"] = Df.inverted() @ Dyaw if pitch > 0 else Quaternion()
        pts[i] = ((Ar.x + T.x) / 2, (Ar.y + T.y) / 2)
        hz[i] = (0.03 + lz) if sw >= 0 else 0.02 * off
    return bones, hp, pts, hz
