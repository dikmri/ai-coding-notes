#include "note_store.hpp"

#include <algorithm>
#include <array>
#include <chrono>
#include <cctype>
#include <cstdio>
#include <ctime>
#include <fstream>
#include <iterator>
#include <random>
#include <system_error>
#include <utility>

namespace sumi {
namespace {

constexpr std::size_t kTitleBytes = 64;
constexpr std::size_t kPreviewBytes = 88;

[[nodiscard]] bool ascii_space(char c) noexcept {
  return c == ' ' || c == '\t' || c == '\r' || c == '\n' || c == '\f' || c == '\v';
}

[[nodiscard]] std::string_view trim(std::string_view text) noexcept {
  while (!text.empty() && ascii_space(text.front())) text.remove_prefix(1);
  while (!text.empty() && ascii_space(text.back())) text.remove_suffix(1);
  return text;
}

// Cut at a UTF-8 code point boundary. Never returns invalid UTF-8.
[[nodiscard]] std::string truncate_utf8(std::string_view text, std::size_t max_bytes) {
  if (text.size() <= max_bytes) return std::string(text);
  std::size_t cut = max_bytes;
  while (cut > 0 && (static_cast<unsigned char>(text[cut]) & 0xC0U) == 0x80U) --cut;
  std::string out(text.substr(0, cut));
  out += "…";
  return out;
}

[[nodiscard]] std::string collapse_spaces(std::string_view text) {
  std::string out;
  out.reserve(text.size());
  bool pending_space = false;
  for (const char c : text) {
    if (ascii_space(c)) {
      pending_space = !out.empty();
      continue;
    }
    if (pending_space) out.push_back(' ');
    pending_space = false;
    out.push_back(c);
  }
  return out;
}

[[nodiscard]] char ascii_lower(char c) noexcept {
  const auto uc = static_cast<unsigned char>(c);
  return static_cast<char>(std::tolower(uc));
}

[[nodiscard]] bool contains_ascii_case_insensitive(std::string_view haystack,
                                                   std::string_view needle) noexcept {
  if (needle.empty()) return true;
  if (needle.size() > haystack.size()) return false;
  const auto it = std::search(haystack.begin(), haystack.end(), needle.begin(), needle.end(),
                              [](char a, char b) { return ascii_lower(a) == ascii_lower(b); });
  return it != haystack.end();
}

[[nodiscard]] std::string first_nonempty_line(std::string_view body,
                                              std::string_view* rest) {
  std::size_t pos = 0;
  while (pos <= body.size()) {
    const std::size_t end = body.find('\n', pos);
    const std::size_t stop = end == std::string_view::npos ? body.size() : end;
    const std::string_view line = trim(body.substr(pos, stop - pos));
    if (!line.empty()) {
      if (rest != nullptr) *rest = body.substr(stop);
      return std::string(line);
    }
    if (stop == body.size()) break;
    pos = stop + 1;
  }
  if (rest != nullptr) *rest = {};
  return {};
}

}  // namespace

std::string Note::title() const { return NoteStore::make_title(body); }

std::string Note::preview() const { return NoteStore::make_preview(body); }

std::string Note::age() const { return NoteStore::make_age(modified); }

NoteStore::NoteStore(std::filesystem::path root) : root_(std::move(root)) {}

bool NoteStore::load() {
  std::error_code ec;
  std::filesystem::create_directories(root_, ec);
  if (ec) return false;

  notes_.clear();
  std::filesystem::directory_iterator it(root_, ec);
  if (ec) return false;
  const std::filesystem::directory_iterator end;
  for (; it != end; it.increment(ec)) {
    if (ec) break;
    const std::filesystem::directory_entry& entry = *it;
    std::error_code entry_ec;
    if (!entry.is_regular_file(entry_ec) || entry_ec) continue;
    if (entry.path().extension() != ".md") continue;
    const std::string id = entry.path().stem().string();
    if (!valid_id(id)) continue;

    std::ifstream in(entry.path(), std::ios::binary);
    if (!in) continue;
    std::string body((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
    if (!in.good() && !in.eof()) continue;

    std::error_code time_ec;
    auto modified = std::filesystem::last_write_time(entry.path(), time_ec);
    if (time_ec) modified = std::filesystem::file_time_type::clock::now();
    notes_.push_back(Note{id, std::move(body), modified});
  }
  if (ec) return false;

  std::sort(notes_.begin(), notes_.end(), [](const Note& a, const Note& b) {
    if (a.modified != b.modified) return a.modified > b.modified;
    return a.id > b.id;
  });
  return true;
}

const Note* NoteStore::find(std::string_view id) const noexcept {
  const auto it = std::find_if(notes_.begin(), notes_.end(),
                               [id](const Note& note) { return note.id == id; });
  return it == notes_.end() ? nullptr : &*it;
}

std::optional<std::string> NoteStore::create() {
  std::error_code ec;
  std::filesystem::create_directories(root_, ec);
  if (ec) return std::nullopt;

  const auto now = std::chrono::system_clock::now();
  const std::time_t seconds = std::chrono::system_clock::to_time_t(now);
  std::tm local{};
  localtime_r(&seconds, &local);
  std::array<char, 32> base{};
  if (std::strftime(base.data(), base.size(), "%Y%m%d-%H%M%S", &local) == 0) return std::nullopt;

  static std::mt19937 rng(std::random_device{}());
  std::uniform_int_distribution<unsigned int> dist(0, 0xFFFFU);
  for (int attempt = 0; attempt < 64; ++attempt) {
    std::array<char, 64> id{};
    std::snprintf(id.data(), id.size(), "%s-%04x", base.data(), dist(rng));
    const std::string candidate(id.data());
    if (find(candidate) != nullptr) continue;
    if (std::filesystem::exists(path_for(candidate), ec) && !ec) continue;
    ec.clear();
    Note note{candidate, std::string(), std::filesystem::file_time_type::clock::now()};
    if (!write_note(note)) return std::nullopt;
    notes_.insert(notes_.begin(), std::move(note));
    return candidate;
  }
  return std::nullopt;
}

bool NoteStore::update(std::string_view id, std::string_view body) {
  const auto it = std::find_if(notes_.begin(), notes_.end(),
                               [id](const Note& note) { return note.id == id; });
  if (it == notes_.end()) return false;

  std::string old_body = it->body;
  const auto old_modified = it->modified;
  it->body = std::string(body);
  it->modified = std::filesystem::file_time_type::clock::now();
  if (!write_note(*it)) {
    it->body = std::move(old_body);
    it->modified = old_modified;
    return false;
  }
  return true;
}

bool NoteStore::remove(std::string_view id) {
  const auto it = std::find_if(notes_.begin(), notes_.end(),
                               [id](const Note& note) { return note.id == id; });
  if (it == notes_.end()) return false;

  std::error_code ec;
  std::filesystem::remove(path_for(id), ec);
  if (ec) return false;
  notes_.erase(it);
  return true;
}

std::vector<const Note*> NoteStore::search(std::string_view query) const {
  std::vector<const Note*> result;
  result.reserve(notes_.size());
  std::string lowered;
  lowered.reserve(query.size());
  for (const char c : query) lowered.push_back(ascii_lower(c));
  for (const Note& note : notes_) {
    if (contains_ascii_case_insensitive(note.body, lowered)) result.push_back(&note);
  }
  return result;
}

std::string NoteStore::make_title(std::string_view body) {
  std::string line = first_nonempty_line(body, nullptr);
  if (line.empty()) return "無題";
  std::string_view view(line);
  view = trim(view);
  while (!view.empty() && view.front() == '#') view.remove_prefix(1);
  view = trim(view);
  if (view.empty()) return "無題";
  return truncate_utf8(view, kTitleBytes);
}

std::string NoteStore::make_preview(std::string_view body) {
  std::string_view rest;
  const std::string title_line = first_nonempty_line(body, &rest);
  if (title_line.empty()) return {};
  const std::string preview_line = first_nonempty_line(rest, nullptr);
  if (preview_line.empty()) return {};
  return truncate_utf8(collapse_spaces(preview_line), kPreviewBytes);
}

std::string NoteStore::make_age(std::filesystem::file_time_type modified) {
  using clock = std::filesystem::file_time_type::clock;
  const auto now = clock::now();
  if (modified > now) modified = now;
  const auto age = now - modified;
  const auto seconds = std::chrono::duration_cast<std::chrono::seconds>(age).count();
  if (seconds < 60) return "たった今";
  if (seconds < 3600) return std::to_string(seconds / 60) + " 分前";
  if (seconds < 86400) return std::to_string(seconds / 3600) + " 時間前";
  if (seconds < 7 * 86400) return std::to_string(seconds / 86400) + " 日前";

  const auto system_now = std::chrono::system_clock::now();
  const auto delta = std::chrono::duration_cast<std::chrono::system_clock::duration>(age);
  const std::time_t when = std::chrono::system_clock::to_time_t(system_now - delta);
  std::tm local{};
  localtime_r(&when, &local);
  std::array<char, 32> text{};
  if (std::strftime(text.data(), text.size(), "%Y/%m/%d", &local) == 0) return "以前";
  return std::string(text.data());
}

bool NoteStore::write_note(const Note& note) {
  std::error_code ec;
  std::filesystem::create_directories(root_, ec);
  if (ec) return false;

  const std::filesystem::path final_path = path_for(note.id);
  std::filesystem::path temp_path = final_path;
  temp_path += ".tmp";
  {
    std::ofstream out(temp_path, std::ios::binary | std::ios::trunc);
    if (!out) return false;
    out.write(note.body.data(), static_cast<std::streamsize>(note.body.size()));
    if (!out) {
      out.close();
      std::filesystem::remove(temp_path, ec);
      return false;
    }
  }
  std::filesystem::rename(temp_path, final_path, ec);
  if (ec) {
    // Windows cannot replace an existing file with rename(). Retry after
    // removing it; POSIX takes the first branch and stays atomic.
    std::error_code ignored;
    std::filesystem::remove(final_path, ignored);
    ec.clear();
    std::filesystem::rename(temp_path, final_path, ec);
  }
  if (ec) {
    std::error_code ignored;
    std::filesystem::remove(temp_path, ignored);
    return false;
  }
  return true;
}

std::filesystem::path NoteStore::path_for(std::string_view id) const {
  return root_ / (std::string(id) + ".md");
}

bool NoteStore::valid_id(std::string_view id) noexcept {
  if (id.empty() || id.size() > 96) return false;
  for (const char c : id) {
    const bool ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
                    (c >= '0' && c <= '9') || c == '-' || c == '_';
    if (!ok) return false;
  }
  return true;
}

}  // namespace sumi
