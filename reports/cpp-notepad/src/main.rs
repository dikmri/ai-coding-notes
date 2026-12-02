use std::cell::RefCell;
use std::env;
use std::path::PathBuf;
use std::rc::Rc;
use std::time::Duration;

use gtk4 as gtk;
use gtk::prelude::*;
use gtk::{gdk, gio, glib};
use sumi_rs::store::NoteStore;

const CSS: &str = include_str!("../../assets/sumi.css");

const WELCOME: &str = "ようこそ、墨へ。\n\n\
ここは、書くことに集中するためのメモ帳です。\n\
左の一覧からメモを選ぶか、下の「＋ 新しいメモ」で始めてください。\n\n\
・入力は 0.5 秒後に自動保存されます\n\
・Ctrl+N 新しいメモ\n\
・Ctrl+F 検索\n\
・Ctrl+S すぐ保存\n\
・F9 集中モード\n\
・右上の ☾ で暗い配色\n\n\
最初の行が、メモの題になります。";

struct RowLabels {
    title: gtk::Label,
    preview: gtk::Label,
    age: gtk::Label,
}

struct Widgets {
    window: gtk::ApplicationWindow,
    paned: gtk::Paned,
    sidebar: gtk::Box,
    list: gtk::ListBox,
    search: gtk::SearchEntry,
    count: gtk::Label,
    doc_title: gtk::Label,
    doc_meta: gtk::Label,
    text_view: gtk::TextView,
    buffer: gtk::TextBuffer,
    chars: gtk::Label,
    status: gtk::Label,
    theme_button: gtk::Button,
    focus_button: gtk::Button,
}

struct AppState {
    store: NoteStore,
    widgets: Widgets,
    rows: Vec<RowLabels>,
    visible_ids: Vec<String>,
    current_id: Option<String>,
    pending_delete: String,
    save_source: Option<glib::SourceId>,
    dirty: bool,
    loading: bool,
    refreshing: bool,
    dark: bool,
    focus: bool,
}

fn main() -> glib::ExitCode {
    // Same renderer choice as the C++ twin; an explicit value still wins.
    if env::var_os("GSK_RENDERER").is_none() {
        env::set_var("GSK_RENDERER", "cairo");
    }
    let app = gtk::Application::builder()
        .application_id("dev.dikmri.SumiRs")
        .build();
    app.connect_activate(build_ui);
    app.run()
}

fn build_ui(app: &gtk::Application) {
    let provider = gtk::CssProvider::new();
    provider.load_from_string(CSS);
    gtk::style_context_add_provider_for_display(
        &gdk::Display::default().expect("display"),
        &provider,
        gtk::STYLE_PROVIDER_PRIORITY_APPLICATION,
    );

    let window = gtk::ApplicationWindow::builder()
        .application(app)
        .title("墨 — Sumi")
        .default_width(1180)
        .default_height(760)
        .build();
    window.add_css_class("sumi");

    let header = gtk::HeaderBar::new();
    header.add_css_class("sumi-header");
    header.set_show_title_buttons(true);

    let brand = gtk::Box::new(gtk::Orientation::Horizontal, 10);
    let seal = gtk::Label::new(Some("墨"));
    seal.add_css_class("brand-seal");
    brand.append(&seal);
    let words = gtk::Box::new(gtk::Orientation::Vertical, 0);
    let wordmark = gtk::Label::new(Some("SUMI"));
    wordmark.add_css_class("wordmark");
    wordmark.set_xalign(0.0);
    let wordmark_sub = gtk::Label::new(Some("MEMO PAD / LOCAL FIRST"));
    wordmark_sub.add_css_class("wordmark-sub");
    wordmark_sub.set_xalign(0.0);
    words.append(&wordmark);
    words.append(&wordmark_sub);
    brand.append(&words);
    header.pack_start(&brand);
    header.set_title_widget(Some(&gtk::Label::new(Some(""))));

    let theme_button = gtk::Button::with_label("☾");
    theme_button.add_css_class("icon-button");
    theme_button.set_has_frame(false);
    theme_button.set_tooltip_text(Some("配色を切り替える (Ctrl+Shift+D)"));
    header.pack_end(&theme_button);

    let focus_button = gtk::Button::with_label("▣");
    focus_button.add_css_class("icon-button");
    focus_button.set_has_frame(false);
    focus_button.set_tooltip_text(Some("集中モード (F9)"));
    header.pack_end(&focus_button);

    let header_new = gtk::Button::with_label("＋");
    header_new.add_css_class("icon-button");
    header_new.set_has_frame(false);
    header_new.set_tooltip_text(Some("新しいメモ (Ctrl+N)"));
    header.pack_end(&header_new);
    window.set_titlebar(Some(&header));

    let root = gtk::Box::new(gtk::Orientation::Vertical, 0);
    window.set_child(Some(&root));
    let paned = gtk::Paned::new(gtk::Orientation::Horizontal);
    paned.set_vexpand(true);
    root.append(&paned);

    let sidebar = gtk::Box::new(gtk::Orientation::Vertical, 0);
    sidebar.add_css_class("sidebar");
    sidebar.set_size_request(300, -1);

    let side_head = gtk::Box::new(gtk::Orientation::Horizontal, 8);
    side_head.set_margin_start(16);
    side_head.set_margin_end(16);
    side_head.set_margin_top(18);
    side_head.set_margin_bottom(8);
    let notes_title = gtk::Label::new(Some("NOTES"));
    notes_title.add_css_class("sidebar-title");
    notes_title.set_xalign(0.0);
    notes_title.set_hexpand(true);
    let count = gtk::Label::new(Some("0 メモ"));
    count.add_css_class("count");
    count.set_xalign(1.0);
    side_head.append(&notes_title);
    side_head.append(&count);
    sidebar.append(&side_head);

    let search = gtk::SearchEntry::new();
    search.add_css_class("search");
    search.set_placeholder_text(Some("検索 (Ctrl+F)"));
    search.set_margin_start(14);
    search.set_margin_end(14);
    search.set_margin_bottom(8);
    sidebar.append(&search);

    let list_scroll = gtk::ScrolledWindow::new();
    list_scroll.set_vexpand(true);
    list_scroll.set_policy(gtk::PolicyType::Never, gtk::PolicyType::Automatic);
    let list = gtk::ListBox::new();
    list.add_css_class("sumi-list");
    list.set_selection_mode(gtk::SelectionMode::Single);
    let placeholder = gtk::Label::new(Some("メモがありません"));
    placeholder.add_css_class("placeholder");
    list.set_placeholder(Some(&placeholder));
    list_scroll.set_child(Some(&list));
    sidebar.append(&list_scroll);

    let footer = gtk::Box::new(gtk::Orientation::Vertical, 7);
    footer.add_css_class("sidebar-footer");
    let new_note_button = gtk::Button::with_label("＋  新しいメモ");
    new_note_button.add_css_class("new-note");
    let hint = gtk::Label::new(Some("Ctrl+N 新規  ·  Ctrl+F 検索  ·  F9 集中"));
    hint.add_css_class("hint");
    hint.set_xalign(0.0);
    footer.append(&new_note_button);
    footer.append(&hint);
    sidebar.append(&footer);

    let editor = gtk::Box::new(gtk::Orientation::Vertical, 0);
    editor.add_css_class("editor");
    let doc_bar = gtk::Box::new(gtk::Orientation::Horizontal, 12);
    doc_bar.add_css_class("doc-bar");
    let doc_text = gtk::Box::new(gtk::Orientation::Vertical, 2);
    doc_text.set_hexpand(true);
    let doc_title = gtk::Label::new(Some("無題"));
    doc_title.add_css_class("doc-title");
    doc_title.set_xalign(0.0);
    doc_title.set_ellipsize(gtk::pango::EllipsizeMode::End);
    let doc_meta = gtk::Label::new(Some("LOCAL"));
    doc_meta.add_css_class("doc-meta");
    doc_meta.set_xalign(0.0);
    doc_text.append(&doc_title);
    doc_text.append(&doc_meta);
    let delete_button = gtk::Button::with_label("⌫");
    delete_button.add_css_class("icon-button");
    delete_button.add_css_class("delete-button");
    delete_button.set_has_frame(false);
    delete_button.set_tooltip_text(Some("このメモを削除"));
    doc_bar.append(&doc_text);
    doc_bar.append(&delete_button);
    editor.append(&doc_bar);

    let editor_scroll = gtk::ScrolledWindow::new();
    editor_scroll.add_css_class("editor-scroll");
    editor_scroll.set_vexpand(true);
    editor_scroll.set_policy(gtk::PolicyType::Never, gtk::PolicyType::Automatic);
    let text_view = gtk::TextView::new();
    text_view.add_css_class("sumi-editor");
    text_view.set_wrap_mode(gtk::WrapMode::WordChar);
    text_view.set_left_margin(56);
    text_view.set_right_margin(56);
    text_view.set_top_margin(26);
    text_view.set_bottom_margin(40);
    text_view.set_pixels_below_lines(4);
    text_view.set_accepts_tab(true);
    let buffer = gtk::TextBuffer::new(None::<&gtk::TextTagTable>);
    text_view.set_buffer(Some(&buffer));
    editor_scroll.set_child(Some(&text_view));
    editor.append(&editor_scroll);

    let statusbar = gtk::Box::new(gtk::Orientation::Horizontal, 12);
    statusbar.add_css_class("statusbar");
    let chars = gtk::Label::new(Some("0 文字 · 1 行"));
    chars.add_css_class("status-text");
    chars.set_xalign(0.0);
    let status = gtk::Label::new(Some("保存済み"));
    status.add_css_class("status-text");
    status.set_xalign(1.0);
    status.set_hexpand(true);
    statusbar.append(&chars);
    statusbar.append(&status);
    editor.append(&statusbar);

    paned.set_start_child(Some(&sidebar));
    paned.set_end_child(Some(&editor));
    paned.set_position(300);
    paned.set_resize_start_child(false);
    paned.set_shrink_start_child(false);

    let dark = env_flag("SUMI_DARK");
    if dark {
        window.add_css_class("dark");
    }
    if let Some(settings) = gtk::Settings::default() {
        settings.set_property("gtk-application-prefer-dark-theme", dark);
    }
    theme_button.set_label(if dark { "☀" } else { "☾" });

    let state = Rc::new(RefCell::new(AppState {
        store: NoteStore::new(data_dir()),
        widgets: Widgets {
            window: window.clone(),
            paned: paned.clone(),
            sidebar: sidebar.clone(),
            list: list.clone(),
            search: search.clone(),
            count: count.clone(),
            doc_title: doc_title.clone(),
            doc_meta: doc_meta.clone(),
            text_view: text_view.clone(),
            buffer: buffer.clone(),
            chars: chars.clone(),
            status: status.clone(),
            theme_button: theme_button.clone(),
            focus_button: focus_button.clone(),
        },
        rows: Vec::new(),
        visible_ids: Vec::new(),
        current_id: None,
        pending_delete: String::new(),
        save_source: None,
        dirty: false,
        loading: false,
        refreshing: false,
        dark,
        focus: false,
    }));

    {
        let mut state = state.borrow_mut();
        let _ = state.store.load();
        if state.store.notes().is_empty() {
            if let Ok(id) = state.store.create() {
                let _ = state.store.update(&id, WELCOME);
                state.current_id = Some(id);
            }
        } else {
            state.current_id = state.store.notes().first().map(|note| note.id.clone());
        }
    }
    refresh_list(&state);
    let initial_id = state.borrow().current_id.clone();
    if let Some(id) = initial_id {
        load_note(&state, &id);
    }
    text_view.grab_focus();

    {
        let state = state.clone();
        new_note_button.connect_clicked(move |_| new_note(&state));
    }
    {
        let state = state.clone();
        header_new.connect_clicked(move |_| new_note(&state));
    }
    {
        let state = state.clone();
        theme_button.connect_clicked(move |_| toggle_theme(&state));
    }
    {
        let state = state.clone();
        focus_button.connect_clicked(move |_| toggle_focus(&state));
    }
    {
        let state = state.clone();
        delete_button.connect_clicked(move |_| delete_current(&state));
    }
    {
        let state = state.clone();
        list.connect_row_selected(move |_, row| on_row_selected(&state, row));
    }
    {
        let state = state.clone();
        search.connect_search_changed(move |_| on_search_changed(&state));
    }
    {
        let state = state.clone();
        buffer.connect_changed(move |_| on_text_changed(&state));
    }
    {
        let state = state.clone();
        let app = app.clone();
        let keys = gtk::EventControllerKey::new();
        keys.connect_key_pressed(move |_, key, _, modifiers| {
            on_key_pressed(&state, &app, key, modifiers)
        });
        window.add_controller(keys);
    }
    {
        let state = state.clone();
        window.connect_close_request(move |_| {
            save_current(&state);
            glib::Propagation::Proceed
        });
    }

    if let Ok(query) = env::var("SUMI_SEARCH") {
        if !query.is_empty() {
            search.set_text(&query);
        }
    }
    if env_flag("SUMI_FOCUS") {
        toggle_focus(&state);
    }

    window.present();
    if !state.borrow().focus {
        text_view.grab_focus();
    }

    if env_flag("SUMI_BENCH_STARTUP") {
        let app = app.clone();
        window.add_tick_callback(move |_, _| {
            app.quit();
            glib::ControlFlow::Break
        });
    }
    if let Ok(hold) = env::var("SUMI_HOLD_MS") {
        if let Ok(milliseconds) = hold.parse::<u64>() {
            let app = app.clone();
            glib::timeout_add_local(Duration::from_millis(milliseconds), move || {
                app.quit();
                glib::ControlFlow::Break
            });
        }
    }
}

fn data_dir() -> PathBuf {
    match env::var("SUMI_DATA_DIR") {
        Ok(value) if !value.is_empty() => PathBuf::from(value),
        _ => glib::user_data_dir().join("sumi"),
    }
}

fn env_flag(name: &str) -> bool {
    env::var(name)
        .map(|value| !value.is_empty() && value != "0")
        .unwrap_or(false)
}

fn buffer_text(buffer: &gtk::TextBuffer) -> String {
    let start = buffer.start_iter();
    let end = buffer.end_iter();
    buffer.text(&start, &end, false).to_string()
}

fn counts(text: &str) -> String {
    let chars = text.chars().count();
    let lines = 1 + text.matches('\n').count();
    format!("{chars} 文字 · {lines} 行")
}

fn sidebar_label(text: &str, color: &str) -> gtk::Label {
    let label = gtk::Label::new(None::<&str>);
    let escaped = glib::markup_escape_text(text);
    label.set_markup(&format!("<span foreground=\"{color}\">{escaped}</span>"));
    label.set_xalign(0.0);
    label
}

fn refresh_list(state: &Rc<RefCell<AppState>>) {
    let (rows, total, query_empty) = {
        let state = state.borrow();
        let query = state.widgets.search.text().to_string();
        let matches = state.store.search(&query);
        let rows = matches
            .iter()
            .take(120)
            .map(|note| {
                (
                    note.id.clone(),
                    note.title(),
                    note.preview(),
                    note.age(),
                )
            })
            .collect::<Vec<_>>();
        (rows, matches.len(), query.is_empty())
    };

    {
        let mut state = state.borrow_mut();
        state.refreshing = true;
        state.widgets.list.remove_all();
        state.visible_ids.clear();
        state.rows.clear();
        for (id, title, preview, age) in rows {
            let row = gtk::ListBoxRow::new();
            row.add_css_class("note-row");
            let vbox = gtk::Box::new(gtk::Orientation::Vertical, 2);
            let top = gtk::Box::new(gtk::Orientation::Horizontal, 8);
            let title_label = sidebar_label(&title, "#f4efe4");
            title_label.add_css_class("note-title");
            title_label.set_ellipsize(gtk::pango::EllipsizeMode::End);
            title_label.set_hexpand(true);
            let age_label = sidebar_label(&age, "#8a8170");
            age_label.add_css_class("note-age");
            age_label.set_xalign(1.0);
            top.append(&title_label);
            top.append(&age_label);
            let preview_label = sidebar_label(
                if preview.is_empty() { "本文なし" } else { &preview },
                "#b3a993",
            );
            preview_label.add_css_class("note-preview");
            preview_label.set_ellipsize(gtk::pango::EllipsizeMode::End);
            vbox.append(&top);
            vbox.append(&preview_label);
            row.set_child(Some(&vbox));
            state.widgets.list.append(&row);
            state.visible_ids.push(id);
            state.rows.push(RowLabels {
                title: title_label,
                preview: preview_label,
                age: age_label,
            });
        }
        let mut count = total.to_string();
        count.push_str(if query_empty { " メモ" } else { " 件" });
        if total > 120 {
            count.push_str(" (上位 120)");
        }
        state.widgets.count.set_text(&count);
    }

    let current = state.borrow().current_id.clone();
    if let Some(id) = current {
        select_row_by_id(state, &id);
    }
    state.borrow_mut().refreshing = false;
}

fn select_row_by_id(state: &Rc<RefCell<AppState>>, id: &str) {
    let row = {
        let state = state.borrow();
        state
            .visible_ids
            .iter()
            .position(|visible| visible == id)
            .and_then(|index| state.widgets.list.row_at_index(index as i32))
    };
    if let Some(row) = row {
        state.borrow_mut().refreshing = true;
        state.borrow().widgets.list.select_row(Some(&row));
        state.borrow_mut().refreshing = false;
    }
}

fn update_row(state: &Rc<RefCell<AppState>>, id: &str) {
    let data = {
        let state = state.borrow();
        let Some(note) = state.store.find(id) else {
            return;
        };
        let Some(index) = state.visible_ids.iter().position(|visible| visible == id) else {
            return;
        };
        let Some(row) = state.rows.get(index) else {
            return;
        };
        (
            row.title.clone(),
            row.preview.clone(),
            row.age.clone(),
            note.title(),
            note.preview(),
            note.age(),
        )
    };
    let (title_label, preview_label, age_label, title_text, preview_text, age_text) = data;
    title_label.set_markup(&format!(
        "<span foreground=\"#f4efe4\">{}</span>",
        glib::markup_escape_text(&title_text)
    ));
    let preview_text = if preview_text.is_empty() {
        "本文なし".to_owned()
    } else {
        preview_text
    };
    preview_label.set_markup(&format!(
        "<span foreground=\"#b3a993\">{}</span>",
        glib::markup_escape_text(&preview_text)
    ));
    age_label.set_markup(&format!(
        "<span foreground=\"#8a8170\">{}</span>",
        glib::markup_escape_text(&age_text)
    ));
}

fn load_note(state: &Rc<RefCell<AppState>>, id: &str) {
    let (body, title, age) = {
        let state = state.borrow();
        let Some(note) = state.store.find(id) else {
            return;
        };
        (note.body.clone(), note.title(), note.age())
    };
    {
        let mut state = state.borrow_mut();
        state.loading = true;
        state.widgets.buffer.set_text(&body);
        state.loading = false;
        state.current_id = Some(id.to_owned());
        state.dirty = false;
        if let Some(source) = state.save_source.take() {
            source.remove();
        }
        state.widgets.doc_title.set_text(&title);
        state.widgets.doc_meta.set_text(&format!("LOCAL  ·  {age}"));
        state.widgets.chars.set_text(&counts(&body));
        state.widgets.status.set_text("保存済み");
    }
}

fn save_current(state: &Rc<RefCell<AppState>>) {
    let (id, text) = {
        let state = state.borrow();
        let Some(id) = state.current_id.clone() else {
            return;
        };
        (id, buffer_text(&state.widgets.buffer))
    };
    let result = {
        let mut state = state.borrow_mut();
        state.store.update(&id, &text)
    };
    match result {
        Ok(true) => {
            let info = {
                let mut state = state.borrow_mut();
                state.dirty = false;
                state.widgets.status.set_text("保存済み");
                state
                    .store
                    .find(&id)
                    .map(|note| (note.title(), note.age()))
            };
            if let Some((title, age)) = info {
                let guard = state.borrow();
                guard.widgets.doc_title.set_text(&title);
                guard.widgets.doc_meta.set_text(&format!("LOCAL  ·  {age}"));
            }
            update_row(state, &id);
        }
        Ok(false) => {
            state.borrow().widgets.status.set_text("保存できません");
        }
        Err(_) => {
            state.borrow().widgets.status.set_text("保存できません");
        }
    }
}

fn schedule_save(state: &Rc<RefCell<AppState>>) {
    if state.borrow().save_source.is_some() {
        return;
    }
    let state2 = state.clone();
    let source = glib::timeout_add_local(Duration::from_millis(500), move || {
        state2.borrow_mut().save_source = None;
        save_current(&state2);
        glib::ControlFlow::Break
    });
    state.borrow_mut().save_source = Some(source);
}

fn on_text_changed(state: &Rc<RefCell<AppState>>) {
    let (loading, text) = {
        let state = state.borrow();
        (state.loading, buffer_text(&state.widgets.buffer))
    };
    if loading {
        return;
    }
    {
        let state = state.borrow();
        state.widgets.chars.set_text(&counts(&text));
        state.widgets.status.set_text("未保存");
    }
    state.borrow_mut().dirty = true;
    schedule_save(state);
}

fn new_note(state: &Rc<RefCell<AppState>>) {
    save_current(state);
    let id = {
        let mut state = state.borrow_mut();
        state.store.create()
    };
    match id {
        Ok(id) => {
            {
                let mut state = state.borrow_mut();
                state.current_id = Some(id.clone());
                state.dirty = false;
            }
            refresh_list(state);
            load_note(state, &id);
            let state = state.borrow();
            state.widgets.text_view.grab_focus();
        }
        Err(_) => state.borrow().widgets.status.set_text("作成できません"),
    }
}

fn on_row_selected(state: &Rc<RefCell<AppState>>, row: Option<&gtk::ListBoxRow>) {
    let (refreshing, current) = {
        let state = state.borrow();
        (state.refreshing, state.current_id.clone())
    };
    if refreshing {
        return;
    }
    let Some(row) = row else {
        return;
    };
    let index = row.index();
    let id = {
        let state = state.borrow();
        state.visible_ids.get(index as usize).cloned()
    };
    let Some(id) = id else {
        return;
    };
    if current.as_deref() == Some(id.as_str()) {
        return;
    }
    save_current(state);
    load_note(state, &id);
    state.borrow().widgets.text_view.grab_focus();
}

fn on_search_changed(state: &Rc<RefCell<AppState>>) {
    refresh_list(state);
    let (current_visible, first) = {
        let state = state.borrow();
        let current_visible = state
            .current_id
            .as_ref()
            .map(|id| state.visible_ids.iter().any(|visible| visible == id))
            .unwrap_or(false);
        (current_visible, state.visible_ids.first().cloned())
    };
    if !current_visible {
        if let Some(id) = first {
            load_note(state, &id);
            select_row_by_id(state, &id);
        }
    }
}

fn delete_current(state: &Rc<RefCell<AppState>>) {
    let (id, title) = {
        let state = state.borrow();
        let Some(id) = state.current_id.clone() else {
            return;
        };
        let Some(note) = state.store.find(&id) else {
            return;
        };
        (id, note.title())
    };
    state.borrow_mut().pending_delete = id;
    let dialog = gtk::AlertDialog::builder()
        .message("このメモを削除しますか？")
        .detail(&title)
        .buttons(["キャンセル", "削除"])
        .cancel_button(0)
        .default_button(1)
        .build();
    let state2 = state.clone();
    let window = state.borrow().widgets.window.clone();
    dialog.choose(Some(&window), None::<&gio::Cancellable>, move |result| {
        if result != Ok(1) {
            return;
        }
        let id = std::mem::take(&mut state2.borrow_mut().pending_delete);
        if id.is_empty() {
            return;
        }
        let removed = {
            let mut state = state2.borrow_mut();
            state.store.remove(&id)
        };
        if !matches!(removed, Ok(true)) {
            state2.borrow().widgets.status.set_text("削除できません");
            return;
        }
        let current = state2.borrow().current_id.clone();
        if current.as_deref() == Some(id.as_str()) {
            let first = {
                let mut state = state2.borrow_mut();
                state.current_id = None;
                state.dirty = false;
                state.store.notes().first().map(|note| note.id.clone())
            };
            if let Some(first) = first {
                state2.borrow_mut().current_id = Some(first.clone());
                refresh_list(&state2);
                load_note(&state2, &first);
                select_row_by_id(&state2, &first);
            } else {
                new_note(&state2);
            }
        } else {
            refresh_list(&state2);
        }
    });
}

fn toggle_theme(state: &Rc<RefCell<AppState>>) {
    let dark = {
        let mut state = state.borrow_mut();
        state.dark = !state.dark;
        state.dark
    };
    {
        let state = state.borrow();
        if dark {
            state.widgets.window.add_css_class("dark");
        } else {
            state.widgets.window.remove_css_class("dark");
        }
        state.widgets.theme_button.set_label(if dark { "☀" } else { "☾" });
    }
    if let Some(settings) = gtk::Settings::default() {
        settings.set_property("gtk-application-prefer-dark-theme", dark);
    }
}

fn toggle_focus(state: &Rc<RefCell<AppState>>) {
    let focus = {
        let mut state = state.borrow_mut();
        state.focus = !state.focus;
        state.focus
    };
    let state = state.borrow();
    state.widgets.sidebar.set_visible(!focus);
    state.widgets.paned.set_position(if focus { 0 } else { 300 });
    state
        .widgets
        .focus_button
        .set_label(if focus { "▢" } else { "▣" });
    state
        .widgets
        .status
        .set_text(if focus { "集中モード" } else { "保存済み" });
}

fn on_key_pressed(
    state: &Rc<RefCell<AppState>>,
    app: &gtk::Application,
    key: gdk::Key,
    modifiers: gdk::ModifierType,
) -> glib::Propagation {
    let ctrl = modifiers.contains(gdk::ModifierType::CONTROL_MASK);
    let shift = modifiers.contains(gdk::ModifierType::SHIFT_MASK);
    let key = key.to_lower();
    if ctrl && shift && key == gdk::Key::d {
        toggle_theme(state);
        return glib::Propagation::Stop;
    }
    if ctrl && key == gdk::Key::n {
        new_note(state);
        return glib::Propagation::Stop;
    }
    if ctrl && key == gdk::Key::f {
        state.borrow().widgets.search.grab_focus();
        state.borrow().widgets.search.select_region(0, -1);
        return glib::Propagation::Stop;
    }
    if ctrl && key == gdk::Key::s {
        save_current(state);
        return glib::Propagation::Stop;
    }
    if ctrl && key == gdk::Key::q {
        app.quit();
        return glib::Propagation::Stop;
    }
    if key == gdk::Key::F9 {
        toggle_focus(state);
        return glib::Propagation::Stop;
    }
    glib::Propagation::Proceed
}
