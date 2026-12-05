# レポートの置き場

`~/ai-coding-notes/reports/` は、全プロジェクトの HTML レポートをまとめる棚です。
ビューア **栞 / Shiori**（`/home/dikmri/soft/shiori`）が `catalog.ini` を読んで一覧とタブを出します。

## 新しいレポート

1. `reports/<slug>/index.html` を作る。画像は `reports/<slug>/img/` に置く。
2. `reports/catalog.ini` に `[report.<slug>]` を足す。
3. `reports/index.html` の一覧の先頭に `<li>` を足す。
4. `python3 tools/report-check.py` を通す。
5. `xdg-open reports/<slug>/index.html` で表示を確認する。
6. コミットして push する。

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
