#include "app.hpp"

#include <algorithm>
#include <cctype>
#include <cstdlib>
#include <filesystem>
#include <sstream>
#include <string>
#include <string_view>
#include <utility>

#include "gtk_raii.hpp"

namespace shiori {
namespace {

constexpr const char* kCss = R"CSS(
window.shiori {
  background-color: #f4efe4;
  color: #1f1b16;
}
window.shiori.dark {
  background-color: #14120e;
  color: #ede6d7;
}
headerbar.shiori-header {
  background-color: #f4efe4;
  background-image: none;
  border-bottom: 1px solid #d9cfbc;
  box-shadow: none;
  min-height: 60px;
  padding: 0 10px;
}
window.shiori.dark headerbar.shiori-header {
  background-color: #14120e;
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
window.shiori.dark .wordmark { color: #ede6d7; }
.wordmark-sub {
  color: #7d7465;
  font-family: "JetBrains Mono";
  font-size: 9px;
  letter-spacing: 1.4px;
}
window.shiori.dark .wordmark-sub { color: #8a8170; }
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
window.shiori.dark button.icon-button { color: #b3a993; }
window.shiori.dark button.icon-button:hover { background-color: #2e2a23; color: #f4efe4; }
button.icon-button:disabled { color: #b8ad9b; }
.sidebar {
  background-color: #221f1a;
}
window.shiori.dark .sidebar { background-color: #0e0d0b; }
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
.report-list { background-color: transparent; }
.report-list row {
  background-color: transparent;
  border-radius: 9px;
  margin: 2px 8px;
  padding: 9px 10px;
}
.report-list row:hover { background-color: #2e2a23; }
.report-list row:selected {
  background-color: #3a332a;
  border-left: 3px solid #c23b22;
}
label.report-title {
  color: #f4efe4;
  font-family: "Noto Serif CJK JP";
  font-size: 14px;
  font-weight: 700;
}
label.report-summary {
  color: #b3a993;
  font-size: 11px;
}
label.report-meta {
  color: #8a8170;
  font-family: "JetBrains Mono";
  font-size: 9px;
}
.report-list row:selected label.report-title { color: #fffdf7; }
.report-list row:selected label.report-summary { color: #d8cdb8; }
.report-list row:selected label.report-meta { color: #b3a993; }
.placeholder {
  color: #8a8170;
  font-size: 12px;
  padding: 18px;
}
.sidebar-footer { padding: 10px 14px 16px 14px; }
.open-button {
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
.open-button:hover {
  background-color: #d64a30;
  background-image: none;
  border-color: #d64a30;
}
.hint {
  color: #8a8170;
  font-family: "JetBrains Mono";
  font-size: 9px;
}
.content { background-color: #fffdf7; }
window.shiori.dark .content { background-color: #1b1914; }
.stack { background-color: #fffdf7; }
window.shiori.dark .stack { background-color: #1b1914; }
.welcome { background-color: #fffdf7; }
window.shiori.dark .welcome { background-color: #1b1914; }
.welcome-seal {
  background-color: #c23b22;
  color: #fffdf7;
  border-radius: 12px;
  padding: 4px 16px 9px 16px;
  font-family: "Noto Serif CJK JP";
  font-size: 52px;
  font-weight: 800;
}
.welcome-title {
  color: #1f1b16;
  font-family: "Noto Serif CJK JP";
  font-size: 42px;
  font-weight: 800;
  letter-spacing: 3px;
}
window.shiori.dark .welcome-title { color: #ede6d7; }
.welcome-sub {
  color: #c23b22;
  font-family: "JetBrains Mono";
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 3px;
}
.welcome-copy {
  color: #5a5246;
  font-size: 13px;
}
window.shiori.dark .welcome-copy { color: #b3a993; }
.welcome-count {
  color: #7d7465;
  font-family: "JetBrains Mono";
  font-size: 10px;
}
.path-label {
  color: #8a8170;
  font-family: "JetBrains Mono";
  font-size: 9px;
}
notebook.shiori-tabs { background-color: #fffdf7; }
window.shiori.dark notebook.shiori-tabs { background-color: #1b1914; }
notebook.shiori-tabs > header {
  background-color: #ebe3d2;
  background-image: none;
  border-bottom: 1px solid #d9cfbc;
  padding: 5px 6px 0 6px;
}
window.shiori.dark notebook.shiori-tabs > header {
  background-color: #1d1a15;
  border-bottom-color: #36312a;
}
notebook.shiori-tabs > header > tabs > tab {
  padding: 6px 8px;
  margin: 0 2px;
  border-radius: 8px 8px 0 0;
  color: #5a5246;
}
notebook.shiori-tabs > header > tabs > tab:checked {
  background-color: #fffdf7;
  color: #1f1b16;
}
window.shiori.dark notebook.shiori-tabs > header > tabs > tab { color: #b3a993; }
window.shiori.dark notebook.shiori-tabs > header > tabs > tab:checked {
  background-color: #1b1914;
  color: #ede6d7;
}
.tab-label {
  color: inherit;
  font-size: 12px;
}
button.tab-close {
  min-width: 18px;
  min-height: 18px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background-color: transparent;
  background-image: none;
  box-shadow: none;
  color: #8a8170;
  font-size: 13px;
}
button.tab-close:hover { background-color: #d9cfbc; color: #1f1b16; }
window.shiori.dark button.tab-close:hover { background-color: #3a332a; color: #f4efe4; }
.statusbar {
  background-color: #f4efe4;
  border-top: 1px solid #d9cfbc;
  padding: 7px 14px;
}
window.shiori.dark .statusbar {
  background-color: #14120e;
  border-top-color: #36312a;
}
.status-text {
  color: #7d7465;
  font-family: "JetBrains Mono";
  font-size: 10px;
}
window.shiori.dark .status-text { color: #8a8170; }
)CSS";

[[nodiscard]] bool env_flag(const char* name) noexcept {
  const char* value = std::getenv(name);
  return value != nullptr && *value != '\0' && std::string_view(value) != "0";
}

[[nodiscard]] std::string env_text(const char* name) {
  const char* value = std::getenv(name);
  return value == nullptr ? std::string() : std::string(value);
}

[[nodiscard]] std::string key_string(GKeyFile* file, const char* group, const char* key) {
  GError* error = nullptr;
  gchar* value = g_key_file_get_string(file, group, key, &error);
  if (error != nullptr) {
    g_error_free(error);
    return {};
  }
  const GCharPtr holder(value);
  return holder ? std::string(holder.get()) : std::string();
}

void set_label(GtkWidget* label, std::string_view text, const char* color) {
  const std::string source(text);
  const GCharPtr escaped(g_markup_escape_text(source.c_str(), -1));
  const std::string markup =
      std::string("<span foreground=\"") + color + "\">" + escaped.get() + "</span>";
  gtk_label_set_markup(GTK_LABEL(label), markup.c_str());
}

[[nodiscard]] bool contains_ci(std::string_view haystack, std::string_view needle) {
  if (needle.empty()) return true;
  if (needle.size() > haystack.size()) return false;
  const auto lower = [](char c) {
    const auto uc = static_cast<unsigned char>(c);
    return static_cast<char>(std::tolower(uc));
  };
  const auto it = std::search(haystack.begin(), haystack.end(), needle.begin(), needle.end(),
                              [lower](char a, char b) { return lower(a) == lower(b); });
  return it != haystack.end();
}

}  // namespace

App::App(GtkApplication* application)
    : app_(application), catalog_file_(catalog_path()),
      reports_root_(catalog_file_.parent_path()) {
  dark_ = env_flag("SHIORI_DARK");
  quit_after_load_ = env_flag("SHIORI_QUIT_AFTER_LOAD");
}

App::~App() = default;

std::filesystem::path App::catalog_path() const {
  const std::string configured = env_text("SHIORI_CATALOG");
  if (!configured.empty()) return std::filesystem::path(configured);
  return std::filesystem::path(g_get_home_dir()) / "ai-coding-notes" / "reports" / "catalog.ini";
}

std::string App::resolve_uri(std::string_view url) const {
  if (url.empty()) return {};
  if (url.rfind("http://", 0) == 0 || url.rfind("https://", 0) == 0 ||
      url.rfind("file://", 0) == 0) {
    return std::string(url);
  }
  std::filesystem::path path(url);
  if (path.is_relative()) path = reports_root_ / path;
  if (url.back() == '/' || path.extension().empty()) path /= "index.html";
  std::error_code error;
  const auto canonical = std::filesystem::weakly_canonical(path, error);
  if (!error) path = canonical;
  const GCharPtr uri(g_filename_to_uri(path.c_str(), nullptr, nullptr));
  return uri ? std::string(uri.get()) : std::string();
}

void App::activate() {
  if (window_) {
    gtk_window_present(GTK_WINDOW(window_.get()));
    return;
  }
  build_ui();
  load_catalog();
  refresh_list();

  const std::string open = env_text("SHIORI_OPEN");
  if (!open.empty()) {
    std::stringstream stream(open);
    std::string item;
    while (std::getline(stream, item, ',')) {
      if (item.empty()) continue;
      const auto it = std::find_if(reports_.begin(), reports_.end(),
                                   [&item](const Report& report) { return report.id == item; });
      if (it != reports_.end()) {
        open_report(*it);
        select_report(it->id);
      } else {
        std::filesystem::path path(item);
        if (std::filesystem::exists(path)) {
          const GCharPtr uri(g_filename_to_uri(path.c_str(), nullptr, nullptr));
          if (uri) open_uri(uri.get(), path.filename().string());
        }
      }
    }
  }
  const std::string initial_search = env_text("SHIORI_SEARCH");
  if (!initial_search.empty()) {
    gtk_editable_set_text(GTK_EDITABLE(search_), initial_search.c_str());
  }

  gtk_window_present(GTK_WINDOW(window_.get()));
  if (env_flag("SHIORI_BENCH_STARTUP")) {
    gtk_widget_add_tick_callback(window_.get(), on_first_tick, this, nullptr);
  }
  if (const std::string hold = env_text("SHIORI_HOLD_MS"); !hold.empty()) {
    const int milliseconds = std::atoi(hold.c_str());
    if (milliseconds > 0) g_timeout_add(static_cast<guint>(milliseconds), on_hold_timeout, this);
  }
}

void App::shutdown() {}

void App::build_ui() {
  GObjectPtr<GtkCssProvider> provider(gtk_css_provider_new(), true);
  gtk_css_provider_load_from_string(provider.get(), kCss);
  gtk_style_context_add_provider_for_display(gdk_display_get_default(),
                                             GTK_STYLE_PROVIDER(provider.get()),
                                             GTK_STYLE_PROVIDER_PRIORITY_APPLICATION);

  window_ = GObjectPtr<GtkWidget>(GTK_WIDGET(gtk_application_window_new(app_)), true);
  gtk_window_set_title(GTK_WINDOW(window_.get()), "栞 — Shiori");
  gtk_window_set_default_size(GTK_WINDOW(window_.get()), 1200, 800);
  gtk_widget_add_css_class(window_.get(), "shiori");
  if (dark_) gtk_widget_add_css_class(window_.get(), "dark");

  GtkWidget* header = gtk_header_bar_new();
  gtk_widget_add_css_class(header, "shiori-header");
  gtk_header_bar_set_show_title_buttons(GTK_HEADER_BAR(header), TRUE);

  GtkWidget* brand = gtk_box_new(GTK_ORIENTATION_HORIZONTAL, 10);
  GtkWidget* seal = gtk_label_new("栞");
  gtk_widget_add_css_class(seal, "brand-seal");
  gtk_widget_set_size_request(seal, 36, 32);
  gtk_widget_set_valign(seal, GTK_ALIGN_CENTER);
  gtk_widget_set_halign(seal, GTK_ALIGN_CENTER);
  gtk_box_append(GTK_BOX(brand), seal);
  GtkWidget* words = gtk_box_new(GTK_ORIENTATION_VERTICAL, 0);
  GtkWidget* wordmark = gtk_label_new("SHIORI");
  gtk_widget_add_css_class(wordmark, "wordmark");
  gtk_label_set_xalign(GTK_LABEL(wordmark), 0.0F);
  GtkWidget* wordmark_sub = gtk_label_new("REPORT SHELF / LOCAL FIRST");
  gtk_widget_add_css_class(wordmark_sub, "wordmark-sub");
  gtk_label_set_xalign(GTK_LABEL(wordmark_sub), 0.0F);
  gtk_box_append(GTK_BOX(words), wordmark);
  gtk_box_append(GTK_BOX(words), wordmark_sub);
  gtk_box_append(GTK_BOX(brand), words);
  gtk_header_bar_pack_start(GTK_HEADER_BAR(header), brand);
  gtk_header_bar_set_title_widget(GTK_HEADER_BAR(header), gtk_label_new(""));

  back_button_ = gtk_button_new_with_label("‹");
  gtk_widget_add_css_class(back_button_, "icon-button");
  gtk_button_set_has_frame(GTK_BUTTON(back_button_), FALSE);
  gtk_widget_set_tooltip_text(back_button_, "戻る");
  g_signal_connect(back_button_, "clicked", G_CALLBACK(on_back_clicked), this);
  gtk_header_bar_pack_start(GTK_HEADER_BAR(header), back_button_);

  forward_button_ = gtk_button_new_with_label("›");
  gtk_widget_add_css_class(forward_button_, "icon-button");
  gtk_button_set_has_frame(GTK_BUTTON(forward_button_), FALSE);
  gtk_widget_set_tooltip_text(forward_button_, "進む");
  g_signal_connect(forward_button_, "clicked", G_CALLBACK(on_forward_clicked), this);
  gtk_header_bar_pack_start(GTK_HEADER_BAR(header), forward_button_);

  theme_button_ = gtk_button_new_with_label(dark_ ? "☀" : "☾");
  gtk_widget_add_css_class(theme_button_, "icon-button");
  gtk_button_set_has_frame(GTK_BUTTON(theme_button_), FALSE);
  gtk_widget_set_tooltip_text(theme_button_, "配色を切り替える (Ctrl+Shift+D)");
  g_signal_connect(theme_button_, "clicked", G_CALLBACK(on_theme_clicked), this);
  gtk_header_bar_pack_end(GTK_HEADER_BAR(header), theme_button_);

  external_button_ = gtk_button_new_with_label("↗");
  gtk_widget_add_css_class(external_button_, "icon-button");
  gtk_button_set_has_frame(GTK_BUTTON(external_button_), FALSE);
  gtk_widget_set_tooltip_text(external_button_, "ブラウザで開く");
  g_signal_connect(external_button_, "clicked", G_CALLBACK(on_external_clicked), this);
  gtk_header_bar_pack_end(GTK_HEADER_BAR(header), external_button_);

  GtkWidget* reload_button = gtk_button_new_with_label("↻");
  gtk_widget_add_css_class(reload_button, "icon-button");
  gtk_button_set_has_frame(GTK_BUTTON(reload_button), FALSE);
  gtk_widget_set_tooltip_text(reload_button, "再読み込み (Ctrl+R)");
  g_signal_connect(reload_button, "clicked", G_CALLBACK(on_reload_clicked), this);
  gtk_header_bar_pack_end(GTK_HEADER_BAR(header), reload_button);

  close_button_ = gtk_button_new_with_label("×");
  gtk_widget_add_css_class(close_button_, "icon-button");
  gtk_button_set_has_frame(GTK_BUTTON(close_button_), FALSE);
  gtk_widget_set_tooltip_text(close_button_, "タブを閉じる (Ctrl+W)");
  g_signal_connect(close_button_, "clicked", G_CALLBACK(on_close_clicked), this);
  gtk_header_bar_pack_end(GTK_HEADER_BAR(header), close_button_);

  GtkWidget* new_button = gtk_button_new_with_label("＋");
  gtk_widget_add_css_class(new_button, "icon-button");
  gtk_button_set_has_frame(GTK_BUTTON(new_button), FALSE);
  gtk_widget_set_tooltip_text(new_button, "HTML ファイルを開く (Ctrl+O)");
  g_signal_connect(new_button, "clicked", G_CALLBACK(on_new_clicked), this);
  gtk_header_bar_pack_end(GTK_HEADER_BAR(header), new_button);
  gtk_window_set_titlebar(GTK_WINDOW(window_.get()), header);

  GtkWidget* root = gtk_box_new(GTK_ORIENTATION_VERTICAL, 0);
  gtk_window_set_child(GTK_WINDOW(window_.get()), root);

  paned_ = gtk_paned_new(GTK_ORIENTATION_HORIZONTAL);
  gtk_widget_set_vexpand(paned_, TRUE);
  gtk_box_append(GTK_BOX(root), paned_);

  sidebar_ = gtk_box_new(GTK_ORIENTATION_VERTICAL, 0);
  gtk_widget_add_css_class(sidebar_, "sidebar");
  gtk_widget_set_size_request(sidebar_, 320, -1);

  GtkWidget* side_head = gtk_box_new(GTK_ORIENTATION_HORIZONTAL, 8);
  gtk_widget_set_margin_start(side_head, 16);
  gtk_widget_set_margin_end(side_head, 16);
  gtk_widget_set_margin_top(side_head, 18);
  gtk_widget_set_margin_bottom(side_head, 8);
  GtkWidget* notes_title = gtk_label_new("REPORTS");
  gtk_widget_add_css_class(notes_title, "sidebar-title");
  gtk_label_set_xalign(GTK_LABEL(notes_title), 0.0F);
  gtk_widget_set_hexpand(notes_title, TRUE);
  count_label_ = gtk_label_new("0 レポート");
  gtk_widget_add_css_class(count_label_, "count");
  gtk_label_set_xalign(GTK_LABEL(count_label_), 1.0F);
  gtk_box_append(GTK_BOX(side_head), notes_title);
  gtk_box_append(GTK_BOX(side_head), count_label_);
  gtk_box_append(GTK_BOX(sidebar_), side_head);

  search_ = gtk_search_entry_new();
  gtk_widget_add_css_class(search_, "search");
  gtk_search_entry_set_placeholder_text(GTK_SEARCH_ENTRY(search_), "レポートを検索");
  gtk_widget_set_margin_start(search_, 14);
  gtk_widget_set_margin_end(search_, 14);
  gtk_widget_set_margin_bottom(search_, 8);
  g_signal_connect(search_, "search-changed", G_CALLBACK(on_search_changed), this);
  g_signal_connect(search_, "activate", G_CALLBACK(on_search_activate), this);
  gtk_box_append(GTK_BOX(sidebar_), search_);

  GtkWidget* list_scroll = gtk_scrolled_window_new();
  gtk_widget_set_vexpand(list_scroll, TRUE);
  gtk_scrolled_window_set_policy(GTK_SCROLLED_WINDOW(list_scroll), GTK_POLICY_NEVER,
                                  GTK_POLICY_AUTOMATIC);
  list_ = gtk_list_box_new();
  gtk_widget_add_css_class(list_, "report-list");
  gtk_list_box_set_selection_mode(GTK_LIST_BOX(list_), GTK_SELECTION_SINGLE);
  g_signal_connect(list_, "row-selected", G_CALLBACK(on_row_selected), this);
  GtkWidget* placeholder = gtk_label_new("レポートがありません");
  gtk_widget_add_css_class(placeholder, "placeholder");
  gtk_list_box_set_placeholder(GTK_LIST_BOX(list_), placeholder);
  gtk_scrolled_window_set_child(GTK_SCROLLED_WINDOW(list_scroll), list_);
  gtk_box_append(GTK_BOX(sidebar_), list_scroll);

  GtkWidget* footer = gtk_box_new(GTK_ORIENTATION_VERTICAL, 7);
  gtk_widget_add_css_class(footer, "sidebar-footer");
  GtkWidget* open_button = gtk_button_new_with_label("＋  HTML を開く");
  gtk_widget_add_css_class(open_button, "open-button");
  g_signal_connect(open_button, "clicked", G_CALLBACK(on_new_clicked), this);
  GtkWidget* catalog_button = gtk_button_new_with_label("目録を更新");
  gtk_button_set_has_frame(GTK_BUTTON(catalog_button), FALSE);
  g_signal_connect(catalog_button, "clicked", G_CALLBACK(on_catalog_reload_clicked), this);
  GtkWidget* hint = gtk_label_new("Ctrl+O 開く  ·  Ctrl+W 閉じる  ·  Ctrl+L 検索");
  gtk_widget_add_css_class(hint, "hint");
  gtk_label_set_xalign(GTK_LABEL(hint), 0.0F);
  gtk_box_append(GTK_BOX(footer), open_button);
  gtk_box_append(GTK_BOX(footer), catalog_button);
  gtk_box_append(GTK_BOX(footer), hint);
  gtk_box_append(GTK_BOX(sidebar_), footer);

  GtkWidget* content = gtk_box_new(GTK_ORIENTATION_VERTICAL, 0);
  gtk_widget_add_css_class(content, "content");
  gtk_widget_set_hexpand(content, TRUE);
  gtk_widget_set_vexpand(content, TRUE);
  stack_ = gtk_stack_new();
  gtk_widget_add_css_class(stack_, "stack");
  gtk_widget_set_vexpand(stack_, TRUE);
  gtk_stack_set_transition_type(GTK_STACK(stack_), GTK_STACK_TRANSITION_TYPE_CROSSFADE);

  GtkWidget* welcome = gtk_box_new(GTK_ORIENTATION_VERTICAL, 12);
  gtk_widget_add_css_class(welcome, "welcome");
  gtk_widget_set_valign(welcome, GTK_ALIGN_CENTER);
  gtk_widget_set_halign(welcome, GTK_ALIGN_CENTER);
  GtkWidget* welcome_seal = gtk_label_new("栞");
  gtk_widget_add_css_class(welcome_seal, "welcome-seal");
  gtk_widget_set_halign(welcome_seal, GTK_ALIGN_CENTER);
  gtk_widget_set_valign(welcome_seal, GTK_ALIGN_CENTER);
  gtk_widget_set_size_request(welcome_seal, 88, 88);
  GtkWidget* welcome_title = gtk_label_new("REPORTS, BOUND.");
  gtk_widget_add_css_class(welcome_title, "welcome-title");
  GtkWidget* welcome_sub = gtk_label_new("A LOCAL SHELF FOR HTML REPORTS");
  gtk_widget_add_css_class(welcome_sub, "welcome-sub");
  GtkWidget* welcome_copy = gtk_label_new("左からレポートを選ぶか、HTML ファイルを開いてください。\n"
                                          "画像も音も、ローカルのまま。");
  gtk_widget_add_css_class(welcome_copy, "welcome-copy");
  gtk_label_set_justify(GTK_LABEL(welcome_copy), GTK_JUSTIFY_CENTER);
  welcome_count_ = gtk_label_new("0 レポート");
  gtk_widget_add_css_class(welcome_count_, "welcome-count");
  catalog_path_label_ = gtk_label_new("");
  gtk_widget_add_css_class(catalog_path_label_, "path-label");
  gtk_label_set_ellipsize(GTK_LABEL(catalog_path_label_), PANGO_ELLIPSIZE_MIDDLE);
  gtk_label_set_max_width_chars(GTK_LABEL(catalog_path_label_), 60);
  GtkWidget* welcome_open = gtk_button_new_with_label("HTML ファイルを開く");
  gtk_widget_add_css_class(welcome_open, "open-button");
  g_signal_connect(welcome_open, "clicked", G_CALLBACK(on_new_clicked), this);
  gtk_box_append(GTK_BOX(welcome), welcome_seal);
  gtk_box_append(GTK_BOX(welcome), welcome_sub);
  gtk_box_append(GTK_BOX(welcome), welcome_title);
  gtk_box_append(GTK_BOX(welcome), welcome_copy);
  gtk_box_append(GTK_BOX(welcome), welcome_count_);
  gtk_box_append(GTK_BOX(welcome), welcome_open);
  gtk_box_append(GTK_BOX(welcome), catalog_path_label_);

  notebook_ = gtk_notebook_new();
  gtk_widget_add_css_class(notebook_, "shiori-tabs");
  gtk_notebook_set_scrollable(GTK_NOTEBOOK(notebook_), TRUE);
  gtk_notebook_set_show_border(GTK_NOTEBOOK(notebook_), FALSE);
  g_signal_connect(notebook_, "switch-page", G_CALLBACK(on_notebook_switch), this);

  gtk_stack_add_named(GTK_STACK(stack_), welcome, "welcome");
  gtk_stack_add_named(GTK_STACK(stack_), notebook_, "tabs");
  gtk_stack_set_visible_child_name(GTK_STACK(stack_), "welcome");
  gtk_box_append(GTK_BOX(content), stack_);

  GtkWidget* statusbar = gtk_box_new(GTK_ORIENTATION_HORIZONTAL, 10);
  gtk_widget_add_css_class(statusbar, "statusbar");
  status_label_ = gtk_label_new("準備完了");
  gtk_widget_add_css_class(status_label_, "status-text");
  gtk_label_set_xalign(GTK_LABEL(status_label_), 0.0F);
  gtk_widget_set_hexpand(status_label_, TRUE);
  spinner_ = gtk_spinner_new();
  gtk_widget_add_css_class(spinner_, "status-text");
  gtk_box_append(GTK_BOX(statusbar), status_label_);
  gtk_box_append(GTK_BOX(statusbar), spinner_);
  gtk_box_append(GTK_BOX(content), statusbar);

  gtk_paned_set_start_child(GTK_PANED(paned_), sidebar_);
  gtk_paned_set_end_child(GTK_PANED(paned_), content);
  gtk_paned_set_position(GTK_PANED(paned_), 320);
  gtk_paned_set_resize_start_child(GTK_PANED(paned_), FALSE);
  gtk_paned_set_shrink_start_child(GTK_PANED(paned_), FALSE);

  GtkEventController* keys = gtk_event_controller_key_new();
  g_signal_connect(keys, "key-pressed", G_CALLBACK(on_key_pressed), this);
  gtk_widget_add_controller(window_.get(), keys);

  update_nav();
  set_theme(dark_);
}

void App::load_catalog() {
  reports_.clear();
  GKeyFile* file = g_key_file_new();
  GError* error = nullptr;
  if (!g_key_file_load_from_file(file, catalog_file_.c_str(), G_KEY_FILE_NONE, &error)) {
    if (error != nullptr) g_error_free(error);
    g_key_file_free(file);
    update_status("catalog.ini を読めません");
    return;
  }
  gsize count = 0;
  gchar** groups = g_key_file_get_groups(file, &count);
  for (gsize index = 0; index < count; ++index) {
    const char* group = groups[index];
    if (!g_str_has_prefix(group, "report.")) continue;
    Report report;
    report.id = group + 7;
    report.title = key_string(file, group, "title");
    report.date = key_string(file, group, "date");
    report.kind = key_string(file, group, "kind");
    report.summary = key_string(file, group, "summary");
    report.cover = key_string(file, group, "cover");
    report.tags = key_string(file, group, "tags");
    const std::string url = key_string(file, group, "url");
    report.uri = resolve_uri(url);
    if (!report.uri.empty()) reports_.push_back(std::move(report));
  }
  g_strfreev(groups);
  g_key_file_free(file);

  std::sort(reports_.begin(), reports_.end(), [](const Report& a, const Report& b) {
    if (a.date != b.date) return a.date > b.date;
    return a.title < b.title;
  });
  update_status("目録を読み込みました");
}

void App::refresh_list() {
  if (list_ == nullptr) return;
  refreshing_ = true;
  gtk_list_box_remove_all(GTK_LIST_BOX(list_));
  visible_reports_.clear();

  const char* query_text = gtk_editable_get_text(GTK_EDITABLE(search_));
  const std::string query = query_text == nullptr ? std::string() : std::string(query_text);
  for (const Report& report : reports_) {
    const std::string haystack = report.title + " " + report.summary + " " + report.kind + " " +
                                 report.tags + " " + report.date;
    if (!contains_ci(haystack, query)) continue;
    visible_reports_.push_back(&report);
  }

  for (const Report* report : visible_reports_) {
    GtkWidget* row = gtk_list_box_row_new();
    gtk_widget_add_css_class(row, "report-row");
    GtkWidget* box = gtk_box_new(GTK_ORIENTATION_VERTICAL, 2);
    GtkWidget* meta = gtk_label_new(nullptr);
    gtk_widget_add_css_class(meta, "report-meta");
    gtk_label_set_xalign(GTK_LABEL(meta), 0.0F);
    gtk_label_set_ellipsize(GTK_LABEL(meta), PANGO_ELLIPSIZE_END);
    set_label(meta, report->kind + "  ·  " + report->date, "#8a8170");
    GtkWidget* title = gtk_label_new(nullptr);
    gtk_widget_add_css_class(title, "report-title");
    gtk_label_set_xalign(GTK_LABEL(title), 0.0F);
    gtk_label_set_ellipsize(GTK_LABEL(title), PANGO_ELLIPSIZE_END);
    set_label(title, report->title, "#f4efe4");
    GtkWidget* summary = gtk_label_new(nullptr);
    gtk_widget_add_css_class(summary, "report-summary");
    gtk_label_set_xalign(GTK_LABEL(summary), 0.0F);
    gtk_label_set_wrap(GTK_LABEL(summary), TRUE);
    gtk_label_set_lines(GTK_LABEL(summary), 2);
    gtk_label_set_ellipsize(GTK_LABEL(summary), PANGO_ELLIPSIZE_END);
    set_label(summary, report->summary, "#b3a993");
    gtk_box_append(GTK_BOX(box), meta);
    gtk_box_append(GTK_BOX(box), title);
    gtk_box_append(GTK_BOX(box), summary);
    gtk_list_box_row_set_child(GTK_LIST_BOX_ROW(row), box);
    gtk_list_box_append(GTK_LIST_BOX(list_), row);
  }

  std::string count = std::to_string(visible_reports_.size());
  count += query.empty() ? " レポート" : " 件";
  gtk_label_set_text(GTK_LABEL(count_label_), count.c_str());
  if (welcome_count_ != nullptr) {
    const std::string total = std::to_string(reports_.size()) + " レポート";
    gtk_label_set_text(GTK_LABEL(welcome_count_), total.c_str());
  }
  if (catalog_path_label_ != nullptr) {
    gtk_label_set_text(GTK_LABEL(catalog_path_label_), catalog_file_.c_str());
  }
  refreshing_ = false;
}

void App::open_report(const Report& report) {
  open_uri(report.uri, report.title);
}

WebKitWebView* App::open_uri(std::string_view uri, std::string_view title) {
  if (uri.empty()) return nullptr;
  for (const Tab& tab : tabs_) {
    if (tab.uri == uri) {
      const int page = gtk_notebook_page_num(GTK_NOTEBOOK(notebook_), GTK_WIDGET(tab.view));
      if (page >= 0) gtk_notebook_set_current_page(GTK_NOTEBOOK(notebook_), page);
      gtk_stack_set_visible_child_name(GTK_STACK(stack_), "tabs");
      update_nav();
      return tab.view;
    }
  }
  return add_tab(uri, title, true);
}

WebKitWebView* App::add_tab(std::string_view uri, std::string_view title, bool load) {
  WebKitSettings* settings = webkit_settings_new();
  webkit_settings_set_allow_file_access_from_file_urls(settings, TRUE);
  webkit_settings_set_allow_universal_access_from_file_urls(settings, TRUE);
  webkit_settings_set_enable_page_cache(settings, FALSE);
  webkit_settings_set_enable_developer_extras(settings, FALSE);
  webkit_settings_set_enable_webgl(settings, env_flag("SHIORI_NO_WEBGL") ? FALSE : TRUE);
  webkit_settings_set_enable_media(settings, env_flag("SHIORI_NO_MEDIA") ? FALSE : TRUE);
  webkit_settings_set_enable_javascript(settings, env_flag("SHIORI_NO_JS") ? FALSE : TRUE);
  webkit_settings_set_hardware_acceleration_policy(settings,
                                                   WEBKIT_HARDWARE_ACCELERATION_POLICY_NEVER);
  WebKitWebView* view = WEBKIT_WEB_VIEW(webkit_web_view_new());
  webkit_web_view_set_settings(view, settings);
  if (WebKitWebContext* context = webkit_web_view_get_context(view); context != nullptr) {
    webkit_web_context_set_cache_model(context, WEBKIT_CACHE_MODEL_DOCUMENT_VIEWER);
  }
  g_object_unref(settings);
  gtk_widget_set_hexpand(GTK_WIDGET(view), TRUE);
  gtk_widget_set_vexpand(GTK_WIDGET(view), TRUE);

  GdkRGBA background{};
  if (gdk_rgba_parse(&background, dark_ ? "#1b1914" : "#fffdf7")) {
    webkit_web_view_set_background_color(view, &background);
  }

  GtkWidget* tab_box = gtk_box_new(GTK_ORIENTATION_HORIZONTAL, 6);
  gtk_widget_set_size_request(tab_box, 190, -1);
  GtkWidget* label = gtk_label_new(title.empty() ? "読み込み中" : std::string(title).c_str());
  gtk_widget_add_css_class(label, "tab-label");
  gtk_label_set_ellipsize(GTK_LABEL(label), PANGO_ELLIPSIZE_END);
  gtk_label_set_max_width_chars(GTK_LABEL(label), 26);
  GtkWidget* close = gtk_button_new_with_label("×");
  gtk_widget_add_css_class(close, "tab-close");
  gtk_button_set_has_frame(GTK_BUTTON(close), FALSE);
  gtk_widget_set_tooltip_text(close, "タブを閉じる");
  g_object_set_data(G_OBJECT(close), "shiori-app", this);
  g_object_set_data(G_OBJECT(close), "shiori-view", view);
  g_signal_connect(close, "clicked", G_CALLBACK(on_close_clicked), this);
  gtk_box_append(GTK_BOX(tab_box), label);
  gtk_box_append(GTK_BOX(tab_box), close);

  g_object_set_data(G_OBJECT(view), "shiori-app", this);
  g_object_set_data(G_OBJECT(view), "shiori-label", label);
  g_signal_connect(view, "notify::title", G_CALLBACK(on_title_changed), this);
  g_signal_connect(view, "notify::uri", G_CALLBACK(on_uri_changed), this);
  g_signal_connect(view, "load-changed", G_CALLBACK(on_load_changed), this);
  g_signal_connect(view, "load-failed", G_CALLBACK(on_load_failed), this);
  g_signal_connect(view, "create", G_CALLBACK(on_create), this);

  const int page = gtk_notebook_append_page(GTK_NOTEBOOK(notebook_), GTK_WIDGET(view), tab_box);
  gtk_notebook_set_tab_reorderable(GTK_NOTEBOOK(notebook_), GTK_WIDGET(view), TRUE);
  tabs_.push_back(Tab{view, label, std::string(uri)});
  gtk_notebook_set_current_page(GTK_NOTEBOOK(notebook_), page);
  gtk_stack_set_visible_child_name(GTK_STACK(stack_), "tabs");
  if (load && !uri.empty()) webkit_web_view_load_uri(view, std::string(uri).c_str());
  apply_page_theme(view);
  update_nav();
  return view;
}

void App::close_tab(WebKitWebView* view) {
  if (view == nullptr) return;
  const int page = gtk_notebook_page_num(GTK_NOTEBOOK(notebook_), GTK_WIDGET(view));
  if (page < 0) return;
  gtk_notebook_remove_page(GTK_NOTEBOOK(notebook_), page);
  const auto it = std::find_if(tabs_.begin(), tabs_.end(),
                               [view](const Tab& tab) { return tab.view == view; });
  if (it != tabs_.end()) tabs_.erase(it);
  if (tabs_.empty()) {
    gtk_stack_set_visible_child_name(GTK_STACK(stack_), "welcome");
    update_status("準備完了");
  }
  update_nav();
  update_window_title();
}

void App::close_current_tab() { close_tab(current_view()); }

void App::select_report(std::string_view id) {
  if (list_ == nullptr) return;
  for (std::size_t index = 0; index < visible_reports_.size(); ++index) {
    if (visible_reports_[index]->id != id) continue;
    GtkListBoxRow* row = gtk_list_box_get_row_at_index(GTK_LIST_BOX(list_),
                                                        static_cast<int>(index));
    if (row == nullptr) return;
    refreshing_ = true;
    gtk_list_box_select_row(GTK_LIST_BOX(list_), row);
    refreshing_ = false;
    return;
  }
}

void App::set_theme(bool dark) {
  dark_ = dark;
  if (window_) {
    if (dark_) {
      gtk_widget_add_css_class(window_.get(), "dark");
    } else {
      gtk_widget_remove_css_class(window_.get(), "dark");
    }
  }
  if (theme_button_ != nullptr) {
    gtk_button_set_label(GTK_BUTTON(theme_button_), dark_ ? "☀" : "☾");
  }
  if (GtkSettings* settings = gtk_settings_get_default(); settings != nullptr) {
    g_object_set(settings, "gtk-application-prefer-dark-theme", dark_ ? TRUE : FALSE, nullptr);
  }
  apply_theme_to_all();
}

void App::apply_page_theme(WebKitWebView* view) {
  if (view == nullptr) return;
  GdkRGBA background{};
  if (gdk_rgba_parse(&background, dark_ ? "#1b1914" : "#fffdf7")) {
    webkit_web_view_set_background_color(view, &background);
  }
  const char* script = dark_
                           ? "document.documentElement.style.colorScheme='dark';"
                             "document.documentElement.dataset.theme='dark';"
                           : "document.documentElement.style.colorScheme='light';"
                             "document.documentElement.dataset.theme='light';";
  webkit_web_view_evaluate_javascript(view, script, -1, nullptr, nullptr, nullptr, nullptr,
                                       nullptr);
}

void App::apply_theme_to_all() {
  for (const Tab& tab : tabs_) apply_page_theme(tab.view);
}

void App::update_nav() {
  WebKitWebView* view = current_view();
  const bool has_view = view != nullptr;
  if (back_button_ != nullptr) {
    gtk_widget_set_sensitive(back_button_, has_view && webkit_web_view_can_go_back(view));
  }
  if (forward_button_ != nullptr) {
    gtk_widget_set_sensitive(forward_button_, has_view && webkit_web_view_can_go_forward(view));
  }
  if (external_button_ != nullptr) gtk_widget_set_sensitive(external_button_, has_view);
  if (close_button_ != nullptr) gtk_widget_set_sensitive(close_button_, has_view);
}

void App::update_status(std::string_view text) {
  if (status_label_ != nullptr) {
    gtk_label_set_text(GTK_LABEL(status_label_), std::string(text).c_str());
  }
}

void App::update_window_title() {
  WebKitWebView* view = current_view();
  if (view == nullptr) {
    gtk_window_set_title(GTK_WINDOW(window_.get()), "栞 — Shiori");
    return;
  }
  const char* title = webkit_web_view_get_title(view);
  if (title == nullptr || *title == '\0') title = "栞 — Shiori";
  gtk_window_set_title(GTK_WINDOW(window_.get()), title);
}

WebKitWebView* App::current_view() const {
  if (notebook_ == nullptr) return nullptr;
  const int page = gtk_notebook_get_current_page(GTK_NOTEBOOK(notebook_));
  if (page < 0) return nullptr;
  return WEBKIT_WEB_VIEW(gtk_notebook_get_nth_page(GTK_NOTEBOOK(notebook_), page));
}

App::Tab* App::find_tab(WebKitWebView* view) {
  for (Tab& tab : tabs_) {
    if (tab.view == view) return &tab;
  }
  return nullptr;
}

std::string App::current_uri() const {
  WebKitWebView* view = current_view();
  if (view == nullptr) return {};
  const char* uri = webkit_web_view_get_uri(view);
  return uri == nullptr ? std::string() : std::string(uri);
}

void App::open_file_dialog() {
  GtkFileDialog* dialog = gtk_file_dialog_new();
  gtk_file_dialog_set_title(dialog, "HTML を開く");
  GtkFileFilter* filter = gtk_file_filter_new();
  gtk_file_filter_set_name(filter, "HTML");
  gtk_file_filter_add_pattern(filter, "*.html");
  gtk_file_filter_add_pattern(filter, "*.htm");
  GListStore* filters = g_list_store_new(GTK_TYPE_FILE_FILTER);
  g_list_store_append(filters, filter);
  gtk_file_dialog_set_filters(dialog, G_LIST_MODEL(filters));
  g_object_unref(filters);
  g_object_unref(filter);
  GFile* folder = g_file_new_for_path(reports_root_.c_str());
  gtk_file_dialog_set_initial_folder(dialog, folder);
  g_object_unref(folder);
  gtk_file_dialog_open(dialog, GTK_WINDOW(window_.get()), nullptr, on_file_chosen, this);
  g_object_unref(dialog);
}

void App::open_external() {
  const std::string uri = current_uri();
  if (uri.empty()) return;
  g_app_info_launch_default_for_uri(uri.c_str(), nullptr, nullptr);
}

void App::reload_current() {
  if (WebKitWebView* view = current_view(); view != nullptr) webkit_web_view_reload(view);
}

void App::reload_catalog() {
  load_catalog();
  refresh_list();
  update_status("目録を更新しました");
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

void App::on_new_clicked(GtkButton* button, gpointer data) {
  (void)button;
  static_cast<App*>(data)->open_file_dialog();
}

void App::on_reload_clicked(GtkButton* button, gpointer data) {
  (void)button;
  static_cast<App*>(data)->reload_current();
}

void App::on_external_clicked(GtkButton* button, gpointer data) {
  (void)button;
  static_cast<App*>(data)->open_external();
}

void App::on_theme_clicked(GtkButton* button, gpointer data) {
  (void)button;
  App* app = static_cast<App*>(data);
  app->set_theme(!app->dark_);
}

void App::on_back_clicked(GtkButton* button, gpointer data) {
  (void)button;
  App* app = static_cast<App*>(data);
  if (WebKitWebView* view = app->current_view(); view != nullptr) webkit_web_view_go_back(view);
}

void App::on_forward_clicked(GtkButton* button, gpointer data) {
  (void)button;
  App* app = static_cast<App*>(data);
  if (WebKitWebView* view = app->current_view(); view != nullptr) {
    webkit_web_view_go_forward(view);
  }
}

void App::on_close_clicked(GtkButton* button, gpointer data) {
  App* app = static_cast<App*>(data);
  auto* view = static_cast<WebKitWebView*>(g_object_get_data(G_OBJECT(button), "shiori-view"));
  if (view != nullptr) {
    app->close_tab(view);
  } else {
    app->close_current_tab();
  }
}

void App::on_catalog_reload_clicked(GtkButton* button, gpointer data) {
  (void)button;
  static_cast<App*>(data)->reload_catalog();
}

void App::on_search_changed(GtkSearchEntry* entry, gpointer data) {
  (void)entry;
  static_cast<App*>(data)->refresh_list();
}

void App::on_search_activate(GtkSearchEntry* entry, gpointer data) {
  (void)entry;
  App* app = static_cast<App*>(data);
  if (!app->visible_reports_.empty()) app->open_report(*app->visible_reports_.front());
}

void App::on_row_selected(GtkListBox* box, GtkListBoxRow* row, gpointer data) {
  (void)box;
  App* app = static_cast<App*>(data);
  if (app->refreshing_ || row == nullptr) return;
  const int index = gtk_list_box_row_get_index(row);
  if (index < 0 || static_cast<std::size_t>(index) >= app->visible_reports_.size()) return;
  app->open_report(*app->visible_reports_[static_cast<std::size_t>(index)]);
}

void App::on_notebook_switch(GtkNotebook* notebook, GtkWidget* page, guint page_num,
                             gpointer data) {
  (void)notebook;
  (void)page;
  (void)page_num;
  App* app = static_cast<App*>(data);
  app->update_nav();
  app->update_window_title();
}

void App::on_title_changed(GObject* object, GParamSpec* spec, gpointer data) {
  (void)spec;
  App* app = static_cast<App*>(data);
  auto* view = WEBKIT_WEB_VIEW(object);
  GtkWidget* label = GTK_WIDGET(g_object_get_data(G_OBJECT(view), "shiori-label"));
  const char* title = webkit_web_view_get_title(view);
  if (label != nullptr) {
    gtk_label_set_text(GTK_LABEL(label), title != nullptr && *title != '\0' ? title : "無題");
  }
  if (view == app->current_view()) app->update_window_title();
}

void App::on_uri_changed(GObject* object, GParamSpec* spec, gpointer data) {
  (void)spec;
  App* app = static_cast<App*>(data);
  auto* view = WEBKIT_WEB_VIEW(object);
  Tab* tab = app->find_tab(view);
  if (tab == nullptr) return;
  const char* uri = webkit_web_view_get_uri(view);
  if (uri != nullptr) tab->uri = uri;
  if (view == app->current_view()) {
    app->update_nav();
    app->update_window_title();
  }
}

void App::on_load_changed(WebKitWebView* view, WebKitLoadEvent event, gpointer data) {
  App* app = static_cast<App*>(data);
  switch (event) {
    case WEBKIT_LOAD_STARTED:
      gtk_spinner_start(GTK_SPINNER(app->spinner_));
      app->update_status("読み込み中…");
      break;
    case WEBKIT_LOAD_COMMITTED:
      app->update_status("表示中…");
      break;
    case WEBKIT_LOAD_FINISHED:
      gtk_spinner_stop(GTK_SPINNER(app->spinner_));
      app->update_status("完了");
      app->apply_page_theme(view);
      app->update_nav();
      app->update_window_title();
      if (app->quit_after_load_) g_application_quit(G_APPLICATION(app->app_));
      break;
    default:
      break;
  }
}

gboolean App::on_load_failed(WebKitWebView* view, WebKitLoadEvent event, const gchar* failing_uri,
                             GError* error, gpointer data) {
  (void)view;
  (void)event;
  (void)failing_uri;
  App* app = static_cast<App*>(data);
  gtk_spinner_stop(GTK_SPINNER(app->spinner_));
  app->update_status(error != nullptr ? error->message : "読み込めません");
  return FALSE;
}

GtkWidget* App::on_create(WebKitWebView* view, WebKitNavigationAction* action, gpointer data) {
  (void)view;
  (void)action;
  App* app = static_cast<App*>(data);
  WebKitWebView* created = app->add_tab("", "読み込み中", false);
  return GTK_WIDGET(created);
}

void App::on_file_chosen(GObject* source, GAsyncResult* result, gpointer data) {
  App* app = static_cast<App*>(data);
  GError* error = nullptr;
  GFile* file = gtk_file_dialog_open_finish(GTK_FILE_DIALOG(source), result, &error);
  if (error != nullptr) {
    g_error_free(error);
    return;
  }
  if (file != nullptr) {
    char* uri = g_file_get_uri(file);
    char* name = g_file_get_basename(file);
    if (uri != nullptr) app->open_uri(uri, name != nullptr ? name : "HTML");
    g_free(uri);
    g_free(name);
    g_object_unref(file);
  }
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
    app->set_theme(!app->dark_);
    return TRUE;
  }
  if (ctrl && lower == GDK_KEY_o) {
    app->open_file_dialog();
    return TRUE;
  }
  if (ctrl && lower == GDK_KEY_w) {
    app->close_current_tab();
    return TRUE;
  }
  if (ctrl && lower == GDK_KEY_r) {
    app->reload_current();
    return TRUE;
  }
  if (ctrl && lower == GDK_KEY_l) {
    app->focus_search();
    return TRUE;
  }
  if (ctrl && lower == GDK_KEY_q) {
    g_application_quit(G_APPLICATION(app->app_));
    return TRUE;
  }
  if (keyval == GDK_KEY_F5) {
    app->reload_current();
    return TRUE;
  }
  return FALSE;
}

gboolean App::on_first_tick(GtkWidget* widget, GdkFrameClock* clock, gpointer data) {
  (void)widget;
  (void)clock;
  App* app = static_cast<App*>(data);
  g_application_quit(G_APPLICATION(app->app_));
  return G_SOURCE_REMOVE;
}

gboolean App::on_hold_timeout(gpointer data) {
  App* app = static_cast<App*>(data);
  g_application_quit(G_APPLICATION(app->app_));
  return G_SOURCE_REMOVE;
}

}  // namespace shiori
