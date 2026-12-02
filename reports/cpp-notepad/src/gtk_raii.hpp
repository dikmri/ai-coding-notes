#pragma once

#include <gtk/gtk.h>

#include <memory>
#include <string>
#include <utility>

namespace sumi {

// A single owner for a GObject reference. Construct with sink=true for a
// floating reference returned by gtk_*_new(); construct with sink=false when
// taking a reference returned by g_object_ref().
template <typename T>
class GObjectPtr {
 public:
  GObjectPtr() noexcept = default;

  explicit GObjectPtr(T* object, bool sink) noexcept : object_(object) {
    if (object_ != nullptr && sink) g_object_ref_sink(object_);
  }

  ~GObjectPtr() { reset(); }

  GObjectPtr(const GObjectPtr&) = delete;
  GObjectPtr& operator=(const GObjectPtr&) = delete;

  GObjectPtr(GObjectPtr&& other) noexcept : object_(std::exchange(other.object_, nullptr)) {}

  GObjectPtr& operator=(GObjectPtr&& other) noexcept {
    if (this != &other) {
      reset(std::exchange(other.object_, nullptr));
    }
    return *this;
  }

  [[nodiscard]] T* get() const noexcept { return object_; }
  [[nodiscard]] T* release() noexcept { return std::exchange(object_, nullptr); }
  [[nodiscard]] explicit operator bool() const noexcept { return object_ != nullptr; }

  void reset(T* object = nullptr) noexcept {
    if (object_ != nullptr) g_object_unref(object_);
    object_ = object;
  }

 private:
  T* object_ = nullptr;
};

struct GFree {
  void operator()(char* text) const noexcept { g_free(text); }
};

using GCharPtr = std::unique_ptr<char, GFree>;

[[nodiscard]] inline std::string take_gchar(char* text) {
  const GCharPtr holder(text);
  return holder ? std::string(holder.get()) : std::string();
}

}  // namespace sumi
