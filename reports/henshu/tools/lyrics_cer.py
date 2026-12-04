# YuE2 の歌が、歌詞どおりに聞き取れるかを測る（文字の誤り率 CER）。
# 使い方: python lyrics_cer.py --request 頼み.json --audio 曲.flac [--model large-v3] [--out 結果.json]
# 求め方: faster-whisper（日本語、ビーム 5、温度 0、前の文に頼らない）で曲全体を書き起こし、
#   正解（頼みの歌詞から [Verse] などの見出しを除いた物）と書き起こしを、pykakasi でひらがなにそろえ、
#   空白と記号を除いて、編集距離 ÷ 正解の文字数を CER とする。漢字の歌詞とかなの歌詞を同じ物差しで比べるため。
import argparse, json, os, re, subprocess, time, importlib.util
import numpy as np
# ctranslate2 は CUDA 12 の cuBLAS（cublas64_12.dll）を探す。同じ環境の torch に同梱の物を使う
_torch = importlib.util.find_spec('torch')
if _torch:
    _lib = os.path.join(os.path.dirname(_torch.origin), 'lib')
    os.add_dll_directory(_lib); os.environ['PATH'] = _lib + os.pathsep + os.environ.get('PATH', '')
import pykakasi
from faster_whisper import WhisperModel

ap = argparse.ArgumentParser()
ap.add_argument('--request', required=True)
ap.add_argument('--audio', required=True)
ap.add_argument('--model', default='large-v3')
ap.add_argument('--out')
ap.add_argument('--vad', action='store_true', help='Silero VAD で声の無い所を飛ばす（歌も声でないと判定され、使えなかった）')
ap.add_argument('--score', help='YuE2 の楽譜の点検の JSON。歌の最初の音の 0.5 秒前から最後の音の 1 秒後までだけを書き起こす（前奏・後奏で Whisper が架空の文を作るのを防ぐ）')
args = ap.parse_args()

kks = pykakasi.kakasi()
def kana(s):
    s = re.sub(r'\[[^\]]*\]', '', s)
    h = ''.join(x['hira'] for x in kks.convert(s))
    return re.sub(r'[\s、。！？!?,.・「」『』（）()ー〜~…]', '', h)

def lev(a, b):
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]

req = json.load(open(args.request, encoding='utf-8'))
ref = kana(req['lyrics'])
t0 = time.time()
model = WhisperModel(args.model, device='cuda', compute_type='float16')
# faster-whisper 1.2.1 の音の読み込みは、入っている PyAV の版と合わない（metadata_errors の引数）ので、ffmpeg で 16 kHz の単音にしてから渡す
pcm = subprocess.run(['ffmpeg', '-v', 'error', '-i', args.audio, '-ac', '1', '-ar', '16000', '-f', 'f32le', '-'], capture_output=True, check=True).stdout
audio = np.frombuffer(pcm, dtype=np.float32)
clip = '0'
if args.score:
    sc = json.load(open(args.score, encoding='utf-8'))
    notes, q = sc['voices']['Vocal']['notes'], 60.0 / sc['bpm']
    on = [float(eval(n['onset_quarters'])) for n in notes]
    off = [float(eval(n['onset_quarters'])) + float(eval(n['duration_quarters'])) for n in notes]
    clip = [max(0.0, min(on) * q - 0.5), max(off) * q + 1.0]
segs, info = model.transcribe(audio, language='ja', beam_size=5, temperature=0.0, condition_on_previous_text=False, vad_filter=args.vad, clip_timestamps=clip)
segs = list(segs)
hyp_text = ''.join(s.text for s in segs)
hyp = kana(hyp_text)
d = lev(ref, hyp)
res = {'audio': args.audio, 'model': args.model, 'vad': args.vad, 'clip': clip, 'seconds': round(time.time() - t0, 1), 'ref_chars': len(ref), 'hyp_chars': len(hyp),
       'edits': d, 'cer': round(d / len(ref), 3), 'text': hyp_text,
       'segments': [{'start': round(s.start, 2), 'end': round(s.end, 2), 'text': s.text} for s in segs]}
print(json.dumps({k: v for k, v in res.items() if k != 'segments'}, ensure_ascii=False))
if args.out:
    json.dump(res, open(args.out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
