# YuE2 の楽譜に書いた和音を、できた音が本当に鳴らしているかを測る。
# 使い方: python chords.py --score 楽譜の点検.json --audio 曲.flac [--before 直す前の点検.json]
#   楽譜の点検.json は YuE2 の abc_tools.py inspect の出力（和音の記号と、始まる拍）。
# 求め方: 和音ごとの区間（拍 × 60 / BPM 秒、前後 15% は除く）で、伴奏寄りの成分（librosa の HPSS の harmonic）の
#   chroma の平均を取り、長三和音と短三和音の 24 個の型のうち一番近いものを選ぶ。
#   楽譜の記号は三和音に直して比べる（maj7 と 7 は長、m7 は短、分数の和音は上の和音、sus4 は比べない）。
#   --stretch を付けると、楽譜の長さを音の長さに合わせる（YuE2 の音は楽譜より少し短いことがある）。
#   --before を渡すと、記号が変わった区間だけについて、直す前と直した後のどちらの和音に近いかも数える。
import argparse, json, re
import numpy as np
import librosa

NOTE = {'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}
NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']


def triad(sym):
    m = re.match(r'^([A-G])([b#]?)(.*)$', sym.split('/')[0])
    if not m or 'sus' in m.group(3):
        return None
    root = (NOTE[m.group(1)] + {'b': -1, '#': 1, '': 0}[m.group(2)]) % 12
    q = m.group(3)
    minor = q.startswith('m') and not q.startswith('maj')
    return root, minor


def tname(t):
    return None if t is None else NAMES[t[0]] + ('m' if t[1] else '')


TEMPL = []
for r in range(12):
    for mi in (False, True):
        v = np.zeros(12)
        v[[r, (r + (3 if mi else 4)) % 12, (r + 7) % 12]] = 1
        TEMPL.append(((r, mi), v / np.linalg.norm(v)))


def events(path):
    d = json.load(open(path, encoding='utf-8'))
    ch = d['voices']['Vocal']['chords']
    q = [float(eval(c[0])) for c in ch] + [float(eval(d['duration_quarters']))]
    sec = 60.0 / d['bpm']
    return [{'i': k, 'sym': c[1], 't0': q[k] * sec, 't1': q[k + 1] * sec} for k, c in enumerate(ch)]


ap = argparse.ArgumentParser()
ap.add_argument('--score', required=True)
ap.add_argument('--audio', required=True)
ap.add_argument('--before')
ap.add_argument('--json', action='store_true')
ap.add_argument('--stretch', action='store_true', help='楽譜の長さを音の長さに合わせて、時刻を伸び縮みさせる')
args = ap.parse_args()

y, sr = librosa.load(args.audio, sr=22050, mono=True)
harm = librosa.effects.harmonic(y)
HOP = 512
chroma = librosa.feature.chroma_cqt(y=harm, sr=sr, hop_length=HOP)
ft = librosa.frames_to_time(np.arange(chroma.shape[1]), sr=sr, hop_length=HOP)

EV = events(args.score)
if args.stretch:
    k = (len(y) / sr) / EV[-1]['t1']
    for e in EV:
        e['t0'] *= k
        e['t1'] *= k
before = {e['i']: e['sym'] for e in events(args.before)} if args.before else {}
rows = []
for e in EV:
    span = e['t1'] - e['t0']
    sel = (ft >= e['t0'] + 0.15 * span) & (ft < e['t1'] - 0.15 * span)
    if not sel.any():
        continue
    c = chroma[:, sel].mean(axis=1)
    c = c / (np.linalg.norm(c) + 1e-9)
    sims = sorted(((float(c @ v), t) for t, v in TEMPL), key=lambda x: -x[0])
    best = sims[0][1]
    want = triad(e['sym'])
    sim_of = lambda t: next(s for s, tt in sims if tt == t) if t else None
    row = {'i': e['i'], 't': round(e['t0'], 2), 'sym': e['sym'], 'want': tname(want), 'heard': tname(best),
           'ok': (best == want) if want else None, 'root_ok': (best[0] == want[0]) if want else None}
    if e['i'] in before and before[e['i']] != e['sym']:
        old = triad(before[e['i']])
        row['before'] = before[e['i']]
        row['sim_new'] = round(sim_of(want), 3) if want else None
        row['sim_old'] = round(sim_of(old), 3) if old else None
    rows.append(row)

judged = [r for r in rows if r['ok'] is not None]
changed = [r for r in rows if 'before' in r]
summary = {'audio': args.audio.replace('\\', '/').split('/')[-1], 'chords': len(judged),
           'triad_match': round(np.mean([r['ok'] for r in judged]), 3),
           'root_match': round(np.mean([r['root_ok'] for r in judged]), 3)}
if changed:
    summary['changed'] = len(changed)
    summary['changed_match_new'] = round(np.mean([r['ok'] for r in changed if r['ok'] is not None]), 3)
    summary['closer_to_new'] = int(sum(1 for r in changed if r['sim_new'] is not None and r['sim_old'] is not None and r['sim_new'] > r['sim_old']))
if args.json:
    print(json.dumps({'summary': summary, 'rows': rows}, ensure_ascii=False, indent=1))
else:
    print(json.dumps(summary, ensure_ascii=False))
    for r in changed:
        print(f"  {r['t']:6.2f}s  楽譜 {r['before']:>9} → {r['sym']:<6} 聞こえた {r['heard']:<4} 近さ 新 {r['sim_new']} / 旧 {r['sim_old']}")
