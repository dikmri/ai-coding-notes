# VRM を 1 体読み込み、中身（物体・材質・シェイプキー・骨）を JSON に書き出し、
# 全身と顔のプレビューを EEVEE で描く。
# 使い方: blender -b --python-exit-code 1 -P look_model.py -- <VRM のファイル名> <出力名>
# （--factory-startup を付けない。付けると、入れた VRM のアドオンが無効になる）
import bpy, sys, os, json, math, time
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from paths import VRM_DIR, RENDER_DIR, LOG_DIR

argv = sys.argv[sys.argv.index("--") + 1:]
vrm_name, tag = argv[0], argv[1]
out_dir = os.path.join(RENDER_DIR, "look")
os.makedirs(out_dir, exist_ok=True)
os.makedirs(LOG_DIR, exist_ok=True)


def log(event, **kw):
    with open(os.path.join(LOG_DIR, "look_model.log"), "a", encoding="utf-8") as f:
        f.write(json.dumps({"t": time.strftime("%Y-%m-%d %H:%M:%S"), "event": event, **kw}, ensure_ascii=False) + "\n")


bpy.ops.wm.read_homefile(use_empty=True)
t0 = time.perf_counter()
res = bpy.ops.import_scene.vrm(filepath=os.path.join(VRM_DIR, vrm_name))
log("import", file=vrm_name, result=list(res), sec=round(time.perf_counter() - t0, 2))

scene = bpy.context.scene
info = {"objects": [], "armature_bones": 0}
meshes = []
arm = None
for o in scene.objects:
    row = {"name": o.name, "type": o.type}
    if o.type == "MESH":
        meshes.append(o)
        row["materials"] = [m.name if m else None for m in o.data.materials]
        row["verts"] = len(o.data.vertices)
        row["tris"] = sum(len(p.vertices) - 2 for p in o.data.polygons)
        sk = o.data.shape_keys
        row["shape_keys"] = [k.name for k in sk.key_blocks] if sk else []
        # 材質ごとの面の数（衣装の材質だけを外せるかを見る）
        cnt = {}
        for p in o.data.polygons:
            mn = o.data.materials[p.material_index].name if o.data.materials[p.material_index] else "-"
            cnt[mn] = cnt.get(mn, 0) + 1
        row["faces_per_material"] = cnt
    if o.type == "ARMATURE":
        arm = o
        info["armature_bones"] = len(o.data.bones)
        row["bones"] = [b.name for b in o.data.bones]
    info["objects"].append(row)

# 体の大きさ
mins = Vector((1e9,) * 3); maxs = Vector((-1e9,) * 3)
for o in meshes:
    for c in o.bound_box:
        w = o.matrix_world @ Vector(c)
        mins = Vector(map(min, mins, w)); maxs = Vector(map(max, maxs, w))
info["bbox_min"] = list(mins); info["bbox_max"] = list(maxs)
height = maxs.z - mins.z
with open(os.path.join(out_dir, f"{tag}.json"), "w", encoding="utf-8") as f:
    json.dump(info, f, ensure_ascii=False, indent=1)

# 光と背景
world = bpy.data.worlds.new("w"); scene.world = world
world.use_nodes = True
world.node_tree.nodes["Background"].inputs[0].default_value = (0.82, 0.84, 0.88, 1)
world.node_tree.nodes["Background"].inputs[1].default_value = 0.9
bpy.ops.object.light_add(type="SUN", location=(2, -3, 4))
sun = bpy.context.object; sun.data.energy = 2.5
sun.rotation_euler = (math.radians(55), 0, math.radians(25))

head_z = maxs.z - height * 0.07
cam_data = bpy.data.cameras.new("cam"); cam = bpy.data.objects.new("cam", cam_data)
scene.collection.objects.link(cam); scene.camera = cam

r = scene.render
r.engine = "BLENDER_EEVEE"
r.resolution_x, r.resolution_y = 1280, 720
r.film_transparent = False
r.image_settings.file_format = "PNG"


def shoot(name, loc, target, lens):
    cam.location = loc
    d = Vector(target) - Vector(loc)
    cam.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
    cam_data.lens = lens
    r.filepath = os.path.join(out_dir, f"{tag}_{name}.png")
    t = time.perf_counter()
    bpy.ops.render.render(write_still=True)
    log("render", name=name, sec=round(time.perf_counter() - t, 2), path=r.filepath)


cx = (mins.x + maxs.x) / 2
# VRM 0.x は読み込むと -Y 向き（カメラは -Y 側から見る）
shoot("full_front", (cx, -3.2, height * 0.55), (cx, 0, height * 0.5), 40)
shoot("full_34", (cx + 2.0, -2.5, height * 0.6), (cx, 0, height * 0.5), 40)
shoot("face", (cx + 0.25, -0.9, head_z), (cx, 0, head_z - 0.02), 60)
log("done", tag=tag, height=round(height, 3))
print("LOOK_DONE", tag, round(height, 3))
