mod outbox;

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use clipboard_rs::common::RustImage;
use clipboard_rs::{Clipboard, ClipboardContext, RustImageData};
use percent_encoding::percent_decode_str;
use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

/// Opens or tucks away the window from anywhere.
const SHORTCUT: &str = "CmdOrCtrl+Alt+K";

/// Kept alive because on Linux the clipboard empties when its owner is dropped.
#[derive(Default)]
struct ClipboardHolder(Mutex<Option<ClipboardContext>>);

impl ClipboardHolder {
    fn with(
        &self,
        action: impl FnOnce(&ClipboardContext) -> clipboard_rs::Result<()>,
    ) -> Result<(), String> {
        let mut slot = self.0.lock().map_err(|e| e.to_string())?;
        if slot.is_none() {
            *slot = Some(ClipboardContext::new().map_err(|e| e.to_string())?);
        }
        let clipboard = slot.as_ref().ok_or("clipboard unavailable")?;
        action(clipboard).map_err(|e| e.to_string())
    }
}

fn outbox_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_cache_dir().map_err(|e| e.to_string())?.join("outbox"))
}

/// Writes the sticker to disk. Returns its path and a preview image for dragging.
#[tauri::command]
fn stage_file(app: AppHandle, request: Request<'_>) -> Result<(String, String), String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected the file's bytes".into());
    };
    let name = request
        .headers()
        .get("file-name")
        .and_then(|value| value.to_str().ok())
        .ok_or("missing file name")?;
    let name = percent_decode_str(name).decode_utf8().map_err(|e| e.to_string())?;

    let root = outbox_dir(&app)?;
    let path = outbox::write(&root, &name, bytes).map_err(|e| e.to_string())?;
    let icon = root.join("drag-icon.png");
    if !icon.exists() {
        std::fs::write(&icon, include_bytes!("../icons/128x128.png")).map_err(|e| e.to_string())?;
    }
    Ok((path.to_string_lossy().into_owned(), icon.to_string_lossy().into_owned()))
}

/// Puts a staged file on the clipboard, so pasting keeps a GIF moving.
#[tauri::command]
fn copy_file(app: AppHandle, holder: State<'_, ClipboardHolder>, path: String) -> Result<(), String> {
    if !outbox::contains(&outbox_dir(&app)?, Path::new(&path)) {
        return Err("only stickers can be copied".into());
    }
    holder.with(|clipboard| clipboard.set_files(vec![path]))
}

/// Puts a PNG on the clipboard as a picture, keeping its transparency.
#[tauri::command]
fn copy_image(holder: State<'_, ClipboardHolder>, request: Request<'_>) -> Result<(), String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected the image's bytes".into());
    };
    let image = RustImageData::from_bytes(bytes).map_err(|e| e.to_string())?;
    holder.with(|clipboard| clipboard.set_image(image))
}

fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn toggle(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let in_front = window.is_focused().unwrap_or(false) && !window.is_minimized().unwrap_or(false);
    if in_front {
        let _ = window.minimize();
    } else {
        show(app);
    }
}

pub fn run() {
    tauri::Builder::default()
        // Starting the app a second time brings the first window forward.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show(app)))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_drag::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        toggle(app);
                    }
                })
                .build(),
        )
        .manage(ClipboardHolder::default())
        .invoke_handler(tauri::generate_handler![stage_file, copy_file, copy_image])
        .setup(|app| {
            // Files from the last run are no longer needed.
            if let Ok(root) = outbox_dir(app.handle()) {
                let _ = std::fs::remove_dir_all(root);
            }
            // Another program may already own the shortcut; the app works without it.
            if let Err(error) = app.global_shortcut().register(SHORTCUT) {
                eprintln!("couldn't register {SHORTCUT}: {error}");
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Sticker Kit");
}
