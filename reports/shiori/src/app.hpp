#pragma once

#include <gtk/gtk.h>
#include <webkit/webkit.h>

#include <filesystem>
#include <string>
#include <string_view>
#include <vector>

#include "gtk_raii.hpp"

namespace shiori {

class App {
 public:
  explicit App(GtkApplication* application);
  ~App();

  App(const App&) = delete;
  App& operator=(const App&) = delete;

  void activate();
  void shutdown();

  static void on_activate(GtkApplication* application, gpointer data);
  static void on_shutdown(GtkApplication* application, gpointer data);

 private:
  struct Report {
    std::string id;
    std::string title;
    std::string date;
    std::string kind;
    std::string summary;
    std::string uri;
    std::string cover;
    std::string tags;
  };

  struct Tab {
    WebKitWebView* view = nullptr;
    GtkWidget* title_label = nullptr;
    std::string uri;
  };

  void build_ui();
  void load_catalog();
  void refresh_list();
  void open_report(const Report& report);
  WebKitWebView* open_uri(std::string_view uri, std::string_view title);
  WebKitWebView* add_tab(std::string_view uri, std::string_view title, bool load);
  void close_tab(WebKitWebView* view);
  void close_current_tab();
  void select_report(std::string_view id);
  void set_theme(bool dark);
  void apply_page_theme(WebKitWebView* view);
  void apply_theme_to_all();
  void update_nav();
  void update_status(std::string_view text);
  void update_window_title();
  void open_file_dialog();
  void open_external();
  void reload_current();
  void reload_catalog();
  void focus_search();
  [[nodiscard]] WebKitWebView* current_view() const;
  [[nodiscard]] Tab* find_tab(WebKitWebView* view);
  [[nodiscard]] std::string current_uri() const;
  [[nodiscard]] std::filesystem::path catalog_path() const;
  [[nodiscard]] std::string resolve_uri(std::string_view url) const;

  static void on_new_clicked(GtkButton* button, gpointer data);
  static void on_reload_clicked(GtkButton* button, gpointer data);
  static void on_external_clicked(GtkButton* button, gpointer data);
  static void on_theme_clicked(GtkButton* button, gpointer data);
  static void on_back_clicked(GtkButton* button, gpointer data);
  static void on_forward_clicked(GtkButton* button, gpointer data);
  static void on_close_clicked(GtkButton* button, gpointer data);
  static void on_search_changed(GtkSearchEntry* entry, gpointer data);
  static void on_search_activate(GtkSearchEntry* entry, gpointer data);
  static void on_row_selected(GtkListBox* box, GtkListBoxRow* row, gpointer data);
  static void on_notebook_switch(GtkNotebook* notebook, GtkWidget* page, guint page_num,
                                 gpointer data);
  static void on_title_changed(GObject* object, GParamSpec* spec, gpointer data);
  static void on_uri_changed(GObject* object, GParamSpec* spec, gpointer data);
  static void on_load_changed(WebKitWebView* view, WebKitLoadEvent event, gpointer data);
  static gboolean on_load_failed(WebKitWebView* view, WebKitLoadEvent event,
                                 const gchar* failing_uri, GError* error, gpointer data);
  static GtkWidget* on_create(WebKitWebView* view, WebKitNavigationAction* action, gpointer data);
  static void on_file_chosen(GObject* source, GAsyncResult* result, gpointer data);
  static gboolean on_key_pressed(GtkEventControllerKey* controller, guint keyval, guint keycode,
                                 GdkModifierType state, gpointer data);
  static gboolean on_first_tick(GtkWidget* widget, GdkFrameClock* clock, gpointer data);
  static gboolean on_hold_timeout(gpointer data);
  static void on_catalog_reload_clicked(GtkButton* button, gpointer data);

  GtkApplication* app_ = nullptr;
  GObjectPtr<GtkWidget> window_;
  GtkWidget* paned_ = nullptr;
  GtkWidget* sidebar_ = nullptr;
  GtkWidget* list_ = nullptr;
  GtkWidget* search_ = nullptr;
  GtkWidget* count_label_ = nullptr;
  GtkWidget* stack_ = nullptr;
  GtkWidget* notebook_ = nullptr;
  GtkWidget* welcome_count_ = nullptr;
  GtkWidget* status_label_ = nullptr;
  GtkWidget* spinner_ = nullptr;
  GtkWidget* back_button_ = nullptr;
  GtkWidget* forward_button_ = nullptr;
  GtkWidget* external_button_ = nullptr;
  GtkWidget* close_button_ = nullptr;
  GtkWidget* theme_button_ = nullptr;
  GtkWidget* catalog_path_label_ = nullptr;
  std::vector<Report> reports_;
  std::vector<const Report*> visible_reports_;
  std::vector<Tab> tabs_;
  std::filesystem::path catalog_file_;
  std::filesystem::path reports_root_;
  bool dark_ = false;
  bool refreshing_ = false;
  bool quit_after_load_ = false;
};

}  // namespace shiori
