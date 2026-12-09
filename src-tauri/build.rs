fn main() {
    // Listing application commands opts them into Tauri's capability ACL.
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "read_dir_recursive", "read_dir_with_content", "read_text_file",
            "write_text_file", "delete_file", "create_dir_all", "get_next_sequence",
            "watch_dir", "stop_watching", "get_storage_root", "select_storage_root",
            "export_text_file", "open_settings_window", "get_hardware_acceleration",
            "set_hardware_acceleration", "cli_status", "cli_enable", "cli_disable",
        ]),
    )).expect("build native command ACL");
}
