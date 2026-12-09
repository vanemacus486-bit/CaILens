use serde::{Deserialize, Serialize};
use std::{fs, path::Path, sync::Mutex};
use tauri::Manager;

const SETTINGS_FILE: &str = "desktop-settings.json";
const DEFAULT_BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection";

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopSettings {
    hardware_acceleration: bool,
}

impl Default for DesktopSettings {
    fn default() -> Self {
        Self { hardware_acceleration: true }
    }
}

pub struct DesktopSettingsState {
    // All windows in one process must use the same WebView2 arguments.
    pub active_hardware_acceleration: bool,
    write_lock: Mutex<()>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HardwareAccelerationStatus {
    supported: bool,
    enabled: bool,
    restart_required: bool,
}

fn read_settings(path: &Path) -> Result<DesktopSettings, String> {
    crate::path_security::lexical(path)?;
    crate::path_security::plain(path)?;
    match fs::read_to_string(path) {
        Ok(text) => serde_json::from_str(&text).map_err(|e| format!("Read desktop settings: {e}")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(DesktopSettings::default()),
        Err(e) => Err(format!("Read desktop settings: {e}")),
    }
}

fn save_settings(path: &Path, settings: &DesktopSettings) -> Result<(), String> {
    crate::path_security::lexical(path)?;
    crate::path_security::plain(path)?;
    let dir = path.parent().ok_or("Invalid desktop settings path")?;
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    crate::path_security::atomic_write(path, &serde_json::to_vec_pretty(settings).map_err(|e| e.to_string())?)
}

pub fn initialize(app: &tauri::AppHandle) -> Result<(), String> {
    let path = app.path().app_config_dir().map_err(|e| e.to_string())?.join(SETTINGS_FILE);
    let settings = read_settings(&path).unwrap_or_else(|error| {
        // Keep the application usable; the settings page still reports the read error.
        log::error!("{error}");
        DesktopSettings::default()
    });
    app.manage(DesktopSettingsState {
        active_hardware_acceleration: settings.hardware_acceleration,
        write_lock: Mutex::new(()),
    });
    Ok(())
}

pub fn browser_args(app: &tauri::AppHandle) -> String {
    browser_args_for(app.state::<DesktopSettingsState>().active_hardware_acceleration)
}

fn browser_args_for(enabled: bool) -> String {
    if enabled {
        DEFAULT_BROWSER_ARGS.to_string()
    } else {
        format!("{DEFAULT_BROWSER_ARGS} --disable-gpu")
    }
}

fn status(settings: &DesktopSettings, active: bool) -> HardwareAccelerationStatus {
    HardwareAccelerationStatus {
        supported: cfg!(target_os = "windows"),
        enabled: settings.hardware_acceleration,
        restart_required: settings.hardware_acceleration != active,
    }
}

#[tauri::command]
pub async fn get_hardware_acceleration(app: tauri::AppHandle) -> Result<HardwareAccelerationStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<DesktopSettingsState>();
        let _guard = state.write_lock.lock().map_err(|e| e.to_string())?;
        let path = app.path().app_config_dir().map_err(|e| e.to_string())?.join(SETTINGS_FILE);
        Ok(status(&read_settings(&path)?, state.active_hardware_acceleration))
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn set_hardware_acceleration(app: tauri::AppHandle, enabled: bool) -> Result<HardwareAccelerationStatus, String> {
    if !cfg!(target_os = "windows") {
        return Err("Hardware acceleration settings are available on Windows desktop.".into());
    }
    let handle = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let state = handle.state::<DesktopSettingsState>();
        let _guard = state.write_lock.lock().map_err(|e| e.to_string())?;
        let dir = handle.path().app_config_dir().map_err(|e| e.to_string())?;
        let path = dir.join(SETTINGS_FILE);
        let mut settings = read_settings(&path)?;
        settings.hardware_acceleration = enabled;
        save_settings(&path, &settings)?;
        Ok::<_, String>(status(&settings, state.active_hardware_acceleration))
    }).await.map_err(|e| e.to_string())??;
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_settings_default_to_acceleration_on() {
        let path = std::env::temp_dir().join(format!("cailens-absent-{}-settings.json", std::process::id()));
        assert!(read_settings(&path).unwrap().hardware_acceleration);
    }

    #[test]
    fn acceleration_persists_across_reads_and_can_be_overwritten() {
        let dir = std::env::temp_dir().join(format!("cailens-hardware-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join(SETTINGS_FILE);
        save_settings(&path, &DesktopSettings { hardware_acceleration: false }).unwrap();
        assert!(!read_settings(&path).unwrap().hardware_acceleration);
        save_settings(&path, &DesktopSettings { hardware_acceleration: true }).unwrap();
        assert!(read_settings(&path).unwrap().hardware_acceleration);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn disabled_acceleration_adds_gpu_flag_without_losing_default_args() {
        assert_eq!(browser_args_for(true), DEFAULT_BROWSER_ARGS);
        assert!(browser_args_for(false).ends_with(" --disable-gpu"));
        assert!(browser_args_for(false).starts_with(DEFAULT_BROWSER_ARGS));
    }

    #[test]
    fn restart_requirement_tracks_running_value() {
        let settings = DesktopSettings { hardware_acceleration: false };
        assert!(status(&settings, true).restart_required);
        assert!(!status(&settings, false).restart_required);
    }

    #[test]
    fn malformed_config_is_reported() {
        assert!(serde_json::from_str::<DesktopSettings>("{\"hardwareAcceleration\":\"false\"}").is_err());
        let decoded: DesktopSettings = serde_json::from_str("{\"hardwareAcceleration\":false}").unwrap();
        assert!(!decoded.hardware_acceleration);
    }
}
