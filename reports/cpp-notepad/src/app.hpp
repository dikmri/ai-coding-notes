#pragma once

#include <gtk/gtk.h>

#include <string>
#include <string_view>
#include <unordered_map>

#include "gtk_raii.hpp"
#include "note_store.hpp"

namespace sumi {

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
  struct RowWidgets {
    GtkWidget* row = nullptr;
    GtkWidget* title = nullptr;
    GtkWidget* preview = nullptr;
    GtkWidget* age = nullptr;
  };

  void build_ui();
  void apply_theme();
  void refresh_list();
  void update_row(const Note& note);
  void load_note(std::string_view id);
  void save_current();
  void schedule_save();
  void update_counts(std::string_view text);
  void set_status(std::string_view text);
  void new_note();
  void delete_current();
  void toggle_theme();
  void toggle_focus();
  void focus_search();
  [[nodiscard]] std::string current_text() const;

  static gboolean on_close_request(GtkWindow* window, gpointer data);
  static void on_new_clicked(GtkButton* button, gpointer data);
  static void on_delete_clicked(GtkButton* button, gpointer data);
  static void on_theme_clicked(GtkButton* button, gpointer data);
  static void on_focus_clicked(GtkButton* button, gpointer data);
  static void on_row_selected(GtkListBox* box, GtkListBoxRow* row, gpointer data);
  static void on_search_changed(GtkSearchEntry* entry, gpointer data);
  static void on_text_changed(GtkTextBuffer* buffer, gpointer data);
  static gboolean on_key_pressed(GtkEventControllerKey* controller, guint keyval,
                                 guint keycode, GdkModifierType state, gpointer data);
  static gboolean on_save_timeout(gpointer data);
  static gboolean on_hold_timeout(gpointer data);
  static gboolean on_first_tick(GtkWidget* widget, GdkFrameClock* clock, gpointer data);
  static void on_delete_chosen(GObject* source, GAsyncResult* result, gpointer data);

  GtkApplication* app_ = nullptr;
  NoteStore store_;
  GObjectPtr<GtkWidget> window_;
  GtkWidget* paned_ = nullptr;
  GtkWidget* sidebar_ = nullptr;
  GtkWidget* list_ = nullptr;
  GtkWidget* search_ = nullptr;
  GtkWidget* count_label_ = nullptr;
  GtkWidget* doc_title_ = nullptr;
  GtkWidget* doc_meta_ = nullptr;
  GtkWidget* text_view_ = nullptr;
  GtkTextBuffer* buffer_ = nullptr;
  GtkWidget* chars_label_ = nullptr;
  GtkWidget* status_label_ = nullptr;
  GtkWidget* theme_button_ = nullptr;
  GtkWidget* focus_button_ = nullptr;
  std::unordered_map<std::string, RowWidgets> rows_;
  std::string current_id_;
  std::string pending_delete_id_;
  guint save_source_ = 0;
  bool loading_ = false;
  bool refreshing_ = false;
  bool dirty_ = false;
  bool dark_ = false;
  bool focus_ = false;
};

}  // namespace sumi
