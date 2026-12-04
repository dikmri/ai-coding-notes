# 音声を faster-whisper で書き起こし、単語ごとの時刻を JSON にする（rough-cut の Deepgram の代わり）。
# 使い方: python asr_words.py 音.wav [--model large-v3] [--out 結果.json] [--prompt 前置きの文]
# 出す物: {"audio", "duration", "seconds", "text", "words": [{"start", "end", "word", "prob"}], "segments": [...]}
#   rough-cut の手順書どおり、単語の間の空き（0.4 秒以上）と中身（言い直し・撮り直し）から切る所を決めるための材料。
import argparse, json, os, subprocess, time, importlib.util
import numpy as np
# モデルは H の作業場所に取ってある物だけを使い、ネットへは出ない（HF_HOME を付け忘れると既定の C へ 3 GB を取りに行った）
os.environ.setdefault('HF_HOME', 'H:/test/henshu/hf-cache')
os.environ['HF_HUB_OFFLINE'] = '1'
_torch = importlib.util.find_spec('torch')
if _torch:   # ctranslate2 が探す cublas64_12.dll を、同じ環境の torch に同梱の物から読む
    _lib = os.path.join(os.path.dirname(_torch.origin), 'lib')
    os.add_dll_directory(_lib); os.environ['PATH'] = _lib + os.pathsep + os.environ.get('PATH', '')
from faster_whisper import WhisperModel

ap = argparse.ArgumentParser()
ap.add_argument('audio')
ap.add_argument('--model', default='large-v3')
ap.add_argument('--out')
ap.add_argument('--prompt', default=None, help='initial_prompt（固有名詞の書き方を教える。使ったら結果に残す）')
args = ap.parse_args()

t0 = time.time()
model = WhisperModel(args.model, device='cuda', compute_type='float16')
# PyAV の版が合わないので、ffmpeg で 16 kHz の単音にしてから渡す
pcm = subprocess.run(['ffmpeg', '-v', 'error', '-i', args.audio, '-ac', '1', '-ar', '16000', '-f', 'f32le', '-'], capture_output=True, check=True).stdout
audio = np.frombuffer(pcm, dtype=np.float32)
segs, info = model.transcribe(audio, language='ja', beam_size=5, temperature=0.0, condition_on_previous_text=False,
                              word_timestamps=True, vad_filter=False, initial_prompt=args.prompt)
segs = list(segs)
words = [{'start': round(w.start, 3), 'end': round(w.end, 3), 'word': w.word, 'prob': round(w.probability, 3)} for s in segs for w in (s.words or [])]
res = {'audio': args.audio.replace('\\', '/'), 'model': args.model, 'prompt': args.prompt, 'duration': round(len(audio) / 16000, 3),
       'seconds': round(time.time() - t0, 1), 'text': ''.join(s.text for s in segs), 'words': words,
       'segments': [{'start': round(s.start, 3), 'end': round(s.end, 3), 'text': s.text} for s in segs]}
print(json.dumps({k: v for k, v in res.items() if k not in ('words', 'segments')}, ensure_ascii=False))
if args.out:
    json.dump(res, open(args.out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
