# rough-cut の切り方を、仕込んだ失敗の正解（roughcut_make.py の truth.json）と照らして採点する。
# 使い方: python roughcut_score.py --truth truth.json --cuts cuts.json [--json]
# 数え方: 仕込んだ失敗 1 つずつについて、その区間のうち切られた割合。8 割以上切られていれば「見つけた」とする。
#   残すべき声（部品 s1〜s5）については、残った割合。切られた声が 0.05 秒を超えたら「削りすぎ」とする。
#   ほかに、残した声と声のつなぎ目の間の長さ（切ったあとの間）を出す。
import argparse, json

ap = argparse.ArgumentParser()
ap.add_argument('--truth', required=True)
ap.add_argument('--cuts', required=True)
ap.add_argument('--json', action='store_true')
args = ap.parse_args()
T = json.load(open(args.truth, encoding='utf-8'))
C = json.load(open(args.cuts, encoding='utf-8'))
cuts = sorted((c['start'], c['end']) for c in C['cuts'])

def removed(a, b):
    return sum(max(0.0, min(b, e) - max(a, s)) for s, e in cuts)

planted = []
for p in T['planted']:
    L = p['end'] - p['start']
    r = removed(p['start'], p['end'])
    planted.append({'kind': p['kind'], 'name': p.get('name'), 'start': p['start'], 'end': p['end'], 'removed_ratio': round(r / L, 3), 'found': r / L >= 0.8})
good = []
for it in T['items']:
    if not it['keep']: continue
    r = removed(it['start'], it['end'])
    good.append({'name': it['name'], 'start': it['start'], 'end': it['end'], 'lost_seconds': round(r, 3), 'ok': r <= 0.05})
# 切ったあとの時刻へ写す: t より前に切られた長さを引く
def mapped(t):
    return t - removed(0.0, t)
keep_items = [it for it in T['items'] if it['keep']]
gaps = [round(mapped(b['start']) - mapped(a['end']), 3) for a, b in zip(keep_items, keep_items[1:])]
total_removed = removed(0.0, T['duration'])
res = {'found': sum(p['found'] for p in planted), 'planted': len(planted), 'speech_lost': sum(not g['ok'] for g in good),
       'out_seconds': round(T['duration'] - total_removed, 3), 'in_seconds': T['duration'],
       'lead_after': round(mapped(keep_items[0]['start']), 3), 'tail_after': round((T['duration'] - total_removed) - mapped(keep_items[-1]['end']), 3),
       'gaps_after': gaps, 'planted_detail': planted, 'speech_detail': good}
if args.json:
    print(json.dumps(res, ensure_ascii=False, indent=1))
else:
    print(f"仕込んだ失敗 {res['planted']} 個のうち、見つけた（8 割以上切った）のは {res['found']} 個。削りすぎた声 {res['speech_lost']} 本")
    for p in planted: print(f"  {p['kind']:<14} {p['start']:6.2f}–{p['end']:6.2f}  切った割合 {p['removed_ratio']*100:5.1f}%")
    for g in good: print(f"  声 {g['name']}  {g['start']:6.2f}–{g['end']:6.2f}  削られた {g['lost_seconds']} 秒")
    print(f"長さ {res['in_seconds']} → {res['out_seconds']} 秒、頭の間 {res['lead_after']} 秒、末尾の間 {res['tail_after']} 秒、声と声の間 {gaps}")
