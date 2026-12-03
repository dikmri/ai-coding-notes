#include "app.hpp"

#include <algorithm>
#include <climits>
#include <cstdlib>
#include <filesystem>
#include <string>
#include <utility>

#include "gtk_raii.hpp"

namespace sumi {
namespace {

constexpr const char* kCss = R"CSS(
window.sumi {
  background-color: #f4efe4;
  color: #1f1b16;
}
window.sumi.dark {
  background-color: #14120e;
  color: #ede6d7;
}
headerbar.sumi-header {
  background-color: #f4efe4;
  background-image: none;
  border-bottom: 1px solid #d9cfbc;
  box-shadow: none;
  min-height: 60px;
  padding: 0 10px;
}
window.sumi.dark headerbar.sumi-header {
  background-color: #14120e;
  background-image: none;
  border-bottom-color: #36312a;
}
.brand-seal {
  background-color: #c23b22;
  color: #fffdf7;
  border-radius: 5px;
  padding: 1px 7px 3px 7px;
  font-family: "Noto Serif CJK JP";
  font-size: 20px;
  font-weight: 800;
}
.wordmark {
  color: #1f1b16;
  font-family: "Noto Serif CJK JP";
  font-size: 19px;
  font-weight: 800;
  letter-spacing: 2px;
}
window.sumi.dark .wordmark { color: #ede6d7; }
.wordmark-sub {
  color: #7d7465;
  font-family: "JetBrains Mono";
  font-size: 9px;
  letter-spacing: 1.4px;
}
window.sumi.dark .wordmark-sub { color: #8a8170; }
button.icon-button {
  min-width: 30px;
  min-height: 30px;
  padding: 1px 7px;
  border: 1px solid transparent;
  border-radius: 999px;
  background-color: transparent;
  background-image: none;
  box-shadow: none;
  color: #5a5246;
  font-size: 15px;
}
button.icon-button:hover {
  background-color: #e6ddcb;
  background-image: none;
  color: #1f1b16;
}
window.sumi.dark button.icon-button { color: #b3a993; }
window.sumi.dark button.icon-button:hover { background-color: #2e2a23; color: #f4efe4; }
.delete-button { color: #c23b22; }
window.sumi.dark .delete-button { color: #ff6e4e; }
.sidebar {
  background-color: #221f1a;
}
window.sumi.dark .sidebar { background-color: #0e0d0b; }
.sidebar-title {
  color: #b3a993;
  font-family: "JetBrains Mono";
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 2px;
}
.count {
  color: #8a8170;
  font-family: "JetBrains Mono";
  font-size: 10px;
}
.search entry, entry.search {
  background-color: #2e2a23;
  background-image: none;
  color: #f4efe4;
  border: 1px solid #443d32;
  border-radius: 9px;
  padding: 7px 9px;
  font-size: 13px;
  outline: none;
  box-shadow: none;
}
.search entry:focus, entry.search:focus {
  border-color: #c23b22;
  outline: none;
  box-shadow: 0 0 0 2px rgba(194, 59, 34, 0.25);
}
.search image, .search button { color: #b3a993; }
.sumi-list {
  background-color: transparent;
}
.sumi-list row {
  background-color: transparent;
  border-radius: 8px;
  margin: 2px 8px;
  padding: 9px 10px;
}
.sumi-list row:hover {
  background-color: #2e2a23;
}
.sumi-list row:selected {
  background-color: #3a332a;
  border-left: 3px solid #c23b22;
}
.sumi-list row:selected label.note-title { color: #fffdf7; }
.sumi-list row:selected label.note-preview { color: #d8cdb8; }
.sumi-list row:selected label.note-age { color: #b3a993; }
label.note-title {
  color: #f4efe4;
  font-family: "Noto Serif CJK JP";
  font-size: 14px;
  font-weight: 700;
}
label.note-preview {
  color: #b3a993;
  font-size: 11px;
}
label.note-age {
  color: #8a8170;
  font-family: "JetBrains Mono";
  font-size: 9px;
}
.placeholder {
  color: #8a8170;
  font-size: 12px;
  padding: 18px;
}
.sidebar-footer {
  padding: 10px 14px 16px 14px;
}
.new-note {
  background-color: #c23b22;
  background-image: none;
  color: #fffdf7;
  border: 1px solid #c23b22;
  border-radius: 8px;
  padding: 9px 12px;
  font-size: 13px;
  font-weight: 700;
  box-shadow: none;
}
.new-note:hover {
  background-color: #d64a30;
  background-image: none;
  border-color: #d64a30;
}
.hint {
  color: #8a8170;
  font-family: "JetBrains Mono";
  font-size: 9px;
}
.editor {
  background-color: #fffdf7;
}
window.sumi.dark .editor { background-color: #1b1914; }
.doc-bar {
  padding: 20px 56px 14px 56px;
  border-bottom: 1px solid #e6ddcb;
}
window.sumi.dark .doc-bar { border-bottom-color: #36312a; }
.doc-title {
  color: #1f1b16;
  font-family: "Noto Serif CJK JP";
  font-size: 22px;
  font-weight: 700;
}
window.sumi.dark .doc-title { color: #ede6d7; }
.doc-meta {
  color: #7d7465;
  font-family: "JetBrains Mono";
  font-size: 10px;
  letter-spacing: 1px;
}
window.sumi.dark .doc-meta { color: #8a8170; }
.editor-scroll {
  background-color: #fffdf7;
}
window.sumi.dark .editor-scroll { background-color: #1b1914; }
textview.sumi-editor {
  background-color: transparent;
  color: #26221c;
  font-family: "Noto Serif CJK JP";
  font-size: 16px;
}
window.sumi.dark textview.sumi-editor { color: #ede6d7; }
textview.sumi-editor text { background-color: transparent; }
textview.sumi-editor:focus { outline: none; }
.statusbar {
  padding: 9px 56px;
  border-top: 1px solid #e6ddcb;
  background-color: #fffdf7;
}
window.sumi.dark .statusbar {
  background-color: #1b1914;
  border-top-color: #36312a;
}
.status-text {
  color: #7d7465;
  font-family: "JetBrains Mono";
  font-size: 10px;
}
window.sumi.dark .status-text { color: #8a8170; }
)CSS";

constexpr std::string_view kWelcome =
    "ようこそ、墨へ。\n\n"
    "ここは、書くことに集中するためのメモ帳です。\n"
    "左の一覧からメモを選ぶか、下の「＋ 新しいメモ」で始めてください。\n\n"
    "・入力は 0.5 秒後に自動保存されます\n"
    "・Ctrl+N 新しいメモ\n"
    "・Ctrl+F 検索\n"
    "・Ctrl+S すぐ保存\n"
    "・F9 集中モード\n"
    "・右上の ☾ で暗い配色\n\n"
    "最初の行が、メモの題になります。";

[[nodiscard]] std::filesystem::path default_data_dir() {
  if (const char* value = std::getenv("SUMI_DATA_DIR"); value != nullptr && *value != '\0') {
    return std::filesystem::path(value);
  }
  return std::filesystem::path(g_get_user_data_dir()) / "sumi";
}

[[nodiscard]] bool env_flag(const char* name) noexcept {
  const char* value = std::getenv(name);
  return value != nullptr && *value != '\0' && std::string_view(value) != "0";
}

[[nodiscard]] std::string env_text(const char* name) {
  const char* value = std::getenv(name);
  return value == nullptr ? std::string() : std::string(value);
}

// The sidebar is always dark, so its labels use explicit Pango colors. This
// also survives a GTK theme that sets a stronger color on list rows.
void set_sidebar_label(GtkWidget* label, std::string_view text, const char* color) {
  const std::string source(text);
  GCharPtr escaped(g_markup_escape_text(source.c_str(), -1));
  const std::string markup =
      std::string("<span foreground=\"") + color + "\">" + escaped.get() + "</span>";
  gtk_label_set_markup(GTK_LABEL(label), markup.c_str());
}

}  // namespace

App::App(GtkApplication* application) : app_(application), store_(default_data_dir()) {
  dark_ = env_flag("SUMI_DARK");
}

App::~App() {
  if (save_source_ != 0) {
    g_source_remove(save_source_);
    save_source_ = 0;
  }
}

void App::activate() {
  if (window_) {
    gtk_window_present(GTK_WINDOW(window_.get()));
    return;
  }

  build_ui();
  apply_theme();

  if (!store_.load()) {
    set_status("メモの場所を読めません");
  }

  if (store_.notes().empty()) {
    const auto id = store_.create();
    if (id) {
      if (store_.update(*id, kWelcome)) {
        current_id_ = *id;
      }
    }
  } else {
    current_id_ = store_.notes().front().id;
  }

  refresh_list();
  if (!current_id_.empty()) {
    load_note(current_id_);
    gtk_widget_grab_focus(text_view_);
    const auto row = rows_.find(current_id_);
    if (row != rows_.end()) {
      refreshing_ = true;
      gtk_list_box_select_row(GTK_LIST_BOX(list_), GTK_LIST_BOX_ROW(row->second.row));
      refreshing_ = false;
    }
  }

  const std::string initial_search = env_text("SUMI_SEARCH");
  if (!initial_search.empty()) {
    gtk_editable_set_text(GTK_EDITABLE(search_), initial_search.c_str());
  }
  if (env_flag("SUMI_FOCUS")) toggle_focus();

  gtk_window_present(GTK_WINDOW(window_.get()));
  if (!focus_) gtk_widget_grab_focus(text_view_);

  if (env_flag("SUMI_BENCH_STARTUP")) {
    gtk_widget_add_tick_callback(window_.get(), on_first_tick, this, nullptr);
  }
  if (const std::string hold = env_text("SUMI_HOLD_MS"); !hold.empty()) {
    const int milliseconds = std::atoi(hold.c_str());
    if (milliseconds > 0) g_timeout_add(static_cast<guint>(milliseconds), on_hold_timeout, this);
  }
}

void App::shutdown() {
  if (save_source_ != 0) {
    g_source_remove(save_source_);
    save_source_ = 0;
  }
}

void App::build_ui() {
  GObjectPtr<GtkCssProvider> provider(gtk_css_provider_new(), true);
  gtk_css_provider_load_from_string(provider.get(), kCss);
  gtk_style_context_add_provider_for_display(gdk_display_get_default(),
                                             GTK_STYLE_PROVIDER(provider.get()),
                                             GTK_STYLE_PROVIDER_PRIORITY_APPLICATION);

  window_ = GObjectPtr<GtkWidget>(GTK_WIDGET(gtk_application_window_new(app_)), true);
  gtk_window_set_title(GTK_WINDOW(window_.get()), "墨 — Sumi");
  gtk_window_set_default_size(GTK_WINDOW(window_.get()), 1180, 760);
  gtk_widget_add_css_class(window_.get(), "sumi");
  g_signal_connect(window_.get(), "close-request", G_CALLBACK(on_close_request), this);

  GtkWidget* header = gtk_header_bar_new();
  gtk_widget_add_css_class(header, "sumi-header");
  gtk_header_bar_set_show_title_buttons(GTK_HEADER_BAR(header), TRUE);

  GtkWidget* brand = gtk_box_new(GTK_ORIENTATION_HORIZONTAL, 10);
  GtkWidget* seal = gtk_label_new("墨");
  gtk_widget_add_css_class(seal, "brand-seal");
  gtk_box_append(GTK_BOX(brand), seal);

  GtkWidget* words = gtk_box_new(GTK_ORIENTATION_VERTICAL, 0);
  GtkWidget* wordmark = gtk_label_new("SUMI");
  gtk_widget_add_css_class(wordmark, "wordmark");
  gtk_label_set_xalign(GTK_LABEL(wordmark), 0.0F);
  GtkWidget* wordmark_sub = gtk_label_new("MEMO PAD / LOCAL FIRST");
  gtk_widget_add_css_class(wordmark_sub, "wordmark-sub");
  gtk_label_set_xalign(GTK_LABEL(wordmark_sub), 0.0F);
  gtk_box_append(GTK_BOX(words), wordmark);
  gtk_box_append(GTK_BOX(words), wordmark_sub);
  gtk_box_append(GTK_BOX(brand), words);
  gtk_header_bar_pack_start(GTK_HEADER_BAR(header), brand);
  gtk_header_bar_set_title_widget(GTK_HEADER_BAR(header), gtk_label_new(""));

  theme_button_ = gtk_button_new_with_label("☾");
  gtk_widget_add_css_class(theme_button_, "icon-button");
  gtk_button_set_has_frame(GTK_BUTTON(theme_button_), FALSE);
  gtk_widget_set_tooltip_text(theme_button_, "配色を切り替える (Ctrl+Shift+D)");
  g_signal_connect(theme_button_, "clicked", G_CALLBACK(on_theme_clicked), this);
  gtk_header_bar_pack_end(GTK_HEADER_BAR(header), theme_button_);

  focus_button_ = gtk_button_new_with_label("▣");
  gtk_widget_add_css_class(focus_button_, "icon-button");
  gtk_button_set_has_frame(GTK_BUTTON(focus_button_), FALSE);
  gtk_widget_set_tooltip_text(focus_button_, "集中モード (F9)");
  g_signal_connect(focus_button_, "clicked", G_CALLBACK(on_focus_clicked), this);
  gtk_header_bar_pack_end(GTK_HEADER_BAR(header), focus_button_);

  GtkWidget* header_new = gtk_button_new_with_label("＋");
  gtk_widget_add_css_class(header_new, "icon-button");
  gtk_button_set_has_frame(GTK_BUTTON(header_new), FALSE);
  gtk_widget_set_tooltip_text(header_new, "新しいメモ (Ctrl+N)");
  g_signal_connect(header_new, "clicked", G_CALLBACK(on_new_clicked), this);
  gtk_header_bar_pack_end(GTK_HEADER_BAR(header), header_new);
  gtk_window_set_titlebar(GTK_WINDOW(window_.get()), header);

  GtkWidget* root = gtk_box_new(GTK_ORIENTATION_VERTICAL, 0);
  gtk_window_set_child(GTK_WINDOW(window_.get()), root);

  paned_ = gtk_paned_new(GTK_ORIENTATION_HORIZONTAL);
  gtk_widget_set_vexpand(paned_, TRUE);
  gtk_box_append(GTK_BOX(root), paned_);

  sidebar_ = gtk_box_new(GTK_ORIENTATION_VERTICAL, 0);
  gtk_widget_add_css_class(sidebar_, "sidebar");
  gtk_widget_set_size_request(sidebar_, 300, -1);

  GtkWidget* side_head = gtk_box_new(GTK_ORIENTATION_HORIZONTAL, 8);
  gtk_widget_set_margin_start(side_head, 16);
  gtk_widget_set_margin_end(side_head, 16);
  gtk_widget_set_margin_top(side_head, 18);
  gtk_widget_set_margin_bottom(side_head, 8);
  GtkWidget* notes_title = gtk_label_new("NOTES");
  gtk_widget_add_css_class(notes_title, "sidebar-title");
  gtk_label_set_xalign(GTK_LABEL(notes_title), 0.0F);
  gtk_widget_set_hexpand(notes_title, TRUE);
  count_label_ = gtk_label_new("0 メモ");
  gtk_widget_add_css_class(count_label_, "count");
  gtk_label_set_xalign(GTK_LABEL(count_label_), 1.0F);
  gtk_box_append(GTK_BOX(side_head), notes_title);
  gtk_box_append(GTK_BOX(side_head), count_label_);
  gtk_box_append(GTK_BOX(sidebar_), side_head);

  search_ = gtk_search_entry_new();
  gtk_widget_add_css_class(search_, "search");
  gtk_search_entry_set_placeholder_text(GTK_SEARCH_ENTRY(search_), "検索 (Ctrl+F)");
  gtk_widget_set_margin_start(search_, 14);
  gtk_widget_set_margin_end(search_, 14);
  gtk_widget_set_margin_bottom(search_, 8);
  g_signal_connect(search_, "search-changed", G_CALLBACK(on_search_changed), this);
  gtk_box_append(GTK_BOX(sidebar_), search_);

  GtkWidget* list_scroll = gtk_scrolled_window_new();
  gtk_widget_set_vexpand(list_scroll, TRUE);
  gtk_scrolled_window_set_policy(GTK_SCROLLED_WINDOW(list_scroll), GTK_POLICY_NEVER,
                                  GTK_POLICY_AUTOMATIC);
  list_ = gtk_list_box_new();
  gtk_widget_add_css_class(list_, "sumi-list");
  gtk_list_box_set_selection_mode(GTK_LIST_BOX(list_), GTK_SELECTION_SINGLE);
  g_signal_connect(list_, "row-selected", G_CALLBACK(on_row_selected), this);
  GtkWidget* placeholder = gtk_label_new("メモがありません");
  gtk_widget_add_css_class(placeholder, "placeholder");
  gtk_list_box_set_placeholder(GTK_LIST_BOX(list_), placeholder);
  gtk_scrolled_window_set_child(GTK_SCROLLED_WINDOW(list_scroll), list_);
  gtk_box_append(GTK_BOX(sidebar_), list_scroll);

  GtkWidget* footer = gtk_box_new(GTK_ORIENTATION_VERTICAL, 7);
  gtk_widget_add_css_class(footer, "sidebar-footer");
  GtkWidget* new_note_button = gtk_button_new_with_label("＋  新しいメモ");
  gtk_widget_add_css_class(new_note_button, "new-note");
  g_signal_connect(new_note_button, "clicked", G_CALLBACK(on_new_clicked), this);
  GtkWidget* hint = gtk_label_new("Ctrl+N 新規  ·  Ctrl+F 検索  ·  F9 集中");
  gtk_widget_add_css_class(hint, "hint");
  gtk_label_set_xalign(GTK_LABEL(hint), 0.0F);
  gtk_box_append(GTK_BOX(footer), new_note_button);
  gtk_box_append(GTK_BOX(footer), hint);
  gtk_box_append(GTK_BOX(sidebar_), footer);

  GtkWidget* editor = gtk_box_new(GTK_ORIENTATION_VERTICAL, 0);
  gtk_widget_add_css_class(editor, "editor");

  GtkWidget* doc_bar = gtk_box_new(GTK_ORIENTATION_HORIZONTAL, 12);
  gtk_widget_add_css_class(doc_bar, "doc-bar");
  GtkWidget* doc_text = gtk_box_new(GTK_ORIENTATION_VERTICAL, 2);
  gtk_widget_set_hexpand(doc_text, TRUE);
  doc_title_ = gtk_label_new("無題");
  gtk_widget_add_css_class(doc_title_, "doc-title");
  gtk_label_set_xalign(GTK_LABEL(doc_title_), 0.0F);
  gtk_label_set_ellipsize(GTK_LABEL(doc_title_), PANGO_ELLIPSIZE_END);
  doc_meta_ = gtk_label_new("LOCAL");
  gtk_widget_add_css_class(doc_meta_, "doc-meta");
  gtk_label_set_xalign(GTK_LABEL(doc_meta_), 0.0F);
  gtk_box_append(GTK_BOX(doc_text), doc_title_);
  gtk_box_append(GTK_BOX(doc_text), doc_meta_);
  GtkWidget* delete_button = gtk_button_new_with_label("⌫");
  gtk_widget_add_css_class(delete_button, "icon-button");
  gtk_widget_add_css_class(delete_button, "delete-button");
  gtk_button_set_has_frame(GTK_BUTTON(delete_button), FALSE);
  gtk_widget_set_tooltip_text(delete_button, "このメモを削除");
  g_signal_connect(delete_button, "clicked", G_CALLBACK(on_delete_clicked), this);
  gtk_box_append(GTK_BOX(doc_bar), doc_text);
  gtk_box_append(GTK_BOX(doc_bar), delete_button);
  gtk_box_append(GTK_BOX(editor), doc_bar);

  GtkWidget* editor_scroll = gtk_scrolled_window_new();
  gtk_widget_add_css_class(editor_scroll, "editor-scroll");
  gtk_widget_set_vexpand(editor_scroll, TRUE);
  gtk_scrolled_window_set_policy(GTK_SCROLLED_WINDOW(editor_scroll), GTK_POLICY_NEVER,
                                  GTK_POLICY_AUTOMATIC);
  text_view_ = gtk_text_view_new();
  gtk_widget_add_css_class(text_view_, "sumi-editor");
  gtk_text_view_set_wrap_mode(GTK_TEXT_VIEW(text_view_), GTK_WRAP_WORD_CHAR);
  gtk_text_view_set_left_margin(GTK_TEXT_VIEW(text_view_), 56);
  gtk_text_view_set_right_margin(GTK_TEXT_VIEW(text_view_), 56);
  gtk_text_view_set_top_margin(GTK_TEXT_VIEW(text_view_), 26);
  gtk_text_view_set_bottom_margin(GTK_TEXT_VIEW(text_view_), 40);
  gtk_text_view_set_pixels_below_lines(GTK_TEXT_VIEW(text_view_), 4);
  gtk_text_view_set_accepts_tab(GTK_TEXT_VIEW(text_view_), TRUE);
  buffer_ = gtk_text_view_get_buffer(GTK_TEXT_VIEW(text_view_));
  g_signal_connect(buffer_, "changed", G_CALLBACK(on_text_changed), this);
  gtk_scrolled_window_set_child(GTK_SCROLLED_WINDOW(editor_scroll), text_view_);
  gtk_box_append(GTK_BOX(editor), editor_scroll);

  GtkWidget* statusbar = gtk_box_new(GTK_ORIENTATION_HORIZONTAL, 12);
  gtk_widget_add_css_class(statusbar, "statusbar");
  chars_label_ = gtk_label_new("0 文字 · 1 行");
  gtk_widget_add_css_class(chars_label_, "status-text");
  gtk_label_set_xalign(GTK_LABEL(chars_label_), 0.0F);
  status_label_ = gtk_label_new("保存済み");
  gtk_widget_add_css_class(status_label_, "status-text");
  gtk_label_set_xalign(GTK_LABEL(status_label_), 1.0F);
  gtk_widget_set_hexpand(status_label_, TRUE);
  gtk_box_append(GTK_BOX(statusbar), chars_label_);
  gtk_box_append(GTK_BOX(statusbar), status_label_);
  gtk_box_append(GTK_BOX(editor), statusbar);

  gtk_paned_set_start_child(GTK_PANED(paned_), sidebar_);
  gtk_paned_set_end_child(GTK_PANED(paned_), editor);
  gtk_paned_set_position(GTK_PANED(paned_), 300);
  gtk_paned_set_resize_start_child(GTK_PANED(paned_), FALSE);
  gtk_paned_set_shrink_start_child(GTK_PANED(paned_), FALSE);

  GtkEventController* keys = gtk_event_controller_key_new();
  g_signal_connect(keys, "key-pressed", G_CALLBACK(on_key_pressed), this);
  gtk_widget_add_controller(window_.get(), keys);
}

void App::apply_theme() {
  if (!window_) return;
  if (dark_) {
    gtk_widget_add_css_class(window_.get(), "dark");
  } else {
    gtk_widget_remove_css_class(window_.get(), "dark");
  }
  if (theme_button_ != nullptr) {
    gtk_button_set_label(GTK_BUTTON(theme_button_), dark_ ? "☀" : "☾");
  }
  if (GtkSettings* settings = gtk_settings_get_default(); settings != nullptr) {
    g_object_set(settings, "gtk-application-prefer-dark-theme", dark_ ? TRUE : FALSE, nullptr);
  }
}

void App::refresh_list() {
  if (list_ == nullptr) return;
  refreshing_ = true;
  gtk_list_box_remove_all(GTK_LIST_BOX(list_));
  rows_.clear();

  const char* query_text = gtk_editable_get_text(GTK_EDITABLE(search_));
  const std::string query = query_text == nullptr ? std::string() : std::string(query_text);
  const std::vector<const Note*> matches = store_.search(query);
  constexpr std::size_t kMaxRows = 120;

  for (std::size_t index = 0; index < matches.size() && index < kMaxRows; ++index) {
    const Note& note = *matches[index];
    GtkWidget* row = gtk_list_box_row_new();
    gtk_widget_add_css_class(row, "note-row");
    GtkWidget* box = gtk_box_new(GTK_ORIENTATION_VERTICAL, 2);
    GtkWidget* top = gtk_box_new(GTK_ORIENTATION_HORIZONTAL, 8);
    GtkWidget* title = gtk_label_new(nullptr);
    gtk_widget_add_css_class(title, "note-title");
    gtk_label_set_xalign(GTK_LABEL(title), 0.0F);
    gtk_label_set_ellipsize(GTK_LABEL(title), PANGO_ELLIPSIZE_END);
    gtk_widget_set_hexpand(title, TRUE);
    set_sidebar_label(title, note.title(), "#f4efe4");
    GtkWidget* age = gtk_label_new(nullptr);
    gtk_widget_add_css_class(age, "note-age");
    gtk_label_set_xalign(GTK_LABEL(age), 1.0F);
    set_sidebar_label(age, note.age(), "#8a8170");
    gtk_box_append(GTK_BOX(top), title);
    gtk_box_append(GTK_BOX(top), age);
    const std::string preview = note.preview();
    GtkWidget* preview_label = gtk_label_new(nullptr);
    gtk_widget_add_css_class(preview_label, "note-preview");
    gtk_label_set_xalign(GTK_LABEL(preview_label), 0.0F);
    gtk_label_set_ellipsize(GTK_LABEL(preview_label), PANGO_ELLIPSIZE_END);
    set_sidebar_label(preview_label, preview.empty() ? "本文なし" : preview, "#b3a993");
    gtk_box_append(GTK_BOX(box), top);
    gtk_box_append(GTK_BOX(box), preview_label);
    gtk_list_box_row_set_child(GTK_LIST_BOX_ROW(row), box);
    g_object_set_data_full(G_OBJECT(row), "note-id", g_strdup(note.id.c_str()), g_free);
    gtk_list_box_append(GTK_LIST_BOX(list_), row);
    rows_.emplace(note.id, RowWidgets{row, title, preview_label, age});
  }

  std::string count = std::to_string(matches.size());
  count += query.empty() ? " メモ" : " 件";
  if (matches.size() > kMaxRows) count += " (上位 120)";
  gtk_label_set_text(GTK_LABEL(count_label_), count.c_str());

  const auto current = rows_.find(current_id_);
  if (current != rows_.end()) {
    gtk_list_box_select_row(GTK_LIST_BOX(list_), GTK_LIST_BOX_ROW(current->second.row));
  }
  refreshing_ = false;
}

void App::update_row(const Note& note) {
  const auto it = rows_.find(note.id);
  if (it == rows_.end()) return;
  set_sidebar_label(it->second.title, note.title(), "#f4efe4");
  const std::string preview = note.preview();
  set_sidebar_label(it->second.preview, preview.empty() ? "本文なし" : preview, "#b3a993");
  set_sidebar_label(it->second.age, note.age(), "#8a8170");
}

void App::load_note(std::string_view id) {
  const Note* note = store_.find(id);
  if (note == nullptr || buffer_ == nullptr) return;

  loading_ = true;
  const auto length = static_cast<int>(std::min<std::size_t>(note->body.size(), INT_MAX));
  gtk_text_buffer_set_text(buffer_, note->body.c_str(), length);
  loading_ = false;

  current_id_ = note->id;
  dirty_ = false;
  if (save_source_ != 0) {
    g_source_remove(save_source_);
    save_source_ = 0;
  }

  const std::string title = note->title();
  gtk_label_set_text(GTK_LABEL(doc_title_), title.c_str());
  const std::string meta = "LOCAL  ·  " + note->age();
  gtk_label_set_text(GTK_LABEL(doc_meta_), meta.c_str());
  update_counts(note->body);
  set_status("保存済み");
}

void App::save_current() {
  if (current_id_.empty() || buffer_ == nullptr) return;
  const Note* existing = store_.find(current_id_);
  if (existing == nullptr) return;

  const std::string text = current_text();
  if (!dirty_ && existing->body == text) {
    set_status("保存済み");
    return;
  }

  if (!store_.update(current_id_, text)) {
    set_status("保存できません");
    return;
  }
  dirty_ = false;
  set_status("保存済み");
  const Note* note = store_.find(current_id_);
  if (note != nullptr) {
    const std::string title = note->title();
    gtk_label_set_text(GTK_LABEL(doc_title_), title.c_str());
    const std::string meta = "LOCAL  ·  " + note->age();
    gtk_label_set_text(GTK_LABEL(doc_meta_), meta.c_str());
    update_row(*note);
  }
}

void App::schedule_save() {
  if (save_source_ != 0) return;
  save_source_ = g_timeout_add(500, on_save_timeout, this);
}

void App::update_counts(std::string_view text) {
  if (chars_label_ == nullptr) return;
  const glong characters = g_utf8_strlen(text.data(), static_cast<gssize>(text.size()));
  std::size_t lines = 1;
  for (const char c : text) {
    if (c == '\n') ++lines;
  }
  const std::string label =
      std::to_string(characters) + " 文字 · " + std::to_string(lines) + " 行";
  gtk_label_set_text(GTK_LABEL(chars_label_), label.c_str());
}

void App::set_status(std::string_view text) {
  if (status_label_ == nullptr) return;
  gtk_label_set_text(GTK_LABEL(status_label_), std::string(text).c_str());
}

std::string App::current_text() const {
  if (buffer_ == nullptr) return {};
  GtkTextIter start{};
  GtkTextIter end{};
  gtk_text_buffer_get_bounds(buffer_, &start, &end);
  return take_gchar(gtk_text_buffer_get_text(buffer_, &start, &end, FALSE));
}

void App::new_note() {
  save_current();
  const auto id = store_.create();
  if (!id) {
    set_status("作成できません");
    return;
  }
  current_id_ = *id;
  dirty_ = false;
  refresh_list();
  load_note(*id);
  gtk_widget_grab_focus(text_view_);
}

void App::delete_current() {
  if (current_id_.empty()) return;
  const Note* note = store_.find(current_id_);
  if (note == nullptr) return;
  pending_delete_id_ = current_id_;
  const std::string title = note->title();

  GtkAlertDialog* dialog = gtk_alert_dialog_new("このメモを削除しますか？");
  gtk_alert_dialog_set_detail(dialog, title.c_str());
  const char* buttons[] = {"キャンセル", "削除", nullptr};
  gtk_alert_dialog_set_buttons(dialog, buttons);
  gtk_alert_dialog_set_cancel_button(dialog, 0);
  gtk_alert_dialog_set_default_button(dialog, 1);
  gtk_alert_dialog_choose(dialog, GTK_WINDOW(window_.get()), nullptr, on_delete_chosen, this);
  g_object_unref(dialog);
}

void App::toggle_theme() {
  dark_ = !dark_;
  apply_theme();
}

void App::toggle_focus() {
  if (sidebar_ == nullptr) return;
  focus_ = !focus_;
  gtk_widget_set_visible(sidebar_, focus_ ? FALSE : TRUE);
  if (paned_ != nullptr) gtk_paned_set_position(GTK_PANED(paned_), focus_ ? 0 : 300);
  if (focus_button_ != nullptr) {
    gtk_button_set_label(GTK_BUTTON(focus_button_), focus_ ? "▢" : "▣");
  }
  set_status(focus_ ? "集中モード" : "保存済み");
}

void App::focus_search() {
  if (search_ == nullptr) return;
  gtk_widget_grab_focus(search_);
  gtk_editable_select_region(GTK_EDITABLE(search_), 0, -1);
}

void App::on_activate(GtkApplication* application, gpointer data) {
  (void)application;
  static_cast<App*>(data)->activate();
}

void App::on_shutdown(GtkApplication* application, gpointer data) {
  (void)application;
  static_cast<App*>(data)->shutdown();
}

gboolean App::on_close_request(GtkWindow* window, gpointer data) {
  (void)window;
  static_cast<App*>(data)->save_current();
  return FALSE;
}

void App::on_new_clicked(GtkButton* button, gpointer data) {
  (void)button;
  static_cast<App*>(data)->new_note();
}

void App::on_delete_clicked(GtkButton* button, gpointer data) {
  (void)button;
  static_cast<App*>(data)->delete_current();
}

void App::on_theme_clicked(GtkButton* button, gpointer data) {
  (void)button;
  static_cast<App*>(data)->toggle_theme();
}

void App::on_focus_clicked(GtkButton* button, gpointer data) {
  (void)button;
  static_cast<App*>(data)->toggle_focus();
}

void App::on_row_selected(GtkListBox* box, GtkListBoxRow* row, gpointer data) {
  (void)box;
  App* app = static_cast<App*>(data);
  if (app->refreshing_ || row == nullptr) return;
  const auto* id = static_cast<const char*>(g_object_get_data(G_OBJECT(row), "note-id"));
  if (id == nullptr) return;
  if (app->current_id_ == id) return;
  app->save_current();
  app->load_note(id);
  gtk_widget_grab_focus(app->text_view_);
}

void App::on_search_changed(GtkSearchEntry* entry, gpointer data) {
  (void)entry;
  App* app = static_cast<App*>(data);
  app->refresh_list();
  if (app->rows_.find(app->current_id_) == app->rows_.end()) {
    GtkListBoxRow* first = gtk_list_box_get_row_at_index(GTK_LIST_BOX(app->list_), 0);
    if (first != nullptr) {
      const auto* id = static_cast<const char*>(g_object_get_data(G_OBJECT(first), "note-id"));
      if (id != nullptr) {
        app->load_note(id);
        app->refreshing_ = true;
        gtk_list_box_select_row(GTK_LIST_BOX(app->list_), first);
        app->refreshing_ = false;
      }
    }
  }
}

void App::on_text_changed(GtkTextBuffer* buffer, gpointer data) {
  (void)buffer;
  App* app = static_cast<App*>(data);
  if (app->loading_) return;
  const std::string text = app->current_text();
  app->dirty_ = true;
  app->update_counts(text);
  app->set_status("未保存");
  app->schedule_save();
}

gboolean App::on_key_pressed(GtkEventControllerKey* controller, guint keyval, guint keycode,
                             GdkModifierType state, gpointer data) {
  (void)controller;
  (void)keycode;
  App* app = static_cast<App*>(data);
  const bool ctrl = (state & GDK_CONTROL_MASK) != 0;
  const bool shift = (state & GDK_SHIFT_MASK) != 0;
  const guint lower = gdk_keyval_to_lower(keyval);

  if (ctrl && shift && lower == GDK_KEY_d) {
    app->toggle_theme();
    return TRUE;
  }
  if (ctrl && lower == GDK_KEY_n) {
    app->new_note();
    return TRUE;
  }
  if (ctrl && lower == GDK_KEY_f) {
    app->focus_search();
    return TRUE;
  }
  if (ctrl && lower == GDK_KEY_s) {
    app->save_current();
    return TRUE;
  }
  if (ctrl && lower == GDK_KEY_q) {
    app->save_current();
    g_application_quit(G_APPLICATION(app->app_));
    return TRUE;
  }
  if (keyval == GDK_KEY_F9) {
    app->toggle_focus();
    return TRUE;
  }
  return FALSE;
}

gboolean App::on_save_timeout(gpointer data) {
  App* app = static_cast<App*>(data);
  app->save_source_ = 0;
  app->save_current();
  return G_SOURCE_REMOVE;
}

gboolean App::on_hold_timeout(gpointer data) {
  App* app = static_cast<App*>(data);
  g_application_quit(G_APPLICATION(app->app_));
  return G_SOURCE_REMOVE;
}

gboolean App::on_first_tick(GtkWidget* widget, GdkFrameClock* clock, gpointer data) {
  (void)widget;
  (void)clock;
  App* app = static_cast<App*>(data);
  g_application_quit(G_APPLICATION(app->app_));
  return G_SOURCE_REMOVE;
}

void App::on_delete_chosen(GObject* source, GAsyncResult* result, gpointer data) {
  App* app = static_cast<App*>(data);
  GError* error = nullptr;
  const int choice = gtk_alert_dialog_choose_finish(GTK_ALERT_DIALOG(source), result, &error);
  if (error != nullptr) {
    g_error_free(error);
    return;
  }
  if (choice != 1) return;

  const std::string id = std::exchange(app->pending_delete_id_, std::string());
  if (id.empty()) return;
  if (!app->store_.remove(id)) {
    app->set_status("削除できません");
    return;
  }

  if (app->current_id_ == id) {
    app->current_id_.clear();
    app->dirty_ = false;
    if (app->store_.notes().empty()) {
      app->new_note();
      return;
    }
    app->current_id_ = app->store_.notes().front().id;
    app->refresh_list();
    app->load_note(app->current_id_);
    const auto row = app->rows_.find(app->current_id_);
    if (row != app->rows_.end()) {
      app->refreshing_ = true;
      gtk_list_box_select_row(GTK_LIST_BOX(app->list_), GTK_LIST_BOX_ROW(row->second.row));
      app->refreshing_ = false;
    }
  } else {
    app->refresh_list();
  }
}

}  // namespace sumi
