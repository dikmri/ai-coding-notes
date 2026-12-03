# いとこ同志 場面 7 の演出: 時刻 t（秒）を渡すと、その瞬間の場面の状態（人の置き場所と姿勢・手・表情・視線、カメラ、小道具、光）を返す。
# Blender の確かめ（apply）とプレーヤーへの書き出し（export.py）が、同じこの関数を使う。キーフレームは打たない。
#
# 座標は Blender の世界（X = 東、Y = 北、Z = 上、部屋の床が 0）。人の「局所」は、その人の足もとを原点に -Y が前、+X が左。
import bpy, json, math, os, wave
from mathutils import Quaternion, Vector, Matrix

import rig, anim, costume
from anim import ramp, ease

FPS = 24
VOICE_DIR = r"H:\test\yuri-anime\voice\s7"
CUTS_JSON = os.path.join(os.path.dirname(__file__), "..", "cuts", "scene7.json")
KEYS = ("yoshiko", "masako")

# 使う声（語尾が切れた最初の合成は使わない）
VOICE_FILE = {"7-01": "7-01-1-narr-b", "7-02": "7-02-1-narr", "7-05": "7-05-1-masako", "7-06": "7-06-1-narr",
              "7-07": "7-07-1-masako", "7-08": "7-08-1-yoshiko", "7-09": "7-09-1-narr", "7-10": "7-10-1-yoshiko",
              "7-11": "7-11-1-narr", "7-12": "7-12-1-narr-c", "7-13": "7-13-1-narr-b", "7-14": "7-14-1-narr"}
# 声のないカットの長さ、声の前後の間（秒）
FIXED = {"7-03": 5.5, "7-04": 8.5}
LEAD = {"7-01": 1.5, "7-14": 1.5, "7-12": 1.0}
TAIL = {"7-14": 4.5, "7-01": 1.2, "7-07": 1.2, "7-11": 1.6, "7-12": 1.2}

# 席（部屋の中）
Y_SEAT = Vector((0.95, -0.30, 0.0))
M_SEAT = Vector((0.15, -0.30, 0.0))
MID = (Y_SEAT + M_SEAT) / 2
EXT = Vector((40.0, 0.0, 0.0))           # 外観の原点
SHOJI_OPEN = 0.55                         # 入り口の障子を開ける幅


def wav_len(name):
    w = wave.open(os.path.join(VOICE_DIR, name + ".wav"))
    return w.getnframes() / w.getframerate()


_timeline = None


def timeline():
    """[{id, start, dur, voice: {name, at, len, who}|None}]（秒）"""
    global _timeline
    if _timeline:
        return _timeline
    spec = json.load(open(CUTS_JSON, encoding="utf-8"))
    out = []
    t = 0.0
    for c in spec["cuts"]:
        cid = c["id"]
        v = None
        if cid in VOICE_FILE:
            ln = wav_len(VOICE_FILE[cid])
            lead = LEAD.get(cid, 0.7)
            dur = lead + ln + TAIL.get(cid, 1.0)
            v = {"name": VOICE_FILE[cid], "at": lead, "len": ln, "who": c["lines"][0]["who"], "text": c["lines"][0]["text"]}
        else:
            dur = FIXED[cid]
        dur = round(dur * FPS) / FPS
        out.append({"id": cid, "start": t, "dur": dur, "voice": v})
        t += dur
    _timeline = out
    return out


def total():
    tl = timeline()
    return tl[-1]["start"] + tl[-1]["dur"]


def cut_at(t):
    for c in timeline():
        if t < c["start"] + c["dur"]:
            return c
    return timeline()[-1]


# ---------------------------------------------------------------- 姿勢の部品（局所、左だけ書けば右は鏡）
def hips_rest(key):
    return bpy.data.objects["arm_" + key].data.bones["J_Bip_C_Hips"].head_local.copy()


def kneel_z(key):
    B = bpy.data.objects["arm_" + key].data.bones
    ul, ll = B["J_Bip_L_UpperLeg"].head_local, B["J_Bip_L_LowerLeg"].head_local
    return (ll - ul).length + (B["J_Bip_C_Hips"].head_local.z - ul.z) + 0.05


def P_seiza(key, lean=4):
    return anim.pose_q(rig.seiza(hips_z=costume.seiza_hips_z(key), lean=lean))


def P_stand():
    return anim.pose_q(rig.stand())


def P_kneel():
    p = rig.seiza()
    b = p["bones"]
    b["J_Bip_L_UpperLeg"] = [("x", -4), ("y", -2)]
    b["J_Bip_L_LowerLeg"] = [("x", 92)]
    b["J_Bip_L_Foot"] = [("x", 40)]
    return anim.pose_q(p)


def add(pose, extra):
    """姿勢 pose の骨に、追加の回転（親の空間で後から掛ける）を足す。extra = {骨: [(軸, 度), ...]}（左右は書いたとおり）"""
    out = dict(pose)
    for b, rots in extra.items():
        out[b] = rig.chain(*rots) @ out.get(b, Quaternion())
    return out


def mirror_extra(extra):
    """左の骨だけ書いた追加の回転を、右にも鏡で入れる"""
    out = dict(extra)
    for b, rots in extra.items():
        mb = rig.mirror_name(b)
        if mb != b and mb not in extra:
            out[mb] = rots  # 下の add_m で鏡にする
    return out


def add_m(pose, extra):
    out = dict(pose)
    for b, rots in extra.items():
        q = rig.chain(*rots)
        out[b] = q @ out.get(b, Quaternion())
        mb = rig.mirror_name(b)
        if mb != b and mb not in extra:
            out[mb] = rig.mirror_q(q) @ out.get(mb, Quaternion())
    return out


# 手の向き（局所の世界の軸。T ポーズの左手は +X を指し、手のひらは下）
def H_lap(s):
    return rig.hand_rot_lap(s)


def H_floor(s):
    return rig.q("z", -95 if s == "L" else 95)


def H_hold(s):
    """紙を両手で持つ: 指先は前で少し上、手のひらは内向き"""
    qq = rig.chain(("z", -90), ("y", 90), ("x", -30))
    return qq if s == "L" else rig.mirror_q(qq)


def H_cover(s):
    """相手の手を包む: 手のひらは下、指先は前で少し内"""
    return rig.q("z", -80 if s == "L" else 80)


def H_toss(s):
    """お手玉を受ける: 手のひらは上、指先は前"""
    qq = rig.chain(("z", -90), ("y", 180))
    return qq if s == "L" else rig.mirror_q(qq)


# ---------------------------------------------------------------- 状態
def blank_char():
    return {"visible": False, "pos": Vector(), "yaw": 0.0, "pose": {}, "hips": None, "ik": {}, "pole": {},
            "hakama": "seiza", "face": {}, "look": None, "head_extra": (0.0, 0.0, 0.0)}


class State:
    def __init__(self, t):
        self.t = t
        c = cut_at(t)
        self.cut = c["id"]
        self.ct = t - c["start"]
        self.dur = c["dur"]
        self.chars = {k: blank_char() for k in KEYS}
        self.cam = (Vector((0, -3, 1.2)), Vector((0, 0, 1)), 35.0)
        self.lens = {"focus": None, "fstop": 2.8, "roll": 0.0}
        self.props = {}             # 名前 → (Matrix, 見せるか)
        self.shoji = {}             # 障子の番号 → 東へずらす量
        self.light = "day"


def seated(st, key, pos, yaw, lean=4):
    ch = st.chars[key]
    ch["visible"] = True
    ch["pos"] = Vector(pos)
    ch["yaw"] = yaw
    ch["pose"] = P_seiza(key, lean)
    ch["hips"] = Vector((0, 0, costume.seiza_hips_z(key)))
    ch["hakama"] = "seiza"
    hz = costume.seiza_hips_z(key)
    for s, sg in (("L", 1), ("R", -1)):
        ch["ik"][s] = (Vector((sg * 0.05, -0.20, hz + 0.02)), H_lap(s), 1.0)
        ch["pole"][s] = Vector((sg * 0.40, 0.25, hz + 0.25))
    return ch


def standing(st, key, pos, yaw):
    ch = st.chars[key]
    ch["visible"] = True
    ch["pos"] = Vector(pos)
    ch["yaw"] = yaw
    ch["pose"] = P_stand()
    ch["hips"] = None
    ch["hakama"] = "stand"
    ch["ik"] = {}
    return ch


# 歩く記録をそのまま当てると、体のいちばん低い点が床から平均 2.0 cm 浮く（立ち姿は 0.5 cm）。記録の人とモデルの
# 脚の長さの割合が違うため。腰をこの分だけ下げる（2026-12-03 に 69 コマで測った）
WALK_SINK = 0.015


def walking(st, key, start, yaw, t, speed_scale=1.0):
    """歩く記録で歩く。start から yaw の向きへ、記録の歩幅で進む。足もとの位置を返す"""
    ch = st.chars[key]
    ch["visible"] = True
    ch["yaw"] = yaw
    ch["hakama"] = "stand"
    ch["ik"] = {}
    k = hips_rest(key).z / 0.8794            # 記録の人（腰の高さ 0.879m）との背の比
    bones, hg = anim.clip_pose("walk", t * speed_scale, loop=True)
    c = anim.clips()["walk"]
    cyc = (c["n"] - 1) / c["fps"]
    loops = math.floor(t * speed_scale / cyc)
    fwd0 = c["hips"][0, 2]
    dist = (fwd0 - hg[2]) + loops * (fwd0 - c["hips"][-1, 2])
    ch["pose"] = bones
    # 腰: 前へ進む分は足もとの位置へ回し、腰には上下と左右の揺れだけ残す
    hb = Vector((-hg[0], -0.007, hg[1])) * k - Vector((0, 0, WALK_SINK))
    ch["hips"] = hb
    f = Vector((math.sin(math.radians(yaw)), -math.cos(math.radians(yaw)), 0))
    ch["pos"] = Vector(start) + f * dist * k
    return ch


def walk_dist(key, t):
    """歩く記録で t 秒歩いたときに進む距離（その人の背に合わせる）"""
    c = anim.clips()["walk"]
    k = hips_rest(key).z / 0.8794
    cyc = (c["n"] - 1) / c["fps"]
    loops = math.floor(t / cyc)
    _, hg = anim.clip_pose("walk", t, loop=True)
    return ((c["hips"][0, 2] - hg[2]) + loops * (c["hips"][0, 2] - c["hips"][-1, 2])) * k


def stop_walk(st, key, start, yaw, t_walk, t_stop, t, stop_pose=None):
    """t_walk 秒歩いて止まる。止まる所は t_walk の位置、止まり方は 0.6 秒で立ち姿へ混ぜる"""
    if t < t_walk:
        return walking(st, key, start, yaw, t)
    ch = walking(st, key, start, yaw, t_walk)
    w = ramp(t, t_walk, t_walk + 0.6)
    ch["pose"] = anim.blend(ch["pose"], stop_pose or P_stand(), w)
    ch["hips"] = ch["hips"].lerp(Vector((0, -0.007, hips_rest(key).z)), w)
    return ch


# ---- 曲がりながら歩く（2026-12-03 作者の指摘「その場で滑るように回る。人は歩きながら横を向く」）
# 動きの記録に曲がる歩きは無いので、まっすぐの歩きの記録から作る。床に着いている足を動かさず、その足を軸に体を回して
# 足もとの位置を積む（足が滑らない）。頭は体より先に、胸は腰より少し先に新しい向きへ向ける（turn_lead）
_FOOT = {}
_PATH = {}


def foot_table(key):
    """歩く記録の各コマの、左右の足の「床に着く点」（足首とつま先の中点、アーマチュアの空間の xy）と、
    その高さ（足首とつま先の z の和）。向き 0・足もと (0,0) に置き、Blender で骨を当てて測る（1 回だけ）"""
    if key in _FOOT:
        return _FOOT[key]
    import numpy as np
    arm = _arm(key)
    c = anim.clips()["walk"]
    k = hips_rest(key).z / 0.8794
    rig.place(arm, (0, 0, 0), 0)
    for s in "LR":
        rig.ik_influence(arm, 0.0, s)
    pts = np.zeros((c["n"], 2, 2))
    hz = np.zeros((c["n"], 2))
    for f in range(c["n"]):
        bones, hg = anim.clip_pose("walk", f / c["fps"], loop=False)
        rig.reset(arm)
        for b, L in bones.items():
            if b in arm.pose.bones:
                rig.set_local(arm, b, L)
        rig.set_hips(arm, Vector((-hg[0], -0.007, hg[1])) * k - Vector((0, 0, WALK_SINK)))
        bpy.context.view_layer.update()
        for i, s in enumerate("LR"):
            a = arm.matrix_world @ arm.pose.bones[f"J_Bip_{s}_Foot"].head
            o = arm.matrix_world @ arm.pose.bones[f"J_Bip_{s}_ToeBase"].head
            pts[f, i] = ((a.x + o.x) / 2, (a.y + o.y) / 2)
            hz[f, i] = a.z + o.z
    # 立ち姿の左右の足の床の点（止まる時に、床に残す足の位置をここへ寄せる）
    rig.reset(arm)
    for b, L in P_stand().items():
        if b in arm.pose.bones:
            rig.set_local(arm, b, L)
    rig.set_hips(arm, Vector((0, -0.007, hips_rest(key).z)))
    bpy.context.view_layer.update()
    stand = []
    for s in "LR":
        a = arm.matrix_world @ arm.pose.bones[f"J_Bip_{s}_Foot"].head
        o = arm.matrix_world @ arm.pose.bones[f"J_Bip_{s}_ToeBase"].head
        stand.append(Vector(((a.x + o.x) / 2, (a.y + o.y) / 2, 0)))
    _FOOT[key] = (pts, hz, stand)
    return _FOOT[key]


def foot_at(key, tt):
    """歩く記録の tt 秒（繰り返す）の、左右の足の床の点と高さ"""
    pts, hz, _ = foot_table(key)
    c = anim.clips()["walk"]
    f = (tt * c["fps"]) % (c["n"] - 1)
    i = int(f)
    u = f - i
    return pts[i] * (1 - u) + pts[i + 1] * u, hz[i] * (1 - u) + hz[i + 1] * u


def _rot2(v, yaw):
    a = math.radians(yaw)
    return Vector((v[0] * math.cos(a) - v[1] * math.sin(a), v[0] * math.sin(a) + v[1] * math.cos(a), 0.0))


def turn_walk_path(key, yaw_fn, t_end, dt=1 / 120):
    """向き yaw_fn(t)（度）で t_end 秒歩いた時の足もとの位置の列（始めは (0,0,0)）。
    床に着いている足（低い方。入れ替えは 1 cm 低くなってから）の床の点を動かさず、そこを軸に体を回す"""
    def at(tt):
        return foot_at(key, tt)

    P = Vector((0.0, 0.0, 0.0))
    p, h = at(0.0)
    sf = 0 if h[0] <= h[1] else 1
    W = P + _rot2(p[sf], yaw_fn(0.0))
    ts, ps = [0.0], [P.copy()]
    t = 0.0
    while t < t_end - 1e-9:
        t = min(t_end, t + dt)
        p, h = at(t)
        y = yaw_fn(t)
        if h[1 - sf] < h[sf] - 0.01:
            sf = 1 - sf
            W = P + _rot2(p[sf], y)
        P = W - _rot2(p[sf], y)
        ts.append(t)
        ps.append(P.copy())
    return ts, ps


def path_at(ts, ps, t):
    if t <= ts[0]:
        return ps[0].copy()
    if t >= ts[-1]:
        return ps[-1].copy()
    dt = ts[1] - ts[0]
    i = min(len(ts) - 2, int((t - ts[0]) / dt))
    u = (t - ts[i]) / (ts[i + 1] - ts[i])
    return ps[i].lerp(ps[i + 1], u)


def turn_lead(pose, yaw_fn, t, lead=0.18):
    """向きを変える途中で、胸を腰より少し先に新しい向きへひねる（背骨の 3 つの骨に分けて）"""
    a = yaw_fn(t + lead) - yaw_fn(t)
    if abs(a) < 0.05:
        return pose
    return add(pose, {"J_Bip_C_Spine": [("z", a * 0.25)], "J_Bip_C_Chest": [("z", a * 0.35)],
                      "J_Bip_C_UpperChest": [("z", a * 0.40)]})


def walk_and_turn(st, key, end, yaw_fn, t_walk, t, stop=0.6, cache=None, start=0.0):
    """yaw_fn の向きで t_walk 秒歩き、stop 秒で立ち姿になって止まる。止まる間は、t_walk に床に着いていた足を
    動かさず（もう一方の足が下りてきて横にそろう）、その足を軸に yaw_fn の残りを回る。止まった後の足もとが end になる"""
    ck = cache or (key, t_walk)
    if ck not in _PATH:
        ts, ps = turn_walk_path(key, yaw_fn, t_walk)
        p, h = foot_at(key, t_walk)
        sf = 0 if h[0] <= h[1] else 1
        p_walk = Vector((p[sf][0], p[sf][1], 0.0))
        W = ps[-1] + _rot2(p_walk, yaw_fn(t_walk))
        _PATH[ck] = (ts, ps, sf, W, p_walk)
    ts, ps, sf, W, p_walk = _PATH[ck]
    p_stand = foot_table(key)[2][sf]
    final = W - _rot2(p_stand, yaw_fn(t_walk + stop + 100.0))
    off = Vector(end) - final
    tw = min(t, t_walk)
    ch = walking(st, key, (0, 0, 0), yaw_fn(tw), tw)
    ch["yaw"] = yaw_fn(t)
    if t < start:
        # 立ち姿から歩き出す: 始めに床に着いている足を動かさず、もう一方の足を持ち上げながら歩く姿勢へ混ぜる
        w0 = ramp(t, 0.0, start)
        p0, h0 = foot_at(key, 0.0)
        f0 = 0 if h0[0] <= h0[1] else 1
        W0 = ps[0] + _rot2(Vector((p0[f0][0], p0[f0][1], 0.0)), yaw_fn(0.0))
        pn, _ = foot_at(key, t)
        loc = foot_table(key)[2][f0].lerp(Vector((pn[f0][0], pn[f0][1], 0.0)), w0)
        ch["pos"] = off + W0 - _rot2(loc, yaw_fn(t))
        ch["pose"] = anim.blend(P_stand(), ch["pose"], w0)
        lift = math.sin(math.pi * w0) * 0.7
        s2 = "LR"[1 - f0]
        ch["pose"] = add(ch["pose"], {f"J_Bip_{s2}_UpperLeg": [("x", -14 * lift)], f"J_Bip_{s2}_LowerLeg": [("x", 30 * lift)]})
        ch["hips"] = Vector((0, -0.007, hips_rest(key).z)).lerp(ch["hips"], w0)
    elif t <= t_walk:
        ch["pos"] = off + path_at(ts, ps, t)
    else:
        w = ramp(t, t_walk, t_walk + stop)
        ch["pose"] = anim.blend(ch["pose"], P_stand(), w)
        # もう一方の足は、姿勢を混ぜるだけだと先に床へ下りて滑るので、途中でひざと股を曲げて持ち上げ、最後に下ろす
        lift = math.sin(math.pi * w)
        s2 = "LR"[1 - sf]
        ch["pose"] = add(ch["pose"], {f"J_Bip_{s2}_UpperLeg": [("x", -9 * lift)], f"J_Bip_{s2}_LowerLeg": [("x", 20 * lift)]})
        ch["hips"] = ch["hips"].lerp(Vector((0, -0.007, hips_rest(key).z)), w)
        ch["pos"] = off + W - _rot2(p_walk.lerp(p_stand, w), yaw_fn(t))
    ch["pos"].z = end[2]
    ch["pose"] = turn_lead(ch["pose"], yaw_fn, t)
    return ch


def look(st, key, target, extra=(0.0, 0.0, 0.0)):
    """target は世界の点か、相手の置き場所が決まった後で計算する関数（lambda）"""
    st.chars[key]["look"] = target if (target is None or callable(target)) else Vector(target)
    st.chars[key]["head_extra"] = extra


def head_pos(key, st):
    """視線の基準（目の高さ）を、置き場所と姿勢から大まかに決める"""
    ch = st.chars[key]
    if ch["hakama"] == "seiza" and ch["hips"] is not None and ch["hips"].z < 0.5:
        h = costume.seiza_hips_z(key) + (1.417 if key == "yoshiko" else 1.352) - hips_rest(key).z + 0.05
    else:
        h = (1.417 if key == "yoshiko" else 1.352) + 0.05
    return ch["pos"] + Vector((0, 0, h))


def face(st, key, **w):
    st.chars[key]["face"] = w


def mixf(a, b, t):
    keys = set(a) | set(b)
    return {k: a.get(k, 0) * (1 - t) + b.get(k, 0) * t for k in keys}


# 表情の組み合わせ（モデルにある部品の重み）。顔のアップで 2 人とも描いて選んだ（2026-12-03）
#   mth_joy は口を大きく開けるので、涙ぐむ・微笑む顔では口を閉じたまま笑う mth_fun / mth_up を使う
#   blink（目を閉じる）は 1.0 にする。芳子は 0.85 だと瞳が細く残る
#   tear（涙をためる）はモデルの部品ではない。描く側（render.mjs）が瞳の光と、瞳の下の側の光る線で見せる
F_NEUTRAL = {}
F_SORROW = {"brw_sorrow": 0.85, "eye_sorrow": 0.55, "mth_sorrow": 0.45, "tear": 0.4}
F_TEARFUL = {"brw_sorrow": 1.0, "eye_sorrow": 0.45, "mth_down": 0.6, "mth_sorrow": 0.2, "tear": 0.8}   # 涙をこらえる
F_APOLOGY = {"blink": 1.0, "brw_sorrow": 1.0, "mth_sorrow": 0.5, "mth_down": 0.35}           # 目を閉じて謝る
F_SURPRISED = {"brw_surprised": 0.6, "eye_surprised": 0.45, "mth_surprised": 0.15}           # 小さく驚く
F_SHAKE = {"brw_sorrow": 0.6, "eye_joy": 0.3, "mth_fun": 0.45, "blink": 0.35, "tear": 0.3}                # 伏し目で、やさしく首を振る
F_GENTLE = {"brw_sorrow": 0.3, "eye_joy": 0.2, "mth_up": 0.6, "mth_fun": 0.2, "tear": 0.3}                # 口を閉じた微笑み
F_JOY_TEARS = {"brw_sorrow": 0.6, "eye_joy": 0.25, "mth_fun": 0.5, "tear": 1.0}            # 涙をためて微笑む（目を細めすぎると涙の光が隠れる）
F_TEARS_CLOSED = {"blink": 1.0, "brw_sorrow": 0.5, "mth_fun": 0.55, "mth_up": 0.2}           # 目を閉じて微笑む
F_JOY = {"brw_joy": 0.5, "eye_joy": 0.6, "mth_fun": 0.7}                                    # 口を閉じて笑う
F_LAUGH = {"brw_joy": 0.55, "eye_joy": 0.7, "mth_joy": 0.45, "mth_fun": 0.4}                # 口を少し開けて笑う（政子）
F_FUN = {"brw_fun": 0.6, "eye_joy": 0.9, "mth_fun": 0.9}                                    # 目を細めて笑う
F_READ = {"eye_joy": 0.1, "mth_up": 0.3, "brw_joy": 0.2}


def cam(st, pos, target, lens, focus=None, fstop=2.8, roll=0.0):
    """カメラ: 置き場所・見る点・焦点距離（mm、撮像面の縦 24mm）。
    focus: "yoshiko" / "masako"（その人の両目の間にピントを合わせる。プレーヤーが骨から決める）、世界の点、距離（m）、None（画面の中心に近い顔）。
    fstop: 絞り（小さいほど背景がぼける）。roll: 画面の傾き（度、+ で左回り）"""
    st.cam = (Vector(pos), Vector(target), lens)
    st.lens = {"focus": focus, "fstop": fstop, "roll": roll}


def cam_frame(st):
    """カメラの向き（四元数）・前・上と、ピントの距離（m、0 = 人の目に合わせる）・合わせる人（0 なし、1 芳子、2 政子）・絞り"""
    pos, tgt, lens = st.cam
    q = (tgt - pos).to_track_quat('-Z', 'Y')
    if st.lens["roll"]:
        q = q @ Quaternion((0, 0, 1), math.radians(st.lens["roll"]))
    R = q.to_matrix()
    fwd = R @ Vector((0, 0, -1))
    f = st.lens["focus"]
    who, dist = 0, 0.0
    if isinstance(f, str):
        who = KEYS.index(f) + 1
    elif isinstance(f, (int, float)):
        dist = float(f)
    elif f is not None:
        dist = max(0.05, (Vector(f) - pos).dot(fwd))
    return {"q": q, "pos": pos, "fwd": fwd, "up": R @ Vector((0, 1, 0)), "lens": lens, "focus": dist, "who": who, "fstop": st.lens["fstop"]}


def fdist(pos, target, point):
    """カメラの前向きに測った、点までの距離（ピントを点から点へ送るとき）"""
    d = (Vector(target) - Vector(pos)).normalized()
    return max(0.05, (Vector(point) - Vector(pos)).dot(d))


def lerpv(a, b, t):
    return Vector(a).lerp(Vector(b), t)


def to_local(st, key, world):
    ch = st.chars[key]
    R = Matrix.Rotation(math.radians(ch["yaw"]), 3, 'Z')
    return R.inverted() @ (Vector(world) - ch["pos"])


def cert_matrix(st, key):
    """修業証書: 芳子の両手の間。紙は 0.30 x 0.22m、顔へ向けて傾ける"""
    ch = st.chars[key]
    L, R = ch["ik"]["L"][0], ch["ik"]["R"][0]
    c = (L + R) / 2 + Vector((0, -0.02, 0.06))
    x = (R - L).normalized()                                 # 紙の横は、持つ人の右へ
    up = Vector((0, -0.55, 1)).normalized()                  # 紙の上の端は向こう（局所 -Y）へ傾き、表は顔の方を向く
    n = x.cross(up).normalized()
    up = n.cross(x).normalized()
    M = Matrix((x, up, n)).transposed().to_4x4()
    M.translation = c
    Ry = Matrix.Rotation(math.radians(ch["yaw"]), 4, 'Z')
    W = Matrix.Translation(ch["pos"]) @ Ry @ M
    return W


# ---------------------------------------------------------------- カットごとの演出
def c701(st, t, d):
    # 引き: 三田家の門から政子が帰ってくる（遠く小さく）。カメラはゆっくり右へ
    start = EXT + Vector((-0.2, -12.5, 0.0))
    ch = stop_walk(st, "masako", start, 180, min(d - 1.5, 9.5), 0, t)
    face(st, "masako", **F_NEUTRAL)
    look(st, "masako", ch["pos"] + Vector((0, 5, 1.3)))
    # 地面すれすれの広角で見上げ、空と雲を大きく入れる。歩いて帰る政子の後ろから、ゆっくり進みながら上がる
    u = ease(t / d)
    cam(st, EXT + lerpv((-7.2, -13.6, 0.55), (-6.2, -12.2, 1.25), u), EXT + lerpv((0.6, -6.2, 3.1), (1.4, -5.0, 2.6), u), 24, focus="masako", fstop=4.0)


def c702(st, t, d):
    # 縁側の廊下: 足もとと袴の裾を低い位置から横に追う。政子は止まり、障子の方を向く
    # 歩きながら障子（北）の方へ曲がり、足をそろえて止まる。止まる 0.7 秒前から曲がり始め、歩き終えた時に 140 度、
    # 足をそろえる間に残りを回す。頭は体より 0.35 秒先に向く（横のずれは約 0.21 m なので、縁側の真ん中寄りを歩く）
    # 歩き終える時刻は、宙の足が床の足の横を通る所（記録の 4.0 秒）。後ろで上がった所で止めると、最後の一歩が袴の外へ大きく出る
    t_walk = 4.0
    yaw_fn = lambda x: 90 + 90 * ramp(x, t_walk - 0.7, t_walk + 0.6)
    ch = walk_and_turn(st, "masako", (-1.50, -1.80, -0.015), yaw_fn, t_walk, t, cache=("masako", "c702"))
    hy = math.radians(yaw_fn(t + 0.35))
    look(st, "masako", ch["pos"] + Vector((2.0 * math.sin(hy), -2.0 * math.cos(hy), 1.25)))
    # 廊下の先から望遠で、床すれすれに。近づく足もとと袴の裾を圧縮して見せる。ピントは足もとを追う
    x = ch["pos"].x
    cp = lerpv((1.25, -1.84, 0.12), (0.95, -1.84, 0.12), ease(t / d))
    cam(st, cp, (-4.0, -1.80, 0.30), 85, focus=Vector((x, -1.80, 0.18)), fstop=2.0)
    st.shoji = {}


def yoshiko_reading(st, t, head_turn=0.0):
    ch = seated(st, "yoshiko", Y_SEAT, 0, lean=8)
    hz = costume.seiza_hips_z("yoshiko")
    sway = 0.008 * math.sin(t * 0.9)
    for s, sg in (("L", 1), ("R", -1)):
        ch["ik"][s] = (Vector((sg * 0.135, -0.30, hz + 0.22 + sway)), H_hold(s), 1.0)
        ch["pole"][s] = Vector((sg * 0.45, 0.10, hz + 0.10))
    st.props["cert"] = (cert_matrix(st, "yoshiko"), True)
    tgt = st.props["cert"][0].translation
    look(st, "yoshiko", tgt, (head_turn, 0, 0))
    face(st, "yoshiko", **F_READ)
    return ch


def c703(st, t, d):
    # 芳子が修業証書を読む。斜め後ろから、ゆっくり寄る。最後に障子の外で政子の影が止まり、障子が開き始める
    yoshiko_reading(st, t, head_turn=-25 * ramp(t, d - 1.0, d - 0.3))
    standing(st, "masako", (-1.62, -1.88, 0.0), 180)     # 7-04 の歩き出しの位置（曲がり方から決まる）とそろえる
    look(st, "masako", Vector((-1.62, 0.0, 1.3)))
    st.shoji[0] = SHOJI_OPEN * ramp(t, d - 0.8, d) * 0.4
    # 芳子の右肩越しに、読んでいる証書の表へゆっくり寄る（手前に髪をぼかして入れる）。最後に障子の方へピントを送る
    u = ease(t / d)
    cp = lerpv((0.55, 0.06, 1.06), (0.62, -0.02, 1.01), u)
    tg = lerpv((1.0, -0.68, 0.52), (0.98, -0.70, 0.55), u)
    cert = st.props["cert"][0].translation
    rack = ramp(t, d - 1.3, d - 0.4)
    cam(st, cp, tg, 50, focus=fdist(cp, tg, cert) * (1 - rack) + fdist(cp, tg, (0.6, -1.35, 0.9)) * rack, fstop=2.0)


def c704(st, t, d):
    # 政子が障子を開けて入り、芳子の前に正座してうつむく。芳子の肩越し
    st.shoji[0] = SHOJI_OPEN * (0.4 + 0.6 * ramp(t, 0.0, 0.8))
    # 芳子: 証書を膝へ下ろし、西（政子の方）へ向き直る
    turn = ramp(t, 1.6, 3.4)
    ch = seated(st, "yoshiko", Y_SEAT, -90 * turn)
    hz = costume.seiza_hips_z("yoshiko")
    lower = ramp(t, 0.8, 1.8)
    for s, sg in (("L", 1), ("R", -1)):
        p_read = Vector((sg * 0.135, -0.30, hz + 0.22))
        p_lap = Vector((sg * 0.12, -0.24, hz + 0.06))
        ch["ik"][s] = (p_read.lerp(p_lap, lower), H_hold(s), 1.0)
        ch["pole"][s] = Vector((sg * 0.45, 0.10, hz + 0.10))
    st.props["cert"] = (cert_matrix(st, "yoshiko"), True)
    face(st, "yoshiko", **mixf(F_READ, F_NEUTRAL, lower))
    # 政子: 敷居をまたいで入り、歩きながら芳子の方へ曲がって、席の横で止まる。座る
    # 曲がり方は、始めの位置が障子の前（-1.52, -1.85）に来る組を 400 通りから選んだ（ずれ 3.6 cm、敷居は x = -1.49 で越える）
    c = M_SEAT + Vector((-0.02, 0.0, 0.0))
    t1, t3 = 0.75, 4.65                            # 歩き出し、席に着く（止まり終わる）。歩き終えは記録の 3.3 秒（宙の足が横を通る所）
    tw = (t3 - t1) - 0.6
    yaw_fn = lambda x: 180 - 65 * ramp(x, 0.6, 1.5) - 25 * ramp(x, tw - 0.3, tw + 0.6)
    if t < t3:
        # 立ち姿から 0.3 秒で歩き出す（walk_and_turn の start）。歩き出す前は、その始めの姿のまま待つ
        ch = walk_and_turn(st, "masako", c, yaw_fn, tw, max(0.0, t - t1), cache=("masako", "c704"), start=0.3)
    else:
        # 立ち姿 → 膝立ち → 正座
        k = ramp(t, t3, t3 + 0.9)
        k2 = ramp(t, t3 + 0.9, t3 + 1.8)
        ch = seated(st, "masako", c, 90)
        st_h = hips_rest("masako").z
        kz = kneel_z("masako")
        sz = costume.seiza_hips_z("masako")
        if k2 <= 0:
            ch["pose"] = anim.blend(P_stand(), P_kneel(), k)
            ch["hips"] = Vector((0, -0.007 + 0.05 * k, st_h + (kz - st_h) * k))
            ch["hakama"] = "stand"
            ch["ik"] = {}
        else:
            ch["pose"] = anim.blend(P_kneel(), P_seiza("masako", lean=10), k2)
            ch["hips"] = Vector((0, 0.043 * (1 - k2), kz + (sz - kz) * k2))
            ch["hakama"] = "seiza" if k2 > 0.6 else "stand"
            for s in "LR":
                ch["ik"][s] = (ch["ik"][s][0], ch["ik"][s][1], k2)
    ch = st.chars["masako"]
    # 視線: 歩く間は、体より 0.4 秒先の向きの少し下を見る（曲がる前に頭が先に芳子の方へ向く）。近づくにつれて
    # 芳子の顔へ移し（2.4〜3.4 秒）、座ってからうつむく。前は 3.6 秒で 1 コマのうちに北から芳子へ切り替わっていた
    down = ramp(t, 6.6, 7.5)
    hy = math.radians(yaw_fn(max(0.0, t - t1) + 0.4))
    ahead = ch["pos"] + Vector((2.0 * math.sin(hy), -2.0 * math.cos(hy), 1.15))
    wy = ramp(t, 2.4, 3.4)
    look(st, "masako", lambda: ahead.lerp(head_pos("yoshiko", st), wy), (0, 22 * down, 0))
    face(st, "masako", **mixf(F_NEUTRAL, F_SORROW, ramp(t, 5.9, 7.3)))
    look(st, "yoshiko", lambda: head_pos("masako", st) if t > 1.2 else st.props["cert"][0].translation, (0, 0, 0))
    # カメラ: 部屋の北東の隅、床に近い広角。開いた障子から入る光を背に政子が入ってくるのを、部屋の奥行きごと見せる
    u = ease(t / d)
    cam(st, lerpv((1.55, 0.95, 0.52), (1.42, 0.72, 0.58), u), lerpv((-1.0, -1.0, 0.85), (-0.2, -0.6, 0.66), u), 22, focus="masako", fstop=2.8)


def masako_bow(st, amount, hands_down):
    ch = seated(st, "masako", M_SEAT, 90, lean=4 + 22 * amount)
    hz = costume.seiza_hips_z("masako")
    ch["pose"] = add(ch["pose"], {"J_Bip_C_Chest": [("x", 8 * amount)], "J_Bip_C_Neck": [("x", 6 * amount)]})
    for s, sg in (("L", 1), ("R", -1)):
        lap = (Vector((sg * 0.05, -0.20, hz + 0.02)), H_lap(s))
        flo = (Vector((sg * 0.09, -0.40, 0.015)), H_floor(s))
        p = lap[0].lerp(flo[0], hands_down)
        r = lap[1].slerp(flo[1], hands_down)
        ch["ik"][s] = (p, r, 1.0)
        ch["pole"][s] = Vector((sg * 0.45, 0.15, hz + 0.30))
    return ch


def c705(st, t, d):
    # 政子の顔（寄り、正面やや下から）。手をついて頭を下げる
    hd = ramp(t, 0.0, 0.9)
    bow = ramp(t, 0.4, 1.6) * 0.8
    masako_bow(st, bow, hd)
    face(st, "masako", **mixf(F_TEARFUL, F_APOLOGY, ramp(t, 0.5, 1.1)))   # 頭を下げながら目を閉じる
    look(st, "masako", None, (0, 18 * bow, 0))
    yoshiko_lap(st, t)
    # 南東（障子の側）から、政子を斜め前から。畳に手をつき、頭を下げるのを追って下へ振る。芳子は画面の外
    u = ramp(t, 0.4, 1.6)
    cam(st, lerpv((0.80, -1.12, 0.64), (0.74, -1.06, 0.60), ease(t / d)), lerpv((0.20, -0.30, 0.60), (0.24, -0.30, 0.48), u), 28, focus="masako", fstop=2.0)


def yoshiko_lap(st, t, surprised=0.0, look_down=1.0):
    ch = seated(st, "yoshiko", Y_SEAT, -90)
    hz = costume.seiza_hips_z("yoshiko")
    for s, sg in (("L", 1), ("R", -1)):
        ch["ik"][s] = (Vector((sg * 0.12, -0.24, hz + 0.06)), H_hold(s), 1.0)
        ch["pole"][s] = Vector((sg * 0.45, 0.10, hz + 0.10))
    st.props["cert"] = (cert_matrix(st, "yoshiko"), True)
    tgt = st.props["cert"][0].translation
    look(st, "yoshiko", lambda: tgt.lerp(head_pos("masako", st), 1 - look_down))
    face(st, "yoshiko", **mixf(F_READ, F_SURPRISED, surprised))
    return ch


def c706(st, t, d):
    # 芳子の顔（寄り、正面）。証書から顔を上げる
    up = ramp(t, 0.9, 1.6)
    yoshiko_lap(st, t, surprised=up * (1 - 0.5 * ramp(t, 4.0, 6.5)), look_down=1 - up)
    masako_bow(st, 0.8, 1.0)
    face(st, "masako", **F_APOLOGY)
    look(st, "masako", None, (0, 15, 0))
    # 政子の左肩の後ろから芳子の顔。手前に政子の髪をぼかして入れ、ゆっくり寄る
    cam(st, lerpv((-0.05, -0.05, 0.86), (0.12, -0.10, 0.85), ease(t / d)), (0.95, -0.30, 0.80), 55, focus="yoshiko", fstop=2.0)


def put_cert_on_desk(st):
    M = Matrix.Translation((0.80, -0.80, 0.332)) @ Matrix.Rotation(math.radians(8), 4, 'Z')
    st.props["cert"] = (M, True)


def c707(st, t, d):
    # 2 人を横から。政子が顔を上げ、涙をこらえて話す。芳子は聞く
    up = ramp(t, 0.3, 1.6)
    masako_bow(st, 0.8 * (1 - up), 1 - up)
    face(st, "masako", **mixf(F_APOLOGY, mixf(F_TEARFUL, F_SORROW, 0.3 * math.sin(t * 1.3) ** 2), ramp(t, 0.6, 1.6)))
    look(st, "masako", lambda: head_pos("yoshiko", st), (0, 10 * (1 - up) + 6 * ramp(t, d - 4, d - 1), 0))
    ch = seated(st, "yoshiko", Y_SEAT, -90)
    put_cert_on_desk(st)
    look(st, "yoshiko", lambda: head_pos("masako", st))
    face(st, "yoshiko", **mixf(F_SURPRISED, F_GENTLE, ramp(t, 1.0, 4.0)))
    # 2 人を北から、低い広角で。後ろの障子が光る逆光。ゆっくり横へ動く
    u = ease(t / d)
    cam(st, MID + lerpv((0.45, 1.30, 0.50), (-0.15, 1.15, 0.55), u), MID + Vector((0, -0.15, 0.62)), 28, focus="masako", fstop=2.8)


def hands_joined(st, w_m, w_y):
    """政子の両手を前へ、芳子の両手がそれを包む。w は 0（膝）→ 1（つなぐ）"""
    hzm = costume.seiza_hips_z("masako")
    hzy = costume.seiza_hips_z("yoshiko")
    meet = MID + Vector((-0.04, -0.01, 0.40))
    chm, chy = st.chars["masako"], st.chars["yoshiko"]
    for s, sg in (("L", 1), ("R", -1)):
        pm = to_local(st, "masako", meet + Vector((0, 0.045 * sg, 0)))
        lap = chm["ik"][s][0]
        chm["ik"][s] = (lap.lerp(pm, w_m), H_lap(s).slerp(H_cover(s), w_m), 1.0)
        chm["pole"][s] = Vector((sg * 0.40, 0.10, hzm + 0.25))
        py = to_local(st, "yoshiko", meet + Vector((0.055, -0.05 * sg, 0.035)))
        lap = chy["ik"][s][0]
        chy["ik"][s] = (lap.lerp(py, w_y), H_lap(s).slerp(H_cover(s), w_y), 1.0)
        chy["pole"][s] = Vector((sg * 0.40, 0.10, hzy + 0.25))


def c708(st, t, d):
    # 芳子（寄り）から 2 人へ引く。首を振り、政子の手を取る
    seated(st, "masako", M_SEAT, 90, lean=6)
    seated(st, "yoshiko", Y_SEAT, -90)
    put_cert_on_desk(st)
    shake = 12 * math.sin(t * 2 * math.pi * 1.6) * (1 - ramp(t, 1.6, 2.4)) * ramp(t, 0.5, 0.8)
    look(st, "yoshiko", lambda: head_pos("masako", st), (shake, 0, 0))
    face(st, "yoshiko", **mixf(mixf(F_SHAKE, F_GENTLE, ramp(t, 2.2, 3.2)), F_JOY_TEARS, ramp(t, 4, 9)))
    reach = ramp(t, 5.5, 7.0)
    hands_joined(st, ramp(t, 6.0, 7.2), reach)
    look(st, "masako", lambda: head_pos("yoshiko", st), (0, 8 * (1 - ramp(t, 7, 9)), 0))
    face(st, "masako", **mixf(F_SORROW, F_JOY_TEARS, ramp(t, 9, d)))
    # 南から（障子の側、順光）。芳子の寄り（望遠）から、引きながら広角へ変え、手を取り合う 2 人と手前の机まで見せる
    u = ease(ramp(t, 2.0, d - 1.0))
    cam(st, lerpv((0.30, -0.95, 0.84), (0.55, -1.25, 0.72), u), lerpv((0.95, -0.30, 0.80), MID + Vector((0, -0.05, 0.62)), u), 65 - 41 * u, focus="yoshiko", fstop=2.0 + 2.0 * u)


def c709(st, t, d):
    # つないだ手（寄り）
    seated(st, "masako", M_SEAT, 90, lean=6)
    seated(st, "yoshiko", Y_SEAT, -90)
    put_cert_on_desk(st)
    hands_joined(st, 1.0, 1.0)
    sq = 0.006 * math.sin(t * 2.2) * ramp(t, 1, 2)
    for s in "LR":
        p, r, w = st.chars["yoshiko"]["ik"][s]
        st.chars["yoshiko"]["ik"][s] = (p + Vector((0, 0, sq)), r, w)
    look(st, "masako", MID + Vector((0, 0, 0.42)))
    look(st, "yoshiko", lambda: head_pos("masako", st))
    face(st, "masako", **F_JOY_TEARS)
    face(st, "yoshiko", **F_JOY_TEARS)
    # つないだ手を南の斜め上から。2 人の膝と、重なった手を画面の中心に置き、ゆっくり寄る
    hands = MID + Vector((-0.04, -0.01, 0.40))
    cp = lerpv((0.70, -0.98, 0.98), (0.66, -0.86, 0.90), ease(t / d))
    cam(st, cp, hands + Vector((0, 0, 0.01)), 50, focus=hands, fstop=2.0)


def c710(st, t, d):
    # 芳子（寄り）。政子の肩越し
    seated(st, "masako", M_SEAT, 90, lean=6)
    seated(st, "yoshiko", Y_SEAT, -90)
    put_cert_on_desk(st)
    hands_joined(st, 1.0, 1.0)
    look(st, "yoshiko", lambda: head_pos("masako", st))
    look(st, "masako", lambda: head_pos("yoshiko", st))
    face(st, "yoshiko", **{**F_JOY_TEARS, "mth_fun": 0.5 + 0.25 * ramp(t, 1.5, 3.5)})   # 目は細めず（涙の光を見せる）、口元の笑みだけ深くなる
    face(st, "masako", **F_JOY_TEARS)
    # 政子の右肩越しに芳子（望遠）。障子の側から光が当たる
    cam(st, (-0.25, -0.75, 0.90), (0.95, -0.30, 0.80), 85, focus="yoshiko", fstop=1.8)


def c711(st, t, d):
    # 2 人（中くらい）。涙をためて微笑み合う。ゆっくり回り込む
    seated(st, "masako", M_SEAT, 90, lean=6)
    seated(st, "yoshiko", Y_SEAT, -90)
    put_cert_on_desk(st)
    hands_joined(st, 1.0, 1.0)
    look(st, "yoshiko", lambda: head_pos("masako", st))
    look(st, "masako", lambda: head_pos("yoshiko", st))
    face(st, "yoshiko", **F_JOY_TEARS)
    face(st, "masako", **mixf(F_JOY_TEARS, F_TEARS_CLOSED, ramp(t, 3.5, 4.6) * (1 - ramp(t, 7.5, 8.6))))
    # 芳子の左肩越しに政子の顔（望遠）。7-10 の切り返しで、カメラは 2 人を結ぶ線の南（7-10 と同じ側）。
    # 政子の顔の寄りがほかに無く、仲直りの相手の気持ちが見えなかったので、ここで政子の涙と微笑みを見せる。ゆっくり寄る
    cp = lerpv((1.38, -0.74, 0.90), (1.33, -0.71, 0.89), ease(t / d))
    cam(st, cp, (0.17, -0.30, 0.80), 85, focus="masako", fstop=1.8)


def c712(st, t, d):
    # 庭と春の空（差し込み）。空へ上がる
    # 縁側から庭の桃の木の花を見て、ゆっくり空へ上がる。最後に太陽が画面の上に入る（逆光、光芒）
    u = ease(t / d) ** 1.4
    cp = Vector((-0.7, -1.75, 0.95))
    a = Vector((-2.9, -5.2, 1.2))
    b = cp + Vector((-0.34, -0.87, 0.40)) * 8      # 太陽（-0.45, -0.72, 0.53）が左上に入り、ゴーストが右下へ出る向き
    tg = a.lerp(b, u)
    # 始めだけ手前にピントを置き、桜へ送る（ずっとぼかすと、ピントを外した絵に見えた）
    cam(st, cp, tg, 35, focus=1.3 + 10.7 * ramp(u, 0.05, 0.3), fstop=2.0)


def otedama(st, t):
    """お手玉: それぞれが右手で投げて受ける。終わりに政子が芳子へ投げる"""
    out = {}
    for i, key in enumerate(KEYS):
        ch = st.chars[key]
        hz = costume.seiza_hips_z(key)
        period = 1.05 + 0.08 * i
        ph = (t / period + 0.37 * i) % 1.0
        h = 0.32 * 4 * ph * (1 - ph)
        hand = Vector((-0.09, -0.27, hz + 0.20 + 0.04 * math.sin(ph * 2 * math.pi)))   # 右手（局所 -X）
        ch["ik"]["R"] = (hand, H_toss("R"), 1.0)
        ch["pole"]["R"] = Vector((-0.40, 0.10, hz + 0.20))
        ch["ik"]["L"] = (Vector((0.09, -0.24, hz + 0.12)), H_toss("L"), 1.0)
        ch["pole"]["L"] = Vector((0.40, 0.10, hz + 0.20))
        Ry = Matrix.Rotation(math.radians(ch["yaw"]), 4, 'Z')
        p = ch["pos"] + (Ry @ (hand + Vector((0, 0, 0.035 + h))).to_4d()).to_3d()
        out[f"otedama{i}"] = (Matrix.Translation(p) @ Matrix.Rotation(t * 3.1 + i, 4, 'X'), True)
    return out


def c713(st, t, d):
    # お手玉で遊ぶ。固定、少し寄る
    seated(st, "masako", M_SEAT, 90, lean=4)
    seated(st, "yoshiko", Y_SEAT, -90, lean=4)
    put_cert_on_desk(st)
    st.props.update(otedama(st, t))
    for key in KEYS:
        o = st.props["otedama%d" % KEYS.index(key)][0].translation
        look(st, key, lambda o=o, key=key: o.lerp(head_pos("masako" if key == "yoshiko" else "yoshiko", st), 0.5 + 0.5 * math.sin(t * 0.7) ** 2))
    face(st, "masako", **mixf(F_LAUGH, F_FUN, 0.5 + 0.5 * math.sin(t * 1.1)))
    face(st, "yoshiko", **mixf(F_FUN, F_JOY, 0.5 + 0.5 * math.sin(t * 0.9)))
    # 北東から、座った 2 人の目の高さ。障子の光を背に、お手玉が宙を舞う。少し寄る
    u = ease(t / d)
    cam(st, lerpv((1.30, 0.62, 0.78), (1.14, 0.48, 0.76), u), MID + Vector((0, -0.08, 0.66)), 32, focus=MID + Vector((0, 0, 0.70)), fstop=2.8)


def c714(st, t, d):
    # 白い障子に並んだ 2 人の影。卵色の夕日。部屋の中から障子を見る
    st.light = "evening"
    for key, x, yaw in (("masako", -0.24, 0), ("yoshiko", 0.24, 0)):
        seated(st, key, (x, -1.68, -0.015), yaw, lean=3)
    lean = ramp(t, 3.0, 6.5)
    # 肩を寄せる: 内側へ体を傾ける
    st.chars["masako"]["pose"] = add(st.chars["masako"]["pose"], {"J_Bip_C_Spine": [("y", 7 * lean)], "J_Bip_C_Neck": [("y", 6 * lean)]})      # 政子（西）は東（+X）へ
    st.chars["yoshiko"]["pose"] = add(st.chars["yoshiko"]["pose"], {"J_Bip_C_Spine": [("y", -7 * lean)], "J_Bip_C_Neck": [("y", -8 * lean)]})
    # 夕日を見ていた 2 人が、肩を寄せたあと顔を見合わせる（障子の影に 2 人の横顔が並ぶ）
    turn = ramp(t, 7.5, 10.0)
    for key in KEYS:
        other = "yoshiko" if key == "masako" else "masako"
        look(st, key, lambda key=key, other=other: Vector((-3.0, -6.0, 1.8)).lerp(head_pos(other, st), turn), (0, -6 * (1 - turn), 0))
        face(st, key, **F_JOY)
    # 部屋の中から、障子に並んだ 2 人の影。影の寄りから、ゆっくり引いて暗い部屋ごと見せる（左右対称）
    u = ease(ramp(t, 1.0, d - 2.0))
    # 座った 2 人の頭の影は、障子の高さ 0.8〜0.9m。寄りの始めから画面に入れる（1.18m を見ていた時は、影の無い桟だけが続いた）
    cp = lerpv((0.0, -0.45, 0.92), (0.0, 1.10, 0.80), u)
    tg = Vector((0.0, -1.35, 0.95))
    cam(st, cp, tg, 50 - 26 * u, focus=fdist(cp, tg, (0.0, -1.35, 0.9)), fstop=4.0)


CUT_FN = {"7-01": c701, "7-02": c702, "7-03": c703, "7-04": c704, "7-05": c705, "7-06": c706, "7-07": c707,
          "7-08": c708, "7-09": c709, "7-10": c710, "7-11": c711, "7-12": c712, "7-13": c713, "7-14": c714}


def state(t):
    st = State(t)
    CUT_FN[st.cut](st, st.ct, st.dur)
    for ch in st.chars.values():
        if callable(ch["look"]):
            ch["look"] = Vector(ch["look"]())
    return st


# ---------------------------------------------------------------- Blender へ当てる（確かめの絵と書き出しの両方）
def _arm(key):
    return bpy.data.objects["arm_" + key]


def setup():
    """IK・表情の組・小道具・光を用意する（何度呼んでもよい）"""
    for key in KEYS:
        arm = _arm(key)
        rig.setup_ik(arm, key, {"L": -180, "R": 0})
        anim.add_part_groups(key)
    coll = bpy.data.collections.get("s7_props") or bpy.data.collections.new("s7_props")
    if coll.name not in bpy.context.scene.collection.children:
        bpy.context.scene.collection.children.link(coll)
    if "cert" not in bpy.data.objects:
        me = bpy.data.meshes.new("cert")
        w, h = 0.30, 0.22
        me.from_pydata([(-w / 2, -h / 2, 0), (w / 2, -h / 2, 0), (w / 2, h / 2, 0), (-w / 2, h / 2, 0)], [], [(0, 1, 2, 3)])
        uv = me.uv_layers.new(name="UVMap")
        for li, u in zip(range(4), [(0, 0), (1, 0), (1, 1), (0, 1)]):
            uv.data[li].uv = u
        o = bpy.data.objects.new("cert", me)
        coll.objects.link(o)
        m = bpy.data.materials.new("m_cert")
        m.use_nodes = True
        m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.92, 0.89, 0.80, 1)
        me.materials.append(m)
    for i, col in enumerate([(0.75, 0.15, 0.2, 1), (0.2, 0.35, 0.65, 1)]):
        nm = f"otedama{i}"
        if nm not in bpy.data.objects:
            import bmesh
            bm = bmesh.new()
            bmesh.ops.create_icosphere(bm, subdivisions=2, radius=0.028)
            for v in bm.verts:
                v.co.z *= 0.75
            me = bpy.data.meshes.new(nm)
            bm.to_mesh(me)
            bm.free()
            o = bpy.data.objects.new(nm, me)
            coll.objects.link(o)
            m = bpy.data.materials.new("m_" + nm)
            m.use_nodes = True
            m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = col
            me.materials.append(m)
    for nm, energy, rot, colr in (("sun_day", 3.2, (58, 0, -32), (1.0, 0.97, 0.92)), ("sun_evening", 4.5, (78, 0, -30), (1.0, 0.82, 0.52))):
        s = bpy.data.objects.get(nm)
        if s is None:
            s = bpy.data.objects.new(nm, bpy.data.lights.new(nm, 'SUN'))
            bpy.context.scene.collection.objects.link(s)
        s.data.energy = energy
        s.data.color = colr
        s.rotation_mode = 'XYZ'
        s.rotation_euler = tuple(math.radians(a) for a in rot)
    if "light_check" in bpy.data.objects:
        bpy.data.objects["light_check"].hide_render = True
        bpy.data.objects["light_check"].hide_viewport = True
    c = bpy.data.objects.get("cam_main")
    if c is None:
        c = bpy.data.objects.new("cam_main", bpy.data.cameras.new("cam_main"))
        bpy.context.scene.collection.objects.link(c)
    c.data.clip_start = 0.03
    c.data.clip_end = 300
    c.data.sensor_fit = 'VERTICAL'
    c.data.sensor_height = 24.0
    bpy.context.scene.camera = c


def sun_dir(light):
    """太陽へ向かう向き（世界）"""
    s = bpy.data.objects["sun_" + light]
    return (s.matrix_world.to_3x3() @ Vector((0, 0, 1))).normalized()


def apply(st):
    for key in KEYS:
        arm = _arm(key)
        ch = st.chars[key]
        vis = ch["visible"]
        for o in [arm] + list(arm.children_recursive):
            if o.name.startswith("src_") or o.type not in ('MESH', 'ARMATURE'):
                continue
            hide = not vis
            if o.name.endswith("_hakama_stand"):
                hide = hide or ch["hakama"] != "stand"
            if o.name.endswith("_hakama_seiza"):
                hide = hide or ch["hakama"] != "seiza"
            o.hide_render = hide
            o.hide_viewport = hide
        if not vis:
            rig.place(arm, (0, 0, -20), 0)
            continue
        rig.place(arm, ch["pos"], ch["yaw"])
        rig.reset(arm)
        for b, L in ch["pose"].items():
            if b in arm.pose.bones:
                rig.set_local(arm, b, L)
        if ch["hips"] is not None:
            rig.set_hips(arm, ch["hips"])
        for s in "LR":
            ik = ch["ik"].get(s)
            if ik is None:
                rig.ik_influence(arm, 0.0, s)
                continue
            pos, D, w = ik
            rig.place_hand(arm, key, s, pos, D, ch["pole"].get(s))
            rig.ik_influence(arm, w, s)
        anim.set_face(key, ch["face"])
    bpy.context.view_layer.update()
    # 視線: 首と頭を相手の方へ回す（目の向きはプレーヤーが決める）
    need = False
    for key in KEYS:
        ch = st.chars[key]
        if not ch["visible"]:
            continue
        yaw_x, pitch_x, roll_x = ch["head_extra"]
        yaw = pitch = 0.0
        if ch["look"] is not None:
            arm = _arm(key)
            hp = arm.matrix_world @ arm.pose.bones["J_Bip_C_Head"].head + Vector((0, 0, 0.06))
            loc = arm.matrix_world.to_3x3().inverted() @ (ch["look"] - hp)
            yaw = math.degrees(math.atan2(loc.x, -loc.y))
            pitch = math.degrees(math.atan2(-loc.z, math.hypot(loc.x, loc.y)))
            yaw = max(-70, min(70, yaw))
            pitch = max(-30, min(40, pitch))
        yaw += yaw_x
        pitch += pitch_x
        if abs(yaw) + abs(pitch) + abs(roll_x) < 0.01:
            continue
        arm = _arm(key)
        for b, k in (("J_Bip_C_Neck", 0.4), ("J_Bip_C_Head", 0.6)):
            L = rig.get_local(arm, b)
            rig.set_local(arm, b, rig.chain(("x", pitch * k), ("z", yaw * k), ("y", roll_x * k)) @ L)
        need = True
    # 小道具・障子・光・カメラ
    for nm in ("cert", "otedama0", "otedama1"):
        o = bpy.data.objects.get(nm)
        if o is None:
            continue
        M, vis = st.props.get(nm, (Matrix.Identity(4), False))
        o.matrix_world = M
        o.hide_render = not vis
        o.hide_viewport = not vis
    for i in range(4):
        root = bpy.data.objects.get(f"shoji{i}")
        if root is not None:
            x0 = -1.8 + i * 0.9 + 0.45
            root.location.x = x0 + st.shoji.get(i, 0.0)
    for nm in ("sun_day", "sun_evening"):
        o = bpy.data.objects.get(nm)
        if o:
            o.hide_render = nm != "sun_" + st.light
    w = bpy.context.scene.world
    if st.light == "evening":
        w.node_tree.nodes["Background"].inputs[0].default_value = (0.55, 0.45, 0.42, 1)
        w.node_tree.nodes["Background"].inputs[1].default_value = 0.35
    else:
        w.node_tree.nodes["Background"].inputs[0].default_value = (0.75, 0.82, 0.95, 1)
        w.node_tree.nodes["Background"].inputs[1].default_value = 0.8
    c = bpy.data.objects["cam_main"]
    cf = cam_frame(st)
    c.location = cf["pos"]
    c.rotation_mode = 'QUATERNION'
    c.rotation_quaternion = cf["q"]
    c.data.lens = cf["lens"]
    # Blender の確かめの絵にも同じピントと絞りを使う（人に合わせるときは目の高さの見当）
    fd = cf["focus"] or (cf["who"] and (head_pos(KEYS[cf["who"] - 1], st) - cf["pos"]).dot(cf["fwd"])) or 30.0
    c.data.dof.use_dof = True
    c.data.dof.focus_distance = max(0.05, fd)
    c.data.dof.aperture_fstop = cf["fstop"]
    bpy.context.view_layer.update()
    return st


def preview(t, path, w=960, h=540):
    import s7util
    st = apply(state(t))
    s7util.still(path, bpy.data.objects["cam_main"], w, h)
    return st.cut
