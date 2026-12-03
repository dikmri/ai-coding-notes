# C/C++ メモリ安全ルール（AI に書かせる版）

目的は「Rust のように所有権をコンパイラが検査する」ことではなく、
**AI が書いても、レビューと道具で機械的に破绽を見つけられる形に寄せる**こと。
速さと軽さは犠牲にしない。規約は 12 個に絞り、例外は「小さな unsafe ブロック」に閉じ込める。

## 1. 所有権を型で表す

`new` / `delete` を直接書かない。所有するものは `std::unique_ptr<T>`、
可変長は `std::vector<T>`、文字列は `std::string`、ファイルは `std::ofstream` に持たせる。

```cpp
// good
auto note = std::make_unique<Note>();
std::vector<Note> notes;
notes.push_back(Note{...});

// bad
Note* note = new Note();
delete note;
```

C では `malloc` / `free` を直接呼ばず、`struct` と生成・破棄関数を対にする。
`goto cleanup` は 1 つの関数内の後始末にだけ使い、飛び先を 1 つに固定する。

## 2. 生ポインタは「非所有」だけ。名前で示す

所有権を持たない参照は `const T*` か `T&`。関数の引数で所有権を移さない。
移すなら `std::unique_ptr<T>` を値で受ける。`T*` を返す関数は、
「借りているだけ」「呼び出し側が free する」「所有権を移す」のどれかを
関数名かコメントで明示する。

```cpp
[[nodiscard]] const Note* find(std::string_view id) const noexcept; // 借りるだけ
```

## 3. C の資源は必ず RAII で包む

GTK の `GObject`、`g_free` の文字列、`FILE*`、fd、`mmap` は、
デストラクタで解放する小さな型に入れる。生の `g_object_unref` を
アプリのコードに散らさない。

```cpp
template <typename T>
class GObjectPtr {
 public:
  explicit GObjectPtr(T* object, bool sink) noexcept : object_(object) {
    if (object_ != nullptr && sink) g_object_ref_sink(object_);
  }
  ~GObjectPtr() { if (object_ != nullptr) g_object_unref(object_); }
  // copy 禁止、move 可
 private:
  T* object_ = nullptr;
};
```

このアプリでは `src/gtk_raii.hpp` がこれを持つ。`gtk_*_new()` の
floating reference は `sink=true`、`g_object_ref()` の戻りは `sink=false`。

## 4. `string_view` と `span` は「その場だけ」の借用

`std::string_view` / `std::span` をメンバーに保存しない。
関数から返さない。一時 `std::string` から作った view を
次の文で使わない。保存するなら `std::string` にコピーする。

```cpp
// good: 呼び出しの間だけ借りる
bool update(std::string_view id, std::string_view body);

// bad: 呼び出し元の一時文字列を指したままになる
class Note { std::string_view body; };
```

## 5. `malloc` / `free` を直接書かない

C API が確保したメモリは、返り値をその場で RAII に包む。
`g_free` 用の deleter を用意し、`std::unique_ptr<char, GFree>` にする。

```cpp
using GCharPtr = std::unique_ptr<char, GFree>;
const GCharPtr text(gtk_text_buffer_get_text(buffer, &start, &end, FALSE));
```

C では `free` を呼ぶ関数を 1 つにまとめ、`goto cleanup` の飛び先でだけ呼ぶ。

## 6. 境界と初期化

- ローカル変数は `{}` で初期化する。未初期化のまま読まない。
- 外部入力の添字は `.at()` か明示的な範囲チェックを通す。
- 配列は `std::array` / `std::vector` / `std::span` を使い、
  生配列のポインタ演算をしない。
- `-D_GLIBCXX_ASSERTIONS` を release 以外でも有効にする。
- 「見つからない」は `std::optional`、番兵の `-1` や `nullptr` を避ける。

## 7. 整数の型を混ぜない

`size_t` と `int` を混ぜない。`-Wconversion -Wsign-conversion` を
警告ではなくエラーとして扱う。GTK の `int` 長さと `size_t` の変換は
`static_cast` の直前に範囲を確認する。

```cpp
const auto length = static_cast<int>(
    std::min<std::size_t>(body.size(), static_cast<std::size_t>(INT_MAX)));
```

## 8. コールバックの寿命を先に決める

GTK のシグナルに `this` を渡すときは、**窓より先に `App` を壊さない**。
`App` を `main` のスタックに置き、`g_application_run` の後に破棄する。
`g_timeout_add` の `source_id` はメンバーに持ち、破棄時に `g_source_remove` する。
C++ のラムダで `this` を捕まえるなら、登録先のオブジェクトが
`this` より長生きすることをコメントに書く。

```cpp
// App は application より長生きする（main のスコープ）
g_signal_connect(app, "activate", G_CALLBACK(App::on_activate), &app);
```

## 9. UI は 1 スレッド。別スレッドは `std::jthread`

GTK のウィジェットは UI スレッドからしか触らない。重い処理を別スレッドに
出すなら `std::jthread` で join し、結果は `g_idle_add` で UI に戻す。
`detach` と `std::thread` の放置をしない。共有状態は mutex か
メッセージキューで渡し、ロックを持ったまま GTK を呼ばない。

## 10. 例外は RAII の内側だけ

デストラクタは `noexcept`。C のコールバック境界を例外が越えないように、
コールバック本体は `try/catch` で止めるか、`noexcept` な関数だけ呼ぶ。
`new` の失敗を `nullptr` で判定しない（`new` は投げる）。
`std::make_unique` と `std::vector` に任せる。

## 11. C との境界に所有権を書く

`extern "C"` の関数、C 構造体、`g_free` の要否をコメントに書く。
C 側に例外を出さない。C 側から呼ばれるコールバックは
`noexcept` にできる形にする。`reinterpret_cast` は C 境界の 1 箇所だけ。

## 12. 道具で機械的に確かめる

- `-fsanitize=address,undefined -fno-omit-frame-pointer` でテストとアプリを動かす。
- `-Wall -Wextra -Wpedantic -Wshadow -Wconversion -Wsign-conversion -Wformat=2`
- ストアのような純粋なロジックは、ランダム操作の fuzz テストで
  「メモリ上の状態」と「ディスクから読み直した状態」を比較する。
- Valgrind は ASan で見えない GTK のリークを確認する。
- CI では ASan ビルドを 1 つ必ず通す。

## AI への指示テンプレート

```text
C++20。所有権は unique_ptr / vector / string。new/delete と malloc/free は禁止。
生ポインタは非所有のみ。string_view は保存しない。C の資源は RAII で包む。
GTK のコールバックは this の寿命をコメントで示す。timeout の source_id は必ず remove。
整数は size_t を基本にし、int への変換は範囲チェックして static_cast。
外部入力の添字は .at()。例外を C コールバックの外へ出さない。
テストは ASan+UBSan で通す。警告はゼロ。
```

## この規約で防げないもの

- 論理的な use-after-free（コールバックの順序設計ミス）
- GTK の参照サイクルによるリーク
- 外部データ由来の巨大確保（DoS）
- 整数オーバーフローを伴うアルゴリズムの誤り
- データ競合（UI スレッド外から触った場合）

これらはテスト、レビュー、ASan/Valgrind、そして「UI スレッド 1 本」の
設計で減らす。Rust の borrow checker のような全数検査ではない。
