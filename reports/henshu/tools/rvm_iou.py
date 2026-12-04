# RobustVideoMatting（RVM）でアバンの人を切り抜き、正解（キャラだけを緑の地に描いた版）との重なり（IoU）を測る。
# 使い方: python rvm_iou.py --rvm <RVM のフォルダ> --weights rvm_mobilenetv3.pth --variant mobilenetv3 \
#           --video 合成.mp4 --truth キャラだけ.mp4 --cuts "a1:0:3.5,a2:3.5:8.5,..." [--out 結果.json] [--shots 絵の出力フォルダ]
# 求め方: 2 本の動画を同じ 960×540 で 1 コマずつ読み、RVM の alpha > 0.5 と、正解の「緑でない所」をそれぞれ人の範囲とする。
#   正解に人がいるコマ（画面の 0.1% 以上）では IoU、いないコマでは RVM が人と言った面積の割合（誤検出）を数える。
#   RVM は前のコマの状態を引き継ぐ（動画の順に流す）。downsample_ratio は README の目安どおり、1080p 相当で 0.25。
import argparse, json, os, subprocess, sys, time
import numpy as np
import torch

ap = argparse.ArgumentParser()
ap.add_argument('--rvm', required=True)
ap.add_argument('--weights', required=True)
ap.add_argument('--variant', default='mobilenetv3')
ap.add_argument('--video', required=True)
ap.add_argument('--truth', required=True)
ap.add_argument('--cuts', required=True)
ap.add_argument('--out')
ap.add_argument('--shots')
ap.add_argument('--shot-times', default='', help='30 コマおきの絵に加えて保存する時刻（秒、カンマ区切り）')
args = ap.parse_args()
extra_shots = {round(float(s) * 30) for s in args.shot_times.split(',') if s.strip()}
if args.shots:
    os.makedirs(args.shots, exist_ok=True)
sys.path.insert(0, args.rvm)
from model import MattingNetwork

W, H, FPS = 960, 540, 30
def frames(path):
    p = subprocess.Popen(['ffmpeg', '-v', 'error', '-i', path, '-vf', f'scale={W}:{H}', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], stdout=subprocess.PIPE)
    n = W * H * 3
    while True:
        b = p.stdout.read(n)
        if len(b) < n: break
        yield np.frombuffer(b, np.uint8).reshape(H, W, 3)

cuts = [(c.split(':')[0], float(c.split(':')[1]), float(c.split(':')[2])) for c in args.cuts.split(',')]
net = MattingNetwork(args.variant).eval().cuda()
net.load_state_dict(torch.load(args.weights, map_location='cuda'))
rec = [None] * 4
rows, t0 = [], time.time()
with torch.no_grad():
    for i, (img, gt) in enumerate(zip(frames(args.video), frames(args.truth))):
        x = torch.from_numpy(img).cuda().permute(2, 0, 1).float().div(255).unsqueeze(0)
        fgr, pha, *rec = net(x, *rec, downsample_ratio=0.5)   # 960×540 は 1080p の半分なので、0.25 × 2
        a = pha[0, 0].cpu().numpy() > 0.5
        g = gt.astype(np.int16)
        truth = (g[..., 1] - np.maximum(g[..., 0], g[..., 2])) < 120   # 緑の地でない所 = 人
        t = i / FPS
        cut = next((c for c, s, e in cuts if s <= t < e), None)
        area = truth.mean()
        inter, union = np.logical_and(a, truth).sum(), np.logical_or(a, truth).sum()
        rows.append({'t': round(t, 3), 'cut': cut, 'truth_area': round(float(area), 4), 'pred_area': round(float(a.mean()), 4),
                     'iou': round(float(inter / union), 4) if area > 0.001 else None})
        if args.shots and (i % 30 == 15 or i in extra_shots):
            from PIL import Image
            vis = img.copy(); vis[a & ~truth] = (vis[a & ~truth] * 0.3 + np.array([255, 60, 60]) * 0.7).astype(np.uint8); vis[truth & ~a] = (vis[truth & ~a] * 0.3 + np.array([60, 120, 255]) * 0.7).astype(np.uint8)
            Image.fromarray(vis).save(f"{args.shots}/rvm-{i:04d}.jpg", quality=85)
sec = time.time() - t0
summ = {}
for c, s, e in cuts:
    rs = [r for r in rows if r['cut'] == c]
    ious = [r['iou'] for r in rs if r['iou'] is not None]
    fp = [r['pred_area'] for r in rs if r['iou'] is None]
    summ[c] = {'frames': len(rs), 'with_person': len(ious), 'iou_mean': round(float(np.mean(ious)), 3) if ious else None,
               'iou_min': round(float(np.min(ious)), 3) if ious else None, 'empty_frames_fp_area': round(float(np.mean(fp)), 4) if fp else None}
allious = [r['iou'] for r in rows if r['iou'] is not None]
res = {'variant': args.variant, 'frames': len(rows), 'seconds': round(sec, 1), 'fps': round(len(rows) / sec, 1),
       'iou_mean': round(float(np.mean(allious)), 3), 'cuts': summ}
print(json.dumps(res, ensure_ascii=False, indent=1))
if args.out:
    json.dump({**res, 'rows': rows}, open(args.out, 'w', encoding='utf-8'), ensure_ascii=False)
