# 姿勢の道具: VRM の「T ポーズからの回転」（正規化した局所回転）を、Blender の軸（X = キャラの左、Y = 後ろ、Z = 上）で書く。
#
# Blender の骨は向き（ロール）がまちまちなので、そのまま回すと意図と違う軸で回る。そこで、
#   L_b = 親から見た回転（T ポーズの向きを基準にした、Blender の軸での回転）
#   B_b = R_b^-1 L_b R_b   （R_b は骨の休みの向き。B_b は pose_bone.rotation_quaternion）
# と変換する。VRM 0.x は休みの回転がすべて 0 なので、L_b を glTF の軸に移すと、そのまま VRM の局所回転になる。
#   Blender (x, y, z) -> VRM 0.x の glTF (-x, z, y)  （VRM 0.x は -Z を向き、-X がキャラの左）
import bpy, math
from mathutils import Quaternion, Vector, Matrix

C_B2G = Matrix(((-1, 0, 0), (0, 0, 1), (0, 1, 0)))     # 回転の行列（行列式 +1）


def q(axis, deg):
    ax = {"x": (1, 0, 0), "y": (0, 1, 0), "z": (0, 0, 1)}[axis] if isinstance(axis, str) else axis
    return Quaternion(Vector(ax), math.radians(deg))


def chain(*rots):
    """chain(("x", 10), ("y", 20)) = まず x で 10 度、次に（世界の軸の）y で 20 度"""
    out = Quaternion()
    for a, d in rots:
        out = q(a, d) @ out
    return out


def mirror_q(qq):
    """左右反転（x -> -x の鏡）: 回転軸の y と z の成分の符号が変わる"""
    return Quaternion((qq.w, qq.x, -qq.y, -qq.z))


def mirror_name(n):
    if "_L_" in n:
        return n.replace("_L_", "_R_")
    if "_R_" in n:
        return n.replace("_R_", "_L_")
    return n


def rest_rot(arm, bone):
    return arm.data.bones[bone].matrix_local.to_quaternion()


def set_local(arm, bone, L):
    """L（Blender の軸での親から見た回転）を pose_bone に入れる"""
    pb = arm.pose.bones[bone]
    R = rest_rot(arm, bone)
    pb.rotation_mode = 'QUATERNION'
    pb.rotation_quaternion = R.inverted() @ L @ R


def get_local(arm, bone):
    """評価済みの姿勢から L を取り出す（制約・IK の結果も含む）"""
    pb = arm.pose.bones[bone]
    R = rest_rot(arm, bone)
    D = pb.matrix.to_quaternion() @ R.inverted()                  # 休みからの、アーマチュアの空間での回転
    if pb.parent:
        Rp = rest_rot(arm, pb.parent.name)
        Dp = pb.parent.matrix.to_quaternion() @ Rp.inverted()
        return Dp.inverted() @ D
    return D


def to_gltf(Lb):
    """Blender の軸の回転 -> VRM 0.x の glTF の軸の回転（x, y, z, w の順で返す）"""
    m = C_B2G @ Lb.to_matrix() @ C_B2G.transposed()
    g = m.to_quaternion()
    return (g.x, g.y, g.z, g.w)


def from_gltf(xyzw):
    x, y, z, w = xyzw
    m = C_B2G.transposed() @ Quaternion((w, x, y, z)).to_matrix() @ C_B2G
    return m.to_quaternion()


def reset(arm):
    for pb in arm.pose.bones:
        pb.rotation_mode = 'QUATERNION'
        pb.rotation_quaternion = Quaternion()
        pb.location = (0, 0, 0)
        pb.scale = (1, 1, 1)


def apply_pose(arm, pose, mirror=True):
    """pose = {"bones": {骨の名前: [(軸, 度), ...]}, "hips": (x, y, z) か None}
    左（_L_）だけ書いた骨は、mirror=True なら右にも鏡で入れる"""
    for name, rots in pose.get("bones", {}).items():
        L = chain(*rots) if not isinstance(rots, Quaternion) else rots
        if name in arm.pose.bones:
            set_local(arm, name, L)
        mn = mirror_name(name)
        if mirror and mn != name and mn not in pose["bones"] and mn in arm.pose.bones:
            set_local(arm, mn, mirror_q(L))
    if pose.get("hips") is not None:
        set_hips(arm, pose["hips"])


def set_hips(arm, pos):
    """腰の骨の頭を、アーマチュアの空間の pos に置く"""
    pb = arm.pose.bones["J_Bip_C_Hips"]
    b = arm.data.bones["J_Bip_C_Hips"]
    delta = Vector(pos) - b.head_local
    pb.location = b.matrix_local.to_3x3().inverted() @ delta


def place(arm, pos, yaw_deg=0.0):
    """アーマチュアを床の pos に置き、上から見て yaw_deg 回す（0 = -Y を向く、90 = +X を向く）。
    アーマチュアの回転は四元数なので rotation_euler は効かない"""
    arm.location = Vector(pos)
    arm.rotation_mode = 'QUATERNION'
    arm.rotation_quaternion = Quaternion(Vector((0, 0, 1)), math.radians(yaw_deg))


def key_pose(arm, frame, bones=None):
    for pb in arm.pose.bones:
        if bones is not None and pb.name not in bones:
            continue
        pb.keyframe_insert("rotation_quaternion", frame=frame)
        if pb.name == "J_Bip_C_Hips":
            pb.keyframe_insert("location", frame=frame)


FINGERS = ["Thumb", "Index", "Middle", "Ring", "Little"]


def relaxed_hand(curl=1.0, side="L"):
    """力を抜いた手: 指を軽く曲げる。左手の指は +X を向き、曲げると -Z（手のひら側）へ"""
    out = {}
    s = 1 if side == "L" else -1
    for f in FINGERS:
        for k in (1, 2, 3):
            if f == "Thumb":
                ang = [12, 14, 10][k - 1] * curl
                out[f"J_Bip_{side}_{f}{k}"] = [("z", -ang * s * 0.3), ("y", ang * s * 0.6)]
            else:
                ang = [18, 28, 20][k - 1] * curl
                out[f"J_Bip_{side}_{f}{k}"] = [("y", ang * s)]
    return out


def grip_hand(side, curl=(8, 10, 6), thumb=(25, 20, 15)):
    """紙の縁を持つ手: 4 本の指をそろえて少し曲げ（指の腹で紙の裏を支える）、親指を内へ曲げて紙の表を押さえる。
    曲げは y、指の開き（手のひらの面の中）は z。左手の値で、右は符号を反対にする（2026-12-03 作者の指摘
    「手を開いたまま紙を固定しているように見える」）"""
    s = 1 if side == "L" else -1
    spread = {"Index": 8, "Middle": 2, "Ring": -3, "Little": -8}
    out = {}
    for f in ("Index", "Middle", "Ring", "Little"):
        for k in (1, 2, 3):
            rots = [("y", curl[k - 1] * s)]
            if k == 1:
                rots.append(("z", spread[f] * s))
            out[f"J_Bip_{side}_{f}{k}"] = rots
    for k in (1, 2, 3):
        out[f"J_Bip_{side}_Thumb{k}"] = [("z", -thumb[k - 1] * s)]
    return out


# ---- 姿勢の辞書（左だけ書き、右は鏡） ----
def seiza(hips_z=0.29, thigh=-60, knee=150, foot=48, lean=4):
    b = {
        "J_Bip_L_UpperLeg": [("x", thigh), ("y", -2)],
        "J_Bip_L_LowerLeg": [("x", knee)],
        "J_Bip_L_Foot": [("x", foot)],
        "J_Bip_L_ToeBase": [("x", -10)],
        "J_Bip_C_Spine": [("x", lean)],
        "J_Bip_C_Chest": [("x", 2)],
        # 腕は下ろして、少し前へ（手の位置は IK で決める）
        "J_Bip_L_Shoulder": [("y", 6)],
        "J_Bip_L_UpperArm": [("y", 72), ("x", -18)],
        "J_Bip_L_LowerArm": [("z", -55)],
    }
    b.update(relaxed_hand(1.0, "L"))
    return {"bones": b, "hips": (0.0, 0.0, hips_z)}


def stand():
    b = {
        # 腕は体に沿わせ、ひじを少し曲げて手を腿の前へ（70 度では腕が開き、マネキンの立ち方に見えた）
        "J_Bip_L_UpperArm": [("y", 80), ("x", -4)],
        "J_Bip_L_LowerArm": [("z", -26), ("x", -50)],   # x: 前腕のひねり（手のひらを前ではなく体の側へ）
        "J_Bip_R_LowerArm": [("z", 26), ("x", 50)],     # 右は明示する（mirror_q は x の成分を残すので、ひねりが逆に効く）
        "J_Bip_L_Shoulder": [("y", 4)],
    }
    b.update(relaxed_hand(1.1, "L"))
    return {"bones": b, "hips": None}


# ---- IK: 手の位置と向きを決めると、肘と肩の回転が決まる ----
def _empty(name, parent, size=0.04):
    e = bpy.data.objects.get(name)
    if e is None:
        e = bpy.data.objects.new(name, None)
        parent.users_collection[0].objects.link(e)
        e.empty_display_size = size
    e.parent = parent
    e.matrix_parent_inverse = Matrix.Identity(4)
    e.hide_render = True
    return e


def setup_ik(arm, key, pole_angle=None):
    """左右の手に IK を付ける。目標 ik_<key>_<s>、肘の向き pole_<key>_<s>（アーマチュアの子）"""
    out = {}
    for s in "LR":
        tgt = _empty(f"ik_{key}_{s}", arm)
        pole = _empty(f"pole_{key}_{s}", arm, 0.02)
        la = arm.pose.bones[f"J_Bip_{s}_LowerArm"]
        hand = arm.pose.bones[f"J_Bip_{s}_Hand"]
        c = la.constraints.get("IK") or la.constraints.new('IK')
        c.name = "IK"
        c.target = tgt
        c.pole_target = pole
        c.chain_count = 2
        c.use_tail = True
        c.use_stretch = False
        if pole_angle is not None:
            c.pole_angle = math.radians(pole_angle[s] if isinstance(pole_angle, dict) else pole_angle)
        cr = hand.constraints.get("HandRot") or hand.constraints.new('COPY_ROTATION')
        cr.name = "HandRot"
        cr.target = tgt
        cr.target_space = 'WORLD'
        cr.owner_space = 'WORLD'
        out[s] = (tgt, pole)
    return out


def ik_influence(arm, value, side="LR"):
    for s in side:
        arm.pose.bones[f"J_Bip_{s}_LowerArm"].constraints["IK"].influence = value
        arm.pose.bones[f"J_Bip_{s}_Hand"].constraints["HandRot"].influence = value


def place_hand(arm, key, side, pos, D=None, pole=None):
    """手首を pos（アーマチュアの空間）へ。D は手の T ポーズからの回転（世界の軸）。pole は肘を向ける点"""
    tgt = bpy.data.objects[f"ik_{key}_{side}"]
    R = rest_rot(arm, f"J_Bip_{side}_Hand")
    rot = (D or Quaternion()) @ R
    tgt.matrix_parent_inverse = Matrix.Identity(4)
    tgt.rotation_mode = 'QUATERNION'
    tgt.location = Vector(pos)
    tgt.rotation_quaternion = rot
    if pole is not None:
        p = bpy.data.objects[f"pole_{key}_{side}"]
        p.location = Vector(pole)


def calibrate_pole(arm, key):
    """肘が pole の点の方へ曲がる pole_angle を、左右それぞれ探す"""
    best = {}
    for s in "LR":
        sg = 1 if s == "L" else -1
        sh = arm.pose.bones[f"J_Bip_{s}_UpperArm"].head.copy()
        # 試しの姿勢: 手を体の前、肘は外の後ろへ
        target = sh + Vector((sg * 0.12, -0.25, -0.30))
        polep = sh + Vector((sg * 0.45, 0.30, -0.25))
        place_hand(arm, key, s, target, None, polep)
        res = []
        for ang in range(-180, 180, 5):
            arm.pose.bones[f"J_Bip_{s}_LowerArm"].constraints["IK"].pole_angle = math.radians(ang)
            bpy.context.view_layer.update()
            el = arm.pose.bones[f"J_Bip_{s}_LowerArm"].head
            wr = arm.pose.bones[f"J_Bip_{s}_LowerArm"].tail
            mid = (sh + wr) / 2
            axis = (wr - sh).normalized()
            a = (el - mid)
            b = (polep - mid)
            a -= axis * a.dot(axis)
            b -= axis * b.dot(axis)
            res.append((a.normalized().dot(b.normalized()), ang))
        res.sort(reverse=True)
        best[s] = res[0][1]
        arm.pose.bones[f"J_Bip_{s}_LowerArm"].constraints["IK"].pole_angle = math.radians(res[0][1])
    return best


def hand_rot_lap(side):
    """膝の上に置く手: 指は前（-Y）で少し内向き、手のひらは下"""
    a = -105 if side == "L" else 105
    return q("z", a)
