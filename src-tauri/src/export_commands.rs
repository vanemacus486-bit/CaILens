//! Export destinations are granted by a Rust-owned save dialog for one write.
use std::path::Path;
use tauri_plugin_dialog::DialogExt;
use crate::{path_security as security, storage_root};

fn suggested_name(filename: &str) -> Result<&str, String> {
    if filename.is_empty() || filename.len() > 240 || filename.contains(['/', '\\', ':'])
        || filename.chars().any(char::is_control) || filename == "." || filename == ".." {
        return Err("FS_EXPORT: expected a filename, not a path".into());
    }
    Ok(filename)
}

#[tauri::command]
pub async fn export_text_file(app: tauri::AppHandle, filename: String, content: String) -> Result<bool, String> {
    suggested_name(&filename)?;
    tauri::async_runtime::spawn_blocking(move || {
        let ext = Path::new(&filename).extension().and_then(|s| s.to_str()).unwrap_or("txt");
        let Some(selected) = app.dialog().file().set_file_name(&filename)
            .add_filter(ext.to_uppercase(), &[ext]).blocking_save_file() else { return Ok(false); };
        let path = selected.into_path().map_err(|e| e.to_string())?;
        security::lexical(&path)?;
        security::plain(&path)?;
        // An export must not become an indirect native-config authority setter.
        let parent = path.parent().ok_or("FS_EXPORT: missing parent")?.canonicalize().map_err(|e| e.to_string())?;
        let path = parent.join(path.file_name().ok_or("FS_EXPORT: missing filename")?);
        // Expand existing Windows short-name aliases before protecting config.
        let checked = if path.exists() { path.canonicalize().map_err(|e| e.to_string())? } else { path.clone() };
        storage_root::protect_config(&app, &checked)?;
        security::atomic_write(&path, content.as_bytes())?;
        Ok(true)
    }).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exports_keep_json_csv_ics_names_without_accepting_destinations() {
        for name in ["data.json", "时间.csv", "calendar.ics", "backup.cailens"] { assert!(suggested_name(name).is_ok()); }
        for name in ["", "../data.json", "C:\\config.json", "data.json:stream", "/tmp/data"] { assert!(suggested_name(name).is_err()); }
    }
}
