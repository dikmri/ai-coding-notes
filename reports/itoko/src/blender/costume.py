# 明治の女学生の衣装を、コードで作って VRM の骨に付ける（いとこ同志 場面 7）
#
# 作り方の考え: 体の高さごとの断面（凸包）を測り、その外側に布の面を張る。
#   着物の胴   = T ポーズの体の断面 + 余裕
#   袴         = 上から下へ「それより上で一番広い所」を保って垂らす（布が膝から真下へ落ちる）+ 裾広がり + ひだ
#   正座の袴   = 同じ計算を、正座の姿勢の体に当てる。腰の骨だけに付ける
#   袖         = 腕に沿う袋。垂れる袂は、前腕を軸に重力の方へ回る骨に付ける
# 体（VRoid）は服と肌が同じ絵なので、首から下は、手・足先・衿元の肌だけを残して面を外す。
import bpy, bmesh, math, os
import numpy as np
from mathutils import Vector, Matrix, Quaternion

HEAVY = r"H:\test\yuri-anime"
TEX_DIR = os.path.join(HEAVY, "assets", "tex")

KIMONO_KEEP = {"J_Bip_C_Neck", "J_Bip_C_Head"}
TORSO = {"J_Bip_C_Hips", "J_Bip_C_Spine", "J_Bip_C_Chest", "J_Bip_C_UpperChest", "J_Sec_L_Bust1", "J_Sec_R_Bust1",
         "J_Sec_L_Bust2", "J_Sec_R_Bust2", "J_Bip_L_Shoulder", "J_Bip_R_Shoulder"}
LEGS = {f"J_Bip_{s}_{b}" for s in "LR" for b in ("UpperLeg", "LowerLeg", "Foot", "ToeBase")}
HANDS = {f"J_Bip_{s}_{b}" for s in "LR" for b in ["Hand"] + [f"{f}{k}" for f in ("Thumb", "Index", "Middle", "Ring", "Little") for k in (1, 2, 3)]}

# 衣装の色（sRGB）
STYLE = {
    "yoshiko": {"kimono": "igeta", "base": (0.16, 0.19, 0.33), "mark": (0.86, 0.87, 0.90),
                "ribbon": (0.62, 0.10, 0.16), "ribbon_at": "back", "collar": (0.13, 0.15, 0.26)},
    "masako": {"kimono": "stripe", "base": (0.80, 0.62, 0.70), "mark": (0.95, 0.90, 0.93),
               "ribbon": (0.93, 0.62, 0.68), "ribbon_at": "side", "collar": (0.66, 0.46, 0.56)},
    "tomoko": {"kimono": "plain", "base": (0.55, 0.62, 0.78), "mark": (0.9, 0.9, 0.95),
               "ribbon": (0.45, 0.25, 0.55), "ribbon_at": "back", "collar": (0.45, 0.5, 0.65)},
}
HAKAMA = (0.46, 0.17, 0.16)       # 海老茶（赤みの茶）
HAKAMA_TIE = (0.33, 0.11, 0.10)


def srgb2lin(c):
    return tuple(((x + 0.055) / 1.055) ** 2.4 if x > 0.04045 else x / 12.92 for x in c)


# ---------------------------------------------------------------- 調べる道具
def arm_of(key):
    return bpy.data.objects["arm_" + key]


def dominant_names(obj):
    names = {g.index: g.name for g in obj.vertex_groups}
    out = []
    for v in obj.data.vertices:
        if v.groups:
            g = max(v.groups, key=lambda g: g.weight)
            out.append(names.get(g.group, ""))
        else:
            out.append("")
    return out


def eval_coords(obj, arm):
    """評価済み（骨で曲げた後）の頂点の位置を、アーマチュアの空間で"""
    dg = bpy.context.evaluated_depsgraph_get()
    ev = obj.evaluated_get(dg)
    me = ev.to_mesh()
    co = np.empty(len(me.vertices) * 3, np.float64)
    me.vertices.foreach_get("co", co)
    ev.to_mesh_clear()
    co = co.reshape(-1, 3)
    M = np.array(arm.matrix_world.inverted() @ obj.matrix_world)
    return co @ M[:3, :3].T + M[:3, 3]


def skin_vertex_mask(obj):
    me = obj.data
    skin = [i for i, m in enumerate(me.materials) if m and "Body_00_SKIN" in m.name]
    mask = np.zeros(len(me.vertices), bool)
    for p in me.polygons:
        if p.material_index in skin:
            mask[list(p.vertices)] = True
    return mask


# ---------------------------------------------------------------- 断面の凸包
def hull2d(P):
    P = np.unique(np.round(P, 5), axis=0)
    if len(P) < 3:
        return P
    P = P[np.lexsort((P[:, 1], P[:, 0]))]

    def cross(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
    lo, up = [], []
    for p in P:
        while len(lo) >= 2 and cross(lo[-2], lo[-1], p) <= 0:
            lo.pop()
        lo.append(p)
    for p in P[::-1]:
        while len(up) >= 2 and cross(up[-2], up[-1], p) <= 0:
            up.pop()
        up.append(p)
    return np.array(lo[:-1] + up[:-1])


def polar_radius(H, c, angles):
    """凸包 H の、中心 c から各角度への距離（中心が外でも、いちばん遠い交点）"""
    r = np.zeros(len(angles))
    if len(H) < 3:
        return r
    E0 = H - c
    E = np.roll(H, -1, axis=0) - H
    for i, a in enumerate(angles):
        d = np.array([math.cos(a), math.sin(a)])
        den = d[0] * E[:, 1] - d[1] * E[:, 0]
        ok = np.abs(den) > 1e-12
        t = (E0[:, 0] * E[:, 1] - E0[:, 1] * E[:, 0])[ok] / den[ok]
        s = (E0[:, 0] * d[1] - E0[:, 1] * d[0])[ok] / den[ok]
        good = (s >= -1e-9) & (s <= 1 + 1e-9) & (t > 0)
        r[i] = t[good].max() if good.any() else 0.0
    return r


def circ_smooth(a, sigma, axis):
    if sigma <= 0:
        return a
    n = int(math.ceil(sigma * 3))
    k = np.exp(-0.5 * (np.arange(-n, n + 1) / sigma) ** 2)
    k /= k.sum()
    out = np.zeros_like(a)
    for j, w in zip(range(-n, n + 1), k):
        out += w * np.roll(a, j, axis=axis)
    return out


def lin_smooth(a, sigma, axis=0):
    if sigma <= 0:
        return a
    n = int(math.ceil(sigma * 3))
    k = np.exp(-0.5 * (np.arange(-n, n + 1) / sigma) ** 2)
    k /= k.sum()
    pad = [(0, 0)] * a.ndim
    pad[axis] = (n, n)
    ap = np.pad(a, pad, mode="edge")
    out = np.zeros_like(a)
    for j, w in enumerate(k):
        sl = [slice(None)] * a.ndim
        sl[axis] = slice(j, j + a.shape[axis])
        out += w * ap[tuple(sl)]
    return out


def slice_radii(pts, c, zs, angles, band=0.012):
    """高さごとの断面の凸包の、各角度の距離。点が無い高さは 0"""
    R = np.zeros((len(zs), len(angles)))
    for i, z in enumerate(zs):
        sel = pts[np.abs(pts[:, 2] - z) < band]
        if len(sel) >= 3:
            R[i] = polar_radius(hull2d(sel[:, :2]), np.array(c), angles)
    return R


def resample_profile(rz, n):
    """(r, z) の折れ線を、弧の長さで n 点に並べ直す。戻り値: 点と、各点までの弧の長さ"""
    d = np.sqrt(((rz[1:] - rz[:-1]) ** 2).sum(1))
    s = np.concatenate([[0], np.cumsum(d)])
    t = np.linspace(0, s[-1], n)
    r = np.interp(t, s, rz[:, 0])
    z = np.interp(t, s, rz[:, 1])
    return np.stack([r, z], 1), t


# ---------------------------------------------------------------- 面を作る
def grid_mesh(name, P, closed_u=True, uv=None):
    """P: (nv, nu, 3) の格子。u 方向は輪になる"""
    nv, nu, _ = P.shape
    me = bpy.data.meshes.new(name)
    verts = P.reshape(-1, 3).tolist()
    faces = []
    nu_f = nu if closed_u else nu - 1
    for j in range(nv - 1):
        for i in range(nu_f):
            i2 = (i + 1) % nu
            faces.append((j * nu + i, j * nu + i2, (j + 1) * nu + i2, (j + 1) * nu + i))
    me.from_pydata(verts, [], faces)
    if uv is not None:
        # uv は (nv, nu+1, 2)。最後の列は輪の継ぎ目（最初の列と同じ点の、1 周後の値）
        lay = me.uv_layers.new(name="UVMap")
        k = 0
        for j in range(nv - 1):
            for i in range(nu_f):
                corners = [(j, i), (j, i + 1), (j + 1, i + 1), (j + 1, i)]
                poly = me.polygons[k]
                for li, (jj, ii) in zip(poly.loop_indices, corners):
                    lay.data[li].uv = (uv[jj, ii, 0], uv[jj, ii, 1])
                k += 1
    me.update()
    return me


def link_obj(name, me, arm, coll):
    o = bpy.data.objects.get(name)
    if o:
        bpy.data.objects.remove(o, do_unlink=True)
    o = bpy.data.objects.new(name, me)
    coll.objects.link(o)
    o.parent = arm
    mod = o.modifiers.new("Armature", "ARMATURE")
    mod.object = arm
    return o


def set_weights(obj, W):
    """W: 頂点ごとの {骨: 重み}"""
    for vi, d in enumerate(W):
        tot = sum(d.values()) or 1
        for b, w in d.items():
            if w <= 1e-4:
                continue
            g = obj.vertex_groups.get(b) or obj.vertex_groups.new(name=b)
            g.add([vi], w / tot, 'REPLACE')


# ---------------------------------------------------------------- 絵（布の柄）
def make_image(name, rgb_fn, size=512):
    img = bpy.data.images.get(name)
    if img:
        bpy.data.images.remove(img)
    img = bpy.data.images.new(name, size, size, alpha=True)
    yy, xx = np.mgrid[0:size, 0:size] / size
    rgb = rgb_fn(xx, yy)
    a = np.ones((size, size, 1))
    px = np.concatenate([rgb, a], 2).astype(np.float32)
    img.pixels.foreach_set(px.ravel())
    os.makedirs(TEX_DIR, exist_ok=True)
    img.filepath_raw = os.path.join(TEX_DIR, name + ".png")
    img.file_format = 'PNG'
    img.save()
    return img


def fabric(kind, base, mark):
    base = np.array(base)
    mark = np.array(mark)

    def f(x, y):
        if kind == "stripe":
            # 細い縞（よこに 24 本）。かすれた縁
            s = np.abs(((x * 24) % 1) - 0.5)
            m = np.clip((0.06 - np.abs(s - 0.32)) / 0.03, 0, 1)
            m2 = np.clip((0.04 - np.abs(s - 0.42)) / 0.03, 0, 1) * 0.6
            k = np.maximum(m, m2)[..., None]
        elif kind == "igeta":
            # 井桁の絣: 1 枚に 16 x 16 個。少しにじませる
            cx = ((x * 16) % 1) - 0.5
            cy = ((y * 16 + 0.5 * (np.floor(x * 16) % 2)) % 1) - 0.5
            bar = lambda d: np.clip((0.035 - np.abs(np.abs(d) - 0.07)) / 0.02, 0, 1)
            inside = (np.abs(cx) < 0.16) & (np.abs(cy) < 0.16)
            k = (np.maximum(bar(cx), bar(cy)) * inside)[..., None]
            k = k * (0.75 + 0.25 * np.sin(y[..., None] * 90))   # 絣のかすれ
        else:
            k = np.zeros(x.shape + (1,))
        return base * (1 - k) + mark * k
    return f


def mtoon_from(template, name, img, shade=(0.72, 0.70, 0.82), outline=0.0006, cull=False):
    m = bpy.data.materials.get(name)
    if m:
        bpy.data.materials.remove(m)
    m = template.copy()
    m.name = name
    mt = m.vrm_addon_extension.mtoon1
    mt.pbr_metallic_roughness.base_color_factor = (1, 1, 1, 1)
    mt.pbr_metallic_roughness.base_color_texture.index.source = img
    ex = mt.extensions.vrmc_materials_mtoon
    try:
        ex.shade_multiply_texture.index.source = img
    except Exception:
        pass
    if shade is not None:
        ex.shade_color_factor = shade
        ex.shading_shift_factor = -0.1
        ex.shading_toony_factor = 0.85
    ex.outline_width_factor = outline
    ex.outline_color_factor = (0.10, 0.06, 0.08)
    ex.matcap_factor = (0, 0, 0)
    try:
        ex.matcap_texture.index.source = None
    except Exception:
        pass
    ex.parametric_rim_color_factor = (0, 0, 0)
    ex.rim_lighting_mix_factor = 0
    mt.alpha_mode = 'OPAQUE'
    mt.double_sided = True
    return m


def solid_image(name, rgb):
    # 8 ビットの絵は sRGB の値をそのまま持つ（線形へ直さない）
    return make_image(name, lambda x, y: np.broadcast_to(np.array(rgb), x.shape + (3,)).copy(), size=16)


def lin(rgb):
    return tuple(rgb)     # 絵へは sRGB のまま書く


# ---------------------------------------------------------------- 体の面を外す
def strip_body(key):
    """首から下の肌と服の面を外す。手・足先・衿元は残し、足先は足袋の材質へ"""
    arm = arm_of(key)
    body = bpy.data.objects[key + "_Body"]
    src = bpy.data.objects.get("src_" + key + "_Body")
    if src is None:
        src = body.copy()
        src.data = body.data.copy()
        src.name = "src_" + key + "_Body"
        src.data.name = src.name
        col = bpy.data.collections.get("src_meshes") or bpy.data.collections.new("src_meshes")
        if col.name not in bpy.context.scene.collection.children:
            bpy.context.scene.collection.children.link(col)
        col.objects.link(src)
        col.hide_render = True
        src.hide_viewport = True
    dom = dominant_names(src)
    me_src = src.data
    co = np.array([v.co[:] for v in me_src.vertices])
    mats = [m.name if m else "" for m in me_src.materials]
    neck_z = arm.data.bones["J_Bip_C_Neck"].head_local.z
    uc_z = arm.data.bones["J_Bip_C_UpperChest"].head_local.z
    wrist_x = abs(arm.data.bones["J_Bip_L_Hand"].head_local.x)
    zc = uc_z - 0.02            # 衿の交わる高さ
    # 体の面をコピーし直す（何度呼んでも同じ結果になるように）
    body.data = me_src.copy()
    body.data.name = key + "_Body"
    me = body.data
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.verts.ensure_lookup_table()
    # 足袋の材質を足す
    skin_mat = next(m for m in me.materials if m and "Body_00_SKIN" in m.name)
    tabi_img = solid_image(f"tex_{key}_tabi", (0.93, 0.93, 0.95))
    tabi = mtoon_from(skin_mat, f"{key}_tabi", tabi_img, shade=(0.70, 0.72, 0.82), outline=0.0004)
    me.materials.append(tabi)
    tabi_idx = len(me.materials) - 1
    kill = []
    for f in bm.faces:
        mname = mats[f.material_index] if f.material_index < len(mats) else ""
        vs = [v.index for v in f.verts]
        ds = [dom[i] for i in vs]
        cz = co[vs, 2].mean()
        cx = co[vs, 0].mean()
        cy = co[vs, 1].mean()
        if "HAIR" in mname:
            if cy < 0.0 and cz < neck_z + 0.02:
                kill.append(f)                 # 胸の前に垂れる髪の先（着物の中に入り、衿元から突き出る）
            continue
        if "Body_00_SKIN" not in mname:
            kill.append(f)                     # 元の服・靴・飾り
            continue
        if all(d in KIMONO_KEEP for d in ds) and cz > neck_z - 0.03:
            continue                           # 首と頭
        if all(d in HANDS for d in ds):
            continue                           # 手
        if any(d.endswith("LowerArm") for d in ds) and abs(cx) > wrist_x - 0.05:
            continue                           # 手首（袖口の中に見える）
        if all(d in LEGS for d in ds) and cz < 0.16:
            f.material_index = tabi_idx        # 足先と足首は足袋
            continue
        # 衿元（V の中）: 前側で、首の両脇から交点へ向かう線より内側（半衿の下に隠れる分まで広く）
        if cy < 0.03 and cz > zc - 0.02 and cz < neck_z + 0.03 and not any("Arm" in d for d in ds):
            half = 0.052 * (cz - zc) / max(1e-3, (neck_z - zc))
            if abs(cx) < half + 0.022:
                continue
        kill.append(f)
    # 衿元（V の中）の肌の面は、体の絵では下着が塗られている。首の肌の色の無地にする
    chest_idx = None
    vfaces = []
    for f in bm.faces:
        if f in kill or f.material_index == tabi_idx:
            continue
        vs = [v.index for v in f.verts]
        if co[vs, 2].mean() > neck_z + 0.025:
            continue                           # 首の上の方は元の絵のまま
        if any(dom[i] in HANDS or dom[i].endswith("LowerArm") for i in vs):
            continue
        if "Body_00_SKIN" in (mats[f.material_index] if f.material_index < len(mats) else ""):
            vfaces.append(f)
    if vfaces:
        col = neck_skin_color(src, dom, neck_z)
        img = solid_image(f"tex_{key}_chestskin", col)
        cm = mtoon_from(skin_mat, f"{key}_chestskin", img, shade=None, outline=0.0)
        me.materials.append(cm)
        chest_idx = len(me.materials) - 1
        for f in vfaces:
            f.material_index = chest_idx
    bmesh.ops.delete(bm, geom=kill, context='FACES')
    bm.to_mesh(me)
    bm.free()
    me.update()
    return {"kept_faces": len(me.polygons), "removed": len(kill), "chest_faces": len(vfaces)}


def neck_skin_color(src, dom, neck_z):
    """首の面の UV で体の絵を引き、肌の色（sRGB）の平均を返す"""
    me = src.data
    skin = [i for i, m in enumerate(me.materials) if m and "Body_00_SKIN" in m.name][0]
    mat = me.materials[skin]
    img = mat.vrm_addon_extension.mtoon1.pbr_metallic_roughness.base_color_texture.index.source
    if img is None:
        return (0.98, 0.86, 0.80)
    w, h = img.size
    px = np.array(img.pixels[:]).reshape(h, w, 4)
    uv = me.uv_layers.active.data
    cols = []
    for p in me.polygons:
        if p.material_index != skin:
            continue
        vs = list(p.vertices)
        if not all(dom[i] == "J_Bip_C_Neck" for i in vs):
            continue
        for li in p.loop_indices:
            u, v = uv[li].uv
            cols.append(px[int((v % 1) * (h - 1)), int((u % 1) * (w - 1)), :3])
    if not cols:
        return (0.98, 0.86, 0.80)
    c = np.median(np.array(cols), 0)
    return tuple(float(x) for x in c)     # 8 ビットの絵の値は sRGB のまま


# ---------------------------------------------------------------- 着物（胴）
def body_points(key, groups, posed=False, skin_only=True):
    arm = arm_of(key)
    src = bpy.data.objects["src_" + key + "_Body"]
    dom = dominant_names(src)
    if posed:
        src.hide_viewport = False
        bpy.context.view_layer.update()
        co = eval_coords(src, arm)
        src.hide_viewport = True
    else:
        co = np.array([v.co[:] for v in src.data.vertices])
    m = np.array([d in groups for d in dom])
    if skin_only:
        m &= skin_vertex_mask(src)
    return co[m]


def kimono_torso(key, coll, nu=96, nv=56, clear=0.012):
    arm = arm_of(key)
    B = arm.data.bones
    neck = B["J_Bip_C_Neck"].head_local
    hips = B["J_Bip_C_Hips"].head_local
    pts = body_points(key, TORSO | {"J_Bip_C_Neck"})
    c = (0.0, float(hips.y) + 0.03)
    z0 = hips.z - 0.02
    z1 = neck.z + 0.012
    zs = np.arange(z0, z1 + 1e-6, 0.008)
    ang = math.pi / 2 + np.arange(nu) * 2 * math.pi / nu        # 継ぎ目は背中
    R = slice_radii(pts, c, zs, ang)
    # 首まわりは細い。点のない高さは下の段から引き継ぐ
    for i in range(1, len(zs)):
        R[i] = np.where(R[i] > 0, R[i], R[i - 1])
    R = lin_smooth(R, 1.2, 0)
    R = circ_smooth(R, 1.5, 1) + clear
    # 角度ごとの断面の線 (r, z) を弧の長さで並べ直す
    P = np.zeros((nv, nu, 3))
    UV = np.zeros((nv, nu + 1, 2))
    circ = 0.95
    for i, a in enumerate(ang):
        rz = np.stack([R[:, i], zs], 1)
        # 一番上は首の太さまで内へ入れる
        rz = np.vstack([rz, [[max(0.045, R[-1, i] * 0.55), z1 + 0.004]]])
        pr, s = resample_profile(rz, nv)
        P[:, i, 0] = c[0] + pr[:, 0] * math.cos(a)
        P[:, i, 1] = c[1] + pr[:, 0] * math.sin(a)
        P[:, i, 2] = pr[:, 1]
        UV[:, i, 0] = (i / nu) * circ / 0.6
        UV[:, i, 1] = s / 0.6
    UV[:, nu, 0] = circ / 0.6
    UV[:, nu, 1] = UV[:, 0, 1]
    me = grid_mesh(f"{key}_kimono", P, True, UV)
    o = link_obj(f"{key}_kimono", me, arm, coll)
    return o, P, c, (neck.z, B["J_Bip_C_UpperChest"].head_local.z - 0.02)


def cut_vneck(obj, zc, zn, half_top=0.052, margin=0.010):
    """前の V の中の面を外す（肌が見える所）。衿の 2 本の線より margin だけ外で、面を平面で切ってから消す。
    上（左の身頃）の線: (+half_top, zn) -> (0, zc)。下（右の身頃）の線: (-half_top, zn) -> (0.03, zc - 0.03)"""
    me = obj.data
    bm = bmesh.new()
    bm.from_mesh(me)
    lines = [((half_top, zn), (0.0, zc), (-0.05, zn - 0.01)),          # (点, 点, V の内側の点)
             ((-half_top, zn), (0.03, zc - 0.03), (0.05, zn - 0.01))]
    planes = []
    for (x0, z0), (x1, z1), (xi, zi) in lines:
        t = Vector((x1 - x0, 0, z1 - z0)).normalized()
        n = Vector((-t.z, 0, t.x))
        if n.dot(Vector((xi - x0, 0, zi - z0))) < 0:
            n = -n                                  # n は V の内側を向く
        co = Vector((x0, 0, z0)) - n * margin        # 線より外へ margin
        planes.append((co, n))
    for co, n in planes:
        front = [e for e in bm.edges if all(v.co.y < 0.02 and v.co.z > zc - 0.06 for v in e.verts)]
        fverts = list({v for e in front for v in e.verts})
        ffaces = [f for f in bm.faces if all(v.co.y < 0.02 and v.co.z > zc - 0.06 for v in f.verts)]
        bmesh.ops.bisect_plane(bm, geom=fverts + front + ffaces, dist=1e-5, plane_co=co, plane_no=n)
    kill = []
    for f in bm.faces:
        cen = f.calc_center_median()
        if cen.y > 0.0:
            continue
        p = Vector((cen.x, 0, cen.z))
        if all((p - co).dot(n) > 0 for co, n in planes):
            kill.append(f)
    bmesh.ops.delete(bm, geom=kill, context='FACES')
    bm.to_mesh(me)
    bm.free()
    me.update()
    return len(kill)


def transfer_weights(dst, key):
    """体（元の形）から最寄りの面の重みを写し、人の骨以外（胸・スカートの揺れもの）は親の人の骨へ寄せる"""
    src = bpy.data.objects["src_" + key + "_Body"]
    arm = arm_of(key)
    for g in src.vertex_groups:
        if g.name not in dst.vertex_groups:
            dst.vertex_groups.new(name=g.name)
    m = dst.modifiers.new("dt", "DATA_TRANSFER")
    m.object = src
    m.use_vert_data = True
    m.data_types_verts = {'VGROUP_WEIGHTS'}
    m.vert_mapping = 'POLYINTERP_NEAREST'
    m.layers_vgroup_select_src = 'ALL'
    m.layers_vgroup_select_dst = 'NAME'
    # 修飾の順: データ転送を先に
    while dst.modifiers.find("dt") > 0:
        with bpy.context.temp_override(object=dst):
            bpy.ops.object.modifier_move_up(modifier="dt")
    with bpy.context.temp_override(object=dst, active_object=dst):
        bpy.ops.object.modifier_apply(modifier="dt")
    fold_non_human(dst, arm)


def human_parent(arm, name):
    b = arm.data.bones.get(name)
    while b is not None and not b.name.startswith("J_Bip_"):
        b = b.parent
    return b.name if b else "J_Bip_C_Hips"


def fold_non_human(obj, arm, legs_to_hips=True):
    """人の骨以外（胸・スカートの揺れもの）は親の人の骨へ。上着は太ももに付けない（正座で裾が引っぱられる）"""
    names = {g.index: g.name for g in obj.vertex_groups}
    W = []
    for v in obj.data.vertices:
        d = {}
        for g in v.groups:
            n = names[g.group]
            if n not in arm.data.bones:
                continue
            h = n if n.startswith("J_Bip_") else human_parent(arm, n)
            if legs_to_hips and h in LEGS:
                h = "J_Bip_C_Hips"
            d[h] = d.get(h, 0) + g.weight
        W.append(d)
    for g in list(obj.vertex_groups):
        obj.vertex_groups.remove(g)
    set_weights(obj, W)


# ---------------------------------------------------------------- 衿
def collar_strips(key, coll, torso_obj, zn, zc, style):
    """衿（着物の色）と半衿（白）。左の身頃が上に重なる（右前）。
    正面から見た線を、胴の面へ前から光線を当てて写す（BVH）。線は首の脇 (±xn, zn) から交点 (0, zc)、上の衿はさらに右下へ続く"""
    from mathutils.bvhtree import BVHTree
    arm = arm_of(key)
    me = torso_obj.data
    bvh = BVHTree.FromPolygons([v.co.copy() for v in me.vertices], [tuple(p.vertices) for p in me.polygons])

    def hit(x, z):
        loc, nrm, idx, dist = bvh.ray_cast(Vector((x, -1.0, z)), Vector((0, 1, 0)))
        if loc is None:
            return None, None
        if nrm.y > 0:
            nrm = -nrm
        return loc, nrm

    xn = 0.052
    hip_z = arm.data.bones["J_Bip_C_Chest"].head_local.z - 0.04
    neck_b = arm.data.bones["J_Bip_C_Neck"].head_local
    objs = []

    def resample(pts, n):
        P = np.array(pts)
        d = np.sqrt(((P[1:] - P[:-1]) ** 2).sum(1))
        s = np.concatenate([[0], np.cumsum(d)])
        t = np.linspace(0, s[-1], n)
        return np.stack([np.interp(t, s, P[:, 0]), np.interp(t, s, P[:, 1])], 1)

    def strip(name, pts_xz, width, raise_, mat, side, ring_h):
        P2 = resample(pts_xz, 40)
        cols = 4
        grid = []
        for i, p in enumerate(P2):
            j, i0 = min(i + 1, len(P2) - 1), max(i - 1, 0)
            t = P2[j] - P2[i0]
            t = t / (np.linalg.norm(t) or 1)
            n2 = np.array([-t[1], t[0]])
            if n2[0] * side < 0:
                n2 = -n2
            row = []
            for k in range(cols):
                q2 = p + n2 * width * k / (cols - 1)
                loc, nrm = hit(q2[0], q2[1])
                if loc is None:
                    if row:
                        row.append(row[-1].copy())
                        continue
                    if grid:
                        row.append(grid[-1][k].copy())
                        continue
                    loc, nrm = Vector((q2[0], -0.1, q2[1])), Vector((0, -1, 0))
                row.append(loc + nrm * raise_)
            grid.append(row)
        # 首の後ろへ回る立ち衿: 首の脇から背中の真ん中まで
        ring = []
        cy = neck_b.y - 0.004
        r = 0.050 + raise_ * 0.5
        p0 = grid[0][0]
        a0 = math.atan2(p0.y - cy, p0.x)
        a1 = math.pi / 2 if side > 0 else -1.5 * math.pi     # 右の身頃は右回りに背中へ
        for k in range(1, 13):
            u = k / 12
            a = a0 + (a1 - a0) * u
            base = Vector((r * math.cos(a), cy + r * math.sin(a), p0.z + (zn + 0.006 - p0.z) * u))
            outv = Vector((math.cos(a), math.sin(a), 0)).normalized()
            up = Vector((0, 0, 1))
            ring.append([base + up * ring_h * c / (cols - 1) + outv * 0.006 * c / (cols - 1) for c in range(cols)])
        rows = list(reversed(ring)) + grid
        verts = [v[:] for row in rows for v in row]
        faces = []
        for i in range(len(rows) - 1):
            for c in range(cols - 1):
                faces.append((i * cols + c, (i + 1) * cols + c, (i + 1) * cols + c + 1, i * cols + c + 1))
        me2 = bpy.data.meshes.new(name)
        me2.from_pydata(verts, [], faces)
        lay = me2.uv_layers.new(name="UVMap")
        for poly in me2.polygons:
            for li in poly.loop_indices:
                vi = me2.loops[li].vertex_index
                lay.data[li].uv = ((vi // cols) / len(rows), (vi % cols) / (cols - 1))
        me2.update()
        o = link_obj(name, me2, arm, coll)
        sol = o.modifiers.new("thick", "SOLIDIFY")
        sol.thickness = 0.0025
        sol.offset = -1
        with bpy.context.temp_override(object=o, active_object=o):
            bpy.ops.object.modifier_move_to_index(modifier="thick", index=0)
            bpy.ops.object.modifier_apply(modifier="thick")
        o.data.materials.append(mat)
        objs.append(o)
        return o

    # 上（左の身頃）の線: 左の首脇 (+xn, zn) -> 交点 (0, zc) -> 右下 (-0.13, hip_z)
    top = [(xn, zn), (0.0, zc), (-0.075, hip_z)]
    # 下（右の身頃）の線: 右の首脇 (-xn, zn) -> 交点の少し先（上の身頃の下に隠れる）
    und = [(-xn, zn), (0.03, zc - 0.03)]
    white = mtoon_from(_template(key), f"{key}_haneri", solid_image(f"tex_{key}_haneri", (0.95, 0.94, 0.92)), shade=(0.78, 0.78, 0.86), outline=0.0004)
    eri = mtoon_from(_template(key), f"{key}_eri", solid_image(f"tex_{key}_eri", style["collar"]), outline=0.0005)
    # 半衿は線から 1.4cm だけ見え、その外に着物の衿（5cm）
    strip(f"{key}_haneri_under", und, 0.024, 0.004, white, -1, 0.016)
    strip(f"{key}_eri_under", [(x - 0.014, z) for x, z in und], 0.05, 0.007, eri, -1, 0.026)
    strip(f"{key}_haneri_top", top, 0.024, 0.010, white, 1, 0.016)
    strip(f"{key}_eri_top", [(x + 0.014, z) for x, z in top], 0.05, 0.013, eri, 1, 0.026)
    for o in objs:
        transfer_weights(o, key)
    return objs


def _template(key):
    body = bpy.data.objects["src_" + key + "_Body"]
    for m in body.data.materials:
        if m and "CLOTH" in m.name:
            return m
    return body.data.materials[0]


# ---------------------------------------------------------------- 袖（袂つき）と袖の骨
def add_sleeve_bones(key):
    arm = arm_of(key)
    B = arm.data.bones
    info = {}
    bpy.ops.object.mode_set(mode='OBJECT')
    for o in bpy.context.selected_objects:
        o.select_set(False)
    bpy.context.view_layer.objects.active = arm
    arm.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    eb = arm.data.edit_bones
    for s in "LR":
        la = eb[f"J_Bip_{s}_LowerArm"]
        hand = eb[f"J_Bip_{s}_Hand"]
        mid = la.head.lerp(hand.head, 0.45)
        for k, (z0, z1) in enumerate([(0.0, 0.13), (0.13, 0.27)], 1):
            nm = f"J_Adj_{s}_Sleeve{k}"
            b = eb.get(nm) or eb.new(nm)
            b.head = Vector((mid.x, mid.y, mid.z - z0))
            b.tail = Vector((mid.x, mid.y, mid.z - z1))
            b.align_roll(Vector((0, 1, 0)))
            b.parent = la if k == 1 else eb[f"J_Adj_{s}_Sleeve1"]
            b.use_connect = False
            b.use_deform = True
        info[s] = [mid.x, mid.y, mid.z]
    bpy.ops.object.mode_set(mode='OBJECT')
    # 重力の目標（アーマチュアの 50m 下）と、制約
    g = bpy.data.objects.get("grav_" + key)
    if g is None:
        g = bpy.data.objects.new("grav_" + key, None)
        arm.users_collection[0].objects.link(g)
    g.parent = arm
    g.location = (0, 0, -50)
    g.hide_viewport = True
    sleeve_hang(key)
    return info


SLEEVE_OUT = 0.27       # 袂を垂らす向き: 真下から体の外へ傾ける量（1 m 下がる間に横へ 0.27 m、約 15 度）


def sleeve_hang(key):
    """袂（袖の垂れた袋）の骨を、真下から少し体の外へ傾けた向きへ垂らす。
    2026-12-03 作者の指摘「袴の後ろから、ピンクの布が一部飛び出ている」。前は袋の 1 本目の骨を、腕に沿った軸の周りにだけ
    振れる形（LOCKED_TRACK、X を固定）で下へ向けていた。腕を水平に上げた時は真下に垂れるが、腕を下ろすとその軸がほぼ真下を
    向き、袋の向きが定まらない。立つ・歩く時に袋が内と後ろへ回り、腰の後ろで袴を突き抜けた。
    いまは 2 本とも、アーマチュアの下 50 m で左右へずらした目標へ向ける（DAMPED_TRACK）。目標はアーマチュアの子なので、
    体の向きと一緒に回る。外へ傾けるのは、袴の広がりに袋が入らないようにするため"""
    arm = arm_of(key)
    for s, sg in (("L", 1), ("R", -1)):
        nm = f"grav_{key}_{s}"
        g = bpy.data.objects.get(nm)
        if g is None:
            g = bpy.data.objects.new(nm, None)
            arm.users_collection[0].objects.link(g)
        g.parent = arm
        g.matrix_parent_inverse.identity()
        g.location = (sg * SLEEVE_OUT * 50, 0, -50)
        g.hide_viewport = True
        p1 = arm.pose.bones[f"J_Adj_{s}_Sleeve1"]
        p2 = arm.pose.bones[f"J_Adj_{s}_Sleeve2"]
        for p in (p1, p2):
            for cst in list(p.constraints):
                p.constraints.remove(cst)
        c1 = p1.constraints.new('DAMPED_TRACK')
        c1.target = g
        c1.track_axis = 'TRACK_Y'
        c2 = p2.constraints.new('DAMPED_TRACK')
        c2.target = g
        c2.track_axis = 'TRACK_Y'
        c2.influence = 0.75


def sleeve(key, coll, side, ns=26, nphi=36, hang=0.27, mat=None):
    """袖: 肩の少し外から手首の手前まで。上は腕を包む筒、下は袂（平たい袋）。袖の幅の外は丸く閉じる"""
    arm = arm_of(key)
    B = arm.data.bones
    sg = 1 if side == "L" else -1
    sh = B[f"J_Bip_{side}_UpperArm"].head_local
    el = B[f"J_Bip_{side}_LowerArm"].head_local
    wr = B[f"J_Bip_{side}_Hand"].head_local
    x0 = abs(sh.x) + 0.02
    x1 = abs(wr.x) - 0.035
    seam = x1 - 0.30             # 袖付け（ここより外に袂が下がる）
    zc = (sh.z + wr.z) / 2
    yc = (sh.y + wr.y) / 2
    rt = 0.068                    # 腕を包む半径
    P = np.zeros((ns, nphi, 3))
    UV = np.zeros((ns, nphi + 1, 2))
    W = []
    xs = np.linspace(x0, x1, ns)
    for i, x in enumerate(xs):
        # 袂の深さ: 袖付けから外で下がり、両端の下の角は丸い（半径 6cm）
        if x < seam:
            h = 0.0 + max(0, (x - (seam - 0.04)) / 0.04) * 0.04
        else:
            h = hang
            rc = 0.07
            if x > x1 - rc:
                u = (x - (x1 - rc)) / rc
                h = hang - rc * (1 - math.sqrt(max(0, 1 - u * u)))
            if x < seam + rc:
                u = ((seam + rc) - x) / rc
                h = min(h, hang - rc * (1 - math.sqrt(max(0, 1 - u * u))))
        h = max(h, 0.0)
        for j in range(nphi):
            # 断面: 上半分は半径 rt の半円、下は袋（前後の厚みは下へ行くほど薄い）
            t = j / nphi
            ang = 2 * math.pi * t
            yy = math.cos(ang)         # 前後
            zz = math.sin(ang)         # 上下
            if zz >= 0:
                y = rt * yy
                z = rt * zz
                hz = 0.0
            else:
                thick = rt * (0.85 - 0.55 * min(1, h / 0.25))
                y = yy * (rt + (thick - rt) * min(1, -zz * 3))
                if h > 0.005:
                    z = -(rt * 0.2 + h) * (-zz) ** 0.7
                    z = min(z, rt * zz) if -zz < 0.3 else z
                    hz = -z - rt * 0.2
                else:
                    z = rt * zz
                    hz = 0.0
            P[i, j] = (sg * x, yc + y, zc + z)
            # 柄は 1 枚 0.6m（胴と同じ縮尺）
            UV[i, j] = (x / 0.6, (j / nphi) * (2 * rt + 2 * h + 0.1) / 0.6)
            if j == nphi - 1:
                UV[i, nphi] = (x / 0.6, (2 * rt + 2 * h + 0.1) / 0.6)
            # 重み: 腕に沿って上腕 -> 前腕、垂れる所は袖の骨
            a = min(1, max(0, (x - (abs(el.x) - 0.05)) / 0.10))
            dd = {f"J_Bip_{side}_UpperArm": 1 - a, f"J_Bip_{side}_LowerArm": a}
            if x < x0 + 0.04:
                k = 1 - (x - x0) / 0.04
                dd = {k2: v * (1 - 0.4 * k) for k2, v in dd.items()}
                dd[f"J_Bip_{side}_Shoulder"] = 0.4 * k
            hs = max(0, hz)
            s1 = min(1, max(0, (hs - 0.01) / 0.06))
            s2 = min(1, max(0, (hs - 0.11) / 0.06))
            if s1 > 0:
                dd = {k2: v * (1 - s1) for k2, v in dd.items()}
                dd[f"J_Adj_{side}_Sleeve1"] = s1 * (1 - s2)
                dd[f"J_Adj_{side}_Sleeve2"] = s1 * s2
            W.append(dd)
    me = grid_mesh(f"{key}_sleeve_{side}", P, True, UV)
    # 袖口の下（手の穴より下）をふさぐ: 外の端の輪の下半分を扇で
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.verts.ensure_lookup_table()
    ring = [bm.verts[(ns - 1) * nphi + j] for j in range(nphi)]
    low = [v for v, j in zip(ring, range(nphi)) if math.sin(2 * math.pi * j / nphi) < -0.35]
    if len(low) >= 3:
        try:
            bm.faces.new(low)
        except ValueError:
            pass
    bm.to_mesh(me)
    bm.free()
    o = link_obj(f"{key}_sleeve_{side}", me, arm, coll)
    set_weights(o, W + [W[-1]] * (len(o.data.vertices) - len(W)))
    if mat:
        o.data.materials.append(mat)
    return o


# ---------------------------------------------------------------- 袴
HAKAMA_LEG = 0.55           # 裾の前の端が腿に付く割合
HAKAMA_BACK = 0.12          # 後ろの端の割合（前の端に対して）


def hakama_weights(pts, hips_rest, top, c):
    """立ち姿の袴の骨の重み。下ほど腿に付け、腰より上は腰と背骨。
    腿に付けるのは前の半分が主で、後ろは腰に残す（2026-12-03）。前は前後とも 55% を腿に付けていて、座る時に腿が前へ
    回ると後ろの裾まで前へ振れ、体の下の足袋が後ろから見えた。歩く時も、前へ出た脚と一緒に裾全体が前へ傾いた"""
    W = []
    for x, y, z in pts:
        f = HAKAMA_LEG * min(1, max(0, (0.86 * hips_rest.z - z) / (0.45 * hips_rest.z)))
        r = math.hypot(x - c[0], y - c[1]) or 1.0
        front = min(1.0, max(0.0, ((c[1] - y) / r + 1) / 2))      # 前 1、横 0.5、後ろ 0（-Y が前）
        f *= HAKAMA_BACK + (1 - HAKAMA_BACK) * front ** 1.5
        sd = min(1, max(-1, x / 0.07))
        wl, wr_ = (1 + sd) / 2, (1 - sd) / 2
        top_k = min(1, max(0, (z - (top - 0.06)) / 0.06))
        d = {"J_Bip_C_Hips": (1 - f) * (1 - 0.4 * top_k), "J_Bip_C_Spine": (1 - f) * 0.4 * top_k}
        if f > 0:
            d["J_Bip_L_UpperLeg"] = f * wl
            d["J_Bip_R_UpperLeg"] = f * wr_
        W.append(d)
    return W


def reweight_hakama(key):
    """いまの .blend の立ち姿の袴に、hakama_weights の重みを付け直す（形は作り直さない）"""
    arm = arm_of(key)
    o = bpy.data.objects[f"{key}_hakama_stand"]
    B = arm.data.bones
    hips_rest = B["J_Bip_C_Hips"].head_local
    top = B["J_Bip_C_Chest"].head_local.z - 0.01
    c = (0.0, float(hips_rest.y) + 0.02)
    pts = [tuple(v.co) for v in o.data.vertices]
    for b in ("J_Bip_C_Hips", "J_Bip_C_Spine", "J_Bip_L_UpperLeg", "J_Bip_R_UpperLeg"):
        g = o.vertex_groups.get(b)
        if g:
            o.vertex_groups.remove(g)
    set_weights(o, hakama_weights(pts, hips_rest, top, c))
    return len(pts)


def hakama(key, coll, seated=False, nu=96, nv=44, mat=None, tie_mat=None):
    arm = arm_of(key)
    B = arm.data.bones
    chest = B["J_Bip_C_Chest"].head_local
    hips_rest = B["J_Bip_C_Hips"].head_local
    groups = TORSO | LEGS
    if seated:
        pts = body_points(key, groups, posed=True)
        hips_pose = arm.pose.bones["J_Bip_C_Hips"].head.copy()
        top = hips_pose.z + (chest.z - hips_rest.z) - 0.01
        c = (float(hips_pose.x), float(hips_pose.y) - 0.04)
        z_end = 0.004
    else:
        pts = body_points(key, groups)
        top = chest.z - 0.01
        c = (0.0, float(hips_rest.y) + 0.02)
        z_end = B["J_Bip_L_Foot"].head_local.z + 0.025
    zs = np.arange(top, z_end - 1e-6, -0.01)
    ang = math.pi / 2 + np.arange(nu) * 2 * math.pi / nu
    R = slice_radii(pts, c, zs, ang, band=0.012)
    R = circ_smooth(R, 2.0, 1)
    R = np.maximum.accumulate(R, axis=0)          # 上で一番広い所から真下へ落ちる
    R = lin_smooth(R, 1.5, 0)
    R += 0.028
    if seated:
        R += 0.02 * np.clip((top - 0.08 - zs) / 0.1, 0, 1)[:, None]   # 正座では足のかかとが出ないよう下を広めに
    P = np.zeros((nv, nu, 3))
    UV = np.zeros((nv, nu + 1, 2))
    for i, a in enumerate(ang):
        rz = np.stack([R[:, i], zs], 1)
        L = len(zs)
        t = np.linspace(0, 1, L)
        if seated:
            # 床に広がる裾: 最後の数段を外へ
            rz[:, 0] += 0.05 * np.clip((0.06 - rz[:, 1]) / 0.06, 0, 1) ** 1.5
            rz = np.vstack([rz, [[rz[-1, 0] + 0.035, z_end]]])
        else:
            rz[:, 0] += 0.085 * t ** 1.4                 # 裾広がり
        # 上の 3 段は紐の帯: 高さを 1.5cm ずつに固定。残りを弧の長さで並べる
        band_z = top - np.array([0.0, 0.015, 0.03])
        band_r = np.interp(-band_z, -rz[:, 1], rz[:, 0])
        rest = rz[rz[:, 1] < band_z[-1] - 1e-4]
        rest = np.vstack([[band_r[-1], band_z[-1]], rest])
        pr2, s2 = resample_profile(rest, nv - 2)
        pr = np.vstack([np.stack([band_r[:2], band_z[:2]], 1), pr2])
        s = np.concatenate([[0, 0.015], 0.03 + s2])
        tt = np.clip((s - 0.03) / max(1e-6, s[-1] - 0.03), 0, 1)
        # ひだ: 前に 5 本、後ろに 3 本ほどの山と谷。上は浅く、下ほど深い。紐の帯には付けない
        frac = ((i / nu) * 16) % 1
        tri = abs(frac - 0.5) * 4 - 1
        pleat = (0.003 + (0.007 if seated else 0.013) * tt) * tri * (s > 0.031)
        rr = pr[:, 0] + pleat
        P[:, i, 0] = c[0] + rr * math.cos(a)
        P[:, i, 1] = c[1] + rr * math.sin(a)
        P[:, i, 2] = pr[:, 1]
        UV[:, i, 0] = i / nu * 2
        UV[:, i, 1] = s / 0.6
    UV[:, nu, 0] = 2.0
    UV[:, nu, 1] = UV[:, 0, 1]
    name = f"{key}_hakama_{'seiza' if seated else 'stand'}"
    if seated:
        # 正座の形を、腰の骨の休みの位置へ戻して付ける
        pb = arm.pose.bones["J_Bip_C_Hips"]
        M = arm.data.bones["J_Bip_C_Hips"].matrix_local @ pb.matrix.inverted()
        flat = P.reshape(-1, 3)
        flat = np.array([(M @ Vector(p))[:] for p in flat])
        P = flat.reshape(P.shape)
    me = grid_mesh(name, P, True, UV)
    o = link_obj(name, me, arm, coll)
    if seated:
        set_weights(o, [{"J_Bip_C_Hips": 1.0}] * len(P.reshape(-1, 3)))
    else:
        set_weights(o, hakama_weights(P.reshape(-1, 3), hips_rest, top, c))
    if mat:
        o.data.materials.append(mat)
    # 紐（上の帯）: いちばん上の 3 段を少し外へ出して、紐の色に
    if tie_mat:
        o.data.materials.append(tie_mat)
        for k, poly in enumerate(o.data.polygons):
            if k // nu < 2:            # 上の 2 段（約 3cm）は紐の色
                poly.material_index = 1
    return o


# ---------------------------------------------------------------- リボン
def ribbon(key, coll, style, mat):
    """蝶結びのリボン: 左右の輪（横へ張り出す平たい輪。幅は上下）、垂れ、結び目"""
    arm = arm_of(key)
    head = arm.data.bones["J_Bip_C_Head"].head_local
    hair = [o for o in arm.children if o.type == 'MESH' and "Hair" in o.name]
    co = np.concatenate([np.array([v.co[:] for v in h.data.vertices]) for h in hair]) if hair else np.zeros((1, 3))
    if style == "back":
        z = head.z + 0.10
        sel = co[np.abs(co[:, 2] - z) < 0.02]
        sel = sel[np.abs(sel[:, 0]) < 0.03]
        y = float(sel[:, 1].max()) if len(sel) else head.y + 0.1
        knot = Vector((0, y + 0.008, z))
        fwd = Vector((0, 1, 0.15)).normalized()       # 外向き（後ろ）
        size = 1.0
    else:
        z = head.z + 0.15
        sel = co[np.abs(co[:, 2] - z) < 0.02]
        sel = sel[sel[:, 0] < 0]
        x = float(sel[:, 0].min()) if len(sel) else head.x - 0.09
        knot = Vector((x + 0.012, head.y + 0.03, z))
        fwd = Vector((-1, 0.25, 0.55)).normalized()   # 外向き（右の上）
        size = 0.62
    up0 = Vector((0, 0, 1))
    side = up0.cross(fwd).normalized()
    up = fwd.cross(side).normalized()
    verts, faces = [], []

    def band(path, wdir):
        base = len(verts)
        for p, w in path:
            verts.append((p - wdir * w * 0.5)[:])
            verts.append((p + wdir * w * 0.5)[:])
        for i in range(len(path) - 1):
            faces.append((base + 2 * i, base + 2 * i + 2, base + 2 * i + 3, base + 2 * i + 1))
    W = 0.055 * size
    for sgn in (1, -1):
        # 輪: 結び目から横へ出て、少し後ろの層で戻る（平たい輪）。結び目の所は細く、端は広い
        loop = []
        for t in np.linspace(0, 2 * math.pi, 29):
            k = (1 - math.cos(t)) / 2
            p = knot + side * (sgn * (0.012 + 0.075 * size * k)) + fwd * (0.012 * size * math.sin(t)) + up * (0.006 * size * k)
            loop.append((p, W * (0.35 + 0.65 * k)))
        band(loop, up)
        # 垂れ: 下へ、少し外へ開く。幅は横
        tail = []
        for t in np.linspace(0, 1, 12):
            fh = Vector((fwd.x, fwd.y, 0)).normalized()
            p = knot + side * (sgn * (0.008 + 0.03 * t) * size) - Vector((0, 0, 0.16 * size * t)) + fh * (0.012 * t)
            tail.append((p, W * (0.55 + 0.3 * t)))
        band(tail, side)
    # 結び目（小さな筒）
    base = len(verts)
    for k in range(10):
        a = 2 * math.pi * k / 10
        for zz in (-0.018, 0.018):
            p = knot + side * (0.012 * math.cos(a) * size) + fwd * (0.010 * math.sin(a) * size + 0.004) + up * zz * size
            verts.append(p[:])
    for k in range(10):
        k2 = (k + 1) % 10
        faces.append((base + 2 * k, base + 2 * k2, base + 2 * k2 + 1, base + 2 * k + 1))
    me = bpy.data.meshes.new(f"{key}_ribbon")
    me.from_pydata(verts, [], faces)
    lay = me.uv_layers.new(name="UVMap")
    for poly in me.polygons:
        for li in poly.loop_indices:
            lay.data[li].uv = (0.5, 0.5)
    me.update()
    o = link_obj(f"{key}_ribbon", me, arm, coll)
    sol = o.modifiers.new("thick", "SOLIDIFY")
    sol.thickness = 0.002
    with bpy.context.temp_override(object=o, active_object=o):
        bpy.ops.object.modifier_move_to_index(modifier="thick", index=0)
        bpy.ops.object.modifier_apply(modifier="thick")
    set_weights(o, [{"J_Bip_C_Head": 1.0}] * len(o.data.vertices))
    o.data.materials.append(mat)
    return o


# ---------------------------------------------------------------- まとめて作る
def build(key):
    import rig
    arm = arm_of(key)
    st = STYLE[key]
    coll = arm.users_collection[0]
    log = {}
    # IK などの制約が効いたままだと、体の元の形が T ポーズにならず、重みの写しが狂う（胸の布が前腕に付く）。
    # 作る間だけ人の骨の制約を止める
    muted = []
    for pb in arm.pose.bones:
        if pb.name.startswith("J_Bip_"):
            for cst in pb.constraints:
                if not cst.mute:
                    cst.mute = True
                    muted.append(cst)
    try:
        return _build(key, arm, st, coll, log)
    finally:
        for cst in muted:
            cst.mute = False


def _build(key, arm, st, coll, log):
    import rig
    rig.reset(arm)
    bpy.context.view_layer.update()
    log["strip"] = strip_body(key)
    tmpl = _template(key)
    kim_img = make_image(f"tex_{key}_kimono", fabric(st["kimono"], lin(st["base"]), lin(st["mark"])), 512)
    kim = mtoon_from(tmpl, f"{key}_kimono", kim_img)
    hak = mtoon_from(tmpl, f"{key}_hakama", solid_image(f"tex_{key}_hakama", HAKAMA), shade=(0.62, 0.55, 0.62))
    tie = mtoon_from(tmpl, f"{key}_hakama_tie", solid_image(f"tex_{key}_hakama_tie", HAKAMA_TIE), shade=(0.6, 0.55, 0.6))
    rib = mtoon_from(tmpl, f"{key}_ribbon", solid_image(f"tex_{key}_ribbon", st["ribbon"]), shade=(0.7, 0.62, 0.72))
    o, P, c, (zn, zc) = kimono_torso(key, coll)
    o.data.materials.append(kim)
    collar_strips(key, coll, o, zn, zc, st)
    log["vneck_cut"] = cut_vneck(o, zc, zn, 0.052)
    transfer_weights(o, key)
    log["sleeve_bones"] = add_sleeve_bones(key)
    for s in "LR":
        sleeve(key, coll, s, mat=kim)
    hakama(key, coll, seated=False, mat=hak, tie_mat=tie)
    # 正座の袴は、正座の姿勢で作る
    rig.apply_pose(arm, rig.seiza(hips_z=seiza_hips_z(key)))
    bpy.context.view_layer.update()
    hakama(key, coll, seated=True, mat=hak)
    rig.reset(arm)
    bpy.context.view_layer.update()
    ribbon(key, coll, st["ribbon_at"], rib)
    return log


def seiza_hips_z(key):
    # 体の一番低い点が床（z=0.005）に来る腰の高さ（測って決めた値）
    return {"yoshiko": 0.276, "masako": 0.311, "tomoko": 0.30}.get(key, 0.29)
