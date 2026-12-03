# 栞 / Shiori

HTML レポートを 1 か所に集めて、タブで開いたり閉じたりするビューア。
C++20 + GTK4 + WebKitGTK 6.0。レポート目録は
`~/ai-coding-notes/reports/catalog.ini` を読む。

![Shiori](docs/shiori-light.png)

## できること

- 目録の一覧・検索・選択でレポートを開く
- 複数タブ、タブを閉じる、最後のタブを閉じると welcome に戻る
- 戻る / 進む / 再読み込み / ブラウザで開く
- ローカルの HTML ファイルを `Ctrl+O` で開く
- 明暗テーマ。WebKit のページにも `color-scheme` を伝える
- `Ctrl+W` 閉じる、`Ctrl+L` 検索、`Ctrl+R` 再読み込み、`Ctrl+Q` 終了
- 目録を更新（`目録を更新` ボタン）

## ビルド

```bash
cmake -S . -B build -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build build
./build/shiori
```

必要: C++20、CMake 3.20+、GTK4 4.18+、WebKitGTK 6.0、pkg-config。

## 目録

既定は `~/ai-coding-notes/reports/catalog.ini`。別の場所を使うとき:

```bash
SHIORI_CATALOG=/path/to/catalog.ini ./build/shiori
```

`catalog.ini` の形式とレポートの作り方は
`~/ai-coding-notes/reports/README.md` を見る。

## 起動オプション（スクリーンショット・計測用）

| 変数 | 意味 |
|---|---|
| `SHIORI_CATALOG` | 目録ファイル |
| `SHIORI_OPEN` | 起動時に開くレポート id / パス。カンマ区切りで複数 |
| `SHIORI_SEARCH` | 検索語を入れて起動 |
| `SHIORI_DARK=1` | 暗い配色 |
| `SHIORI_HOLD_MS=60000` | 指定 ms 後に終了 |
| `SHIORI_BENCH_STARTUP=1` | 最初のフレームで終了（起動計測） |
| `SHIORI_QUIT_AFTER_LOAD=1` | 最初のページ読み込み完了で終了 |
| `SHIORI_NO_WEBGL=1` / `SHIORI_NO_MEDIA=1` / `SHIORI_NO_JS=1` | WebKit の機能を落とす（比較用） |

## 検証

```bash
python3 ~/ai-coding-notes/tools/report-check.py
```

`SHIORI_OPEN` でレポートを開き、`Ctrl+W` で閉じ、検索から Enter で開く、
最後のタブを閉じると welcome に戻ることを実際の窓で確認している。
