#include <gtk/gtk.h>
#include <webkit/webkit.h>

#include <unistd.h>

#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <string>
#include <vector>

namespace {

struct Bench {
  GtkWidget* window = nullptr;
  WebKitWebView* view = nullptr;
  GtkApplication* app = nullptr;
  std::string uri;
  WebKitHardwareAccelerationPolicy policy = WEBKIT_HARDWARE_ACCELERATION_POLICY_ALWAYS;
  int seconds = 6;
  guint finish_source = 0;
  bool sampling = false;
};

const char* kSampleJs = R"JS(
(() => {
  window.__samples = [];
  window.__events = {wheel: 0, scroll: 0, key: 0, down: 0};
  addEventListener('wheel', () => window.__events.wheel++, {passive: true});
  addEventListener('scroll', () => window.__events.scroll++, {passive: true});
  addEventListener('keydown', () => window.__events.key++, {passive: true});
  addEventListener('mousedown', () => window.__events.down++, {passive: true});
  let last = performance.now();
  function tick(t) {
    window.__samples.push([t, window.scrollY]);
    last = t;
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
  return 'ok';
})()
)JS";

const char* kReportJs = R"JS(
(() => {
  const s = window.__samples || [];
  const out = {frames: s.length, changes: 0, runs: [], moveGaps: [], stallFrames: 0,
               events: window.__events, scrollY: window.scrollY,
               docHeight: document.scrollingElement.scrollHeight,
               innerHeight: window.innerHeight,
               active: document.activeElement ? document.activeElement.tagName : 'none'};
  let prevY = null;
  let prevT = null;
  let run = 0;
  let lastMoveT = null;
  for (const [t, y] of s) {
    if (prevT !== null) {
      const dt = t - prevT;
      if (dt > 20) out.stallFrames++;
    }
    if (prevY !== null) {
      const dy = y - prevY;
      if (dy !== 0) {
        out.changes++;
        run++;
        if (lastMoveT !== null) out.moveGaps.push(t - lastMoveT);
        lastMoveT = t;
      } else if (run > 0) {
        out.runs.push(run);
        run = 0;
      }
    }
    prevY = y;
    prevT = t;
  }
  if (run > 0) out.runs.push(run);
  const q = (arr, p) => {
    if (!arr.length) return 0;
    const a = arr.slice().sort((x, y) => x - y);
    return a[Math.floor(p * (a.length - 1))];
  };
  out.runP50 = q(out.runs, 0.5);
  out.runMax = out.runs.length ? Math.max(...out.runs) : 0;
  out.gapP50 = q(out.moveGaps, 0.5);
  out.gapP95 = q(out.moveGaps, 0.95);
  out.gapMax = out.moveGaps.length ? Math.max(...out.moveGaps) : 0;
  delete out.moveGaps;
  return JSON.stringify(out);
})()
)JS";

void on_report(GObject* source, GAsyncResult* result, gpointer data) {
  auto* bench = static_cast<Bench*>(data);
  GError* error = nullptr;
  JSCValue* value = webkit_web_view_evaluate_javascript_finish(WEBKIT_WEB_VIEW(source), result,
                                                               &error);
  if (error != nullptr) {
    std::printf("JS-ERROR %s\n", error->message);
    g_error_free(error);
  } else if (value != nullptr) {
    char* text = jsc_value_to_string(value);
    std::printf("RESULT %s\n", text != nullptr ? text : "(null)");
    g_free(text);
    g_object_unref(value);
  }
  std::fflush(stdout);
  g_application_quit(G_APPLICATION(bench->app));
}

gboolean on_finish(gpointer data) {
  auto* bench = static_cast<Bench*>(data);
  bench->finish_source = 0;
  webkit_web_view_evaluate_javascript(bench->view, kReportJs, -1, nullptr,
                                       nullptr, nullptr, on_report, bench);
  return G_SOURCE_REMOVE;
}

void on_load_changed(WebKitWebView* view, WebKitLoadEvent event, gpointer data) {
  if (event != WEBKIT_LOAD_FINISHED) return;
  auto* bench = static_cast<Bench*>(data);
  webkit_web_view_evaluate_javascript(view, kSampleJs, -1, nullptr, nullptr, nullptr, nullptr,
                                       nullptr);
  bench->sampling = true;
  std::printf("READY pid=%d\n", static_cast<int>(getpid()));
  std::fflush(stdout);
  bench->finish_source = g_timeout_add(static_cast<guint>(bench->seconds * 1000), on_finish, bench);
}

void on_activate(GtkApplication* app, gpointer data) {
  auto* bench = static_cast<Bench*>(data);
  bench->app = app;
  GtkWidget* window = gtk_application_window_new(app);
  bench->window = window;
  gtk_window_set_default_size(GTK_WINDOW(window), 1200, 800);
  WebKitWebView* view = WEBKIT_WEB_VIEW(webkit_web_view_new());
  bench->view = view;
  WebKitSettings* settings = webkit_settings_new();
  webkit_settings_set_allow_file_access_from_file_urls(settings, TRUE);
  webkit_settings_set_allow_universal_access_from_file_urls(settings, TRUE);
  webkit_settings_set_enable_page_cache(settings, FALSE);
  webkit_settings_set_enable_webgl(settings, FALSE);
  webkit_settings_set_enable_media(settings, FALSE);
  webkit_settings_set_enable_smooth_scrolling(settings, TRUE);
  webkit_settings_set_hardware_acceleration_policy(settings, bench->policy);
  webkit_web_view_set_settings(view, settings);
  g_object_unref(settings);
  gtk_window_set_child(GTK_WINDOW(window), GTK_WIDGET(view));
  g_signal_connect(view, "load-changed", G_CALLBACK(on_load_changed), bench);
  gtk_window_present(GTK_WINDOW(window));
  gchar* uri = g_filename_to_uri(bench->uri.c_str(), nullptr, nullptr);
  webkit_web_view_load_uri(view, uri != nullptr ? uri : bench->uri.c_str());
  g_free(uri);
}

}  // namespace

int main(int argc, char** argv) {
  if (argc < 3) {
    std::fprintf(stderr, "usage: scrollinput <never|always> <html-path> [seconds]\n");
    return 2;
  }
  Bench bench;
  bench.seconds = argc > 3 ? std::atoi(argv[3]) : 8;
  const std::string policy = argv[1];
  if (policy == "never") {
    bench.policy = WEBKIT_HARDWARE_ACCELERATION_POLICY_NEVER;
  } else if (policy == "always") {
    bench.policy = WEBKIT_HARDWARE_ACCELERATION_POLICY_ALWAYS;
  } else {
    return 2;
  }
  bench.uri = argv[2];
  GtkApplication* app = gtk_application_new("dev.shiori.scrollinput", G_APPLICATION_DEFAULT_FLAGS);
  g_signal_connect(app, "activate", G_CALLBACK(on_activate), &bench);
  return g_application_run(G_APPLICATION(app), 0, nullptr);
}
