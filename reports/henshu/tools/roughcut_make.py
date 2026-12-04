# rough-cut を試すための「素の録り」を、合成した声の部品と決めた長さの無音から組み立て、正解の時刻表も書く。
# 使い方: python roughcut_make.py --voice 部品のフォルダ --out 出力のフォルダ
# 出す物: raw.wav（48 kHz・単音、全体に部屋の小さな雑音）と truth.json（部品ごとの開始・終了、残すか切るか、仕込んだ失敗の種類）
# 部品は librosa.effects.trim（ピークから 40 dB 下まで）で前後の無音を落としてから並べるので、正解の時刻は声のある所に一致する。
import argparse, json
import numpy as np
import librosa, soundfile as sf

ap = argparse.ArgumentParser()
ap.add_argument('--voice', required=True)
ap.add_argument('--out', required=True)
args = ap.parse_args()

SR = 48000
# (部品, 直前の無音の秒, 残すか, 仕込んだ失敗の種類)。最後の要素は末尾の無音
PLAN = [
    ('s1', 2.4, True, None),           # 頭の 2.4 秒は「頭の無音」
    ('m3', 1.8, False, '言いかけ'),    # 直前の 1.8 秒は「途中の長い間」
    ('m4', 0.5, False, '言い直しの合図'),
    ('s2', 0.7, True, None),
    ('s3', 0.3, True, None),           # 0.3 秒は自然な間（0.4 秒未満なので切らないのが正しい）
    ('m5', 0.6, False, '撮り直しの前の回'),
    ('s4', 0.45, True, None),
    ('m6', 0.8, False, 'つっかえ'),
    ('s5', 0.25, True, None),
]
TAIL = 2.5
TEXT = {'s1': '次回、まちなりフォーリー。', 'm3': '商店街の音を集めていたら、えっと……', 'm4': 'あ、ごめん、もう一回。',
        's2': '商店街の音を集めていたら、聞いたことのない鐘の音が、混じっていた。', 's3': '鳴らしているのは、だれ？',
        'm5': 'わたしは、録音機を持って、夜の路地へ走る。', 's4': 'わたしは、録音機を持って、夜の路地へ走る！',
        'm6': 'じ、じかい……', 's5': '次回、消えた鐘と、八時の踏切。お楽しみに！'}

parts, items, t = [], [], 0.0
for name, gap, keep, kind in PLAN:
    y, _ = librosa.load(f'{args.voice}/{name}.wav', sr=SR, mono=True)
    y, _ = librosa.effects.trim(y, top_db=40)
    if gap > 0:
        parts.append(np.zeros(int(round(gap * SR)), np.float32)); t += gap
    s = t
    parts.append(y.astype(np.float32)); t += len(y) / SR
    items.append({'name': name, 'start': round(s, 3), 'end': round(t, 3), 'keep': keep, 'kind': kind, 'text': TEXT[name], 'gap_before': gap})
parts.append(np.zeros(int(round(TAIL * SR)), np.float32)); t += TAIL
x = np.concatenate(parts)
# 声の大きさをそろえ（ピーク -3 dBFS）、部屋の小さな雑音（ピンクノイズ、約 -52 dBFS）を全体に重ねる
x = x / (np.abs(x).max() + 1e-9) * 10 ** (-3 / 20)
rng = np.random.default_rng(5)
w = rng.standard_normal(len(x)).astype(np.float32)
pink = np.fft.irfft(np.fft.rfft(w) / np.sqrt(np.maximum(np.fft.rfftfreq(len(w), 1 / SR), 20.0)), n=len(w)).astype(np.float32)
pink *= 10 ** (-52 / 20) / (np.sqrt(np.mean(pink ** 2)) + 1e-12)
x = x + pink
sf.write(f'{args.out}/raw.wav', x, SR, subtype='PCM_16')
# 仕込んだ失敗: 頭と末尾の無音、途中の長い間（1.8 秒）、切るべき部品 4 つ
planted = [{'kind': '頭の無音', 'start': 0.0, 'end': items[0]['start']},
           {'kind': '途中の長い間', 'start': items[0]['end'], 'end': items[1]['start']}]
planted += [{'kind': it['kind'], 'start': it['start'], 'end': it['end'], 'name': it['name']} for it in items if not it['keep']]
planted.append({'kind': '末尾の無音', 'start': items[-1]['end'], 'end': round(t, 3)})
json.dump({'duration': round(t, 3), 'sr': SR, 'items': items, 'planted': planted, 'tail': TAIL},
          open(f'{args.out}/truth.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print(f'raw.wav {t:.2f} 秒、部品 {len(items)}、仕込んだ失敗 {len(planted)}')
for it in items: print(f"  {it['name']} {it['start']:6.2f}–{it['end']:6.2f} {'残す' if it['keep'] else '切る（' + it['kind'] + '）'}")
