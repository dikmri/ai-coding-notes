# 動きの部品: 人の動きの記録（data/motion-bn1.js）を Blender の骨へ戻す、表情の部品、姿勢を混ぜる道具
import bpy, base64, json, math, os, re
import numpy as np
from mathutils import Quaternion, Vector, Matrix

import rig

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", ".."))

# VRM の人の骨の名前 → VRoid の骨の名前
HUMAN = {
    "hips": "J_Bip_C_Hips", "spine": "J_Bip_C_Spine", "chest": "J_Bip_C_Chest", "upperChest": "J_Bip_C_UpperChest",
    "neck": "J_Bip_C_Neck", "head": "J_Bip_C_Head",
}
for side, s in (("left", "L"), ("right", "R")):
    for a, b in (("Shoulder", "Shoulder"), ("UpperArm", "UpperArm"), ("LowerArm", "LowerArm"), ("Hand", "Hand"),
                 ("UpperLeg", "UpperLeg"), ("LowerLeg", "LowerLeg"), ("Foot", "Foot"), ("Toes", "ToeBase")):
        HUMAN[side + a] = f"J_Bip_{s}_{b}"

_clips = None


def clips():
    """data/motion-bn1.js を読み、{名前: {"fps", "rot": (n, B, 4) の glTF の局所回転, "hips": (n, 3) の glTF の位置, "bones"}}"""
    global _clips
    if _clips is not None:
        return _clips
    src = open(os.path.join(REPO, "data", "motion-bn1.js"), encoding="utf-8").read()
    js = src[src.index("] = {") + 4: src.rindex("};") + 1]
    M = json.loads(js)
    raw = base64.b64decode(M["bin"])
    out = {}
    for c in M["clips"]:
        r = c["rot"]
        rot = np.frombuffer(raw, dtype=np.int16, count=r["n"], offset=r["o"]).astype(np.float64) / 32767
        n = c["frames"]
        rot = rot.reshape(n, -1, 4)
        h = c["hips"]
        hq = np.frombuffer(raw, dtype=np.uint16, count=h["n"], offset=h["o"]).astype(np.float64).reshape(n, 3)
        lo, hi = np.array(h["min"]), np.array(h["max"])
        hips = lo + hq / 65535 * (hi - lo)
        out[c["name"]] = {"fps": c["fps"], "rot": rot, "hips": hips, "bones": M["bones"], "n": n}
    _clips = out
    return out


def _slerp(a, b, t):
    d = float(np.dot(a, b))
    if d < 0:
        b = -b
        d = -d
    if d > 0.9995:
        q = a + (b - a) * t
        return q / np.linalg.norm(q)
    th = math.acos(d)
    s = math.sin(th)
    return a * math.sin((1 - t) * th) / s + b * math.sin(t * th) / s


def clip_pose(name, t, loop=True):
    """記録の t 秒の姿勢: ({VRoid の骨: Blender の軸の L}, glTF の腰の位置)"""
    c = clips()[name]
    f = t * c["fps"]
    n = c["n"]
    if loop:
        f = f % (n - 1)
    f = min(max(f, 0), n - 1.0001)
    i = int(f)
    u = f - i
    bones = {}
    for k, hb in enumerate(c["bones"]):
        g = _slerp(c["rot"][i, k], c["rot"][i + 1, k], u)       # x, y, z, w
        if hb not in HUMAN:
            continue
        bones[HUMAN[hb]] = rig.from_gltf((g[0], g[1], g[2], g[3]))
    hips = c["hips"][i] * (1 - u) + c["hips"][i + 1] * u
    if name == "walk" and MODEST_WALK:
        bones, hips = modest(bones, hips)
    return bones, hips


# ---- 控えめな歩き（2026-12-03 作者の指摘「歩き方がセクシーすぎる。和服に袴の女性は腕をブンブン振って歩かない」）
# 元の記録は walk_feminine（腰を左右に振り、腕を外へ開いて振る）。調べた決まり（MyWiki の meiji-manners.md 節 5）に合わせ、
# 骨ごとに「1 周期の平均の姿勢からのずれ」を縮める。腕は平均の代わりに立ち姿の腕（体に沿わせ、手は腿の前）を中心にする。
# 歩幅は脚の振れを縮めると短くなる。進む距離は足の床の点から積む（scene7.walking・turn_walk_path）ので、足は滑らない
MODEST_WALK = True
MODEST = {
    "J_Bip_C_Hips": 0.35, "J_Bip_C_Spine": 0.3, "J_Bip_C_Chest": 0.3, "J_Bip_C_UpperChest": 0.3,
    "J_Bip_C_Neck": 0.5, "J_Bip_C_Head": 0.5,
    "Shoulder": 0.3, "UpperArm": 0.15, "LowerArm": 0.2, "Hand": 0.3,
    # 脚: 畳の上の決まり（歩幅 4〜5 割、足を上げる高さ 2 割以下。MyWiki の meiji-manners.md 節 1-5）に近づけた。
    # 0.7・0.75 では後ろの足首が 10.5cm 上がり、足袋の裏が袴の後ろから見えた（2026-12-03 作者の指摘）。速さは 0.3m/秒ほど
    "UpperLeg": 0.6, "LowerLeg": 0.4, "Foot": 0.6, "ToeBase": 0.6,
}
MODEST_HIPS = (0.35, 0.6)          # 腰の位置の左右・上下の揺れ
MODEST_LEAN = {"J_Bip_C_Spine": 3.0, "J_Bip_C_Neck": 2.0}     # 少し前かがみ（度、x が前へ曲げる向き）
MODEST_ABDUCT = 2.0                # 股を外へ開く（度）。左右の足の間隔を 5 cm から 10 cm へ（決まりは 8〜12 cm。体の中心線をまたがない）
MODEST_FOOT_PITCH = (-15.0, 12.0)     # 立ち姿からの足の甲の傾き（度）。- はつま先が上がる（かかとで着く時）、+ はかかとが上がる
_modest = None


_FOOT_REST = {}


def _foot_rest(sd):
    """休みの姿勢の、足首からつま先への向き（アーマチュアの空間）と、その下向きの傾き（度）。2 人ともほぼ同じなので政子で測る"""
    if sd not in _FOOT_REST:
        B = bpy.data.objects["arm_masako"].data.bones
        v = (B[f"J_Bip_{sd}_ToeBase"].head_local - B[f"J_Bip_{sd}_Foot"].head_local).normalized()
        _FOOT_REST[sd] = (v, math.degrees(math.atan2(-v.z, v.xy.length)))
    return _FOOT_REST[sd]


def _mean_q(qs):
    a = np.array([[q.w, q.x, q.y, q.z] for q in qs])
    a[a @ a[0] < 0] *= -1
    m = a.mean(0)
    return Quaternion(m / np.linalg.norm(m))


def _modest_base():
    """記録の骨ごとの平均の姿勢と、腰の位置の平均。腕は立ち姿の腕を中心にする"""
    global _modest
    if _modest is not None:
        return _modest
    c = clips()["walk"]
    _modest_raw_mean("J_Bip_C_Hips")
    mean = dict(_raw_mean)
    stand = pose_q(rig.stand())
    for b in list(mean):
        if any(p in b for p in ("Shoulder", "UpperArm", "LowerArm", "Hand")) and "_C_" not in b:
            mean[b] = stand.get(b, Quaternion())
    fingers = {b: q for b, q in stand.items() if any(f in b for f in rig.FINGERS)}
    _modest = (mean, c["hips"][:-1].mean(0), fingers)
    return _modest


def _scale_of(b):
    if b in MODEST:
        return MODEST[b]
    for k, v in MODEST.items():
        if b.endswith("_" + k):
            return v
    return 1.0


def modest(bones, hips):
    mean, hm, fingers = _modest_base()
    out = {}
    for b, q in bones.items():
        m = mean.get(b)
        s = _scale_of(b)
        if m is None or s == 1.0:
            out[b] = q
            continue
        # ずれは記録の平均から測り、中心（腕は立ち姿）に縮めて掛け直す
        m0 = _modest_raw_mean(b)
        d = q @ m0.inverted()
        out[b] = Quaternion().slerp(d, s) @ m
    for b, deg in MODEST_LEAN.items():
        out[b] = rig.chain(("x", deg)) @ out.get(b, Quaternion())
    if MODEST_ABDUCT:
        out["J_Bip_L_UpperLeg"] = rig.chain(("y", MODEST_ABDUCT)) @ out["J_Bip_L_UpperLeg"]      # 測って向きを確かめた
        out["J_Bip_R_UpperLeg"] = rig.chain(("y", -MODEST_ABDUCT)) @ out["J_Bip_R_UpperLeg"]
    # 足の甲の傾き（前後）を抑える。元の記録は足を蹴り上げ、宙の足のつま先がほぼ真下を向く（袴の裾から足袋の上の切り口が
    # 見えた）。腰から足首までの回転を順に掛けて足の向きを求め、立ち姿からの傾きを MODEST_FOOT_PITCH の範囲へ足首で戻す
    if MODEST_FOOT_PITCH:
        lo, hi = MODEST_FOOT_PITCH
        Dh = out.get("J_Bip_C_Hips", Quaternion())
        for sd in "LR":
            vr, p0 = _foot_rest(sd)
            Dk = Dh @ out[f"J_Bip_{sd}_UpperLeg"] @ out[f"J_Bip_{sd}_LowerLeg"]
            v = Dk @ out[f"J_Bip_{sd}_Foot"] @ vr
            pitch = math.degrees(math.atan2(-v.z, v.xy.length))
            want = min(max(pitch, p0 + lo), p0 + hi)
            if abs(want - pitch) > 0.01 and v.xy.length > 1e-6:
                h = Vector((v.x, v.y, 0)).normalized()
                w = math.radians(want)
                v2 = h * math.cos(w) - Vector((0, 0, math.sin(w)))
                C = v.rotation_difference(v2)
                out[f"J_Bip_{sd}_Foot"] = Dk.inverted() @ C @ Dk @ out[f"J_Bip_{sd}_Foot"]
    out.update(fingers)
    h = np.array(hips, dtype=np.float64)
    h[0] = hm[0] + (h[0] - hm[0]) * MODEST_HIPS[0]
    h[1] = hm[1] + (h[1] - hm[1]) * MODEST_HIPS[1]
    return out, h


_raw_mean = None


def _modest_raw_mean(b):
    """記録そのものの平均（腕も記録の平均）。ずれを測る基準"""
    global _raw_mean
    if _raw_mean is None:
        c = clips()["walk"]
        frames = []
        for f in range(c["n"] - 1):
            g = c["rot"][f]
            frames.append({HUMAN[hb]: rig.from_gltf(tuple(g[k])) for k, hb in enumerate(c["bones"]) if hb in HUMAN})
        _raw_mean = {bb: _mean_q([fr[bb] for fr in frames]) for bb in frames[0]}
    return _raw_mean[b]


def walk_cycle():
    """歩く記録の 1 歩きの周期（秒）と、1 秒に進む距離（glTF の -Z）"""
    c = clips()["walk"]
    h = c["hips"]
    dur = (c["n"] - 1) / c["fps"]
    speed = (h[0, 2] - h[-1, 2]) / dur
    return dur, speed


# ---- 表情: VRoid の顔の部品ごとの形（眉・目・口）。図鑑の書き出しで使えるよう、表情の組（blend shape group）にもする ----
PARTS = ["BRW_Sorrow", "BRW_Joy", "BRW_Surprised", "BRW_Fun", "BRW_Angry", "EYE_Joy", "EYE_Sorrow", "EYE_Surprised",
         "MTH_Joy", "MTH_Sorrow", "MTH_Fun", "MTH_Surprised", "MTH_Up", "MTH_Down", "EYE_Close"]


def face_obj(key):
    return bpy.data.objects[f"{key}_Face"]


def shape_name(key, part):
    """部品の名前（大文字・小文字は問わない）から、顔の形のキーの名前を探す"""
    want = ("fcl_" + part).lower()
    for kb in face_obj(key).data.shape_keys.key_blocks:
        if kb.name.lower().endswith(want):
            return kb.name
    return None


def add_part_groups(key):
    """表情の組に、部品ごとの組（名前は part の小文字）を足す。すでにあれば作り直さない"""
    arm = bpy.data.objects["arm_" + key]
    bsm = arm.data.vrm_addon_extension.vrm0.blend_shape_master
    have = {g.name for g in bsm.blend_shape_groups}
    added = []
    for p in PARTS:
        nm = p.lower()
        if nm in have or p == "EYE_Close":
            continue
        sk = shape_name(key, p)
        if sk is None:
            continue
        g = bsm.blend_shape_groups.add()
        g.name = nm
        g.preset_name = "unknown"
        b = g.binds.add()
        b.mesh.mesh_object_name = face_obj(key).name
        b.index = sk
        b.weight = 1.0
        added.append(nm)
    return added


def set_face(key, w):
    """Blender の確かめ用: 部品の重み {part の小文字: 0..1} と口 {a,i,u,e,o} を形のキーへ入れる"""
    kbs = face_obj(key).data.shape_keys.key_blocks
    for kb in kbs:
        if "Fcl_" in kb.name and kb.name != kbs[0].name:
            kb.value = 0.0
    for part, v in w.items():
        nm = {"a": "MTH_A", "i": "MTH_I", "u": "MTH_U", "e": "MTH_E", "o": "MTH_O", "blink": "EYE_Close"}.get(part, part.upper())
        sk = shape_name(key, nm)
        if sk:
            kbs[sk].value = max(0.0, min(1.0, v))


# ---- 姿勢の混ぜ方 ----
def blend(a, b, t):
    """2 つの姿勢 {骨: Quaternion} を t で混ぜる"""
    out = {}
    for k in set(a) | set(b):
        qa = a.get(k, Quaternion())
        qb = b.get(k, Quaternion())
        out[k] = qa.slerp(qb, t)
    return out


def pose_q(pose):
    """rig の姿勢の辞書（左だけ書く）を、左右そろった {骨: Quaternion} にする"""
    out = {}
    for name, rots in pose["bones"].items():
        L = rig.chain(*rots) if not isinstance(rots, Quaternion) else rots
        out[name] = L
        mn = rig.mirror_name(name)
        if mn != name and mn not in pose["bones"]:
            out[mn] = rig.mirror_q(L)
    return out


def ease(x):
    x = max(0.0, min(1.0, x))
    return x * x * (3 - 2 * x)


def ramp(t, a, b):
    """t が a から b へ進む間に 0 から 1 へ（なめらか）"""
    if b <= a:
        return 1.0 if t >= b else 0.0
    return ease((t - a) / (b - a))
