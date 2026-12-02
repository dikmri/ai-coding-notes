# 場面 7 の場所: 芳子の部屋（六畳）・縁側・庭・三田家の外観。すべてコードで作る。
# 座標: Blender の X = 東、Y = 北、Z = 上（部屋の床の上面が z = 0）。南（-Y）が障子と縁側と庭。
import bpy, bmesh, math, os, random
import numpy as np
from mathutils import Vector, Matrix

HEAVY = r"H:\test\yuri-anime"
TEX_DIR = os.path.join(HEAVY, "assets", "tex")

# 部屋の寸法
RX, RY, H = 1.8, 1.35, 2.4          # 半分の幅（東西）、半分の奥行き（南北）、天井の高さ
KAMOI = 1.76                          # 鴨居の下端（障子の高さ）
ENG_Y = -2.25                         # 縁側の外の端
GROUND = -0.5                         # 庭の地面


# ---------------------------------------------------------------- 絵
rng = np.random.default_rng(7)


def noise2(size, scale, octaves=4, seed=0):
    r = np.random.default_rng(seed)
    out = np.zeros((size, size))
    amp = 1.0
    for o in range(octaves):
        n = max(2, int(scale * 2 ** o))
        g = r.random((n + 1, n + 1))
        g[-1, :] = g[0, :]
        g[:, -1] = g[:, 0]
        xs = np.linspace(0, n, size, endpoint=False)
        i = xs.astype(int)
        f = xs - i
        f = f * f * (3 - 2 * f)
        a = g[i][:, i] * (1 - f)[None, :] + g[i][:, i + 1] * f[None, :]
        b = g[i + 1][:, i] * (1 - f)[None, :] + g[i + 1][:, i + 1] * f[None, :]
        out += amp * (a * (1 - f)[:, None] + b * f[:, None])
        amp *= 0.5
    return out / (2 - 2 ** (1 - octaves))


def save_img(name, rgb, alpha=None):
    size = rgb.shape[0]
    img = bpy.data.images.get(name)
    if img:
        bpy.data.images.remove(img)
    img = bpy.data.images.new(name, rgb.shape[1], rgb.shape[0], alpha=True)
    a = np.ones(rgb.shape[:2] + (1,)) if alpha is None else alpha[..., None]
    px = np.concatenate([np.clip(rgb, 0, 1), a], 2).astype(np.float32)
    img.pixels.foreach_set(px.ravel())
    os.makedirs(TEX_DIR, exist_ok=True)
    img.filepath_raw = os.path.join(TEX_DIR, name + ".png")
    img.file_format = 'PNG'
    img.save()
    return img


def tex_tatami(size=512):
    # 長い向き = u。い草の目（細い横縞）と、両端の縁（へり）
    y, x = np.mgrid[0:size, 0:size] / size
    base = np.array([0.74, 0.70, 0.47])
    weave = 0.06 * np.sin(x * 2 * math.pi * 120) ** 2
    n = noise2(size, 6, 3, 1)
    c = base[None, None] * (0.92 + 0.12 * n[..., None]) - weave[..., None]
    c = c * np.array([1.0, 1.0, 0.95])
    heri = (y < 0.06) | (y > 0.94)
    c[heri] = np.array([0.10, 0.12, 0.16]) * (0.9 + 0.1 * n[heri][:, None])
    return save_img("tex_tatami", c)


def tex_wood(name, base, size=512, grain=40, seed=2, dark=0.25, warp=0.8):
    # 柾目: 細い平行の筋が、少しだけ揺れる（warp を大きくすると板目の渦に近づく）
    y, x = np.mgrid[0:size, 0:size] / size
    n = noise2(size, 3, 3, seed)
    g = np.sin((y * grain + n * warp) * 2 * math.pi)
    g = (g * 0.5 + 0.5) ** 3
    c = np.array(base)[None, None] * (1 - dark * g[..., None]) * (0.92 + 0.1 * noise2(size, 16, 2, seed + 1)[..., None])
    return save_img(name, c)


def tex_plaster(name, base, size=512, seed=3):
    n = noise2(size, 24, 3, seed)
    sp = (np.random.default_rng(seed).random((size, size)) > 0.985) * 0.08
    c = np.array(base)[None, None] * (0.95 + 0.07 * n[..., None]) - sp[..., None]
    return save_img(name, c)


def tex_fusuma(size=512):
    y, x = np.mgrid[0:size, 0:size] / size
    base = np.array([0.90, 0.87, 0.78])
    n = noise2(size, 10, 3, 5)
    c = base[None, None] * (0.96 + 0.05 * n[..., None])
    # 薄い雲の文様（金茶）
    cloud = np.clip((noise2(size, 3, 4, 9) - 0.58) * 6, 0, 1) * 0.10
    c = c * (1 - cloud[..., None]) + np.array([0.78, 0.66, 0.40]) * cloud[..., None]
    return save_img("tex_fusuma", c)


def tex_scroll(size=512):
    # 掛け軸: 上下の表装（萌黄）、本紙（生成り）に墨の梅の枝
    y, x = np.mgrid[0:size, 0:size] / size
    c = np.zeros((size, size, 3)) + np.array([0.42, 0.48, 0.32])
    paper = (x > 0.12) & (x < 0.88) & (y > 0.16) & (y < 0.82)
    c[paper] = np.array([0.90, 0.87, 0.78])
    r = np.random.default_rng(11)
    ink = np.zeros((size, size))
    # 枝: 下から斜め上へ伸びる折れ線
    pts = [(0.30, 0.25), (0.42, 0.38), (0.40, 0.52), (0.55, 0.64), (0.62, 0.76)]
    for (x0, y0), (x1, y1) in zip(pts[:-1], pts[1:]):
        for t in np.linspace(0, 1, 60):
            px, py = x0 + (x1 - x0) * t, y0 + (y1 - y0) * t
            w = 0.012 * (1.2 - t * 0.5)
            ink = np.maximum(ink, np.clip(1 - np.hypot(x - px, y - py) / w, 0, 1))
    for (px, py) in [(0.45, 0.45), (0.52, 0.60), (0.36, 0.33), (0.60, 0.70), (0.66, 0.79), (0.48, 0.55)]:
        d = np.hypot(x - px, y - py)
        ink = np.maximum(ink, np.clip((0.028 - np.abs(d - 0.02)) / 0.008, 0, 1) * 0.8)
    c = c * (1 - 0.85 * ink[..., None] * paper[..., None])
    c[(x > 0.42) & (x < 0.58) & ((y < 0.04))] = np.array([0.15, 0.10, 0.06])
    return save_img("tex_scroll", c)


def tex_roof(size=512):
    # 瓦: 縦の筋（丸瓦）と横の段
    y, x = np.mgrid[0:size, 0:size] / size
    rib = np.abs(np.sin(x * math.pi * 16)) ** 0.5
    step = ((y * 24) % 1)
    c = np.array([0.36, 0.38, 0.42])[None, None] * (0.6 + 0.4 * rib[..., None]) * (0.85 + 0.15 * step[..., None])
    return save_img("tex_roof", c)


def tex_siding(size=512):
    # 下見板（横の板張り、焦げ茶）
    y, x = np.mgrid[0:size, 0:size] / size
    step = (y * 16) % 1
    n = noise2(size, 8, 3, 21)
    c = np.array([0.30, 0.21, 0.14])[None, None] * (0.75 + 0.35 * step[..., None]) * (0.9 + 0.15 * n[..., None])
    return save_img("tex_siding", c)


def tex_ground(name, base, size=512, seed=31, spots=(0.32, 0.45, 0.22)):
    n = noise2(size, 8, 4, seed)
    m = np.clip((noise2(size, 5, 3, seed + 1) - 0.5) * 4, 0, 1)
    c = np.array(base)[None, None] * (0.85 + 0.25 * n[..., None])
    c = c * (1 - m[..., None] * 0.6) + np.array(spots)[None, None] * m[..., None] * 0.6
    return save_img(name, c)


def tex_leaves(name, base, size=256, seed=41):
    n = noise2(size, 16, 3, seed)
    c = np.array(base)[None, None] * (0.6 + 0.7 * n[..., None])
    return save_img(name, c)


def tex_solid(name, rgb):
    return save_img(name, np.broadcast_to(np.array(rgb), (8, 8, 3)).copy())


# ---------------------------------------------------------------- 材質
def mat_img(name, img, rough=0.85, translucent=0.0, emit=0.0):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bs = nt.nodes.new("ShaderNodeBsdfPrincipled")
    tx = nt.nodes.new("ShaderNodeTexImage")
    tx.image = img
    nt.links.new(tx.outputs["Color"], bs.inputs["Base Color"])
    bs.inputs["Roughness"].default_value = rough
    try:
        bs.inputs["Specular IOR Level"].default_value = 0.2
    except KeyError:
        pass
    if translucent > 0:
        tr = nt.nodes.new("ShaderNodeBsdfTranslucent")
        nt.links.new(tx.outputs["Color"], tr.inputs["Color"])
        mix = nt.nodes.new("ShaderNodeMixShader")
        mix.inputs[0].default_value = translucent
        nt.links.new(bs.outputs[0], mix.inputs[1])
        nt.links.new(tr.outputs[0], mix.inputs[2])
        nt.links.new(mix.outputs[0], out.inputs["Surface"])
    else:
        nt.links.new(bs.outputs[0], out.inputs["Surface"])
    if emit > 0:
        nt.links.new(tx.outputs["Color"], bs.inputs["Emission Color"])
        bs.inputs["Emission Strength"].default_value = emit
    m["itoko_tex"] = img.name
    m["itoko_translucent"] = translucent
    return m


# ---------------------------------------------------------------- 形
def coll(name, parent=None):
    c = bpy.data.collections.get(name)
    if c is None:
        c = bpy.data.collections.new(name)
        (parent or bpy.context.scene.collection).children.link(c)
    return c


def clear_coll(c):
    for o in list(c.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    for ch in list(c.children):
        clear_coll(ch)


def box_uv(bm, tile=1.0, rot=False):
    """面の向きで決めた 2 軸に、世界の長さ / tile を UV にする（箱の投影）"""
    uv = bm.loops.layers.uv.verify()
    for f in bm.faces:
        n = f.normal
        ax = max(range(3), key=lambda k: abs(n[k]))
        for l in f.loops:
            co = l.vert.co
            if ax == 0:
                u, v = co.y, co.z
            elif ax == 1:
                u, v = co.x, co.z
            else:
                u, v = co.x, co.y
            if rot:
                u, v = v, u
            l[uv].uv = (u / tile, v / tile)


def box(c, name, x0, x1, y0, y1, z0, z1, mat, tile=1.0, rot=False):
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co = Vector((x0 + (v.co.x + 0.5) * (x1 - x0), y0 + (v.co.y + 0.5) * (y1 - y0), z0 + (v.co.z + 0.5) * (z1 - z0)))
    bm.normal_update()
    box_uv(bm, tile, rot)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    c.objects.link(o)
    me.materials.append(mat)
    return o


def quad(c, name, pts, mat, uvs=None, subdiv=0):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(p) for p in pts], [], [(0, 1, 2, 3)])
    lay = me.uv_layers.new(name="UVMap")
    uvs = uvs or [(0, 0), (1, 0), (1, 1), (0, 1)]
    for li, uv in zip(me.polygons[0].loop_indices, uvs):
        lay.data[li].uv = uv
    me.update()
    o = bpy.data.objects.new(name, me)
    c.objects.link(o)
    me.materials.append(mat)
    if subdiv:
        bm = bmesh.new()
        bm.from_mesh(me)
        bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=subdiv, use_grid_fill=True)
        bm.to_mesh(me)
        bm.free()
    return o


def join(objs, name):
    if not objs:
        return None
    for o in bpy.context.selected_objects:
        o.select_set(False)
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    objs[0].name = name
    objs[0].data.name = name
    return objs[0]


# ---------------------------------------------------------------- 材質の一式
def materials():
    M = {}
    M["tatami"] = mat_img("m_tatami", tex_tatami(), 0.9)
    M["wood"] = mat_img("m_wood", tex_wood("tex_wood", (0.62, 0.46, 0.30)), 0.6)
    M["wood_dark"] = mat_img("m_wood_dark", tex_wood("tex_wood_dark", (0.33, 0.22, 0.14), seed=4), 0.5)
    M["wood_floor"] = mat_img("m_wood_floor", tex_wood("tex_wood_floor", (0.55, 0.40, 0.26), grain=12, seed=6, dark=0.18), 0.45)
    M["ceiling"] = mat_img("m_ceiling", tex_wood("tex_ceiling", (0.70, 0.55, 0.38), grain=8, seed=8, dark=0.2), 0.8)
    M["plaster"] = mat_img("m_plaster", tex_plaster("tex_plaster", (0.80, 0.70, 0.55)), 0.95)
    M["plaster_white"] = mat_img("m_plaster_white", tex_plaster("tex_plaster_w", (0.90, 0.88, 0.83), seed=13), 0.95)
    M["paper"] = mat_img("m_paper", tex_plaster("tex_paper", (0.97, 0.95, 0.90), seed=17), 0.95, translucent=0.55)
    M["fusuma"] = mat_img("m_fusuma", tex_fusuma(), 0.9)
    M["lacquer"] = mat_img("m_lacquer", tex_solid("tex_lacquer", (0.06, 0.04, 0.035)), 0.3)
    M["scroll"] = mat_img("m_scroll", tex_scroll(), 0.9)
    M["roof"] = mat_img("m_roof", tex_roof(), 0.7)
    M["siding"] = mat_img("m_siding", tex_siding(), 0.85)
    M["ground"] = mat_img("m_ground", tex_ground("tex_ground", (0.50, 0.44, 0.34)), 1.0)
    M["moss"] = mat_img("m_moss", tex_ground("tex_moss", (0.36, 0.44, 0.24), seed=33, spots=(0.5, 0.44, 0.3)), 1.0)
    M["stone"] = mat_img("m_stone", tex_plaster("tex_stone", (0.55, 0.55, 0.52), seed=37), 0.9)
    M["leaf"] = mat_img("m_leaf", tex_leaves("tex_leaf", (0.20, 0.34, 0.16)), 0.9)
    M["pine"] = mat_img("m_pine", tex_leaves("tex_pine", (0.13, 0.25, 0.14), seed=43), 0.9)
    M["blossom"] = mat_img("m_blossom", tex_leaves("tex_blossom", (0.98, 0.74, 0.80), seed=47), 0.9)
    M["bark"] = mat_img("m_bark", tex_wood("tex_bark", (0.30, 0.24, 0.20), grain=20, seed=49, dark=0.4, warp=2.5), 0.9)
    M["vase"] = mat_img("m_vase", tex_solid("tex_vase", (0.20, 0.30, 0.40)), 0.25)
    M["desk"] = mat_img("m_desk", tex_wood("tex_desk", (0.42, 0.26, 0.15), grain=30, seed=51, dark=0.3), 0.35)
    M["sky"] = None
    return M


# ---------------------------------------------------------------- 部屋
def tatami_floor(c, M):
    mats = [(-1.8, 0.0, 0.45, 1.35, "x"), (0.0, 1.8, 0.45, 1.35, "x"), (-1.8, -0.9, -1.35, 0.45, "y"),
            (-0.9, 0.9, -0.45, 0.45, "x"), (-0.9, 0.9, -1.35, -0.45, "x"), (0.9, 1.8, -1.35, 0.45, "y")]
    objs = []
    for i, (x0, x1, y0, y1, d) in enumerate(mats):
        o = box(c, f"tatami{i}", x0 + 0.002, x1 - 0.002, y0 + 0.002, y1 - 0.002, -0.055, 0.0, M["tatami"])
        # 畳 1 枚に絵 1 枚: 長い向きが u
        uv = o.data.uv_layers.active.data
        for poly in o.data.polygons:
            for li in poly.loop_indices:
                co = o.data.vertices[o.data.loops[li].vertex_index].co
                u = (co.x - x0) / (x1 - x0)
                v = (co.y - y0) / (y1 - y0)
                uv[li].uv = (u, v) if d == "x" else (v, u)
        objs.append(o)
    # 床下（畳の下の板）
    objs.append(box(c, "subfloor", -RX - 0.1, RX + 0.1, -RY - 0.06, RY + 0.06, -0.12, -0.055, M["wood_dark"]))
    return join(objs, "room_tatami")


def pillar(c, M, x, y, z0=0.0, z1=H, w=0.11, name="pillar"):
    return box(c, name, x - w / 2, x + w / 2, y - w / 2, y + w / 2, z0, z1, M["wood"], tile=0.6, rot=True)


def shoji_panel(c, M, x0, x1, y, z0, z1, name):
    """障子 1 枚: 枠・腰板・格子（縦 3、横 9）・紙。動かすための親（空の物）を返す"""
    root = bpy.data.objects.new(name, None)
    c.objects.link(root)
    root.location = ((x0 + x1) / 2, y, z0)
    w = x1 - x0
    hgt = z1 - z0
    parts = []
    fw, fd = 0.03, 0.03
    lx0, lx1 = -w / 2, w / 2
    # 枠
    parts.append(box(c, name + "_f1", lx0, lx0 + fw, -fd / 2, fd / 2, 0, hgt, M["wood"], 0.5, True))
    parts.append(box(c, name + "_f2", lx1 - fw, lx1, -fd / 2, fd / 2, 0, hgt, M["wood"], 0.5, True))
    parts.append(box(c, name + "_f3", lx0, lx1, -fd / 2, fd / 2, hgt - fw, hgt, M["wood"], 0.5))
    parts.append(box(c, name + "_f4", lx0, lx1, -fd / 2, fd / 2, 0, 0.26, M["wood"], 0.5))     # 腰板
    # 格子
    bw, bd = 0.012, 0.018
    for k in range(1, 4):
        xx = lx0 + fw + (w - 2 * fw) * k / 4
        parts.append(box(c, name + f"_v{k}", xx - bw / 2, xx + bw / 2, -bd / 2, bd / 2, 0.26, hgt - fw, M["wood"], 0.5, True))
    for k in range(1, 10):
        zz = 0.26 + (hgt - fw - 0.26) * k / 10
        parts.append(box(c, name + f"_h{k}", lx0 + fw, lx1 - fw, -bd / 2, bd / 2, zz - bw / 2, zz + bw / 2, M["wood"], 0.5))
    # 枠と紙は障子の中心を原点にした座標で作ってあるので、そのまま親の子にする
    frame = join(parts, name + "_frame")
    frame.parent = root
    frame.location = (0, 0, 0)
    # 紙（外側の面に貼る。細かく分けて、焼き込みの光が乗るように）
    paper = quad(c, name + "_paper", [(lx0 + fw, -0.0105, 0.26), (lx1 - fw, -0.0105, 0.26), (lx1 - fw, -0.0105, hgt - fw), (lx0 + fw, -0.0105, hgt - fw)],
                 M["paper"], subdiv=6)
    paper.parent = root
    return root


def room(M):
    c = coll("set_room")
    clear_coll(c)
    tatami_floor(c, M)
    objs = []
    # 柱: 四隅と、壁の途中
    for x, y in [(-RX, -RY), (RX, -RY), (-RX, RY), (RX, RY), (0, -RY), (0, RY), (-RX, 0.45), (RX, 0.0)]:
        objs.append(pillar(c, M, x, y))
    # 敷居（南・北）と鴨居、長押、回り縁
    for y in (-RY, RY):
        objs.append(box(c, "shikii", -RX, RX, y - 0.05, y + 0.05, -0.01, 0.0, M["wood"], 0.6))
        objs.append(box(c, "kamoi", -RX, RX, y - 0.05, y + 0.05, KAMOI, KAMOI + 0.045, M["wood"], 0.6))
    for (x0, x1, y0, y1) in [(-RX, RX, -RY - 0.01, -RY + 0.06), (-RX, RX, RY - 0.06, RY + 0.01), (-RX - 0.01, -RX + 0.06, -RY, RY), (RX - 0.06, RX + 0.01, -RY, RY)]:
        objs.append(box(c, "nageshi", x0, x1, y0, y1, 1.86, 1.96, M["wood"], 0.6))
        objs.append(box(c, "mawaribuchi", x0, x1, y0, y1, H - 0.04, H, M["wood"], 0.6))
    # 壁: 鴨居の上の小壁（南・北）、東の壁、西の壁（床の間の脇）、北の西半分
    objs.append(box(c, "wall_s_top", -RX, RX, -RY - 0.02, -RY + 0.02, KAMOI + 0.045, H, M["plaster"], 1.0))
    objs.append(box(c, "wall_n_top", -RX, RX, RY - 0.02, RY + 0.02, KAMOI + 0.045, H, M["plaster"], 1.0))
    objs.append(box(c, "wall_e", RX - 0.02, RX + 0.04, -RY, RY, 0, H, M["plaster"], 1.0))
    objs.append(box(c, "wall_w", -RX - 0.04, -RX + 0.02, -RY, 0.45, 0, H, M["plaster"], 1.0))
    objs.append(box(c, "wall_n_w", -RX, 0.0, RY - 0.02, RY + 0.04, 0, KAMOI + 0.045, M["plaster"], 1.0))
    # 天井（竿縁天井）
    objs.append(box(c, "ceiling", -RX - 0.1, RX + 0.1, -RY - 0.1, RY + 0.1, H, H + 0.02, M["ceiling"], 1.2))
    for k in range(-2, 3):
        yy = k * 0.45
        objs.append(box(c, "saobuchi", -RX, RX, yy - 0.015, yy + 0.015, H - 0.03, H, M["wood_dark"], 0.6))
    # 床の間（西の壁、y = 0.45..1.35、奥行き 0.6、床は 10cm 上がる）
    tx0 = -RX - 0.6
    objs.append(box(c, "toko_floor", tx0, -RX, 0.45, RY, 0.0, 0.10, M["wood_dark"], 0.8))
    objs.append(box(c, "toko_kamachi", -RX - 0.06, -RX, 0.45, RY, 0.0, 0.10, M["lacquer"], 0.8))
    objs.append(box(c, "toko_back", tx0 - 0.04, tx0, 0.45, RY, 0.0, H, M["plaster"], 1.0))
    objs.append(box(c, "toko_side", tx0, -RX, RY - 0.02, RY + 0.04, 0.0, H, M["plaster"], 1.0))
    objs.append(box(c, "toko_side2", tx0, -RX, 0.42, 0.45, 0.0, H, M["plaster"], 1.0))
    objs.append(box(c, "toko_otoshi", tx0, -RX, 0.45, RY, 1.95, H, M["plaster"], 1.0))
    objs.append(box(c, "toko_otoshigake", -RX - 0.05, -RX + 0.01, 0.45, RY, 1.92, 1.98, M["wood"], 0.6))
    objs.append(box(c, "toko_ceiling", tx0 - 0.04, -RX, 0.42, RY + 0.04, H, H + 0.02, M["ceiling"], 1.0))
    objs.append(pillar(c, M, -RX, 0.45, 0, H, 0.12, "tokobashira"))
    join(objs, "room_shell")
    # 掛け軸と花
    scroll = quad(c, "toko_scroll", [(tx0 + 0.005, 1.05, 0.55), (tx0 + 0.005, 0.75, 0.55), (tx0 + 0.005, 0.75, 1.78), (tx0 + 0.005, 1.05, 1.78)], M["scroll"])
    vase(c, M, Vector((tx0 + 0.28, 0.72, 0.10)))
    # 襖（北の東半分、2 枚）
    for i, (x0, x1) in enumerate([(0.0, 0.9), (0.9, 1.8)]):
        f = box(c, f"fusuma{i}", x0 + 0.005, x1 - 0.005, RY - 0.02 + i * 0.022, RY + 0.0 + i * 0.022, 0.0, KAMOI, M["fusuma"], 1.0)
        # 襖 1 枚に絵 1 枚
        uv = f.data.uv_layers.active.data
        for poly in f.data.polygons:
            for li in poly.loop_indices:
                co = f.data.vertices[f.data.loops[li].vertex_index].co
                uv[li].uv = ((co.x - x0) / 0.9, co.z / KAMOI)
        box(c, f"fusuma{i}_frame_l", x0, x0 + 0.02, RY - 0.025 + i * 0.022, RY + 0.003 + i * 0.022, 0, KAMOI, M["lacquer"])
        box(c, f"fusuma{i}_frame_r", x1 - 0.02, x1, RY - 0.025 + i * 0.022, RY + 0.003 + i * 0.022, 0, KAMOI, M["lacquer"])
    # 障子（南、4 枚。2 本の溝に交互）
    panels = []
    for i in range(4):
        x0 = -RX + i * 0.9
        y = -RY + (0.018 if i % 2 == 0 else -0.018)
        panels.append(shoji_panel(c, M, x0 - (0.01 if i else 0), x0 + 0.9 + (0.01 if i < 3 else 0), y, 0.0, KAMOI, f"shoji{i}"))
    desk(c, M, Vector((0.95, -0.78, 0.0)))
    return c


def vase(c, M, p):
    bm = bmesh.new()
    prof = [(0.0, 0.0), (0.05, 0.0), (0.07, 0.06), (0.06, 0.16), (0.03, 0.22), (0.035, 0.27)]
    n = 16
    rings = []
    for r, z in prof:
        rings.append([bm.verts.new((p.x + r * math.cos(2 * math.pi * k / n), p.y + r * math.sin(2 * math.pi * k / n), p.z + z)) for k in range(n)])
    for a, b in zip(rings[:-1], rings[1:]):
        for k in range(n):
            bm.faces.new((a[k], a[(k + 1) % n], b[(k + 1) % n], b[k]))
    me = bpy.data.meshes.new("toko_vase")
    box_uv(bm, 0.3)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new("toko_vase", me)
    c.objects.link(o)
    me.materials.append(M["vase"])
    # 桃の枝と花
    r = random.Random(5)
    objs = []
    tip = p + Vector((0, 0, 0.27))
    for k in range(4):
        d = Vector((r.uniform(-0.15, 0.25), r.uniform(-0.25, 0.25), r.uniform(0.35, 0.6))).normalized()
        L = r.uniform(0.35, 0.6)
        a = tip
        b = tip + d * L
        objs.append(twig(c, M, a, b, 0.008))
        for t in np.linspace(0.3, 1.0, 7):
            q = a.lerp(b, t) + Vector((r.uniform(-0.02, 0.02), r.uniform(-0.02, 0.02), r.uniform(-0.01, 0.02)))
            objs.append(blob(c, M["blossom"], q, r.uniform(0.016, 0.026)))
    join(objs, "toko_flowers")


def twig(c, M, a, b, rad):
    bm = bmesh.new()
    d = (b - a)
    z = d.normalized()
    x = z.orthogonal().normalized()
    y = z.cross(x)
    n = 6
    r0 = [bm.verts.new(a + (x * math.cos(2 * math.pi * k / n) + y * math.sin(2 * math.pi * k / n)) * rad) for k in range(n)]
    r1 = [bm.verts.new(b + (x * math.cos(2 * math.pi * k / n) + y * math.sin(2 * math.pi * k / n)) * rad * 0.4) for k in range(n)]
    for k in range(n):
        bm.faces.new((r0[k], r0[(k + 1) % n], r1[(k + 1) % n], r1[k]))
    me = bpy.data.meshes.new("twig")
    box_uv(bm, 0.2)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new("twig", me)
    c.objects.link(o)
    me.materials.append(M["bark"])
    return o


def blob(c, mat, p, r, sub=1, squash=1.0, seed=0):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=r)
    rr = random.Random(seed)
    for v in bm.verts:
        v.co.z *= squash
        v.co *= 1 + rr.uniform(-0.12, 0.12)
        v.co += p
    me = bpy.data.meshes.new("blob")
    box_uv(bm, max(0.2, r * 2))
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new("blob", me)
    c.objects.link(o)
    me.materials.append(mat)
    return o


def desk(c, M, p):
    """文机: 天板 0.9 x 0.42、高さ 0.33、両端の板脚"""
    objs = []
    objs.append(box(c, "desk_top", p.x - 0.45, p.x + 0.45, p.y - 0.21, p.y + 0.21, 0.30, 0.33, M["desk"], 0.6))
    for sx in (-1, 1):
        objs.append(box(c, "desk_leg", p.x + sx * 0.40 - 0.015, p.x + sx * 0.40 + 0.015, p.y - 0.19, p.y + 0.19, 0.0, 0.30, M["desk"], 0.6, True))
    objs.append(box(c, "desk_sumi", p.x + 0.18, p.x + 0.32, p.y + 0.02, p.y + 0.12, 0.33, 0.35, M["lacquer"]))
    join(objs, "desk")


# ---------------------------------------------------------------- 縁側と庭
def engawa(M):
    c = coll("set_engawa")
    clear_coll(c)
    objs = []
    x0, x1 = -5.4, 3.6
    # 縁板（東西に長い板、幅 12cm）
    y = -RY - 0.05
    k = 0
    while y > ENG_Y:
        y2 = max(ENG_Y, y - 0.12)
        objs.append(box(c, "engawa_board", x0, x1, y2 + 0.003, y, -0.04, -0.015, M["wood_floor"], 1.6))
        y = y2
        k += 1
    objs.append(box(c, "engawa_beam", x0, x1, ENG_Y - 0.06, ENG_Y, -0.20, -0.015, M["wood_dark"], 1.0))
    # 縁の外の柱と軒桁
    for x in (-5.4, -3.6, -1.8, 0.0, 1.8, 3.6):
        objs.append(pillar(c, M, x, ENG_Y - 0.03, GROUND, 2.55, 0.11, "eng_pillar"))
    objs.append(box(c, "nokigeta", x0 - 0.2, x1 + 0.2, ENG_Y - 0.09, ENG_Y + 0.03, 2.55, 2.70, M["wood"], 1.0))
    # 軒（垂木の裏板）: 壁の上から外へ下がる
    for xx in np.arange(x0 - 0.2, x1 + 0.2, 0.45):
        objs.append(box(c, "taruki", xx - 0.03, xx + 0.03, -3.10, -RY, 2.62, 2.70, M["wood"], 0.6))
    roof_under = quad(c, "noki_under", [(x0 - 0.2, -RY, 2.95), (x1 + 0.2, -RY, 2.95), (x1 + 0.2, -3.10, 2.70), (x0 - 0.2, -3.10, 2.70)], M["ceiling"])
    roof_under.data.uv_layers.active.data.foreach_set("uv", [0, 0, 8, 0, 8, 2, 0, 2])
    roof = quad(c, "noki_roof", [(x0 - 0.2, -RY, 3.05), (x0 - 0.2, -3.15, 2.78), (x1 + 0.2, -3.15, 2.78), (x1 + 0.2, -RY, 3.05)], M["roof"])
    roof.data.uv_layers.active.data.foreach_set("uv", [0, 0, 0, 3, 14, 3, 14, 0])
    # 部屋の外の壁と、隣の部屋の閉じた障子（縁側の北の側）
    for (a, b) in [(x0, -RX), (RX, x1)]:
        objs.append(box(c, "eng_wall_top", a, b, -RY - 0.02, -RY + 0.02, KAMOI + 0.045, 2.6, M["plaster"], 1.0))
        objs.append(box(c, "eng_kamoi", a, b, -RY - 0.05, -RY + 0.05, KAMOI, KAMOI + 0.045, M["wood"], 0.6))
    objs.append(box(c, "eng_wall_room_top", -RX, RX, -RY - 0.02, -RY + 0.0, 2.4, 2.95, M["plaster"], 1.0))
    join(objs, "engawa_shell")
    for i, xx in enumerate(np.arange(x0, -RX - 0.01, 0.9)):
        shoji_panel(c, M, xx, xx + 0.9, -RY + (0.018 if i % 2 else -0.018), 0.0, KAMOI, f"shoji_w{i}")
    for i, xx in enumerate(np.arange(RX, x1 - 0.01, 0.9)):
        shoji_panel(c, M, xx, xx + 0.9, -RY + (0.018 if i % 2 else -0.018), 0.0, KAMOI, f"shoji_e{i}")
    # 戸袋（雨戸をしまう箱、西の端）
    box(c, "tobukuro", x0 - 0.15, x0, ENG_Y - 0.05, -RY, 0.0, 2.5, M["wood_dark"], 1.0)
    return c


def garden(M):
    c = coll("set_garden")
    clear_coll(c)
    g = quad(c, "garden_ground", [(-12, ENG_Y + 0.4, GROUND), (12, ENG_Y + 0.4, GROUND), (12, -14, GROUND), (-12, -14, GROUND)], M["moss"], subdiv=12)
    for li, l in enumerate(g.data.loops):
        pass
    uv = g.data.uv_layers.active.data
    for poly in g.data.polygons:
        for li in poly.loop_indices:
            co = g.data.vertices[g.data.loops[li].vertex_index].co
            uv[li].uv = (co.x / 3, co.y / 3)
    # 縁の下（暗い）
    box(c, "engawa_under", -5.4, 3.6, ENG_Y + 0.02, -RY, GROUND, -0.2, M["wood_dark"], 1.0)
    # 沓脱石と飛び石
    blob(c, M["stone"], Vector((-0.45, ENG_Y - 0.35, GROUND + 0.12)), 0.28, 2, 0.45, 1)
    for k, (x, y) in enumerate([(-0.6, -3.3), (-0.1, -3.9), (-0.5, -4.6), (0.2, -5.3)]):
        blob(c, M["stone"], Vector((x, y, GROUND + 0.02)), 0.2, 2, 0.25, 10 + k)
    # 塀（板塀、高さ 1.8）
    for x in np.arange(-12, 12, 0.18):
        box(c, "fence", x, x + 0.17, -9.05, -9.0, GROUND, GROUND + 1.8, M["wood_dark"], 1.0, True)
    box(c, "fence_cap", -12, 12, -9.10, -8.95, GROUND + 1.8, GROUND + 1.86, M["wood_dark"], 1.0)
    # 木: 桃（花）、松、つつじ
    tree(c, M, Vector((-3.0, -5.2, GROUND)), "peach")
    tree(c, M, Vector((3.2, -6.4, GROUND)), "pine")
    tree(c, M, Vector((-6.5, -7.6, GROUND)), "pine")
    for k, (x, y) in enumerate([(1.6, -3.4), (2.4, -3.8), (-2.0, -3.2), (4.5, -4.2), (-4.6, -3.6)]):
        blob(c, M["leaf"], Vector((x, y, GROUND + 0.28)), 0.42, 2, 0.7, 20 + k)
    # 石灯籠
    lantern(c, M, Vector((2.4, -5.0, GROUND)))
    sky(c)
    return c


def tree(c, M, p, kind):
    r = random.Random(hash(kind) & 0xffff)
    objs = []
    if kind == "peach":
        h = 2.2
        objs.append(twig(c, M, p, p + Vector((0.1, 0, h)), 0.09))
        for k in range(7):
            a = 2 * math.pi * k / 7
            b0 = p + Vector((0.05, 0, h * r.uniform(0.55, 0.9)))
            b1 = b0 + Vector((math.cos(a) * 1.0, math.sin(a) * 0.8, r.uniform(0.3, 0.8)))
            objs.append(twig(c, M, b0, b1, 0.04))
            for t in np.linspace(0.4, 1.0, 4):
                objs.append(blob(c, M["blossom"], b0.lerp(b1, t) + Vector((0, 0, 0.1)), r.uniform(0.25, 0.4), 2, 0.8, k * 10 + int(t * 10)))
    else:
        h = 3.6
        objs.append(twig(c, M, p, p + Vector((0.3, 0.1, h)), 0.14))
        for k in range(6):
            z = h * (0.45 + 0.1 * k)
            a = r.uniform(0, 2 * math.pi)
            cpos = p + Vector((0.3 * z / h + math.cos(a) * 0.9, math.sin(a) * 0.6, z))
            objs.append(blob(c, M["pine"], cpos, 0.75 - 0.07 * k, 2, 0.45, 60 + k))
    join(objs, "tree_" + kind)


def lantern(c, M, p):
    objs = []
    objs.append(box(c, "l1", p.x - 0.25, p.x + 0.25, p.y - 0.25, p.y + 0.25, p.z, p.z + 0.12, M["stone"], 0.5))
    objs.append(box(c, "l2", p.x - 0.08, p.x + 0.08, p.y - 0.08, p.y + 0.08, p.z + 0.12, p.z + 0.75, M["stone"], 0.5))
    objs.append(box(c, "l3", p.x - 0.2, p.x + 0.2, p.y - 0.2, p.y + 0.2, p.z + 0.75, p.z + 0.82, M["stone"], 0.5))
    objs.append(box(c, "l4", p.x - 0.15, p.x + 0.15, p.y - 0.15, p.y + 0.15, p.z + 0.82, p.z + 1.05, M["stone"], 0.5))
    objs.append(blob(c, M["stone"], Vector((p.x, p.y, p.z + 1.12)), 0.3, 1, 0.35, 99))
    join(objs, "lantern")


def sky(c):
    """空の半球（頂点の色で、上は薄い青、地平は白っぽい）"""
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=32, v_segments=16, radius=80)
    col = bm.loops.layers.color.new("Col")
    for f in bm.faces:
        for l in f.loops:
            h = max(0.0, l.vert.co.z / 80)
            top = np.array([0.55, 0.72, 0.92])
            hor = np.array([0.93, 0.92, 0.88])
            k = h ** 0.6
            cc = hor * (1 - k) + top * k
            l[col] = (cc[0], cc[1], cc[2], 1)
    me = bpy.data.meshes.new("sky")
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new("sky", me)
    c.objects.link(o)
    m = bpy.data.materials.get("m_sky") or bpy.data.materials.new("m_sky")
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    em = nt.nodes.new("ShaderNodeEmission")
    at = nt.nodes.new("ShaderNodeVertexColor")
    at.layer_name = "Col"
    nt.links.new(at.outputs["Color"], em.inputs["Color"])
    nt.links.new(em.outputs[0], out.inputs["Surface"])
    m["itoko_sky"] = True
    me.materials.append(m)
    o.visible_shadow = False
    return o


# ---------------------------------------------------------------- 外観（三田家）
def exterior(M):
    """原点からずらした所（x = 40）に、門・塀・二階建ての家・前の道"""
    c = coll("set_exterior")
    clear_coll(c)
    O = Vector((40, 0, 0))
    objs = []
    # 道と前庭
    g = quad(c, "ext_ground", [O + Vector(v) for v in [(-20, 12, -0.01), (20, 12, -0.01), (20, -25, -0.01), (-20, -25, -0.01)]], M["ground"], subdiv=10)
    uv = g.data.uv_layers.active.data
    for poly in g.data.polygons:
        for li in poly.loop_indices:
            co = g.data.vertices[g.data.loops[li].vertex_index].co
            uv[li].uv = (co.x / 4, co.y / 4)
    # 家（一階 10 x 7、二階 6 x 5）
    hx0, hx1, hy0, hy1 = O.x - 5, O.x + 5, O.y - 1.5, O.y + 5.5
    objs.append(box(c, "h1_wall", hx0, hx1, hy0, hy1, 0.0, 0.6, M["plaster_white"], 1.0))
    objs.append(box(c, "h1_siding", hx0 + 0.01, hx1 - 0.01, hy0 - 0.02, hy1 + 0.02, 0.6, 3.0, M["siding"], 1.5))
    objs.append(box(c, "h2_wall", O.x - 3, O.x + 3, O.y + 0.5, O.y + 5.0, 3.0, 5.6, M["plaster_white"], 1.0))
    objs.append(box(c, "h2_siding", O.x - 3.01, O.x + 3.01, O.y + 0.48, O.y + 5.02, 3.0, 4.2, M["siding"], 1.5))
    # 屋根（寄棟の形を 4 枚の斜面で）
    hip_roof(c, M, hx0 - 0.7, hx1 + 0.7, hy0 - 0.7, hy1 + 0.7, 3.0, 4.0, "roof1")
    hip_roof(c, M, O.x - 3.6, O.x + 3.6, O.y - 0.1, O.y + 5.6, 5.6, 7.0, "roof2")
    # 玄関（格子戸）と窓（格子）
    lattice(c, M, O.x - 0.9, O.x + 0.9, hy0 - 0.03, 0.0, 2.1, "ext_door", 0.05)
    objs.append(box(c, "ext_door_frame", O.x - 1.0, O.x + 1.0, hy0 - 0.06, hy0 - 0.01, 2.1, 2.25, M["wood"], 0.6))
    for wx in (-3.6, 2.4):
        lattice(c, M, O.x + wx, O.x + wx + 1.4, hy0 - 0.03, 1.0, 2.1, "ext_win", 0.04)
    for wx in (-2.0, 0.6):
        lattice(c, M, O.x + wx, O.x + wx + 1.4, O.y + 0.46, 3.6, 4.6, "ext_win2", 0.04)
    # 門（冠木門）と板塀
    gy = O.y - 7.0
    for sx in (-1, 1):
        objs.append(box(c, "gate_post", O.x + sx * 1.0 - 0.09, O.x + sx * 1.0 + 0.09, gy - 0.09, gy + 0.09, 0, 2.4, M["wood_dark"], 0.6, True))
    objs.append(box(c, "gate_beam", O.x - 1.4, O.x + 1.4, gy - 0.08, gy + 0.08, 2.2, 2.36, M["wood_dark"], 0.6))
    hip_roof(c, M, O.x - 1.6, O.x + 1.6, gy - 0.5, gy + 0.5, 2.4, 2.85, "gate_roof")
    for x in list(np.arange(O.x - 14, O.x - 1.0, 0.18)) + list(np.arange(O.x + 1.0, O.x + 14, 0.18)):
        objs.append(box(c, "ext_fence", x, x + 0.17, gy - 0.03, gy + 0.02, 0, 1.9, M["wood_dark"], 1.0, True))
    objs.append(box(c, "ext_fence_cap", O.x - 14, O.x + 14, gy - 0.06, gy + 0.05, 1.9, 1.96, M["wood_dark"], 1.0))
    join(objs, "exterior_shell")
    # 敷石（門から玄関へ）
    for k, t in enumerate(np.linspace(0, 1, 9)):
        blob(c, M["stone"], O + Vector((0.15 * math.sin(k * 1.7), gy + 0.6 + (hy0 - gy - 1.0) * t, 0.0)), 0.28, 2, 0.12, 200 + k)
    # 木
    tree(c, M, O + Vector((-6.5, -3.5, 0)), "pine")
    tree(c, M, O + Vector((6.0, -4.0, 0)), "peach")
    for k, (x, y) in enumerate([(-3.0, -5.5), (3.2, -5.8), (-7.5, -6.2), (8.0, -6.0)]):
        blob(c, M["leaf"], O + Vector((x, y, 0.35)), 0.6, 2, 0.7, 300 + k)
    # 遠くの家並み（低い箱と屋根）
    r = random.Random(77)
    for k in range(10):
        x = O.x - 22 + k * 4.6 + r.uniform(-0.5, 0.5)
        y = O.y + 14 + r.uniform(0, 3)
        hh = r.uniform(3.0, 5.5)
        box(c, "far_house", x - 1.8, x + 1.8, y - 1.5, y + 1.5, 0, hh, M["siding"], 1.5)
        hip_roof(c, M, x - 2.2, x + 2.2, y - 1.9, y + 1.9, hh, hh + 1.2, "far_roof")
    return c


def hip_roof(c, M, x0, x1, y0, y1, z0, z1, name):
    """寄棟: 4 つの斜面。棟は長い向き"""
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    w, d = x1 - x0, y1 - y0
    if w >= d:
        r0 = Vector((x0 + d / 2, cy, z1))
        r1 = Vector((x1 - d / 2, cy, z1))
    else:
        r0 = Vector((cx, y0 + w / 2, z1))
        r1 = Vector((cx, y1 - w / 2, z1))
    A, B, C, D = Vector((x0, y0, z0)), Vector((x1, y0, z0)), Vector((x1, y1, z0)), Vector((x0, y1, z0))
    bm = bmesh.new()
    va = [bm.verts.new(v) for v in (A, B, C, D, r0, r1)]
    if w >= d:
        faces = [(0, 1, 5, 4), (1, 2, 5), (2, 3, 4, 5), (3, 0, 4)]
    else:
        faces = [(0, 1, 4), (1, 2, 5, 4), (2, 3, 5), (3, 0, 4, 5)]
    for f in faces:
        bm.faces.new([va[i] for i in f])
    bm.normal_update()
    uv = bm.loops.layers.uv.verify()
    for f in bm.faces:
        n = f.normal
        hz = Vector((n.x, n.y, 0)).normalized() if abs(n.z) < 0.999 else Vector((0, 1, 0))
        side = Vector((-hz.y, hz.x, 0))
        for l in f.loops:
            co = l.vert.co
            l[uv].uv = (co.dot(side) / 2.0, -co.dot(hz) / 1.0)
    # 厚み
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    c.objects.link(o)
    me.materials.append(M["roof"])
    s = o.modifiers.new("t", "SOLIDIFY")
    s.thickness = 0.12
    return o


def lattice(c, M, x0, x1, y, z0, z1, name, step):
    objs = []
    objs.append(box(c, name + "_back", x0, x1, y + 0.02, y + 0.03, z0, z1, M["wood_dark"], 1.0))
    for x in np.arange(x0, x1 + 1e-6, step):
        objs.append(box(c, name + "_bar", x - 0.008, x + 0.008, y - 0.01, y + 0.02, z0, z1, M["wood"], 0.5, True))
    objs.append(box(c, name + "_top", x0 - 0.03, x1 + 0.03, y - 0.03, y + 0.03, z1, z1 + 0.06, M["wood"], 0.5))
    objs.append(box(c, name + "_bot", x0 - 0.03, x1 + 0.03, y - 0.03, y + 0.03, z0 - 0.06, z0, M["wood"], 0.5))
    return join(objs, name)


def build_all():
    M = materials()
    out = {}
    out["room"] = len(room(M).objects)
    out["engawa"] = len(engawa(M).objects)
    out["garden"] = len(garden(M).objects)
    out["exterior"] = len(exterior(M).objects)
    return out
