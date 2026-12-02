use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Clone, Debug)]
pub struct Note {
    pub id: String,
    pub body: String,
    pub modified: SystemTime,
}

impl Note {
    pub fn title(&self) -> String {
        make_title(&self.body)
    }

    pub fn preview(&self) -> String {
        make_preview(&self.body)
    }

    pub fn age(&self) -> String {
        make_age(self.modified)
    }
}

#[derive(Debug)]
pub struct NoteStore {
    root: PathBuf,
    notes: Vec<Note>,
}

impl NoteStore {
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self {
            root: root.into(),
            notes: Vec::new(),
        }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn load(&mut self) -> io::Result<()> {
        fs::create_dir_all(&self.root)?;
        self.notes.clear();
        for entry in fs::read_dir(&self.root)? {
            let entry = entry?;
            let path = entry.path();
            if !path.is_file() || path.extension().and_then(|e| e.to_str()) != Some("md") {
                continue;
            }
            let Some(id) = path.file_stem().and_then(|s| s.to_str()).map(str::to_owned) else {
                continue;
            };
            if !valid_id(&id) {
                continue;
            }
            let Ok(body) = fs::read_to_string(&path) else {
                continue;
            };
            let modified = entry
                .metadata()
                .and_then(|m| m.modified())
                .unwrap_or(UNIX_EPOCH);
            self.notes.push(Note { id, body, modified });
        }
        self.notes.sort_by(|a, b| {
            b.modified
                .cmp(&a.modified)
                .then_with(|| b.id.cmp(&a.id))
        });
        Ok(())
    }

    pub fn notes(&self) -> &[Note] {
        &self.notes
    }

    pub fn find(&self, id: &str) -> Option<&Note> {
        self.notes.iter().find(|note| note.id == id)
    }

    pub fn create(&mut self) -> io::Result<String> {
        fs::create_dir_all(&self.root)?;
        static COUNTER: AtomicU64 = AtomicU64::new(0);
        for _ in 0..64 {
            let nanos = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos();
            let count = COUNTER.fetch_add(1, Ordering::Relaxed);
            let id = format!("{nanos:x}-{count:x}");
            if self.find(&id).is_some() || self.path_for(&id).exists() {
                continue;
            }
            let note = Note {
                id: id.clone(),
                body: String::new(),
                modified: SystemTime::now(),
            };
            write_note(&self.root, &note)?;
            self.notes.insert(0, note);
            return Ok(id);
        }
        Err(io::Error::new(io::ErrorKind::AlreadyExists, "could not create id"))
    }

    pub fn update(&mut self, id: &str, body: &str) -> io::Result<bool> {
        let Some(index) = self.notes.iter().position(|note| note.id == id) else {
            return Ok(false);
        };
        let old_body = self.notes[index].body.clone();
        let old_modified = self.notes[index].modified;
        self.notes[index].body = body.to_owned();
        self.notes[index].modified = SystemTime::now();
        if let Err(error) = write_note(&self.root, &self.notes[index]) {
            self.notes[index].body = old_body;
            self.notes[index].modified = old_modified;
            return Err(error);
        }
        Ok(true)
    }

    pub fn remove(&mut self, id: &str) -> io::Result<bool> {
        let Some(index) = self.notes.iter().position(|note| note.id == id) else {
            return Ok(false);
        };
        fs::remove_file(self.path_for(id))?;
        self.notes.remove(index);
        Ok(true)
    }

    pub fn search(&self, query: &str) -> Vec<&Note> {
        let lowered = query.to_ascii_lowercase();
        self.notes
            .iter()
            .filter(|note| contains_ascii_ci(&note.body, &lowered))
            .collect()
    }

    fn path_for(&self, id: &str) -> PathBuf {
        self.root.join(format!("{id}.md"))
    }
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 96
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn contains_ascii_ci(haystack: &str, needle: &str) -> bool {
    if needle.is_empty() {
        return true;
    }
    let haystack = haystack.as_bytes();
    let needle = needle.as_bytes();
    if needle.len() > haystack.len() {
        return false;
    }
    haystack
        .windows(needle.len())
        .any(|window| window.iter().zip(needle).all(|(a, b)| a.eq_ignore_ascii_case(b)))
}

fn write_note(root: &Path, note: &Note) -> io::Result<()> {
    fs::create_dir_all(root)?;
    let final_path = root.join(format!("{}.md", note.id));
    let temp_path = root.join(format!("{}.md.tmp", note.id));
    fs::write(&temp_path, &note.body)?;
    if let Err(error) = fs::rename(&temp_path, &final_path) {
        let _ = fs::remove_file(&final_path);
        fs::rename(&temp_path, &final_path).map_err(|_| error)?;
    }
    Ok(())
}

fn trim(text: &str) -> &str {
    text.trim_matches(|c: char| c.is_ascii_whitespace())
}

fn first_nonempty_line(body: &str) -> Option<(&str, &str)> {
    let mut offset = 0;
    for line in body.split_inclusive('\n') {
        let content = line.strip_suffix('\n').unwrap_or(line);
        let content = trim(content);
        if !content.is_empty() {
            let rest = &body[(offset + line.len()).min(body.len())..];
            return Some((content, rest));
        }
        offset += line.len();
    }
    None
}

fn truncate_utf8(text: &str, max_bytes: usize) -> String {
    if text.len() <= max_bytes {
        return text.to_owned();
    }
    let mut cut = max_bytes;
    while cut > 0 && !text.is_char_boundary(cut) {
        cut -= 1;
    }
    format!("{}…", &text[..cut])
}

pub fn make_title(body: &str) -> String {
    let Some((line, _)) = first_nonempty_line(body) else {
        return "無題".to_owned();
    };
    let line = trim(line.trim_start_matches('#'));
    if line.is_empty() {
        return "無題".to_owned();
    }
    truncate_utf8(line, 64)
}

pub fn make_preview(body: &str) -> String {
    let Some((_, rest)) = first_nonempty_line(body) else {
        return String::new();
    };
    let Some((line, _)) = first_nonempty_line(rest) else {
        return String::new();
    };
    let mut collapsed = String::with_capacity(line.len());
    let mut pending_space = false;
    for c in line.chars() {
        if c.is_ascii_whitespace() {
            pending_space = !collapsed.is_empty();
            continue;
        }
        if pending_space {
            collapsed.push(' ');
        }
        pending_space = false;
        collapsed.push(c);
    }
    truncate_utf8(&collapsed, 88)
}

pub fn make_age(modified: SystemTime) -> String {
    let seconds = modified.elapsed().unwrap_or_default().as_secs();
    if seconds < 60 {
        "たった今".to_owned()
    } else if seconds < 3600 {
        format!("{} 分前", seconds / 60)
    } else if seconds < 86400 {
        format!("{} 時間前", seconds / 3600)
    } else {
        format!("{} 日前", seconds / 86400)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    fn temp_dir(name: &str) -> PathBuf {
        let path = std::env::temp_dir().join(format!(
            "sumi-rust-test-{}-{}",
            std::process::id(),
            name
        ));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).unwrap();
        path
    }

    #[test]
    fn roundtrip_and_search() {
        let dir = temp_dir("roundtrip");
        let mut store = NoteStore::new(&dir);
        store.load().unwrap();
        let id = store.create().unwrap();
        assert!(store.update(&id, "# 設計メモ\n本文\n二行目").unwrap());
        let note = store.find(&id).unwrap();
        assert_eq!(note.title(), "設計メモ");
        assert_eq!(note.preview(), "本文");
        assert_eq!(store.search("設計").len(), 1);
        assert_eq!(store.search("BODY").len(), 0);
        assert_eq!(store.search("").len(), 1);
        assert!(store.remove(&id).unwrap());
        assert!(store.find(&id).is_none());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn reload_keeps_notes() {
        let dir = temp_dir("reload");
        let mut store = NoteStore::new(&dir);
        store.load().unwrap();
        let id = store.create().unwrap();
        store.update(&id, "題\n本文").unwrap();
        let mut reloaded = NoteStore::new(&dir);
        reloaded.load().unwrap();
        assert_eq!(reloaded.notes().len(), 1);
        assert_eq!(reloaded.find(&id).unwrap().body, "題\n本文");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn unicode_truncation_is_valid() {
        let body = "あ".repeat(100);
        let title = make_title(&body);
        assert!(title.is_char_boundary(title.len() - 3));
        assert_eq!(&title[title.len() - 3..], "…");
        assert!(title.len() <= 67);
        assert_eq!(make_title(""), "無題");
        assert_eq!(make_title("# 題\n本文"), "題");
    }

    #[test]
    fn age_buckets() {
        let now = SystemTime::now();
        assert_eq!(make_age(now), "たった今");
        assert_eq!(make_age(now - Duration::from_secs(120)), "2 分前");
        assert_eq!(make_age(now - Duration::from_secs(7200)), "2 時間前");
    }
}
