# Matt Penny 氏の storyboard（matt-j-penny/storyboard）を、OP の字幕とクレジットの絵コンテに使ってみるための板を作る。
# 使い方: python storyboard_op.py --words OP の歌の単語の時刻.json --video op.mp4 --out 板のフォルダ --manifest マニフェストのフォルダ
# 作る物: manifest.json（最小の Video Manifest）、timeline.json、words.json（Deepgram の形に直した Whisper の結果）、
#   media/cam.mp4（960×540 の縮小版）、board.json（字幕・クレジット・題名の 6 部品、うち 2 つは案を 2 つ）。
# 日本語の扱いを確かめるため、案の 1 つの合図（cue）には歌に無い言葉をわざと入れる（点検で見つかるかを見る）。
import argparse, json, subprocess
from pathlib import Path

ap = argparse.ArgumentParser()
ap.add_argument('--words', required=True)
ap.add_argument('--video', required=True)
ap.add_argument('--out', required=True)
ap.add_argument('--manifest', required=True)
args = ap.parse_args()
out, man = Path(args.out), Path(args.manifest)
(out / 'media').mkdir(parents=True, exist_ok=True); man.mkdir(parents=True, exist_ok=True)
w = lambda p, d: p.write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding='utf-8')

BAR = 240 / 166
b = lambda n: round(n * BAR, 3)
FPS, DUR = 30, 32.0

w(man / 'manifest.json', {
    'meta': {'name': 'まちなりフォーリー', 'version': 1, 'updated': '2026-12-04'},
    'templates': [],
    'profiles': {'anime-op': {'label': 'アニメの OP'}},
    'base': {
        'identity': {'rules': ['字幕は画面の下、人物の顔に重ねない', 'クレジットは左上に小さく']},
        'brand': {'colors': {'primary': '#f2a65a', 'background': '#2a2440', 'text': '#ffffff'}},
        'pacing': {'screenZooms': {'levels': [140]}, 'punchIn': {'levels': [100, 108]}},
        'motionGraphics': {'maxOnScreen': 3, 'sync': {'landOn': '小節の頭'}, 'speakerInteraction': '人物の顔に重ねない',
                           'frequency': {'perMin': 12, 'maxGapSec': 8, 'fullScreenCoveragePct': [0, 20]}},
        'structure': {'segmentTypes': []},
        'layouts': {'switching': {'minHoldSec': 2, 'maxHoldSec': 12},
                    'library': [{'id': 'full', 'name': '映像だけ', 'regions': []},
                                # storyboard.py はこの配置が必ずあるものとして読む（無いと止まる）
                                {'id': 'screen-pip', 'name': '画面と顔', 'regions': [{'role': 'speaker', 'x': 79.4, 'y': 59.75, 'w': 18, 'h': 32}]}]},
    },
})
w(out / 'timeline.json', {'fps': FPS, 'totalFrames': int(DUR * FPS)})
src = json.load(open(args.words, encoding='utf-8'))
w(out / 'words.json', {'results': {'utterances': [{'words': [
    {'word': x['word'].strip(), 'punctuated_word': x['word'].strip(), 'start': x['start'], 'end': x['end']} for x in src['words']]}]}})
subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', args.video, '-an', '-vf', 'scale=960:540', '-c:v', 'libx264', '-g', '15', str(out / 'media' / 'cam.mp4')], check=True)

def text(t, x, y, ww, h, size, cue='', **k):
    return {'shape': 'text', 'text': t, 'x': x, 'y': y, 'w': ww, 'h': h, 'size': size, 'cue': cue, 'color': '#ffffff', **k}
full = lambda items: {'kind': 'free', 'punch': {'scale': 1.0, 'cue': ''}, 'items': items}
lyric = lambda t, cue='': text(t, 160, 930, 1600, 90, 56, cue, align='center')
parts = [
    {'id': 'C1', 'start': b(0.25), 'end': b(3.6), 'intent': '最初のクレジット', 'options': [
        {'id': 'C1.1', 'round': 1, 'title': '左上に小さく', 'layout': 'full', 'visual': full([
            text('作詞・脚本・絵・編集', 80, 70, 700, 40, 28), text('Claude（Opus 5.5）', 80, 112, 900, 70, 52)])},
        {'id': 'C1.2', 'round': 1, 'title': '空の中央に大きく', 'layout': 'full', 'visual': full([
            text('作詞・脚本・絵・編集', 460, 300, 1000, 50, 36, align='center'), text('Claude（Opus 5.5）', 360, 360, 1200, 110, 88, align='center')])}]},
    {'id': 'L1', 'start': b(4), 'end': b(8), 'intent': 'サビ 1 行目', 'options': [
        {'id': 'L1.1', 'round': 1, 'title': '下に横書き', 'layout': 'full', 'visual': full([lyric('鳴らせ まちなり 夕焼けのフォーリー', '鳴らせ')])},
        {'id': 'L1.2', 'round': 1, 'title': '右に縦書き', 'layout': 'full', 'visual': full([{
            'shape': 'html', 'x': 1640, 'y': 120, 'w': 200, 'h': 840, 'cue': '存在しない言葉',
            'html': '<div class="v">鳴らせ まちなり<br>夕焼けのフォーリー</div>',
            'css': '.v{writing-mode:vertical-rl;color:#fff;font-size:60px;line-height:1.5;text-shadow:0 2px 8px rgba(0,0,0,.5)}'}])}]},
    {'id': 'L2', 'start': b(8), 'end': b(12), 'intent': 'サビ 2 行目', 'options': [
        {'id': 'L2.1', 'round': 1, 'title': '下に横書き', 'layout': 'full', 'visual': full([lyric('拾いあつめた音で 世界を描こう')])}]},
    {'id': 'L3', 'start': b(12), 'end': b(16), 'intent': 'サビ 3 行目', 'options': [
        {'id': 'L3.1', 'round': 1, 'title': '下に横書き', 'layout': 'full', 'visual': full([lyric('わたしの足音も ここにいたしるし')])}]},
    {'id': 'L4', 'start': b(16), 'end': b(20), 'intent': 'サビ 4 行目', 'options': [
        {'id': 'L4.1', 'round': 1, 'title': '下に横書き', 'layout': 'full', 'visual': full([lyric('鳴らせ まちなり 星が降るまで')])}]},
    {'id': 'T1', 'start': b(20), 'end': 31.9, 'intent': '題名', 'options': [
        {'id': 'T1.1', 'round': 1, 'title': '星空に題名', 'layout': 'full', 'visual': full([
            text('まちなりフォーリー', 360, 420, 1200, 140, 120, align='center'), text('MACHINARI FOLEY', 560, 580, 800, 50, 36, align='center')])}]},
]
w(out / 'board.json', {'video': 'まちなりフォーリー OP', 'manifest': {'dir': str(man), 'profile': 'anime-op'}, 'mustAsk': [], 'parts': parts})
print('板を作った:', out)
