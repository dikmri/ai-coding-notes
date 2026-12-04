# 効果音の足音が、キャラの足が地面に着いた時刻（正解）に合っているかを測る。
# 使い方: python onsets.py --contacts contacts.json --offset 3.5 音1.flac 音2.flac ...
#   contacts.json は tools/contacts.mjs の出力（アバンの頭からの秒）。offset は切り出した区間の頭の秒で、正解から引いて区間の中の時刻にする。
# 求め方: librosa で音の立ち上がり（onset）を拾い、正解の 1 つずつについて一番近い立ち上がりとの差を取る。
#   一致率 = 差が ±80 ms 以内の正解の割合。余分 = どの正解からも 80 ms より離れた立ち上がりの数。
#   F 値 = 正解と立ち上がりを 1 対 1 で結んだときの、適合率と再現率の調和平均（立ち上がりが多いだけでは上がらない）。
import argparse, json
import numpy as np
import librosa

ap = argparse.ArgumentParser()
ap.add_argument('--contacts', required=True)
ap.add_argument('--offset', type=float, default=0.0)
ap.add_argument('--tol', type=float, default=0.08)
ap.add_argument('--json', action='store_true')
ap.add_argument('files', nargs='+')
args = ap.parse_args()

C = json.load(open(args.contacts, encoding='utf-8'))
truth = np.array([c['t'] - args.offset for c in C['contacts']])
HOP = 256
rows = []
for f in args.files:
    y, sr = librosa.load(f, sr=None, mono=True)
    env = librosa.onset.onset_strength(y=y, sr=sr, hop_length=HOP)
    on = librosa.onset.onset_detect(onset_envelope=env, sr=sr, hop_length=HOP, units='time', backtrack=False)
    on = np.asarray(on)
    if len(on) == 0:
        rows.append({'file': f, 'onsets': 0, 'hit': 0.0, 'median_abs_ms': None, 'extra': 0}); continue
    d = np.array([on[np.argmin(np.abs(on - t))] - t for t in truth])
    hit = float(np.mean(np.abs(d) <= args.tol))
    extra = int(sum(1 for o in on if np.min(np.abs(truth - o)) > args.tol))
    # 1 対 1 の対応（近い組から順に結ぶ）での適合率・再現率・F 値。立ち上がりが多すぎるだけの音を高く数えないため
    pairs = sorted((abs(o - t), i, j) for i, t in enumerate(truth) for j, o in enumerate(on) if abs(o - t) <= args.tol)
    ut, uo, m = set(), set(), 0
    for _, i, j in pairs:
        if i in ut or j in uo: continue
        ut.add(i); uo.add(j); m += 1
    P, R = m / len(on), m / len(truth)
    F = 2 * P * R / (P + R) if m else 0.0
    # 偶然の一致率: 立ち上がりの並びをそのまま 0.1〜(長さ-0.1) 秒ずらし（端は回り込む）、一致率の平均を取る。
    # 立ち上がりが多い音ほど偶然でも当たるので、実際の一致率からこれを引いた「上乗せ」で映像に合わせたかを見る
    L = len(y) / sr
    shifts = np.arange(0.1, L - 0.1, 0.05)
    null = [float(np.mean([np.min(np.abs(((on + s) % L) - t)) <= args.tol for t in truth])) for s in shifts]
    chance = float(np.mean(null))
    pct = float(np.mean([v < hit for v in null]) + 0.5 * np.mean([v == hit for v in null]))
    rows.append({'file': f.replace('\\', '/').split('/')[-1], 'onsets': int(len(on)), 'hit': round(hit, 3),
                 'precision': round(P, 3), 'recall': round(R, 3), 'f1': round(F, 3),
                 'chance': round(chance, 3), 'lift': round(hit - chance, 3), 'percentile': round(pct, 3),
                 'median_abs_ms': round(float(np.median(np.abs(d))) * 1000, 1),
                 'mean_signed_ms': round(float(np.mean(d[np.abs(d) <= args.tol])) * 1000, 1) if hit > 0 else None,
                 'extra': extra, 'deltas_ms': [round(float(x) * 1000) for x in d]})
if args.json:
    print(json.dumps({'truth': [round(float(t), 3) for t in truth], 'tol_ms': args.tol * 1000, 'rows': rows}, ensure_ascii=False, indent=1))
else:
    print(f"正解 {len(truth)} 個（区間の中の秒）: {', '.join(f'{t:.2f}' for t in truth)}")
    for r in rows:
        if not r['onsets']: print(f"{r['file']:<18} 立ち上がりなし"); continue
        print(f"{r['file']:<18} 立ち上がり {r['onsets']:>3}  一致 {r['hit']*100:5.1f}%（偶然 {r['chance']*100:4.1f}%、上乗せ {r['lift']*100:+5.1f}、ずらした中で {r['percentile']*100:3.0f}%）  F 値 {r['f1']:.2f}（適合 {r['precision']:.2f}・再現 {r['recall']:.2f}）  差の中央値 {r['median_abs_ms']} ms  余分 {r['extra']}")
