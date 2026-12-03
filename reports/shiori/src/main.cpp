#include <gtk/gtk.h>

#include "app.hpp"
#include "gtk_raii.hpp"

int main(int argc, char** argv) {
  if (g_getenv("WEBKIT_DISABLE_COMPOSITING_MODE") == nullptr) {
    g_setenv("WEBKIT_DISABLE_COMPOSITING_MODE", "1", TRUE);
  }
  if (g_getenv("WEBKIT_DISABLE_DMABUF_RENDERER") == nullptr) {
    g_setenv("WEBKIT_DISABLE_DMABUF_RENDERER", "1", TRUE);
  }

  shiori::GObjectPtr<GtkApplication> application(
      gtk_application_new("dev.dikmri.Shiori", G_APPLICATION_DEFAULT_FLAGS), false);
  if (!application) return 1;

  shiori::App app(application.get());
  g_signal_connect(application.get(), "activate", G_CALLBACK(shiori::App::on_activate), &app);
  g_signal_connect(application.get(), "shutdown", G_CALLBACK(shiori::App::on_shutdown), &app);

  return g_application_run(G_APPLICATION(application.get()), argc, argv);
}
