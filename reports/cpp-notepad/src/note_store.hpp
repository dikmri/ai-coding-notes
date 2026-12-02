#pragma once

#include <filesystem>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace sumi {

// A note is one UTF-8 text file. The first non-empty line is its title.
struct Note {
  std::string id;
  std::string body;
  std::filesystem::file_time_type modified{};

  [[nodiscard]] std::string title() const;
  [[nodiscard]] std::string preview() const;
  [[nodiscard]] std::string age() const;
};

// Owns the note directory and the in-memory copy. All methods run on the UI
// thread; no method keeps a pointer into the vector after it returns.
class NoteStore {
 public:
  explicit NoteStore(std::filesystem::path root);

  NoteStore(const NoteStore&) = delete;
  NoteStore& operator=(const NoteStore&) = delete;

  // Scans root for *.md files. Returns false only when the directory itself
  // cannot be read; individual unreadable notes are skipped.
  [[nodiscard]] bool load();

  [[nodiscard]] const std::vector<Note>& notes() const noexcept { return notes_; }
  [[nodiscard]] const Note* find(std::string_view id) const noexcept;

  // Creates an empty note and returns its stable id. The file is written
  // immediately so a crash before the first keystroke still leaves a note.
  [[nodiscard]] std::optional<std::string> create();

  // Writes atomically through a temporary file. On failure the in-memory
  // body is rolled back, so the UI and disk never disagree.
  [[nodiscard]] bool update(std::string_view id, std::string_view body);

  [[nodiscard]] bool remove(std::string_view id);

  // Empty query returns every note in display order. The returned pointers
  // are valid until the next mutation.
  [[nodiscard]] std::vector<const Note*> search(std::string_view query) const;

  [[nodiscard]] static std::string make_title(std::string_view body);
  [[nodiscard]] static std::string make_preview(std::string_view body);
  [[nodiscard]] static std::string make_age(std::filesystem::file_time_type modified);

  [[nodiscard]] const std::filesystem::path& root() const noexcept { return root_; }

 private:
  [[nodiscard]] bool write_note(const Note& note);
  [[nodiscard]] std::filesystem::path path_for(std::string_view id) const;
  [[nodiscard]] static bool valid_id(std::string_view id) noexcept;

  std::filesystem::path root_;
  std::vector<Note> notes_;
};

}  // namespace sumi
