# Blender のサンプルを組み立て、glb に書き出し、EEVEE で 1 枚撮る。
# 使い方: blender -b --factory-startup --python reports/forma/src/blender/build.py -- <サンプル名> [--note "メモ"] [--no-render]
# 1 回ごとの結果（時間・成否・形の数）を reports/forma/data/runs.jsonl へ 1 行ずつ足す（Forma の build.mjs と同じ形）。
import importlib
import json
import os
import sys
import time
import traceback
from datetime import datetime, timezone

import bpy

HERE = os.path.dirname(os.path.abspath(__file__))
REPORT = os.path.abspath(os.path.join(HERE, '..', '..'))
sys.path.insert(0, HERE)
argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
sample = argv[0]
note = argv[argv.index('--note') + 1] if '--note' in argv else ''
do_render = '--no-render' not in argv

import common  # noqa: E402

runs_path = os.path.join(REPORT, 'data', 'runs.jsonl')
os.makedirs(os.path.dirname(runs_path), exist_ok=True)
attempt = 1
if os.path.exists(runs_path):
    with open(runs_path, encoding='utf-8') as fh:
        attempt = 1 + sum(1 for l in fh if l.strip() and json.loads(l).get('sample') == sample and json.loads(l).get('tool') == 'blender')


def count_lines(path):
    with open(path, encoding='utf-8') as fh:
        src = fh.read()
    lines = [l for l in src.split('\n') if l.strip() and not l.strip().startswith('#')]
    return {'bytes': len(src.encode('utf-8')), 'lines': len(lines)}


rec = {
    'time': datetime.now(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z'),
    'sample': sample, 'tool': 'blender', 'version': bpy.app.version_string, 'attempt': attempt, 'note': note,
    'script': count_lines(os.path.join(HERE, f'{sample}.py')),
    'common': count_lines(os.path.join(HERE, 'common.py')),
}
try:
    common.clear_scene()
    sc = bpy.context.scene
    sc.render.fps = 30
    mod = importlib.import_module(sample)
    t0 = time.perf_counter()
    info = mod.build() or {}
    bpy.context.view_layer.update()
    rec['build_ms'] = round((time.perf_counter() - t0) * 1000, 1)
    sc.frame_start, sc.frame_end = info.get('frames', (1, 1))
    # 形の数（評価後の三角形の数）
    deps = bpy.context.evaluated_depsgraph_get()
    tris = 0
    for ob in sc.objects:
        if ob.type == 'MESH':
            me = ob.evaluated_get(deps).to_mesh()
            me.calc_loop_triangles()
            tris += len(me.loop_triangles)
            ob.evaluated_get(deps).to_mesh_clear()
    rec['tris'] = tris
    rec['objects'] = sum(1 for o in sc.objects if o.type == 'MESH')
    rec['bones'] = sum(len(o.data.bones) for o in sc.objects if o.type == 'ARMATURE')
    t1 = time.perf_counter()
    out = os.path.join(REPORT, 'models', f'{sample}-blender.glb')
    os.makedirs(os.path.dirname(out), exist_ok=True)
    bpy.ops.export_scene.gltf(**common.gltf_kwargs(
        filepath=out, export_format='GLB', use_selection=False, export_apply=True, export_yup=True,
        export_cameras=False, export_lights=False, export_animations=bool(info.get('animated')),
        export_animation_mode='SCENE', export_force_sampling=True, export_skins=True, export_morph=True,
        export_vertex_color='ACTIVE' if info.get('vertex_color') else 'MATERIAL', export_image_format='AUTO',
        export_optimize_animation_size=True, export_anim_slide_to_zero=False))
    rec['export_ms'] = round((time.perf_counter() - t1) * 1000, 1)
    rec['glb_bytes'] = os.path.getsize(out)
    if do_render:
        common.studio(**info.get('studio', {}))
        if info.get('before_render'):  # 撮る絵だけに使う設定（アニメ調の材質や輪郭線）。glb は先に書き出してある
            info['before_render']()
        sc.frame_set(info.get('still_frame', sc.frame_start))
        sc.render.filepath = os.path.join(REPORT, 'img', f'{sample}-blender.png')
        t2 = time.perf_counter()
        bpy.ops.render.render(write_still=True)
        rec['render_ms'] = round((time.perf_counter() - t2) * 1000, 1)
    rec['ok'] = True
    print('RESULT', json.dumps(rec, ensure_ascii=False))
except Exception as e:  # noqa: BLE001
    rec['ok'] = False
    rec['error'] = (''.join(traceback.format_exception(e)))[-2000:]
    print('ERROR', rec['error'])

finally:
    with open(runs_path, 'a', encoding='utf-8', newline='
') as fh:  # Windows でも改行を LF にする（Forma の記録とそろえる）
        fh.write(json.dumps(rec, ensure_ascii=False) + '\n')
