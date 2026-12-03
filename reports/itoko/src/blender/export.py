# 場面 7 をプレーヤー（reports/itoko/）が読む形に書き出す。
#   人: VRM（Blender の VRM アドオン）→ tools/vrm2js.mjs → reports/itoko/data/itoko-<key>.js
#   場所: 形と材質 → reports/itoko/data/set.bin と set.json、絵は reports/itoko/data/tex/*.jpg
#   動き: 時刻ごとの状態（scene7.state）を 24 コマ/秒で読み、直線で補える所を間引く → track.bin と track.json
# 軸: Blender (x, y, z) → プレーヤー（glTF・VRM 0.x）(-x, z, y)。人は -Z を向く。
import bpy, json, math, os, subprocess, time, struct
import numpy as np
from mathutils import Vector, Matrix, Quaternion

import rig, scene7, sets as S

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", ".."))
OUT = os.path.join(REPO, "reports", "itoko", "data")
HEAVY = r"H:\test\yuri-anime"
WORK = os.path.join(HEAVY, "export")
C = Matrix(((-1, 0, 0), (0, 0, 1), (0, 1, 0)))


def g3(v):
    return (-v[0], v[2], v[1])


def log(ev, **kw):
    import s7util
    s7util.log("export." + ev, **kw)


# ---------------------------------------------------------------- 人
def export_chars(keys=("yoshiko", "masako"), tex=1024):
    out = {}
    os.makedirs(os.path.join(HEAVY, "vrm", "s7"), exist_ok=True)
    for key in keys:
        arm = bpy.data.objects["arm_" + key]
        kids = [o for o in arm.children_recursive if o.type == 'MESH' and not o.name.startswith("src_")]
        muted = []
        for pb in arm.pose.bones:
            for c in pb.constraints:
                if not c.mute and pb.name.startswith("J_Bip_"):
                    c.mute = True
                    muted.append(c)
        saved = (arm.location.copy(), arm.rotation_quaternion.copy())
        hidden = {o.name: (o.hide_viewport, o.hide_render) for o in [arm] + kids}
        for o in [arm] + kids:
            o.hide_viewport = False
            o.hide_render = False
        rig.place(arm, (0, 0, 0), 0)
        rig.reset(arm)
        bpy.context.view_layer.update()
        for o in bpy.context.selected_objects:
            o.select_set(False)
        arm.select_set(True)
        for o in kids:
            o.select_set(True)
        bpy.context.view_layer.objects.active = arm
        path = os.path.join(HEAVY, "vrm", "s7", key + ".vrm")
        t0 = time.time()
        try:
            r = bpy.ops.export_scene.vrm(filepath=path, export_invisibles=True, export_only_selections=True,
                                         armature_object_name=arm.name, ignore_warning=True)
        finally:
            for c in muted:
                c.mute = False
            arm.location, arm.rotation_quaternion = saved
            for nm, (hv, hr) in hidden.items():
                bpy.data.objects[nm].hide_viewport = hv
                bpy.data.objects[nm].hide_render = hr
        sec = round(time.time() - t0, 1)
        p = subprocess.run(["node", os.path.join(REPO, "tools", "vrm2js.mjs"), path, "itoko-" + key, "--tex", str(tex),
                            "--out", OUT, "--title", {"yoshiko": "芳子（Sendagaya Shino を元に衣装を作った）", "masako": "政子（AvatarSample_A を元に衣装を作った）"}[key]],
                           cwd=REPO, capture_output=True, text=True, encoding="utf-8")
        out[key] = {"vrm": str(r), "sec": sec, "vrm2js": (p.stdout or "").strip().splitlines()[-1:] + (p.stderr or "").strip().splitlines()[-3:]}
        log("char", key=key, sec=sec, rc=p.returncode)
    return out


# ---------------------------------------------------------------- 場所
SET_COLLS = ("set_room", "set_engawa", "set_garden", "set_exterior", "s7_props")
MOVING = ("shoji0",)          # 動く物（親の空の物の名前）。子の形は親の局所の座標で書く


def mat_info(m):
    if m is None:
        return {"tex": None, "kind": "plain", "color": [0.8, 0.8, 0.8]}
    if m.get("itoko_sky"):
        return {"tex": None, "kind": "sky"}
    img = None
    if m.use_nodes:
        for n in m.node_tree.nodes:
            if n.type == 'TEX_IMAGE' and n.image:
                img = n.image
                break
    col = [0.8, 0.8, 0.8]
    if m.use_nodes and "Principled BSDF" in m.node_tree.nodes:
        bc = m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value
        col = [bc[0], bc[1], bc[2]]
    kind = "paper" if m.get("itoko_translucent", 0) > 0 else "lit"
    return {"tex": img.name if img else None, "kind": kind, "color": col}


def export_set():
    os.makedirs(os.path.join(OUT, "tex"), exist_ok=True)
    dg = bpy.context.evaluated_depsgraph_get()
    blobs = []
    off = 0

    def add(arr):
        nonlocal off
        b = arr.tobytes()
        pad = (-len(b)) % 4
        blobs.append(b + b"\0" * pad)
        r = {"o": off, "n": int(arr.size), "t": {np.float32: "Float32Array", np.int8: "Int8Array", np.uint16: "Uint16Array", np.uint32: "Uint32Array"}[arr.dtype.type]}
        off += len(b) + pad
        return r

    mats = {}
    groups = {}          # (材質, 動く物) → [位置, 法線, UV, 面, 同じ頂点の索引]
    for cn in SET_COLLS:
        coll = bpy.data.collections.get(cn)
        if coll is None:
            continue
        for o in coll.all_objects:
            if o.type != 'MESH':
                continue
            if cn == "s7_props":
                continue              # 小道具は下で別に書く
            node = None
            p = o.parent
            while p is not None:
                if p.name in MOVING:
                    node = p.name
                    break
                p = p.parent
            e = o.evaluated_get(dg)
            me = e.to_mesh()
            me.calc_loop_triangles()
            M = e.matrix_world.copy()
            if node:
                M = bpy.data.objects[node].matrix_world.inverted() @ M
            N3 = M.to_3x3().inverted().transposed()
            uvl = me.uv_layers.active.data if me.uv_layers.active else None
            for tri in me.loop_triangles:
                mi = tri.material_index
                m = o.material_slots[mi].material if mi < len(o.material_slots) else None
                mn = m.name if m else "none"
                if mn not in mats:
                    mats[mn] = mat_info(m)
                g = groups.setdefault((mn, node), [[], [], [], [], {}])
                ids = []
                for k, li in enumerate(tri.loops):
                    v = me.vertices[me.loops[li].vertex_index]
                    pw = g3(M @ v.co)
                    nw = g3((N3 @ (me.loops[li].normal if tri.use_smooth else tri.normal)).normalized())
                    uv = tuple(uvl[li].uv) if uvl else (0.0, 0.0)
                    # 位置・法線（書き出す 8 ビットの細かさ）・UV が同じ頂点は 1 つにまとめる（2026-12-03: 庭の葉の塊で 2 倍に増えたため）
                    key = (round(pw[0], 5), round(pw[1], 5), round(pw[2], 5), round(nw[0] * 127), round(nw[1] * 127), round(nw[2] * 127),
                           round(uv[0], 5), round(uv[1], 5))
                    i = g[4].get(key)
                    if i is None:
                        i = g[4][key] = len(g[0])
                        g[0].append(pw)
                        g[1].append(nw)
                        g[2].append(uv)
                    ids.append(i)
                g[3].append(tuple(ids))
            e.to_mesh_clear()
    parts = []
    for (mn, node), (P, N, U, F, _) in groups.items():
        P = np.array(P, np.float32)
        N = np.clip(np.round(np.array(N) * 127), -127, 127).astype(np.int8)
        U = np.array(U, np.float32)
        F = np.array(F, np.uint32 if len(P) > 65535 else np.uint16)
        parts.append({"mat": mn, "node": node, "count": len(P), "pos": add(P), "nrm": add(N), "uv": add(U), "idx": add(F.ravel())})
    # 絵: PNG を JPEG にする（ffmpeg）
    for mn, mi in mats.items():
        if mi.get("tex"):
            img = bpy.data.images[mi["tex"]]
            src = bpy.path.abspath(img.filepath_raw or img.filepath)
            dst = os.path.join(OUT, "tex", mi["tex"] + ".jpg")
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", src, "-q:v", "4", dst], check=True)
            mi["file"] = "tex/" + mi["tex"] + ".jpg"
    with open(os.path.join(OUT, "set.bin"), "wb") as f:
        for b in blobs:
            f.write(b)
    meta = {"parts": parts, "materials": mats, "nodes": {n: list(g3(bpy.data.objects[n].matrix_world.translation)) for n in MOVING}}
    with open(os.path.join(OUT, "set.json"), "w", encoding="utf-8", newline="\n") as f:
        json.dump(meta, f, ensure_ascii=False, separators=(",", ":"))
    log("set", parts=len(parts), mats=len(mats), bytes=off)
    return {"parts": len(parts), "mats": len(mats), "bytes": off}


# ---------------------------------------------------------------- 動き
def bone_list(arm):
    out = []
    for b in arm.data.bones:
        n = b.name
        if n.startswith("J_Bip_") or n.startswith("J_Adj_L_Sleeve") or n.startswith("J_Adj_R_Sleeve"):
            out.append(n)
    return out


def sample_frames(f0, f1):
    """コマ f0..f1-1 の状態を読む（Blender に当てて骨を読む）。結果は辞書の並び"""
    rows = []
    arms = {k: bpy.data.objects["arm_" + k] for k in scene7.KEYS}
    blist = {k: bone_list(a) for k, a in arms.items()}
    for f in range(f0, f1):
        t = f / scene7.FPS
        st = scene7.state(t)
        scene7.apply(st)
        row = {"cut": st.cut, "chars": {}, "props": {}}
        for k, arm in arms.items():
            ch = st.chars[k]
            if not ch["visible"]:
                row["chars"][k] = None
                continue
            rot = [rig.to_gltf(rig.get_local(arm, b)) for b in blist[k]]
            hips = g3(arm.pose.bones["J_Bip_C_Hips"].head)
            rq = rig.to_gltf(arm.rotation_quaternion)
            row["chars"][k] = {"rot": rot, "hips": hips, "pos": g3(arm.location), "root": rq,
                               "hakama": ch["hakama"], "face": ch["face"], "look": g3(ch["look"]) if ch["look"] is not None else None}
        row["cam"] = cam_row(st)
        for nm in scene7.PROPS:
            M, vis = st.props.get(nm, (Matrix.Identity(4), False))
            if vis:
                Mg = C.to_4x4() @ M @ C.to_4x4().transposed()
                row["props"][nm] = [Mg[i][j] for j in range(4) for i in range(4)]       # 列の順
        row["shoji0"] = -st.shoji.get(0, 0.0)
        row["hide"] = sorted(st.hidden)
        row["light"] = st.light
        rows.append(row)
    return rows, blist


def cam_row(st):
    """1 コマのカメラ（プレーヤーの軸）。ピントの距離 0 は「人の目に合わせる」（who: 1 芳子、2 政子）"""
    cf = scene7.cam_frame(st)
    return {"pos": g3(cf["pos"]), "fwd": g3(cf["fwd"]), "up": g3(cf["up"]), "fov": 2 * math.atan(12.0 / cf["lens"]),
            "focus": cf["focus"], "who": cf["who"], "fstop": cf["fstop"], "near": cf["near"]}


def recam(tag_in, tag_out):
    """焼いたコマ（frames-<tag_in>）の人の動きはそのままに、カメラ・表情・描かない人・障子の開き具合を今の演出で計算し直して
    frames-<tag_out> と track を書く。カットの区切りは焼いたときのものを使う（声の長さが変わっていても、動きとずれない）"""
    t0 = time.time()
    rows = [json.loads(l) for l in open(os.path.join(WORK, f"frames-{tag_in}.jsonl"), encoding="utf-8")]
    old = json.load(open(os.path.join(OUT, "track.json"), encoding="utf-8"))
    vo = {v["cut"]: v for v in old["voices"]}
    tl = []
    for c in old["cuts"]:
        start = c["f0"] / scene7.FPS
        v = vo.get(c["id"])
        tl.append({"id": c["id"], "start": start, "dur": (c["f1"] - c["f0"]) / scene7.FPS,
                   "voice": v and {"name": v["name"], "at": v["at"] - start, "len": v["len"], "who": v["who"], "text": v["text"]}})
    saved = scene7._timeline
    scene7._timeline = tl
    try:
        for f, r in enumerate(rows):
            st = scene7.state(f / scene7.FPS)
            assert st.cut == r["cut"], (f, st.cut, r["cut"])
            r["cam"] = cam_row(st)
            r["hide"] = sorted(st.hidden)
            r["shoji0"] = -st.shoji.get(0, 0.0)
            for k, c in r["chars"].items():      # 表情も今の演出で（骨を動かさないので apply は要らない）
                if c is not None:
                    c["face"] = st.chars[k]["face"]
        with open(os.path.join(WORK, f"frames-{tag_out}.jsonl"), "w", encoding="utf-8", newline="\n") as f:
            for r in rows:
                f.write(json.dumps(r, separators=(",", ":")) + "\n")
        res = write_track(tag_out)        # 声の時刻も焼いたときの区切りのまま
    finally:
        scene7._timeline = saved
    log("recam", tag_in=tag_in, tag_out=tag_out, sec=round(time.time() - t0, 1))
    return {**res, "sec": round(time.time() - t0, 1)}


def rebake_cuts(tag_in, tag_out, ids):
    """焼いたコマのうち、カット ids の分だけ姿勢を今の演出で焼き直し、frames-<tag_out> を書く（区切りは track.json のまま）。
    そのあと recam(tag_out, tag_out) でカメラ・表情と track を書く"""
    t0 = time.time()
    rows = [json.loads(l) for l in open(os.path.join(WORK, f"frames-{tag_in}.jsonl"), encoding="utf-8")]
    old = json.load(open(os.path.join(OUT, "track.json"), encoding="utf-8"))
    vo = {v["cut"]: v for v in old["voices"]}
    tl = []
    for c in old["cuts"]:
        start = c["f0"] / scene7.FPS
        v = vo.get(c["id"])
        tl.append({"id": c["id"], "start": start, "dur": (c["f1"] - c["f0"]) / scene7.FPS,
                   "voice": v and {"name": v["name"], "at": v["at"] - start, "len": v["len"], "who": v["who"], "text": v["text"]}})
    saved = scene7._timeline
    scene7._timeline = tl
    n = 0
    try:
        for c in old["cuts"]:
            if c["id"] in ids:
                new, _ = sample_frames(c["f0"], c["f1"])
                rows[c["f0"]:c["f1"]] = new
                n += len(new)
    finally:
        scene7._timeline = saved
    with open(os.path.join(WORK, f"frames-{tag_out}.jsonl"), "w", encoding="utf-8", newline="\n") as f:
        for r in rows:
            f.write(json.dumps(r, separators=(",", ":")) + "\n")
    log("rebake_cuts", tag_in=tag_in, tag_out=tag_out, ids=list(ids), frames=n, sec=round(time.time() - t0, 1))
    return {"frames": n, "sec": round(time.time() - t0, 1)}


def bake(tag, chunk=240):
    """全部のコマを読んで H:/test/yuri-anime/export/frames-<tag>.jsonl へ（途中から続けられる。演出を変えたら tag を変える）"""
    os.makedirs(WORK, exist_ok=True)
    n = int(round(scene7.total() * scene7.FPS))
    path = os.path.join(WORK, f"frames-{tag}.jsonl")
    done = 0
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            done = sum(1 for _ in f)
    if done >= n:
        return {"frames": n, "done": done}
    t0 = time.time()
    f1 = min(n, done + chunk)
    rows, blist = sample_frames(done, f1)
    with open(path, "a", encoding="utf-8", newline="\n") as f:
        for r in rows:
            f.write(json.dumps(r, separators=(",", ":")) + "\n")
    with open(os.path.join(WORK, "bones.json"), "w", encoding="utf-8") as f:
        json.dump(blist, f)
    log("bake", f0=done, f1=f1, n=n, sec=round(time.time() - t0, 1))
    return {"frames": n, "done": f1, "sec": round(time.time() - t0, 1)}


# ---------------------------------------------------------------- 間引いて書く
def reduce_keys(vals, tol, quat=False):
    """vals: (n, k)。直線（四元数は正規化した直線）で補ったときの誤差が tol 以下になるよう、残すコマの番号を選ぶ"""
    n = len(vals)
    keep = [0]
    i = 0
    while i < n - 1:
        j = i + 2
        best = i + 1
        while j < n:
            a, b = vals[i], vals[j]
            ts = (np.arange(i + 1, j) - i) / (j - i)
            mid = a[None, :] * (1 - ts[:, None]) + b[None, :] * ts[:, None]
            if quat:
                mid /= np.linalg.norm(mid, axis=1, keepdims=True)
                err = np.max(2 * np.arccos(np.clip(np.abs(np.sum(mid * vals[i + 1:j], axis=1)), 0, 1)))
            else:
                err = np.max(np.abs(mid - vals[i + 1:j]))
            if err > tol:
                break
            best = j
            j += 1
        keep.append(best)
        i = best
    return keep


def write_track(tag):
    rows = [json.loads(l) for l in open(os.path.join(WORK, f"frames-{tag}.jsonl"), encoding="utf-8")]
    blist = json.load(open(os.path.join(WORK, "bones.json"), encoding="utf-8"))
    n = len(rows)
    blobs, off = [], 0

    def add(arr):
        nonlocal off
        b = np.ascontiguousarray(arr).tobytes()
        pad = (-len(b)) % 4
        blobs.append(b + b"\0" * pad)
        r = {"o": off, "n": int(arr.size), "t": {np.float32: "Float32Array", np.int16: "Int16Array", np.uint16: "Uint16Array"}[arr.dtype.type]}
        off += len(b) + pad
        return r

    # カットの境目では必ずコマを残す（補間がカットをまたがないよう、プレーヤーはカットの中に時刻を留める）
    cuts = []
    for f, r in enumerate(rows):
        if not cuts or cuts[-1]["id"] != r["cut"]:
            cuts.append({"id": r["cut"], "f0": f})
    for i, c in enumerate(cuts):
        c["f1"] = cuts[i + 1]["f0"] if i + 1 < len(cuts) else n
    bounds = sorted({c["f0"] for c in cuts} | {c["f1"] - 1 for c in cuts})

    def chan(vals, tol, quat=False, segs=None):
        vals = np.array(vals, np.float64)
        if quat:          # 符号をそろえる（隣のコマと近い向き）
            for i in range(1, len(vals)):
                if np.dot(vals[i], vals[i - 1]) < 0:
                    vals[i] = -vals[i]
        keep = set()
        for c in cuts:
            a, b = c["f0"], c["f1"]
            if b - a <= 1:
                keep.add(a)
                continue
            ks = reduce_keys(vals[a:b], tol, quat)
            keep.update(a + k for k in ks)
        keep = sorted(keep)
        return keep, vals[keep]

    chars = {}
    for key, bl in blist.items():
        vis = [r["chars"][key] is not None for r in rows]
        # 見えない所は、直前（なければ直後）の値で埋める
        first = next((r["chars"][key] for r in rows if r["chars"][key]), None)
        if first is None:
            continue
        filled, last = [], first
        for r in rows:
            last = r["chars"][key] or last
            filled.append(last)
        ch = {"bones": bl, "chan": {}}
        for bi, b in enumerate(bl):
            keep, v = chan([x["rot"][bi] for x in filled], math.radians(0.4), quat=True)
            ch["chan"][b] = {"f": add(np.array(keep, np.uint16)), "q": add(np.round(v * 32767).astype(np.int16))}
        for nm, tol in (("hips", 0.0015), ("pos", 0.002)):
            keep, v = chan([x[nm] for x in filled], tol)
            ch[nm] = {"f": add(np.array(keep, np.uint16)), "v": add(v.astype(np.float32))}
        keep, v = chan([x["root"] for x in filled], math.radians(0.2), quat=True)
        ch["root"] = {"f": add(np.array(keep, np.uint16)), "q": add(v.astype(np.float32))}
        # 見える・袴の形・表情・視線は、変わる所だけ（コマの番号と値）。描かない人（hide、正面の切り返しの聞き手）は見えない扱い
        ev = []
        prev = None
        for f, r in enumerate(rows):
            x = r["chars"][key]
            cur = None if x is None or key in r.get("hide", ()) else x["hakama"]
            if cur != prev:
                ev.append([f, cur])
                prev = cur
        ch["show"] = ev
        faces = sorted({k for x in filled for k in x["face"]})
        ch["faces"] = faces
        keep, v = chan([[x["face"].get(k, 0) for k in faces] for x in filled], 0.02)
        ch["face"] = {"f": add(np.array(keep, np.uint16)), "v": add(v.astype(np.float32))}
        looks = [x["look"] if x["look"] is not None else [0, 0, 0] for x in filled]
        keep, v = chan(looks, 0.01)
        ch["look"] = {"f": add(np.array(keep, np.uint16)), "v": add(v.astype(np.float32))}
        chars[key] = ch
    cam = {}
    for nm, tol in (("pos", 0.001), ("fwd", 0.0007), ("up", 0.001)):
        keep, v = chan([r["cam"][nm] for r in rows], tol)
        cam[nm] = {"f": add(np.array(keep, np.uint16)), "v": add(v.astype(np.float32))}
    keep, v = chan([[r["cam"]["fov"]] for r in rows], 0.0005)
    cam["fov"] = {"f": add(np.array(keep, np.uint16)), "v": add(v.astype(np.float32))}
    # ピント（m、0 = 人の目）・合わせる人（0 なし、1 芳子、2 政子）・絞り・手前を切る距離（m）。古い焼き直しのコマには無い
    if any("fstop" in r["cam"] for r in rows):
        for nm, tol, dv in (("focus", 0.004, 0.0), ("who", 0.01, 0), ("fstop", 0.02, 2.8), ("near", 0.001, 0.04)):
            keep, v = chan([[r["cam"].get(nm, dv)] for r in rows], tol)
            cam[nm] = {"f": add(np.array(keep, np.uint16)), "v": add(v.astype(np.float32))}
    props = {}
    for nm in scene7.PROPS:
        fr = [f for f, r in enumerate(rows) if nm in r["props"]]
        if fr:
            props[nm] = {"f": add(np.array(fr, np.uint16)), "m": add(np.array([rows[f]["props"][nm] for f in fr], np.float32))}
    keep, v = chan([[r["shoji0"]] for r in rows], 0.001)
    shoji = {"f": add(np.array(keep, np.uint16)), "v": add(v.astype(np.float32))}
    tl = scene7.timeline()
    voices = [{"cut": c["id"], "name": c["voice"]["name"], "who": c["voice"]["who"], "text": c["voice"]["text"],
               "at": round(c["start"] + c["voice"]["at"], 3), "len": round(c["voice"]["len"], 3)} for c in tl if c["voice"]]
    for c in cuts:
        c["light"] = rows[c["f0"]]["light"]
    meta = {"fps": scene7.FPS, "frames": n, "cuts": cuts, "chars": chars, "cam": cam, "props": props, "shoji0": shoji,
            "voices": voices, "sun": {k: list(g3(scene7.sun_dir(k))) for k in ("day", "evening")}}
    with open(os.path.join(OUT, "track.bin"), "wb") as f:
        for b in blobs:
            f.write(b)
    with open(os.path.join(OUT, "track.json"), "w", encoding="utf-8", newline="\n") as f:
        json.dump(meta, f, ensure_ascii=False, separators=(",", ":"))
    log("track", frames=n, bytes=off)
    return {"frames": n, "bytes": off, "cuts": len(cuts)}
