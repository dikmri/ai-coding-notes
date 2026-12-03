# いとこ同志 場面 7 の演出: 時刻 t（秒）を渡すと、その瞬間の場面の状態（人の置き場所と姿勢・手・表情・視線、カメラ、小道具、光）を返す。
# Blender の確かめ（apply）とプレーヤーへの書き出し（export.py）が、同じこの関数を使う。キーフレームは打たない。
#
# 座標は Blender の世界（X = 東、Y = 北、Z = 上、部屋の床が 0）。人の「局所」は、その人の足もとを原点に -Y が前、+X が左。
import bpy, json, math, os, wave
from mathutils import Quaternion, Vector, Matrix

import rig, anim, costume, gait
from anim import ramp, ease

# カットごとの歩き（gait.py で組んだ歩き）。載っていないカットは歩きの記録（anim.clip_pose("walk")）を使う。
# 2026-12-03 作者の指摘「外はここまで頭を左右に動かさなくてよい」「家の中・縁側はすり足で、頭をほとんど動かさない」。
# 7-03 は歩かないが、政子の立つ所（masako_outside）を 7-04 の入る歩きから逆に決めるので、7-04 と同じにする
GAIT_OF = {"7-01": "out", "7-02": "suri", "7-03": "suri", "7-04": "suri"}
_GAIT = None                     # いま計算しているカットの歩き（state() が決める）

FPS = 24
VOICE_DIR = r"H:\test\yuri-anime\voice\s7"
CUTS_JSON = os.path.join(os.path.dirname(__file__), "..", "cuts", "scene7.json")
KEYS = ("yoshiko", "masako")

# 使う声（語尾が切れた最初の合成は使わない）
VOICE_FILE = {"7-01": "7-01-1-narr-b", "7-02": "7-02-1-narr", "7-05": "7-05-1-masako", "7-06": "7-06-1-narr",
              "7-07": "7-07-1-masako", "7-08": "7-08-1-yoshiko", "7-09": "7-09-1-narr", "7-10": "7-10-1-yoshiko",
              "7-11": "7-11-1-narr", "7-12": "7-12-1-narr-c", "7-13": "7-13-1-narr-b", "7-14": "7-14-1-narr"}
# 声のないカットの長さ、声の前後の間（秒）
FIXED = {"7-03": 3.0, "7-04": 11.0}       # 7-04 は障子を閉める段取りを足して 2.5 秒延ばし、その分 7-03 を縮めた（合わせて 14 秒のまま）
LEAD = {"7-01": 1.5, "7-14": 1.5, "7-12": 1.0}
TAIL = {"7-14": 4.5, "7-01": 1.2, "7-07": 1.2, "7-11": 1.6, "7-12": 1.2}

# 席（部屋の中）
Y_SEAT = Vector((0.95, -0.30, 0.0))
M_SEAT = Vector((0.15, -0.30, 0.0))
MID = (Y_SEAT + M_SEAT) / 2
EXT = Vector((40.0, 0.0, 0.0))           # 外観の原点
SHOJI_OPEN = 0.55                         # 入り口の障子を開ける幅
PROPS = ("cert", "otedama0", "otedama1", "otedama2", "otedama3")          # 動く小道具（お手玉は 1 人 2 個）
OTEDAMA_COLORS = [(0.75, 0.15, 0.2, 1), (0.2, 0.35, 0.65, 1), (0.86, 0.62, 0.22, 1), (0.30, 0.55, 0.36, 1)]   # 赤・藍・山吹・萌黄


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


def _basis(f, p):
    """指の向き f と手のひらの向き p（直交化する）から、手の 3 つの軸を列に並べた行列"""
    f = Vector(f).normalized()
    p = Vector(p)
    p = (p - f * p.dot(f)).normalized()
    return Matrix((f, p, p.cross(f))).transposed()


PAPER_UP_READ = Vector((0, -0.48, 0.88)).normalized()     # 読む時の紙の上向き（上の端は向こうへ傾く）
PAPER_UP_LAP = Vector((0, -0.85, 0.53)).normalized()      # 膝の上で持つ時（寝かせる）


def H_hold(s, up=PAPER_UP_READ, inward=0.55):
    """紙の縁を両手で持つ: 手のひらは紙の裏から読む人の方を向き、指は紙の裏に沿って内と上へ。親指は表を押さえる（grip_hand）。
    T ポーズの手の軸（左手: 指 +X、手のひら -Z。右手: 指 -X）を、骨で測って確かめた（2026-12-03。前の向きは手のひらで紙を挟み、
    紙が手のひらを貫いていた）"""
    u = Vector(up).normalized()
    sx = -1 if s == "L" else 1
    f = Vector((sx * inward, 0, 0)) + u * math.sqrt(1 - inward * inward)
    n = Vector((-1, 0, 0)).cross(u)                         # 紙の表（読む人の側）
    M0 = _basis((1 if s == "L" else -1, 0, 0), (0, 0, -1))
    return (_basis(f, n) @ M0.inverted()).to_quaternion()


# 立つ・歩く時の手首の置き場所。2026-12-03 作者の指摘「腕をブンブン振って歩かない」で、手を袴に添える形にした。
# 最初は袴の斜め前（体の中心から 45 度）に添えたが、肩の関節から手まで前へ 16cm 届くので上腕が前へ 19 度傾き、
# 作者に「肩だけ前にグイッと出た感じで固定されている」と言われた（同じ日）。いまは体の横から ARM_ANG 度だけ前の袴の面に添え、
# 上腕がほぼ真下を向くようにする。袴の面は、手の高さで体の横が中心から 17.8cm、15 度前が 16.8cm、30 度前が 15.4cm（政子で測った）
# 置き場所は肩の関節から逆算した: 上腕を外へ 15 度・前後はほぼ真下、肘を 20 度曲げた時の手首（政子の上腕 0.24m・前腕 0.234m）
ARM_DROP = 0.10                  # 手首の高さ: 腰の高さ（休みの姿勢）からの深さ（0.085 では肘が 37 度曲がった）
ARM_R = 0.198                    # 手首の中心の、体の中心からの距離（袴の面から 3.5cm ほど外）
ARM_ANG = 22.0                   # 体の真横から前へ回す角度（度）
ARM_SWING = 0.08                 # 前後の揺れ: 反対の足の前後の 8%（1 周期で ±1.2cm ほど）
# 肘の向きの直し。この人形の腕の IK では、肘は pole の向きから「肩→手」の軸のまわりに約 -52 度回った所に来る
# （左右とも同じ向き。2026-12-03 に 4 つの時刻で測ると -50.5〜-54.2 度）。そのため左の肘は後ろへ、右の肘は外と前へ出て、
# 右の上腕が前へ傾き、右肩が前へ出て見えた。立つ・歩く手だけ、pole をこの角度だけ逆へ回して置く
# （座る・紙を持つカットは今の肘の向きで作者が確かめたので変えない）
POLE_FIX = 52.0
ELBOW_BACK = 70.0                # 肘を向ける向き: 真横から後ろへ回す角度（度）。立ち姿で上腕は前後 -1.5 度・外へ 15 度、肘の曲げ 23 度（左右同じ）


def H_side(s):
    """立つ・歩く時の手: 指は下へ向け、袴の裾の広がりに沿って少し外と前へ。手のひらは腿の横（体の中心の側）を向く"""
    sx = 1 if s == "L" else -1
    a = math.radians(ARM_ANG)
    f = Vector((sx * 0.15, -0.08, -1.0))
    p = Vector((-sx * math.cos(a), math.sin(a), 0.0))
    M0 = _basis((sx, 0, 0), (0, 0, -1))
    return (_basis(f, p) @ M0.inverted()).to_quaternion()


def side_arms(ch, key, tt=None, swing=1.0):
    """手を袴の横の少し前に添える（IK）。tt を渡すと、歩く記録のその時刻の足に合わせて前後にわずかに揺らす（swing はその割合）。
    手の目標は、そのときの ch["hips"] に合わせる。歩きと立ち姿の間で腰を混ぜたら、混ぜた後でもう一度呼ぶ"""
    off = (ch["hips"] - Vector((0, -0.007, hips_rest(key).z))) if ch.get("hips") is not None else Vector()
    zw = hips_rest(key).z - ARM_DROP
    pts = foot_at(key, tt)[0] if tt is not None else None
    bones = _arm(key).data.bones
    k_sw = gait.GAITS[_GAIT]["arm_swing"] if _GAIT else 1.0     # すり足は手をほとんど揺らさない
    for i, (s, sg) in enumerate((("L", 1), ("R", -1))):
        dy = -ARM_SWING * swing * k_sw * pts[i][1] if pts is not None else 0.0
        a = math.radians(ARM_ANG)
        tgt = Vector((sg * ARM_R * math.cos(a), -ARM_R * math.sin(a) + dy, zw)) + off
        ch["ik"][s] = (tgt, H_side(s), 1.0)
        # 肘は真横から ELBOW_BACK 度後ろへ向ける。pole はその向きを「肩→手」の軸のまわりに POLE_FIX 度回した所
        sh = bones[f"J_Bip_{s}_UpperArm"].head_local + off
        ax = (tgt - sh).normalized()
        b = math.radians(ELBOW_BACK)
        want = sh + Vector((sg * math.cos(b), math.sin(b), -0.6)) * 0.5
        ch["pole"][s] = sh + Matrix.Rotation(math.radians(POLE_FIX), 3, ax) @ (want - sh)
        # 指はそろえて軽く曲げる（決まり「手は腿に添え、指を揃える」）。親指は人差し指に沿わせる。
        # 付け根を紙を持つ時と逆の向きへ 60 度（前の 10 度では親指が手のひらから横へ突き出ていた。寄りの絵で選んだ）
        for b, rots in rig.grip_hand(s, curl=(10, 14, 8), thumb=(-60, -10, 0)).items():
            ch["pose"][b] = rig.chain(*rots)
    return ch


def grip(ch):
    """持つ手の指（左右）を姿勢に入れる"""
    for s in "LR":
        for b, rots in rig.grip_hand(s).items():
            ch["pose"][b] = rig.chain(*rots)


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
        self.hidden = set()         # このカットで描かない人（正面の切り返しで、カメラと話す人の間にいる聞き手。姿勢と視線の計算には使う）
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
    side_arms(ch, key)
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
    tt = t * speed_scale
    if _GAIT:
        bones, hb, _, _ = gait.pose(key, _GAIT, tt)
        ch["pose"] = bones
        ch["hips"] = hb
        side_arms(ch, key, tt)
        ch["pos"] = Vector(start) + _rot2(straight_at(key, tt), yaw)
        return ch
    bones, hg = anim.clip_pose("walk", tt, loop=True)
    ch["pose"] = bones
    # 腰: 前へ進む分は足もとの位置へ回し、腰には上下と左右の揺れだけ残す。高さは、低い方の足が立ち姿の高さに来るように
    hb = Vector((-hg[0], -0.007, hg[1])) * k - Vector((0, 0, WALK_SINK)) + Vector((0, 0, walk_lift(key, tt)))
    ch["hips"] = hb
    side_arms(ch, key, tt)
    # 進む距離は、床に着いている足の点を動かさないように積んだ道から（控えめな歩きは歩幅が記録より短い。記録の腰の
    # 進み方を使うと足が滑る）
    ch["pos"] = Vector(start) + _rot2(straight_at(key, tt), yaw)
    return ch


def walk_dist(key, t):
    """歩く記録で t 秒歩いたときに進む距離（その人の背に合わせる）"""
    return -straight_at(key, t).y


_STRAIGHT = {}


def straight_at(key, t):
    """向き 0（南）でまっすぐ t 秒歩いた時の足もとの位置（始めは原点）。床の足を軸に積む"""
    ck = (key, _GAIT)
    if ck not in _STRAIGHT:
        _STRAIGHT[ck] = turn_walk_path(key, lambda x: 0.0, 24.0, dt=1 / 60)
    ts, ps = _STRAIGHT[ck]
    return path_at(ts, ps, t)


def stop_walk(st, key, start, yaw, t_walk, t_stop, t, stop_pose=None, speed=1.0):
    """t_walk 秒歩いて止まる。止まる所は t_walk の位置、止まり方は 0.6 秒で立ち姿へ混ぜる。speed は足の運びの速さ（倍）"""
    if t < t_walk:
        return walking(st, key, start, yaw, t, speed)
    ch = walking(st, key, start, yaw, t_walk, speed)
    w = ramp(t, t_walk, t_walk + 0.6)
    ch["pose"] = anim.blend(ch["pose"], stop_pose or P_stand(), w)
    ch["hips"] = ch["hips"].lerp(Vector((0, -0.007, hips_rest(key).z)), w)
    # 手は混ぜた腰に合わせて置き直す（前は歩きの最後のコマの手のまま止まり、左右の腕の開きが 11 度違った）
    side_arms(ch, key, t_walk * speed, swing=1 - w)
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
    az = np.zeros((c["n"], 2, 2))           # 足首とつま先の高さ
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
            az[f, i] = (a.z, o.z)
    # 立ち姿の左右の足の床の点（止まる時に、床に残す足の位置をここへ寄せる）
    rig.reset(arm)
    for b, L in P_stand().items():
        if b in arm.pose.bones:
            rig.set_local(arm, b, L)
    rig.set_hips(arm, Vector((0, -0.007, hips_rest(key).z)))
    bpy.context.view_layer.update()
    stand = []
    sz = []
    for s in "LR":
        a = arm.matrix_world @ arm.pose.bones[f"J_Bip_{s}_Foot"].head
        o = arm.matrix_world @ arm.pose.bones[f"J_Bip_{s}_ToeBase"].head
        stand.append(Vector(((a.x + o.x) / 2, (a.y + o.y) / 2, 0)))
        sz.append((a.z, o.z))
    # 腰を持ち上げる量: 各コマで、立ち姿より低くなった足首かつま先のうち、いちばん低いものを立ち姿の高さへ戻す。
    # 前後 2 コマで平らにする（控えめな歩きは脚が伸びるので、記録の腰の高さのままだと足が床にめり込む）
    low = np.minimum(az[:, :, 0] - np.array([z[0] for z in sz]), az[:, :, 1] - np.array([z[1] for z in sz])).min(1)
    lift = -low
    m = len(lift) - 1
    lift[:m] = np.convolve(np.r_[lift[m - 2:m], lift[:m], lift[:2]], np.ones(5) / 5, "valid")
    lift[m] = lift[0]
    _LIFT[key] = lift
    _FOOT[key] = (pts, hz, stand)
    return _FOOT[key]


_LIFT = {}


def walk_lift(key, tt):
    """歩く記録の tt 秒（繰り返す）で、腰を持ち上げる量（m）"""
    foot_table(key)
    lift = _LIFT[key]
    c = anim.clips()["walk"]
    f = (tt * c["fps"]) % (c["n"] - 1)
    i = int(f)
    u = f - i
    return float(lift[i] * (1 - u) + lift[i + 1] * u)


def foot_at(key, tt):
    """歩く記録の tt 秒（繰り返す）の、左右の足の床の点と高さ（組んだ歩きでは「床から離れている度合い」。低い方が床の足）"""
    if _GAIT:
        return gait.pose(key, _GAIT, tt)[2:]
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
    ck = (cache or (key, t_walk)) + (_GAIT, t_walk)
    fk = gait.GAITS[_GAIT]["fk_lift"] / 0.7 if _GAIT else 1.0     # 歩き出し・止まる時に足を持ち上げる量（すり足は床をする）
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
        lift = math.sin(math.pi * w0) * 0.7 * fk
        s2 = "LR"[1 - f0]
        ch["pose"] = add(ch["pose"], {f"J_Bip_{s2}_UpperLeg": [("x", -14 * lift)], f"J_Bip_{s2}_LowerLeg": [("x", 30 * lift)]})
        ch["hips"] = Vector((0, -0.007, hips_rest(key).z)).lerp(ch["hips"], w0)
        side_arms(ch, key, tw, swing=w0)
    elif t <= t_walk:
        ch["pos"] = off + path_at(ts, ps, t)
    else:
        w = ramp(t, t_walk, t_walk + stop)
        ch["pose"] = anim.blend(ch["pose"], P_stand(), w)
        # もう一方の足は、姿勢を混ぜるだけだと先に床へ下りて滑るので、途中でひざと股を曲げて持ち上げ、最後に下ろす
        lift = math.sin(math.pi * w) * fk
        s2 = "LR"[1 - sf]
        ch["pose"] = add(ch["pose"], {f"J_Bip_{s2}_UpperLeg": [("x", -9 * lift)], f"J_Bip_{s2}_LowerLeg": [("x", 20 * lift)]})
        ch["hips"] = ch["hips"].lerp(Vector((0, -0.007, hips_rest(key).z)), w)
        side_arms(ch, key, tw, swing=1 - w)
        ch["pos"] = off + W - _rot2(p_walk.lerp(p_stand, w), yaw_fn(t))
    ch["pos"].z = end[2]
    ch["pose"] = turn_lead(ch["pose"], yaw_fn, t)
    return ch


def walk_fast(st, key, end, yaw_fn, t_walk, t, speed=1.0, stop=0.6, cache=None, start=0.0):
    """walk_and_turn を speed 倍の速さの足の運びで（小股で速く。t・t_walk・yaw_fn は本当の秒）"""
    s = speed
    return walk_and_turn(st, key, end, lambda x: yaw_fn(x / s), t_walk * s, t * s, stop=stop * s,
                         cache=cache, start=start * s)


def walk_start(key, end, yaw_fn, t_walk, speed=1.0, stop=0.6, start=0.0):
    """walk_fast で end に止まる時の、歩き始め（t = 0）の置き場所。start > 0（立ち姿から歩き出す）のときは、
    始めに床に着いている足の位置から決まる立ち姿の置き場所（walk_and_turn の t < start と同じ式）"""
    s = speed
    yf = lambda x: yaw_fn(x / s)
    ts, ps = turn_walk_path(key, yf, t_walk * s)
    p, h = foot_at(key, t_walk * s)
    sf = 0 if h[0] <= h[1] else 1
    W = ps[-1] + _rot2(Vector((p[sf][0], p[sf][1], 0.0)), yf(t_walk * s))
    final = W - _rot2(foot_table(key)[2][sf], yf(t_walk * s + stop * s + 100.0))
    off = Vector(end) - final
    if start <= 0:
        return off + ps[0]
    p0, h0 = foot_at(key, 0.0)
    f0 = 0 if h0[0] <= h0[1] else 1
    W0 = ps[0] + _rot2(Vector((p0[f0][0], p0[f0][1], 0.0)), yf(0.0))
    return off + W0 - _rot2(foot_table(key)[2][f0], yf(0.0))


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
F_PLAY = {"brw_joy": 0.45, "eye_joy": 0.2, "mth_fun": 0.6}                                  # 目を開けて楽しむ（お手玉の玉を追う）


def cam(st, pos, target, lens, focus=None, fstop=2.8, roll=0.0, near=None):
    """カメラ: 置き場所・見る点・焦点距離（mm、撮像面の縦 24mm）。
    focus: "yoshiko" / "masako"（その人の両目の間にピントを合わせる。プレーヤーが骨から決める）、世界の点、距離（m）、None（画面の中心に近い顔）。
    fstop: 絞り（小さいほど背景がぼける）。roll: 画面の傾き（度、+ で左回り）。
    near: 手前を切る距離（m、None はプレーヤーの既定 0.04）。壁の外にカメラを置くとき、壁を切る（スタジオで壁を外して撮るのと同じ）"""
    st.cam = (Vector(pos), Vector(target), lens)
    st.lens = {"focus": focus, "fstop": fstop, "roll": roll, "near": near}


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
    return {"q": q, "pos": pos, "fwd": fwd, "up": R @ Vector((0, 1, 0)), "lens": lens, "focus": dist, "who": who, "fstop": st.lens["fstop"],
            "near": st.lens.get("near") or 0.04}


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


def cert_matrix(st, key, up=PAPER_UP_READ):
    """修業証書: 芳子の両手の間。紙は 0.30 x 0.22m、顔へ向けて傾ける。
    紙の面は手首より 2.2cm 読む人の側（手のひらと指の腹の前）、中心は手首より 6cm 上（手は紙の縁の下半分を持つ）"""
    ch = st.chars[key]
    L, R = ch["ik"]["L"][0], ch["ik"]["R"][0]
    x = (R - L).normalized()                                 # 紙の横は、持つ人の右へ
    up = Vector(up).normalized()                             # 紙の上の端は向こう（局所 -Y）へ傾き、表は顔の方を向く
    n = x.cross(up).normalized()
    up = n.cross(x).normalized()
    c = (L + R) / 2 + n * 0.022 + up * 0.06
    M = Matrix((x, up, n)).transposed().to_4x4()
    M.translation = c
    Ry = Matrix.Rotation(math.radians(ch["yaw"]), 4, 'Z')
    W = Matrix.Translation(ch["pos"]) @ Ry @ M
    return W


# ---------------------------------------------------------------- カットごとの演出
# カメラは小津安二郎の撮り方に合わせた（2026-12-03、作者の依頼。調べた決まりは MyWiki の ozu-camera-rules.md、採った値は yuri-anime-blender.md）。
#   - 14 カットとも動かさない。ピント送りもしない
#   - 焦点距離は 60mm と 75mm だけ（撮像面の縦 24mm 基準。小津のアカデミー判の 40mm・50mm と同じ縦の画角）
#   - カメラは写す物より低く、水平か数度上向き。見下ろさない
#   - 会話は 2 人を結ぶ線を越えた正面の切り返し。聞き手は描かない（st.hidden）。向きの変化は 0・90・180 度
#   - 六畳では 60mm で 2 人や立った人が入らないので、壁の外にカメラを置き、near で壁を切る（スタジオで壁を外すのと同じ）
#   - 7-04 で政子が入口の障子を開けて入り、閉めてから奥へ進む（2026-12-03 作者の指摘「開けっぱなしで入ってくるのは怖い」）
def c701(st, t, d):
    # 引き: 三田家の門から政子が帰ってくる（遠く小さく）
    # 止まる所は門の前（前の歩きで決めた所）。控えめな歩きは歩幅が短いので、始めの位置を止まる所から逆に決める
    # 外の歩き（gait.py の "out"、0.54m/秒）。止まる時刻は、片足が宙の真ん中で床の足の横を通る所にそろえる
    t_walk = gait.mid_swing("out", min(d - 1.5, 9.5))
    sp = 1.0
    end = EXT + Vector((-0.2, -4.08, 0.0))
    start = end - Vector((0.0, walk_dist("masako", t_walk * sp), 0.0))
    ch = stop_walk(st, "masako", start, 180, t_walk, 0, t, speed=sp)
    face(st, "masako", **F_NEUTRAL)
    look(st, "masako", ch["pos"] + Vector((0, 5, 1.3)))
    # 道の正面から門と二階建ての家。門の中心より 0.4m 東に置き、少しだけ釣り合いを崩す。政子は門へ歩き、背中が小さくなる
    cam(st, EXT + Vector((0.40, -24.0, 1.20)), EXT + Vector((0.40, -7.0, 1.79)), 60, focus="masako", fstop=8.0)


def c702(st, t, d):
    # 縁側の廊下: 政子が歩いてきて止まり、障子の方を向く
    # 歩きながら障子（北）の方へ曲がり、足をそろえて止まる。止まる 0.7 秒前から曲がり始め、歩き終えた時に 140 度、
    # 足をそろえる間に残りを回す。頭は体より 0.35 秒先に向く（横のずれは約 0.21 m なので、縁側の真ん中寄りを歩く）
    # 歩き終える時刻は、宙の足が床の足の横を通る所（記録の 4.0 秒）。後ろで上がった所で止めると、最後の一歩が袴の外へ大きく出る
    # すり足（gait.py の "suri"）。4.0 秒は片足が宙の真ん中に来る時刻。止まる所は、7-04 で歩き出す所（masako_outside）にそろえる
    t_walk = gait.mid_swing("suri", 4.0)
    yaw_fn = lambda x: 90 + 90 * ramp(x, t_walk - 0.7, t_walk + 0.6)
    po = masako_outside()
    ch = walk_and_turn(st, "masako", (po.x, po.y, -0.015), yaw_fn, t_walk, t, cache=("masako", "c702"))
    hy = math.radians(yaw_fn(t + 0.35))
    look(st, "masako", ch["pos"] + Vector((2.0 * math.sin(hy), -2.0 * math.cos(hy), 1.25)))
    # 縁側を東の端の外から西へ、一点透視で（中間の空間）。右に障子、左に柱の列。政子は奥から歩いてきて、障子の前で止まる
    cam(st, (3.30, -1.80, 0.62), (-1.50, -1.80, 0.79), 60, focus="masako", fstop=5.6, near=1.0)
    st.shoji = {}


def yoshiko_reading(st, t, head_turn=0.0):
    ch = seated(st, "yoshiko", Y_SEAT, 0, lean=8)
    hz = costume.seiza_hips_z("yoshiko")
    sway = 0.008 * math.sin(t * 0.9)
    for s, sg in (("L", 1), ("R", -1)):
        ch["ik"][s] = (Vector((sg * 0.15, -0.30, hz + 0.20 + sway)), H_hold(s), 1.0)
        ch["pole"][s] = Vector((sg * 0.45, 0.10, hz + 0.10))
    grip(ch)
    st.props["cert"] = (cert_matrix(st, "yoshiko"), True)
    tgt = st.props["cert"][0].translation
    look(st, "yoshiko", tgt, (head_turn, 0, 0))
    face(st, "yoshiko", **F_READ)
    return ch


# ---- 7-03・7-04 の政子の入り方（2026-12-03 作者の指摘「襖を開けたら閉めてから奥へ」）
# 縁側に立って右手で障子を開け、小股で入り、障子の方へ向き直って左手・右手の順に閉め、席の方へ向き直って歩き、座る。
# 作法では座って開け閉めする（MyWiki の meiji-manners.md 節 2）。ここは家の中の従姉妹の部屋で、カットの長さも限られるので、
# 立ったままの略式にした。手は障子の縁（框）に掛け、障子の面に沿って動かす
SHOJI_Y = -1.35                 # 障子の溝
SHOJI_EDGE0 = -1.80             # 閉めた時の、入口の障子の西の縁
WALK_SPEED_704 = 1.0            # 7-04 の歩きはすり足（gait.py の "suri"、0.47m/秒）。前の歩きの記録は足の運びを 1.5 倍にしていた
# 入って向き直る所（敷居から 0.30m 内）と、入る歩きの長さ（片足が宙の真ん中で止まる時刻）。歩き始め（縁側で立つ所）は
# (-1.52, -1.85) になる。止まる所は 1 歩ごとの段で決まり、1.2〜1.4 秒では (-1.50, -1.58) で障子に近すぎた。7-02 はここで止まる
P_IN = Vector((-1.50, -1.05, 0.0))
TW_IN = 1.714
# 席へ歩く長さと向き。歩き始めが P_IN から席の側へ 21cm の所に来る組（向き直る間にその分を進む）。席の向きは 114.7 度。
# 3.429 秒より 1 歩長い 4.0 秒では、歩き始めが P_IN より 6cm 後ろになった
TW_SEAT = 3.429
YAW_SEAT = 115.0
_WS = {}


def yaw_in(x):
    return 180.0


def yaw_seat(x):
    return YAW_SEAT + (90.0 - YAW_SEAT) * ramp(x, TW_SEAT - 0.4, TW_SEAT + 0.5)


def shoji_edge(open_frac):
    return SHOJI_EDGE0 + SHOJI_OPEN * open_frac


def hand_on_shoji(st, key, s, edge_x, w, facing_north):
    """片手を障子の縁に掛ける（w で横の置き場所から混ぜる）。手のひらは障子の面へ、指は上"""
    if w <= 0:
        return
    ch = st.chars[key]
    yd = -0.03 if facing_north else 0.03
    world = Vector((edge_x, SHOJI_Y + yd, 0.92))
    if facing_north:
        # 縁側から手を伸ばす時は、上体を少し前へ傾ける（障子まで 0.43m あり、腕だけでは届かない）
        ch["pose"] = add(ch["pose"], {"J_Bip_C_Spine": [("x", 6 * w)], "J_Bip_C_Chest": [("x", 3 * w)]})
    loc = to_local(st, key, world)
    p_side, D_side, _ = ch["ik"][s]
    sx = 1 if s == "L" else -1
    M0 = _basis((sx, 0, 0), (0, 0, -1))
    D_door = (_basis(Vector((0, -0.25, 1.0)), Vector((0, -1, 0))) @ M0.inverted()).to_quaternion()
    ch["ik"][s] = (p_side.lerp(loc, w), D_side.slerp(D_door, w), 1.0)
    ch["pole"][s] = ch["pole"][s].lerp(Vector((sx * 0.45, 0.20, 0.9)), w)
    for b, rots in rig.grip_hand(s, curl=(4, 6, 4), thumb=(10, 8, 4)).items():
        ch["pose"][b] = rig.chain(*rots)


def pivot(st, key, p_from, p_to, yaw_from, yaw_to, u):
    """その場で向きを変える。70 度ごとに 1 歩、左右の足を交互に小さく上げて踏みかえる"""
    u = min(1.0, max(0.0, u))
    e = ease(u)
    ch = standing(st, key, p_from.lerp(p_to, e), yaw_from + (yaw_to - yaw_from) * e)
    n = max(2, math.ceil(abs(yaw_to - yaw_from) / 70.0))
    first = "R" if yaw_to < yaw_from else "L"           # 回る側の足から出す
    for i in range(n):
        side = first if i % 2 == 0 else ("L" if first == "R" else "R")
        a, b = i / n - 0.05, (i + 1) / n + 0.05
        k = math.sin(math.pi * min(1.0, max(0.0, (u - a) / (b - a))))
        if k > 0:
            ch["pose"] = add(ch["pose"], {f"J_Bip_{side}_UpperLeg": [("x", -7 * k)], f"J_Bip_{side}_LowerLeg": [("x", 14 * k)]})
    return ch


_SIT = {}


def sit_pose(key, lean, e):
    """立ち姿から正座へ混ぜた姿勢。足を体の下に収めたまま沈む（2026-12-03）。
    - 膝: 途中（75% まで）は腿の角度の 2 倍だけ曲げ、足首を股関節の真下に保つ。最後に脛を寝かせる。
      そのまま混ぜると脛が腿より先に後ろへ倒れ、かかとが立ち姿の袴の後ろへ出た
    - 足首: 最後の 2 割で寝かせる（それまではつま先を下に向ける。跪座に近い形）"""
    a, b = P_stand(), P_seiza(key, lean)
    pose = anim.blend(a, b, e)
    ek = 0.8 * e + 0.2 * ramp(e, 0.75, 1.0)
    ef = ramp(e, 0.8, 1.0)
    for s in "LR":
        bn = f"J_Bip_{s}_LowerLeg"
        pose[bn] = a.get(bn, Quaternion()).slerp(b.get(bn, Quaternion()), ek)
        for bn in (f"J_Bip_{s}_Foot", f"J_Bip_{s}_ToeBase"):
            if bn in a and bn in b:
                pose[bn] = a[bn].slerp(b[bn], ef)
            elif bn in b:
                pose[bn] = Quaternion().slerp(b[bn], ef)
    return pose


def sit_table(key, lean=10, n=40):
    """立ち姿から正座へ混ぜる途中の、腰の高さの下限（m）。膝・足首・つま先の付け根が、立ち姿と正座のうち低い方の高さより
    床へ近づかないように、骨を当てて測る（1 回だけ）。前は膝立ち（脛を後ろへ水平に）を経ていて、立ち姿の袴の後ろから
    脛の先の足袋が 40cm 出た（脚は袴の中を抜いてあるので、足袋だけが床に離れて見えた。2026-12-03 作者の指摘「透明な足」）"""
    ck = (key, lean)
    if ck in _SIT:
        return _SIT[ck]
    arm = _arm(key)
    rig.place(arm, (0, 0, 0), 0)
    for s in "LR":
        rig.ik_influence(arm, 0.0, s)
    names = [f"J_Bip_{s}_{b}" for s in "LR" for b in ("LowerLeg", "Foot", "ToeBase")]

    def measure(pose):
        rig.reset(arm)
        for b, L in pose.items():
            if b in arm.pose.bones:
                rig.set_local(arm, b, L)
        rig.set_hips(arm, Vector((0, 0, 0)))
        bpy.context.view_layer.update()
        return [(arm.matrix_world @ arm.pose.bones[b].head).z for b in names]

    st_h, sz = hips_rest(key).z, costume.seiza_hips_z(key)
    za = [z + st_h for z in measure(sit_pose(key, lean, 0.0))]
    zb = [z + sz for z in measure(sit_pose(key, lean, 1.0))]
    clear = [min(p, q) for p, q in zip(za, zb)]
    need = []
    for i in range(n + 1):
        zs = measure(sit_pose(key, lean, i / n))
        need.append(max(c - z for c, z in zip(clear, zs)))
    _SIT[ck] = need
    return need


def sit_down(st, key, pos, yaw, u, lean=10):
    """立ち姿から正座へ（u 0〜1）。足は体の下に収めたまま、膝を曲げて腰を沈める。手は袴の横から膝の上へ"""
    ch = seated(st, key, pos, yaw, lean=lean)
    lap = {s: (ch["ik"][s], ch["pole"][s]) for s in "LR"}
    e = ease(u)
    need = sit_table(key, lean)
    f = e * (len(need) - 1)
    i = min(len(need) - 2, int(f))
    lo = need[i] + (need[i + 1] - need[i]) * (f - i)
    st_h, sz = hips_rest(key).z, costume.seiza_hips_z(key)
    hz = min(st_h, max(st_h + (sz - st_h) * e, lo))
    ch["pose"] = sit_pose(key, lean, e)
    ch["hips"] = Vector((0, -0.007 * (1 - e), hz))
    # 腰が正座の高さの 6cm 上まで下りたら、正座の袴へ（立ち姿の袴は腰と一緒に床の下へ沈んでいる）
    ch["hakama"] = "seiza" if hz < sz + 0.06 else "stand"
    ch["ik"] = {}
    side_arms(ch, key)
    w = ramp(u, 0.45, 1.0)
    for s in "LR":
        ps, Ds, _ = ch["ik"][s]
        (pl, Dl, _), pole_l = lap[s]
        ch["ik"][s] = (ps.lerp(pl, w), Ds.slerp(Dl, w), 1.0)
        ch["pole"][s] = ch["pole"][s].lerp(pole_l, w)
    return ch


def masako_outside():
    """7-03 の終わりに政子が立つ所（入る歩きの始め）"""
    if "out" not in _WS:
        _WS["out"] = walk_start("masako", P_IN, yaw_in, TW_IN, speed=WALK_SPEED_704, stop=0.5, start=0.25)
    return _WS["out"]


def masako_seat_start():
    """席へ歩き出す所"""
    if "seat" not in _WS:
        c = M_SEAT + Vector((-0.02, 0.0, 0.0))
        _WS["seat"] = walk_start("masako", c, yaw_seat, TW_SEAT, speed=WALK_SPEED_704, stop=0.5, start=0.25)
    return _WS["seat"]


def switch_frac(x):
    """障子の縁が x（体の中ほど）に来る時の開き具合。手はここで持ち替える（縁が体の左にある間は左手、右へ越えたら右手）"""
    return (x - SHOJI_EDGE0) / SHOJI_OPEN


def c703(st, t, d):
    # 芳子が修業証書を読む。最後に障子の外で政子が止まり、左手で障子を開け始める（縁は政子の左にある）
    yoshiko_reading(st, t, head_turn=-25 * ramp(t, d - 1.0, d - 0.3))
    po = masako_outside()
    standing(st, "masako", po, 180)
    st.shoji[0] = SHOJI_OPEN * ramp(t, d - 0.8, d) * 0.4
    hand_on_shoji(st, "masako", "L", shoji_edge(st.shoji[0] / SHOJI_OPEN), ramp(t, d - 1.4, d - 0.8), True)
    look(st, "masako", Vector((po.x, SHOJI_Y, 0.95)))
    # 西の壁ぎわから芳子の横顔（7-02 の 180 度反対）。右に文机と障子。最後に芳子が障子の方へ顔を向ける動きで次へつなぐ
    cam(st, (-1.70, -0.40, 0.48), (0.95, -0.42, 0.62), 60, focus="yoshiko", fstop=5.6)


# 7-04 の段取り（秒）
T_OPEN_L = (0.0, 0.25)           # 左手で体の中ほどまで開ける
T_OPEN = (0.3, 0.8)              # 右手に替えて開け切る
T_IN = 0.8                       # 入る歩きの始め
T_TURN1 = (T_IN + TW_IN + 0.5, T_IN + TW_IN + 1.3)      # 障子の方（南）へ向き直る
T_CLOSE_L = (T_TURN1[1] - 0.1, T_TURN1[1] + 0.4)        # 左手で体の中ほどまで閉める
T_CLOSE_R = (T_CLOSE_L[1], T_CLOSE_L[1] + 0.5)          # 右手に替えて閉め切る
T_TURN2 = (T_CLOSE_R[1], T_CLOSE_R[1] + 0.5)            # 席の方へ向き直る
T_SEAT = T_TURN2[1]                                     # 席へ歩き出す
T_SIT = T_SEAT + TW_SEAT + 0.5                          # 座り始める（1.5 秒で正座）


def c704(st, t, d):
    # 政子が障子を開けて入り、閉めてから芳子の前まで歩いて正座し、うつむく
    # 芳子: 証書を膝へ下ろし、政子が障子を閉める間に西（政子の方）へ向き直る
    turn = ramp(t, T_TURN1[1], T_TURN2[1] + 0.2)
    ch = seated(st, "yoshiko", Y_SEAT, -90 * turn)
    hz = costume.seiza_hips_z("yoshiko")
    lower = ramp(t, 0.8, 1.8)
    up_l = PAPER_UP_READ.lerp(PAPER_UP_LAP, lower).normalized()
    for s, sg in (("L", 1), ("R", -1)):
        p_read = Vector((sg * 0.15, -0.30, hz + 0.20))
        p_lap = Vector((sg * 0.14, -0.24, hz + 0.06))
        ch["ik"][s] = (p_read.lerp(p_lap, lower), H_hold(s, up_l), 1.0)
        ch["pole"][s] = Vector((sg * 0.45, 0.10, hz + 0.10))
    grip(ch)
    st.props["cert"] = (cert_matrix(st, "yoshiko", up_l), True)
    face(st, "yoshiko", **mixf(F_READ, F_NEUTRAL, lower))
    look(st, "yoshiko", lambda: head_pos("masako", st) if t > 1.2 else st.props["cert"][0].translation, (0, 0, 0))

    # 障子: 左手で体の中ほどまで → 右手で開け切る → 開けたまま → 左手で体の中ほどまで → 右手で閉め切る
    po = masako_outside()
    so, sc = switch_frac(po.x), switch_frac(P_IN.x)
    if t < T_CLOSE_L[0]:
        op = 0.4 + (so - 0.4) * ramp(t, *T_OPEN_L) + (1.0 - so) * ramp(t, *T_OPEN)
    else:
        op = 1.0 - (1.0 - sc) * ramp(t, *T_CLOSE_L) - sc * ramp(t, *T_CLOSE_R)
    st.shoji[0] = SHOJI_OPEN * op
    edge = shoji_edge(op)

    c = M_SEAT + Vector((-0.02, 0.0, 0.0))
    p2 = masako_seat_start()
    w_open_l = 1.0 - ramp(t, T_OPEN_L[1], T_OPEN_L[1] + 0.25)
    w_open_r = ramp(t, T_OPEN_L[1] - 0.2, T_OPEN[0]) * (1.0 - ramp(t, T_OPEN[1] - 0.05, T_IN + 0.25))
    if t < T_IN:
        ch = standing(st, "masako", po, 180)
        hand_on_shoji(st, "masako", "L", edge, w_open_l, True)
        hand_on_shoji(st, "masako", "R", edge, w_open_r, True)
        look(st, "masako", Vector((edge, SHOJI_Y, 0.95)))
    elif t < T_TURN1[0]:
        ch = walk_fast(st, "masako", P_IN, yaw_in, TW_IN, t - T_IN, speed=WALK_SPEED_704, stop=0.5,
                       cache=("masako", "c704in"), start=0.25)
        hand_on_shoji(st, "masako", "R", edge, w_open_r, True)
        look(st, "masako", ch["pos"] + Vector((0, 2.0, 1.15)))
    elif t < T_TURN2[0]:
        ch = pivot(st, "masako", P_IN, P_IN, 180.0, 0.0, (t - T_TURN1[0]) / (T_TURN1[1] - T_TURN1[0]))
        # 左手で縁を持って体の中ほどまで、右手に替えて閉め切る
        wl = ramp(t, T_CLOSE_L[0] - 0.25, T_CLOSE_L[0]) * (1 - ramp(t, T_CLOSE_L[1], T_CLOSE_L[1] + 0.3))
        wr = ramp(t, T_CLOSE_R[0] - 0.25, T_CLOSE_R[0]) * (1 - ramp(t, T_CLOSE_R[1], T_CLOSE_R[1] + 0.3))
        hand_on_shoji(st, "masako", "L", edge, wl, False)
        hand_on_shoji(st, "masako", "R", edge, wr, False)
        look(st, "masako", Vector((edge, SHOJI_Y, 0.95)))
    elif t < T_SIT:
        if t < T_SEAT:
            ch = pivot(st, "masako", P_IN, p2, 0.0, YAW_SEAT, (t - T_TURN2[0]) / (T_TURN2[1] - T_TURN2[0]))
            wr = 1 - ramp(t, T_CLOSE_R[1], T_CLOSE_R[1] + 0.3)
            hand_on_shoji(st, "masako", "R", SHOJI_EDGE0, wr, False)
        else:
            ch = walk_fast(st, "masako", c, yaw_seat, TW_SEAT, t - T_SEAT, speed=WALK_SPEED_704, stop=0.5,
                           cache=("masako", "c704seat"), start=0.25)
        # 歩く間は体より少し先の向きを見て、近づくにつれて芳子の顔へ
        hy = math.radians(yaw_seat(max(0.0, t - T_SEAT) + 0.4) if t >= T_SEAT else ch["yaw"])
        ahead = ch["pos"] + Vector((2.0 * math.sin(hy), -2.0 * math.cos(hy), 1.15))
        wy = ramp(t, T_SEAT + 1.0, T_SEAT + 2.2)
        look(st, "masako", lambda: ahead.lerp(head_pos("yoshiko", st), wy))
    else:
        ch = sit_down(st, "masako", c, 90, ramp(t, T_SIT, T_SIT + 1.5))
        down = ramp(t, T_SIT + 1.5, d)
        look(st, "masako", lambda: head_pos("yoshiko", st), (0, 22 * down, 0))
    face(st, "masako", **mixf(F_NEUTRAL, F_SORROW, ramp(t, T_SIT - 0.8, T_SIT + 1.0)))
    # 北の壁の外から南へ（引き）。画面の右の開いた障子の向こうから政子が現れ、左の芳子の前まで歩いて座る。
    # 部屋の中からでは、立った人が 60mm に入らない（2.5m しか離れられない）。カメラを壁の外 2.55m に置き、壁は near で切る
    cam(st, (-0.10, 3.90, 0.75), (-0.10, -0.60, 0.82), 60, focus="masako", fstop=5.6, near=2.75)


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
        # 肘は体の横で少し後ろ。前は 0.45m 外へ向けていて、膝に手を置いた時に袖が翼のように開いた（2026-12-03）
        ch["pole"][s] = Vector((sg * 0.30, 0.22, hz + 0.25))
    return ch


# 正面の切り返し。2 人を結ぶ線を聞き手の後ろへ延ばした所から、話し手の顔と胸を 75mm で撮る。聞き手は描かない
# （小津の現場で相手をずらして座らせたのと同じ働き）。2 人とも距離 1.83m・高さ 0.65m・注視点 0.73m にそろえ（正座の目の骨は
# 2 人とも約 0.82m）、目が画面の同じ高さに来るようにする。カメラを線から 8cm ずらし、2 人とも目線がレンズの左上を通る
def cam_masako(st):
    st.hidden.add("yoshiko")
    st.props.pop("cert", None)          # 芳子の手の証書も描かない（机の上に置いた後は画面の外）
    cam(st, (2.05, -0.22, 0.65), (0.22, -0.30, 0.73), 75, focus="masako", fstop=5.6, near=0.3)   # 東の壁の外 0.25m


def cam_yoshiko(st):
    st.hidden.add("masako")
    cam(st, (-0.95, -0.38, 0.65), (0.88, -0.30, 0.73), 75, focus="yoshiko", fstop=5.6)


def cam_two_north(st):
    # 2 人を北から横向きに、腰から上（引き直し）。北の壁の外 0.85m から。画面の右に政子、左に芳子
    cam(st, (0.55, 2.20, 0.60), (0.55, -0.30, 0.68), 60, focus=MID + Vector((0, 0, 0.77)), fstop=8.0, near=0.95)


def c705(st, t, d):
    # 政子が手をついて頭を下げる。座った全身（頭から畳についた手まで）を正面から
    # 前は 75mm の胸から上で、袖の上の端と袴の帯だけが画面の下に残り、袴が何か分からなかった（2026-12-03 作者の指摘）。
    # お辞儀は全身の動きなので、60mm で 2.6m 離れ、カメラは目の高さより下（0.47m）で水平に置く
    hd = ramp(t, 0.0, 0.9)
    bow = ramp(t, 0.4, 1.6) * 0.8
    masako_bow(st, bow, hd)
    face(st, "masako", **mixf(F_TEARFUL, F_APOLOGY, ramp(t, 0.5, 1.1)))   # 頭を下げながら目を閉じる
    look(st, "masako", None, (0, 18 * bow, 0))
    yoshiko_lap(st, t)
    st.shoji[0] = 0.0                  # 7-04 で政子が閉めた
    st.hidden.add("yoshiko")
    st.props.pop("cert", None)
    cam(st, (2.75, -0.24, 0.47), (0.15, -0.30, 0.47), 60, focus="masako", fstop=5.6, near=1.15)   # 東の壁の外 0.95m


def yoshiko_lap(st, t, surprised=0.0, look_down=1.0):
    ch = seated(st, "yoshiko", Y_SEAT, -90)
    hz = costume.seiza_hips_z("yoshiko")
    for s, sg in (("L", 1), ("R", -1)):
        ch["ik"][s] = (Vector((sg * 0.14, -0.24, hz + 0.06)), H_hold(s, PAPER_UP_LAP), 1.0)
        ch["pole"][s] = Vector((sg * 0.45, 0.10, hz + 0.10))
    grip(ch)
    st.props["cert"] = (cert_matrix(st, "yoshiko", PAPER_UP_LAP), True)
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
    st.shoji[0] = 0.0                  # 7-04 で政子が閉めた
    cam_yoshiko(st)


def put_cert_on_desk(st):
    M = Matrix.Translation((0.80, -0.80, 0.332)) @ Matrix.Rotation(math.radians(8), 4, 'Z')
    st.props["cert"] = (M, True)


def c707(st, t, d):
    # 政子の正面（7-05 と同じ構図）。顔を上げ、涙をこらえて話す。芳子は聞く（描かない）
    up = ramp(t, 0.3, 1.6)
    masako_bow(st, 0.8 * (1 - up), 1 - up)
    face(st, "masako", **mixf(F_APOLOGY, mixf(F_TEARFUL, F_SORROW, 0.3 * math.sin(t * 1.3) ** 2), ramp(t, 0.6, 1.6)))
    look(st, "masako", lambda: head_pos("yoshiko", st), (0, 10 * (1 - up) + 6 * ramp(t, d - 4, d - 1), 0))
    ch = seated(st, "yoshiko", Y_SEAT, -90)
    put_cert_on_desk(st)
    look(st, "yoshiko", lambda: head_pos("masako", st))
    face(st, "yoshiko", **mixf(F_SURPRISED, F_GENTLE, ramp(t, 1.0, 4.0)))
    st.shoji[0] = 0.0                  # 7-04 で政子が閉めた
    cam_masako(st)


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
    # 2 人を北から（引き直し）。芳子が首を振り、政子の手を取る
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
    st.shoji[0] = 0.0                  # 7-04 で政子が閉めた
    cam_two_north(st)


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
    # 7-08 と同じ北の軸の上で寄る。つないだ手の高さから水平に（小津は人を見下ろさない）
    hands = MID + Vector((-0.04, -0.01, 0.40))
    st.shoji[0] = 0.0                  # 7-04 で政子が閉めた
    cam(st, (0.51, 1.30, 0.42), (0.51, -0.31, 0.44), 60, focus=hands, fstop=8.0)


def c710(st, t, d):
    # 芳子の正面（7-06 と同じ構図）。つないだ手は画面の下の外
    seated(st, "masako", M_SEAT, 90, lean=6)
    seated(st, "yoshiko", Y_SEAT, -90)
    put_cert_on_desk(st)
    hands_joined(st, 1.0, 1.0)
    look(st, "yoshiko", lambda: head_pos("masako", st))
    look(st, "masako", lambda: head_pos("yoshiko", st))
    face(st, "yoshiko", **{**F_JOY_TEARS, "mth_fun": 0.5 + 0.25 * ramp(t, 1.5, 3.5)})   # 目は細めず（涙の光を見せる）、口元の笑みだけ深くなる
    face(st, "masako", **F_JOY_TEARS)
    st.shoji[0] = 0.0                  # 7-04 で政子が閉めた
    cam_yoshiko(st)


def c711(st, t, d):
    # 政子の正面（7-05・7-07 と同じ構図、7-10 の 180 度反対）。涙をためて微笑む
    seated(st, "masako", M_SEAT, 90, lean=6)
    seated(st, "yoshiko", Y_SEAT, -90)
    put_cert_on_desk(st)
    hands_joined(st, 1.0, 1.0)
    look(st, "yoshiko", lambda: head_pos("masako", st))
    look(st, "masako", lambda: head_pos("yoshiko", st))
    face(st, "yoshiko", **F_JOY_TEARS)
    face(st, "masako", **mixf(F_JOY_TEARS, F_TEARS_CLOSED, ramp(t, 3.5, 4.6) * (1 - ramp(t, 7.5, 8.6))))
    # 調べた案では 2 人の引きだったが、政子の涙と微笑み（目を閉じる所）は寄りでないと見えないので、正面の寄りにした
    st.shoji[0] = 0.0                  # 7-04 で政子が閉めた
    cam_masako(st)


def c712(st, t, d):
    # 人のいない縁側（中間の空間）。7-02 と同じ縁側を、西の端の外から東へ（7-02 の 180 度反対）。右に柱の列と庭、上に空。
    # 太陽は画面に入れない。桃の木を大きく写す案は、木の形の粗さが目立った
    st.shoji[0] = 0.0                  # 7-04 で政子が閉めた
    cam(st, (-5.0, -1.80, 0.62), (3.0, -1.80, 0.79), 60, focus=4.0, fstop=8.0, near=0.5)


# お手玉（2026-12-03 作者の指摘「手のひらではない所で玉が跳ねている」）。前は手首の上で玉を上下させていた。
# 2 個の玉で、右手で左斜め上へ投げ、その間に左手の玉を右手へ渡し、左手で受ける（MyWiki の meiji-manners.md 節 4）。
# 1 投げ 0.5 秒前後、玉は手から 20cm ほど上がる。玉が落ちる所は、その時刻の手のひらの位置から放物線を逆に解いて決める
OTEDAMA = {"masako": (0.50, 0.00, ("otedama0", "otedama2")), "yoshiko": (0.56, 0.21, ("otedama1", "otedama3"))}   # 1 投げの秒、始めのずれ、玉
_G = Vector((0.0, 0.0, -9.8))


def _keys(ks, s):
    """(s, 値, 補い方) の並びから s の値。補い方は区間の終わりの側に書く: "e" 両端でゆるやか、"i" 加速（投げ上げ）"""
    for (s0, v0, _), (s1, v1, m) in zip(ks, ks[1:]):
        if s <= s1:
            u = 0.0 if s1 == s0 else (s - s0) / (s1 - s0)
            return v0.lerp(v1, u * u if m == "i" else ease(u))
    return ks[-1][1].copy()


def otedama_hand(hz, side, s):
    """1 投げの間（s 0〜1）の手首の位置（局所）。右: 投げる → 中ほどで左の玉を受ける → 下ろす → すくい上げて投げる。
    左: 玉を持って中ほどへ寄せ、右へ渡す → 外へ戻って受ける構え → 受けて少し沈む → 戻る"""
    V = Vector
    if side == "R":
        ks = [(0.00, V((-0.09, -0.26, hz + 0.22)), "e"), (0.24, V((-0.04, -0.25, hz + 0.165)), "e"),
              (0.40, V((-0.04, -0.25, hz + 0.16)), "e"), (0.70, V((-0.10, -0.25, hz + 0.14)), "e"),
              (0.84, V((-0.10, -0.25, hz + 0.14)), "e"), (1.00, V((-0.09, -0.26, hz + 0.22)), "i")]
    else:
        ks = [(0.00, V((0.10, -0.25, hz + 0.17)), "e"), (0.20, V((0.04, -0.25, hz + 0.18)), "e"),
              (0.24, V((0.04, -0.25, hz + 0.18)), "e"), (0.50, V((0.11, -0.25, hz + 0.18)), "e"),
              (0.80, V((0.11, -0.25, hz + 0.18)), "e"), (0.88, V((0.11, -0.25, hz + 0.15)), "e"),
              (1.00, V((0.10, -0.25, hz + 0.17)), "e")]
    return _keys(ks, s)


def H_cup(side):
    """お手玉を受ける手: 手のひらは上（少し内へ）、指は前で少し外へ。手の向きと、軸の行列（列: 指・手のひらの向き）"""
    sx = 1 if side == "L" else -1
    B = _basis(Vector((sx * 0.25, -1.0, -0.1)), Vector((-sx * 0.15, 0.0, 1.0)))
    M0 = _basis((sx, 0, 0), (0, 0, -1))
    return (B @ M0.inverted()).to_quaternion(), B


def otedama_palm(hz, side, s):
    """手のひらに載った玉の中心（局所）: 手首から指の向きへ 4.5cm、手のひらの面から 1.2cm 上に、玉の半分の高さ 2.1cm"""
    _, B = H_cup(side)
    return otedama_hand(hz, side, s) + B.col[0] * 0.045 + B.col[1] * (0.012 + 0.021)


def otedama_ball(hz, psi, th):
    """1 個の玉の位置（局所）。psi は 2 投げで 1 周（0〜2）: 右手から左手へ飛ぶ（0〜0.8）→ 左手（〜1.24）→ 右手へ渡る（〜1.40）
    → 右手（〜2.0）"""
    def fly(sa, pa, sb, pb, u0, dur):
        p0, p1 = otedama_palm(hz, sa, pa), otedama_palm(hz, sb, pb)
        T = dur * th
        v = (p1 - p0) / T - 0.5 * _G * T
        tau = u0 * th
        return p0 + v * tau + 0.5 * _G * tau * tau
    if psi < 0.8:
        return fly("R", 0.0, "L", 0.8, psi, 0.8)
    if psi < 1.24:
        return otedama_palm(hz, "L", psi if psi < 1.0 else psi - 1.0)
    if psi < 1.40:
        return fly("L", 0.24, "R", 0.40, psi - 1.24, 0.16)
    return otedama_palm(hz, "R", psi - 1.0)


def otedama(st, t):
    """お手玉: 2 人とも 2 個の玉で（芳子は少し遅い拍子）。手の IK と、玉の位置（世界）"""
    out = {}
    for key in KEYS:
        ch = st.chars[key]
        hz = costume.seiza_hips_z(key)
        th, off, names = OTEDAMA[key]
        x = (t + off) / th
        s = x % 1.0
        for side in "LR":
            sx = 1 if side == "L" else -1
            ch["ik"][side] = (otedama_hand(hz, side, s), H_cup(side)[0], 1.0)
            ch["pole"][side] = Vector((sx * 0.40, 0.10, hz + 0.15))
            for b, rots in rig.grip_hand(side, curl=(14, 20, 12), thumb=(-40, -10, 0)).items():
                ch["pose"][b] = rig.chain(*rots)
        Ry = Matrix.Rotation(math.radians(ch["yaw"]), 4, 'Z')
        for k, nm in enumerate(names):
            psi = (x + k) % 2.0
            p = ch["pos"] + (Ry @ otedama_ball(hz, psi, th).to_4d()).to_3d()
            spin = Matrix.Rotation(-math.pi * 1.2 * min(psi, 0.8) / 0.8, 4, 'Y')       # 飛ぶ間に半回転ほど
            out[nm] = (Matrix.Translation(p) @ Ry @ spin, True)
    return out


def c713(st, t, d):
    # お手玉で遊ぶ
    seated(st, "masako", M_SEAT, 90, lean=4)
    seated(st, "yoshiko", Y_SEAT, -90, lean=4)
    put_cert_on_desk(st)
    st.props.update(otedama(st, t))
    for key in KEYS:
        # 目は玉の上がる所（両手の間の 30cm 上）を見て、ときどき相手の顔を見る
        ch = st.chars[key]
        hz = costume.seiza_hips_z(key)
        Ry = Matrix.Rotation(math.radians(ch["yaw"]), 4, 'Z')
        o = ch["pos"] + (Ry @ Vector((0.0, -0.27, hz + 0.47)).to_4d()).to_3d()
        w = 0.6 * max(0.0, math.sin(t * 0.7 + KEYS.index(key) * 1.3)) ** 4
        look(st, key, lambda o=o, key=key, w=w: o.lerp(head_pos("masako" if key == "yoshiko" else "yoshiko", st), w))
        # 玉を目で追う間は目を開け、相手を見る時に笑う（前は目を細めた笑い顔のままで、玉を見ていないように見えた）
        face(st, key, **mixf(F_PLAY, F_LAUGH if key == "masako" else F_JOY, min(1.0, w * 1.7)))
    # 縁側から北へ、2 人を横向きに（7-08 の 180 度反対。障子は near で切る）。画面の左に政子、右に芳子。手前に文机の証書
    st.shoji[0] = 0.0                  # 7-04 で政子が閉めた
    cam(st, (0.55, -2.40, 0.52), (0.55, -0.30, 0.64), 60, focus=MID + Vector((0, 0, 0.77)), fstop=8.0, near=1.1)


T_BACK = (13.0, 14.5)            # 7-14: 見つめ合った後、夕日の方へ向き直る
T_TOUCH = (16.0, 17.4)           # 7-14: 頭を寄せて触れ合わせる（暗くなり始めるのは 20.7 秒）
TOUCH_SPINE = 3.0                # 背骨を内へ足す（度）
TOUCH_ROLL = 12.0                # 首と頭を内へ傾ける（度、首 4 割・頭 6 割）


def c714(st, t, d):
    # 白い障子に並んだ 2 人の影。卵色の夕日。部屋の中から障子を見る
    st.light = "evening"
    for key, x, yaw in (("masako", -0.24, 0), ("yoshiko", 0.24, 0)):
        seated(st, key, (x, -1.68, -0.015), yaw, lean=3)
    lean = ramp(t, 3.0, 6.5)
    # 終わりに頭を寄せて触れ合わせる（2026-12-03 作者の依頼「動かないなと思っていたら、すっと頭を触れ合わせる」）。
    # 見つめ合った後、夕日の方へ向き直り、少し止まってから、目を閉じて頭を傾け、こめかみの辺りの髪を触れ合わせる。
    # 並んだまま寄せるので、障子の 2 つの影が 1 つにつながる。傾ける量は、髪の端が 1cm 重なる所を Blender で測って決めた
    touch = ramp(t, *T_TOUCH)
    st.chars["masako"]["pose"] = add(st.chars["masako"]["pose"], {"J_Bip_C_Spine": [("y", 7 * lean + TOUCH_SPINE * touch)],
                                                                 "J_Bip_C_Neck": [("y", 6 * lean)]})      # 政子（西）は東（+X）へ
    st.chars["yoshiko"]["pose"] = add(st.chars["yoshiko"]["pose"], {"J_Bip_C_Spine": [("y", -7 * lean - TOUCH_SPINE * touch)],
                                                                   "J_Bip_C_Neck": [("y", -8 * lean)]})
    # 夕日を見ていた 2 人が、肩を寄せたあと顔を見合わせ（障子の影に 2 人の横顔が並ぶ）、また夕日の方へ向き直る
    turn = ramp(t, 7.5, 10.0) * (1 - ramp(t, *T_BACK))
    for key in KEYS:
        other = "yoshiko" if key == "masako" else "masako"
        sg = 1 if key == "masako" else -1
        look(st, key, lambda key=key, other=other, turn=turn: Vector((-3.0, -6.0, 1.8)).lerp(head_pos(other, st), turn),
             (0, -6 * (1 - turn), sg * TOUCH_ROLL * touch))
        f = mixf(F_JOY, F_GENTLE, ramp(t, *T_BACK))
        face(st, key, **mixf(f, F_TEARS_CLOSED, ramp(t, T_TOUCH[0] + 0.2, T_TOUCH[1] - 0.2)))
    # 部屋の中から障子を正面に、動かさずに。真ん中の縦の桟の左右に 2 人の影が 1 つずつ並ぶ（同じ形をくり返す、相似形）。
    # 座った 2 人の頭の影は、障子の高さ 0.8〜0.9m
    st.shoji[0] = 0.0                  # 7-04 で政子が閉めた
    cam(st, (0.0, 1.20, 0.85), (0.0, -1.35, 0.85), 60, focus=(0.0, -1.35, 0.9), fstop=8.0)


CUT_FN = {"7-01": c701, "7-02": c702, "7-03": c703, "7-04": c704, "7-05": c705, "7-06": c706, "7-07": c707,
          "7-08": c708, "7-09": c709, "7-10": c710, "7-11": c711, "7-12": c712, "7-13": c713, "7-14": c714}


def state(t):
    global _GAIT
    st = State(t)
    _GAIT = GAIT_OF.get(st.cut)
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
    for i, col in enumerate(OTEDAMA_COLORS):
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
    for nm in PROPS:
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
