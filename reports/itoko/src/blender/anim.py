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
    return bones, hips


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
