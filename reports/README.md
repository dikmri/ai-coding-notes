# レポートの置き場

`~/ai-coding-notes/reports/` は、**公開してよいレポートだけ**を置く棚です。
push すると GitHub Pages（https://dikmri.github.io/ai-coding-notes/reports/）に載り、誰でも読めます。
ビューア **栞 / Shiori**（`/home/dikmri/soft/shiori`）が `catalog.ini` を読んで一覧とタブを出します。

## 公開しないもの（この棚に入れない）

次のどれかに当たるレポートは、このリポジトリに入れず、コミットも push もしない。
このリポジトリの外の、手元のフォルダーに置く。

- 作者の個人のプロジェクト（自作のアプリ・作品・ゲームの開発記録、作者の好みに合わせた道具）
- 作者の PC・検証機の設定や保守の記録（dotfiles、端末、エディター、入力、タッチパッド、OS の移行、デスクトップの手直し）
- 不具合の調査や動作確認だけの記録、このサイトや栞そのものの手直しの記録
- 個人の情報が入りそうなもの（名前、住所、メールアドレス、アカウント、ホストや tailnet の名前、機器の番号、購入・視聴・閲覧の履歴や好み）

迷ったら公開しない。作者に聞く。
2026-12-06 に、これに当たる 26 本を作者の依頼で外した。

## 新しいレポート

1. 上の「公開しないもの」に当たらないことを確かめる。
2. `reports/<slug>/index.html` を作る。画像は `reports/<slug>/img/` に置く。
3. `reports/catalog.ini` に `[report.<slug>]` を足す。
4. `reports/index.html` の一覧の先頭に `<li>` を足す。
5. `python3 tools/report-check.py` を通す。
6. `xdg-open reports/<slug>/index.html` で表示を確認する。
7. コミットして push する。

## catalog.ini の形

```ini
[report.example]
title=例のレポート
date=2026-12-03
time=21:16
kind=実験レポート
summary=1 行の説明。
url=example/
cover=example/img/cover.webp
repo=https://github.com/dikmri/example
project=/home/dikmri/soft/example
tags=C++;GTK4
```

`url` は `catalog.ini` からの相対パス。`cover` は任意。`repo` / `project` / `tags` も任意。
`time` は任意（`HH:MM` か `HH:MM:SS`）。栞は `date` と `time` の新しい順に並べるので、
レポートを更新したら両方を直す。`time` が無いものは 00:00 として扱う。

## ルール

- 外部 CDN を読まない。ローカルの画像・CSS・JS だけで開けること。
- GUI のレポートは実画面のスクリーンショットを 3 枚以上。
- 検証コマンドと結果、測った数値、比較、残った制約を書く。
- 古いレポートを更新したら `date` と `summary` も直す。
