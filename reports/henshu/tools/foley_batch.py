# ControlFoley（https://github.com/xiaomi-research/controlfoley 、b6c9028）を、重みを 1 回だけ読み込んで、いくつもの条件で続けて動かす。
# demo.py と同じ手順を、ジョブの一覧に対して繰り返す。音は <out>/<name>.flac に書き、かかった時間を <out>/runs.json に足す。
# 使い方:
#   set TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD=1   （cav_mae の重みが numpy の値を含むため。公式の重みだけに使う）
#   python foley_batch.py --root <ControlFoley のフォルダ> --jobs jobs.json --out <出力フォルダ>
# jobs.json: [{"name": "a2-v-s1", "video": "a2.mp4", "prompt": "...", "negative": "", "duration": 5, "seed": 1,
#              "steps": 25, "cfg": 4.5, "mask_clip": false}]   video を省くと、文章だけから作る
import argparse, json, os, sys, time
from pathlib import Path

ap = argparse.ArgumentParser()
ap.add_argument('--root', required=True)
ap.add_argument('--jobs', required=True)
ap.add_argument('--out', required=True)
ap.add_argument('--variant', default='large_44k')
# 公式の demo.py は float32。16 GB の GPU では最大 23.4 GB を使って共有メモリへあふれ、1 件 405 秒かかったので、既定は bfloat16 にする
ap.add_argument('--dtype', default='bf16', choices=['bf16', 'fp32'])
args = ap.parse_args()

jobs_path, out_dir = Path(args.jobs).resolve(), Path(args.out).resolve()
jobs = json.loads(jobs_path.read_text(encoding='utf-8'))
out_dir.mkdir(parents=True, exist_ok=True)
root = Path(args.root).resolve()
os.chdir(root)  # 重みの場所が ./model_weights の相対で書かれている
sys.path.insert(0, str(root / 'lib'))
sys.path.insert(0, str(root))

import torch, torchaudio
from controlfoley.inference_utils import all_model_cfg, generate, load_video, setup_eval_logging
from controlfoley.audio_model import create_audio_generation_model
import controlfoley.feature_extractor as fx
from controlfoley.feature_extractor import FeaturesUtils
from lib.flow_matching import FlowMatching

# 音色の見本（--audio）を使わないので、見本の音色を読む MusicGen（facebook/musicgen-style）は読み込まない。
# FeaturesUtils の中で MusicGen.get_pretrained が GPU へ float32 のまま載せ、16 GB の GPU を使い切る原因になっていた
if not any(j.get('audio') for j in jobs):
    fx.MusicGen.get_pretrained = staticmethod(lambda *a, **k: None)

torch.backends.cuda.matmul.allow_tf32 = True
torch.backends.cudnn.allow_tf32 = True
setup_eval_logging()
device, dtype = 'cuda', (torch.bfloat16 if args.dtype == 'bf16' else torch.float32)
t0 = time.time()
model = all_model_cfg[args.variant]
seq_cfg = model.seq_cfg
net = create_audio_generation_model(model.model_name).eval()
net.load_weights(torch.load(model.model_path, map_location='cpu', weights_only=True))   # CPU で読んでから型を変えて GPU へ
net = net.to(device, dtype)
feature_utils = FeaturesUtils(tod_vae_ckpt='./model_weights/ext_weights/v1-44.pth',
                              synchformer_ckpt='./model_weights/ext_weights/synchformer_state_dict.pth',
                              cav_mae_ckpt='./model_weights/ext_weights/cav_mae_st.pth',
                              clap_ckpt='./model_weights/ext_weights/music_speech_audioset_epoch_15_esc_89.98.pt',
                              mode=model.mode, enable_conditions=True, need_vae_encoder=False).to(device, dtype).eval()
load_s = time.time() - t0
print(f'[foley] 読み込み {load_s:.1f} 秒', flush=True)

runs_path = out_dir / 'runs.json'
runs = json.loads(runs_path.read_text(encoding='utf-8')) if runs_path.exists() else []
for job in jobs:
    duration = float(job.get('duration', 8.0))
    clip = visual = sync = None
    if job.get('video'):
        vp = (jobs_path.parent / job['video']).resolve()
        info = load_video(vp, duration)
        duration = min(duration, info.total_duration)
        clip = None if job.get('mask_clip') else info.clip_embeddings.unsqueeze(0)
        visual = info.visual_features.unsqueeze(0)
        sync = info.sync_embeddings.unsqueeze(0)
    seq_cfg.total_time_seconds = duration
    net.update_seq_lengths(seq_cfg.latent_sequence_length, seq_cfg.clip_sequence_length, seq_cfg.visual_sequence_length, seq_cfg.sync_sequence_length)
    rng = torch.Generator(device=device)
    rng.manual_seed(int(job.get('seed', 42)))
    fm = FlowMatching(min_sigma=0, inference_mode='euler', num_steps=int(job.get('steps', 25)))
    torch.cuda.reset_peak_memory_stats()
    ts = time.time()
    with torch.inference_mode():
        audio = generate(clip, visual, sync, None, None, 0.0, [job.get('prompt', '')], negative_text=[job.get('negative', '')],
                         feature_utils=feature_utils, net=net, fm=fm, rng=rng, cfg_strength=float(job.get('cfg', 4.5)))
    torch.cuda.synchronize()
    gen_s = time.time() - ts
    wav = out_dir / f"{job['name']}.flac"
    torchaudio.save(str(wav), audio.float().cpu()[0], seq_cfg.audio_sample_rate)
    rec = {**job, 'seconds': round(gen_s, 2), 'audio_seconds': duration, 'peak_gb': round(torch.cuda.max_memory_allocated() / 2**30, 2),
           'load_seconds': round(load_s, 1), 'sample_rate': seq_cfg.audio_sample_rate, 'dtype': args.dtype}
    runs = [r for r in runs if r.get('name') != job['name']] + [rec]
    runs_path.write_text(json.dumps(runs, ensure_ascii=False, indent=1), encoding='utf-8')
    print(f"[foley] {job['name']}: {gen_s:.1f} 秒、最大 {rec['peak_gb']} GB", flush=True)
