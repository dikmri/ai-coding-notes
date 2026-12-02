# いとこ同志 場面 7: Blender の中で使う小さな道具（MCP の execute_blender_code から読み込む）
#   import sys, importlib; sys.path.insert(0, r"D:\soft\dekiru-html\runtime\yuri\reports\itoko\src\blender")
#   import s7util; importlib.reload(s7util)
import bpy, mathutils, os, time, math

HEAVY = r"H:\test\yuri-anime"
PREVIEW_DIR = os.path.join(HEAVY, "render", "preview")
CAST = ["yoshiko", "masako", "tomoko"]


def log(event, **kw):
    """H:\\test\\yuri-anime\\logs\\blender-s7.log へ 1 行で追記する"""
    os.makedirs(os.path.join(HEAVY, "logs"), exist_ok=True)
    line = time.strftime("%Y-%m-%d %H:%M:%S") + " " + event + " " + " ".join(f"{k}={v}" for k, v in kw.items())
    with open(os.path.join(HEAVY, "logs", "blender-s7.log"), "a", encoding="utf-8") as f:
        f.write(line + "\n")


def look_at(obj, target):
    d = mathutils.Vector(target) - obj.location
    obj.rotation_mode = 'QUATERNION'
    obj.rotation_quaternion = d.to_track_quat('-Z', 'Y')


def temp_camera(name="cam_check", loc=(0, -3, 1.2), target=(0, 0, 1.0), lens=50):
    cam = bpy.data.objects.get(name)
    if cam is None:
        cam = bpy.data.objects.new(name, bpy.data.cameras.new(name))
        bpy.context.scene.collection.objects.link(cam)
    cam.location = loc
    cam.data.lens = lens
    cam.data.clip_start = 0.02
    look_at(cam, target)
    return cam


def eevee(scene=None, w=960, h=540, samples=16):
    sc = scene or bpy.context.scene
    sc.render.engine = 'BLENDER_EEVEE'
    sc.render.resolution_x, sc.render.resolution_y = w, h
    sc.render.resolution_percentage = 100
    try:
        sc.eevee.taa_render_samples = samples
    except Exception:
        pass
    sc.render.image_settings.file_format = 'PNG'
    sc.view_settings.view_transform = 'Standard'
    return sc


def still(path, cam=None, w=960, h=540, frame=None):
    """1 枚だけ描く（確かめ用）。まとめて描くときは render(animation=True) を使う"""
    sc = eevee(w=w, h=h)
    if cam is not None:
        sc.camera = cam
    if frame is not None:
        sc.frame_set(frame)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    t0 = time.time()
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True)
    sec = round(time.time() - t0, 2)
    log("still", path=path, sec=sec, frame=sc.frame_current)
    return sec


def preview_lights(strength=3.0):
    """確かめ用の光: 左前上からの太陽と、明るめの空"""
    sun = bpy.data.objects.get("light_check")
    if sun is None:
        sun = bpy.data.objects.new("light_check", bpy.data.lights.new("light_check", 'SUN'))
        bpy.context.scene.collection.objects.link(sun)
    sun.data.energy = strength
    sun.rotation_mode = 'XYZ'
    sun.rotation_euler = (math.radians(50), 0, math.radians(-35))
    w = bpy.context.scene.world
    w.node_tree.nodes["Background"].inputs[1].default_value = 1.0
    return sun
