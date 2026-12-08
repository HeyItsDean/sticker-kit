fn main() {
    // Lists the app's own commands so capabilities can grant them by name.
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&["stage_file", "copy_file", "copy_image"]),
    ))
    .expect("failed to run tauri-build");
}
