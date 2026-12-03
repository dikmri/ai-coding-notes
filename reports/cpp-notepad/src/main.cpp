#include <gtk/gtk.h>

#include "app.hpp"
#include "gtk_raii.hpp"

int main(int argc, char** argv) {
  // A notepad has no animation. Cairo avoids the GL driver's memory cost and
  // starts faster on this machine; an explicit environment value still wins.
  if (g_getenv("GSK_RENDERER") == nullptr) g_setenv("GSK_RENDERER", "cairo", TRUE);

  sumi::GObjectPtr<GtkApplication> application(
      gtk_application_new("dev.dikmri.Sumi", G_APPLICATION_DEFAULT_FLAGS), false);
  if (!application) return 1;

  sumi::App app(application.get());
  g_signal_connect(application.get(), "activate", G_CALLBACK(sumi::App::on_activate), &app);
  g_signal_connect(application.get(), "shutdown", G_CALLBACK(sumi::App::on_shutdown), &app);

  const int status = g_application_run(G_APPLICATION(application.get()), argc, argv);
  return status;
}
