//! Trust comes only from a fixed native config or a Rust-owned folder dialog.
//! There is intentionally no command accepting a root path from JavaScript.
use std::{fs, path::{Path, PathBuf}, sync::Mutex};
use serde::{Deserialize, Serialize};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;
use crate::path_security::{atomic_write, lexical, plain, public_path, selected_root};

pub const CONFIG_FILE: &str = "cailens-config.json";
pub struct StorageRoot(pub Mutex<Option<PathBuf>>);

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Config { storage_path: String, schema_version: u32 }

fn config_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join(CONFIG_FILE))
}

fn load(path: &Path) -> Result<Option<PathBuf>, String> {
    lexical(path)?;
    plain(path)?;
    let text = match fs::read_to_string(path) {
        Ok(s) => s,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(format!("FS_CONFIG: {e}")),
    };
    let config: Config = serde_json::from_str(&text).map_err(|e| format!("FS_CONFIG: {e}"))?;
    if config.schema_version != 1 { return Err("FS_CONFIG: unsupported schema".into()); }
    selected_root(Path::new(&config.storage_path)).map(Some)
}

fn save(path: &Path, root: &Path) -> Result<(), String> {
    lexical(path)?;
    plain(path)?;
    let root = selected_root(Path::new(&public_path(root)))?;
    let parent = path.parent().ok_or("FS_CONFIG: missing parent")?;
    fs::create_dir_all(parent).map_err(|e| format!("FS_CONFIG: {e}"))?;
    plain(parent)?;
    let config = Config { storage_path: public_path(&root), schema_version: 1 };
    atomic_write(path, &serde_json::to_vec_pretty(&config).map_err(|e| e.to_string())?)
}

pub fn initialize(app: &tauri::AppHandle) -> Result<(), String> {
    // Invalid/missing roots never grant authority. Log restoration errors and
    // allow the settings UI to select an available directory without data loss.
    let root = load(&config_path(app)?).unwrap_or_else(|error| {
        log::error!("Native storage root was not restored: {error}");
        None
    });
    app.manage(StorageRoot(Mutex::new(root)));
    Ok(())
}

pub fn authorized_root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let state = app.state::<StorageRoot>();
    let guard = state.0.lock().map_err(|e| e.to_string())?;
    let root = guard.as_ref().ok_or("FS_ROOT: select a data directory first")?;
    selected_root(Path::new(&public_path(root)))
}

/// Protect fixed native settings even when an ancestor is selected as data root.
/// Other user data in app-data/config directories remains available.
pub fn protect_config(app: &tauri::AppHandle, path: &Path) -> Result<(), String> {
    protected_config(app)?.check(path)
}

/// Resolve fixed configuration names once per scan, never across commands.
#[derive(Default)]
pub struct ProtectedConfig(Vec<String>);

impl ProtectedConfig {
    pub fn check(&self, path: &Path) -> Result<(), String> {
        let candidate = security_key(path);
        if self.0.iter().any(|file| candidate == *file || candidate.strip_prefix(file.as_str()).is_some_and(|s| s.starts_with('/'))) {
            return Err("FS_SCOPE: native application configuration is protected".into());
        }
        Ok(())
    }
}

pub fn protected_config(app: &tauri::AppHandle) -> Result<ProtectedConfig, String> {
    let mut keys = Vec::new();
    let protected = [
        app.path().app_data_dir().map_err(|e| e.to_string())?.join(CONFIG_FILE),
        app.path().app_config_dir().map_err(|e| e.to_string())?.join("desktop-settings.json"),
    ];
    for file in protected {
        let parent = file.parent().ok_or("FS_CONFIG: missing parent")?;
        plain(parent)?;
        if parent.exists() {
            let file = if file.exists() {
                plain(&file)?;
                file.canonicalize().map_err(|e| e.to_string())?
            } else {
                parent.canonicalize().map_err(|e| e.to_string())?.join(file.file_name().unwrap())
            };
            // Windows aliases/case must not bypass protected filenames.
            keys.push(security_key(&file));
        }
    }
    Ok(ProtectedConfig(keys))
}

fn security_key(path: &Path) -> String {
    let path = public_path(path);
    if cfg!(windows) { path.to_lowercase() } else { path }
}

#[tauri::command]
pub async fn get_storage_root(app: tauri::AppHandle) -> Result<Option<String>, String> {
    // Read only the native state established during startup, never localStorage.
    let state = app.state::<StorageRoot>();
    let guard = state.0.lock().map_err(|e| e.to_string())?;
    guard.as_ref().map(|root| selected_root(Path::new(&public_path(root))).map(|p| public_path(&p))).transpose()
}

#[tauri::command]
pub async fn select_storage_root(app: tauri::AppHandle) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(selected) = app.dialog().file().set_title("选择数据文件夹").blocking_pick_folder() else { return Ok(None); };
        let root = selected_root(&selected.into_path().map_err(|e| e.to_string())?)?;
        protect_config(&app, &root)?;
        let state = app.state::<StorageRoot>();
        let mut guard = state.0.lock().map_err(|e| e.to_string())?;
        save(&config_path(&app)?, &root)?;
        *guard = Some(root.clone());
        drop(guard);
        crate::fs_commands::clear_watcher(&app)?;
        Ok(Some(public_path(&root)))
    }).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn batch_protects_config_and_descendants_but_not_similar_names() {
        let file = Path::new("private/desktop-settings.json");
        let protected = ProtectedConfig(vec![security_key(file)]);
        assert!(protected.check(file).is_err());
        assert!(protected.check(&file.join("nested")).is_err());
        assert!(protected.check(Path::new("private/desktop-settings.json.bak")).is_ok());
        #[cfg(windows)]
        assert!(protected.check(Path::new("PRIVATE/DESKTOP-SETTINGS.JSON")).is_err());
    }
    #[test]
    fn fixed_config_restores_arbitrary_root_and_revalidates_it() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("arbitrary data 数据");
        fs::create_dir(&root).unwrap();
        fs::write(root.join("keep.json"), "keep").unwrap();
        let config = dir.path().join("native").join(CONFIG_FILE);
        assert!(load(&config).unwrap().is_none());
        save(&config, &root).unwrap();
        assert_eq!(load(&config).unwrap().unwrap(), root.canonicalize().unwrap());
        assert_eq!(fs::read_to_string(root.join("keep.json")).unwrap(), "keep");
        fs::remove_dir_all(&root).unwrap();
        assert!(load(&config).is_err());
        fs::write(&config, "broken").unwrap();
        assert!(load(&config).is_err());
    }
}
