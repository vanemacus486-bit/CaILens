use std::{fs, path::{Path, PathBuf}, sync::Mutex};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use notify::{Config, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use crate::{path_security as security, storage_root};

#[derive(Serialize)]
pub struct FileEntry { pub path: String, pub modified: u64 }
#[derive(Serialize)]
pub struct FileEntryWithContent { pub path: String, pub modified: u64, pub content: String }
#[derive(Clone, Serialize)]
pub struct FsChangeEvent { pub kind: String, pub path: String }
#[derive(Clone, Serialize)]
struct ScanSkipped { path: String, reason: String }

async fn run_blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| format!("Task join error: {e}"))?
}

fn scoped(app: &AppHandle, path: &str) -> Result<PathBuf, String> {
    let root = storage_root::authorized_root(app)?;
    let path = security::resolve(&root, Path::new(path))?;
    storage_root::protect_config(app, &path)?;
    Ok(path)
}

fn report_skip(app: Option<&AppHandle>, path: &Path, reason: &str) {
    log::warn!("FS_SCAN_SKIPPED: {}: {reason}", path.display());
    if let Some(app) = app {
        let _ = app.emit("fs-scan-skipped", ScanSkipped { path: security::public_path(path), reason: reason.into() });
    }
}

/// Iterative traversal: no stack overflow, no child symlinks/reparse points,
/// and a visited set prevents duplicate canonical directories/cycles.
pub(crate) fn walk(root: &Path, app: Option<&AppHandle>) -> Result<(Vec<PathBuf>, Vec<PathBuf>, usize), String> {
    let protected = app.map(storage_root::protected_config).transpose()?.unwrap_or_default();
    let mut pending = vec![root.to_path_buf()];
    let mut dirs = Vec::new();
    let mut files = Vec::new();
    let mut seen = std::collections::HashSet::new();
    let mut skipped = 0;
    while let Some(dir) = pending.pop() {
        security::plain(&dir)?;
        let metadata = match fs::symlink_metadata(&dir) {
            Ok(m) => m,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound && dir == root => continue,
            Err(e) => return Err(format!("FS_SCAN: {}: {e}", dir.display())),
        };
        if !metadata.is_dir() { continue; }
        let canonical = dir.canonicalize().map_err(|e| e.to_string())?;
        if !seen.insert(canonical) { continue; }
        dirs.push(dir.clone());
        for entry in fs::read_dir(&dir).map_err(|e| format!("FS_SCAN: {e}"))? {
            let entry = entry.map_err(|e| e.to_string())?;
            let path = entry.path();
            // DirEntry metadata does not follow symlinks. On Windows this uses
            // the directory enumeration's attributes, including REPARSE_POINT.
            let m = entry.metadata().map_err(|e| e.to_string())?;
            let reason = if security::is_link(&m) { Some("link or reparse point".to_string()) }
                else if let Err(e) = security::lexical(Path::new(&security::public_path(&path))) { Some(e) }
                else { protected.check(&path).err() };
            if let Some(reason) = reason {
                skipped += 1;
                report_skip(app, &path, &reason);
                continue;
            }
            // Ancestors are checked at point of use: at the top of this loop
            // for a directory, and by scoped() or read_batch() for a file.
            if m.is_dir() { pending.push(path); }
            else if m.is_file() && path.extension().map(|e| e == "json").unwrap_or(false) { files.push(path); }
        }
    }
    Ok((dirs, files, skipped))
}

fn modified(path: &Path) -> u64 {
    fs::metadata(path).ok().and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0)
}

#[tauri::command]
pub async fn read_dir_recursive(app: AppHandle, path: String) -> Result<Vec<FileEntry>, String> {
    run_blocking(move || {
        let root = scoped(&app, &path)?;
        let (_, files, _) = walk(&root, Some(&app))?;
        files.into_iter().map(|p| {
            let p = scoped(&app, &security::public_path(&p))?;
            Ok(FileEntry { path: security::public_path(&p), modified: modified(&p) })
        }).collect()
    }).await
}

// Only accepts names from walk(), which already checked lexical components.
// Recheck the entire ancestor chain at use time and constrain canonical names
// to the requested subtree. Never reuse a per-scan check for a write.
fn read_batch(root: &Path, files: &[PathBuf], protected: &storage_root::ProtectedConfig) -> Result<Vec<FileEntryWithContent>, String> {
    use std::io::Read;
    let read = |paths: &[PathBuf]| -> Result<Vec<_>, String> {
        paths.iter().map(|path| {
            security::plain(path)?;
            let p = path.canonicalize().map_err(|e| format!("FS_PATH: {e}"))?;
            if !p.starts_with(root) { return Err("FS_SCOPE: outside scanned directory".into()); }
            protected.check(&p)?;
            if p != *path { security::plain(&p)?; }
            let mut file = fs::File::open(&p).map_err(|e| format!("FS_READ: {e}"))?;
            let mut content = String::new();
            file.read_to_string(&mut content).map_err(|e| format!("FS_READ: {e}"))?;
            let modified = file.metadata().ok().and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0);
            Ok(FileEntryWithContent { path: security::public_path(&p), modified, content })
        }).collect()
    };
    if files.len() < 32 { return read(files); }
    // Join chunks in input order, with bounded concurrency even for large archives.
    std::thread::scope(|scope| {
        let jobs: Vec<_> = files.chunks(files.len().div_ceil(4))
            .map(|chunk| scope.spawn(move || read(chunk))).collect();
        let mut rows = Vec::with_capacity(files.len());
        for job in jobs {
            rows.extend(job.join().map_err(|_| "FS_READ: worker failed")??);
        }
        Ok(rows)
    })
}

#[tauri::command]
pub async fn read_dir_with_content(app: AppHandle, path: String) -> Result<Vec<FileEntryWithContent>, String> {
    run_blocking(move || {
        let root = scoped(&app, &path)?;
        let (_, files, _) = walk(&root, Some(&app))?;
        let rows = read_batch(&root, &files, &storage_root::protected_config(&app)?)?;
        if scoped(&app, &path)? != root { return Err("FS_SCOPE: directory changed during scan".into()); }
        Ok(rows)
    }).await
}

/// Paths only — no file contents. Lets the background history loader read
/// event files in small batches (one month at a time) so the UI thread stays
/// responsive while the archive fills in, instead of one huge directory scan.
#[tauri::command]
pub async fn list_dir_files(app: AppHandle, path: String) -> Result<Vec<FileEntry>, String> {
    run_blocking(move || {
        let root = scoped(&app, &path)?;
        let (_, files, _) = walk(&root, Some(&app))?;
        let entries = files.into_iter().map(|p| FileEntry {
            path: security::public_path(&p),
            modified: modified(&p),
        }).collect();
        if scoped(&app, &path)? != root { return Err("FS_SCOPE: directory changed during scan".into()); }
        Ok(entries)
    }).await
}

/// Read a specific list of files (paths come from `list_dir_files`).
/// Used by the background history loader to pull the archive in small batches:
/// between batches the webview yields, so clicks keep responding.
#[tauri::command]
pub async fn read_files(app: AppHandle, paths: Vec<String>) -> Result<Vec<FileEntryWithContent>, String> {
    run_blocking(move || {
        let root = storage_root::authorized_root(&app)?;
        let protected = storage_root::protected_config(&app)?;
        let mut files = Vec::with_capacity(paths.len());
        for path in &paths {
            let resolved = security::resolve(&root, Path::new(path))?;
            protected.check(&resolved)?;
            files.push(resolved);
        }
        read_batch(&root, &files, &protected)
    }).await
}

/// Event file names are `YYYY-MM-DD-<uuid>.json` (dated by the event's start day).
/// True when the date prefix falls in the half-open range [from, to).
pub(crate) fn date_in_range(name: &str, from: &str, to: &str) -> bool {
    let Some(date) = name.get(..10) else { return false };
    let bytes = date.as_bytes();
    bytes[4] == b'-' && bytes[7] == b'-' && date >= from && date < to
}

/// Read only event files whose name date prefix falls in [from, to).
/// Startup uses this to load just the current week instead of whole month dirs.
pub async fn read_event_files_in_range(app: AppHandle, path: String, from: String, to: String) -> Result<Vec<FileEntryWithContent>, String> {
    run_blocking(move || {
        let root = scoped(&app, &path)?;
        let (_, files, _) = walk(&root, Some(&app))?;
        let picked: Vec<PathBuf> = files.into_iter().filter(|p| {
            p.file_name().and_then(|n| n.to_str()).map(|n| date_in_range(n, &from, &to)).unwrap_or(false)
        }).collect();
        let rows = read_batch(&root, &picked, &storage_root::protected_config(&app)?)?;
        if scoped(&app, &path)? != root { return Err("FS_SCOPE: directory changed during scan".into()); }
        Ok(rows)
    }).await
}

#[tauri::command]
pub async fn read_text_file(app: AppHandle, path: String) -> Result<String, String> {
    run_blocking(move || fs::read_to_string(scoped(&app, &path)?).map_err(|e| format!("FS_READ: {e}"))).await
}
#[tauri::command]
pub async fn write_text_file(app: AppHandle, path: String, content: String) -> Result<(), String> {
    run_blocking(move || security::atomic_write(&scoped(&app, &path)?, content.as_bytes())).await
}
#[tauri::command]
pub async fn delete_file(app: AppHandle, path: String) -> Result<(), String> {
    run_blocking(move || fs::remove_file(scoped(&app, &path)?).map_err(|e| format!("FS_DELETE: {e}"))).await
}
#[tauri::command]
pub async fn create_dir_all(app: AppHandle, path: String) -> Result<(), String> {
    run_blocking(move || {
        let target = scoped(&app, &path)?;
        fs::create_dir_all(&target).map_err(|e| format!("FS_MKDIR: {e}"))?;
        scoped(&app, &path)?;
        Ok(())
    }).await
}
#[tauri::command]
pub async fn get_next_sequence(app: AppHandle, dir: String, prefix: String) -> Result<u32, String> {
    run_blocking(move || {
        let path = scoped(&app, &dir)?;
        let entries = match fs::read_dir(path) {
            Ok(e) => e,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(1),
            Err(e) => return Err(format!("FS_SEQUENCE: {e}")),
        };
        let mut max = 0;
        for entry in entries {
            let entry = entry.map_err(|e| e.to_string())?;
            let m = fs::symlink_metadata(entry.path()).map_err(|e| e.to_string())?;
            if security::is_link(&m) || !m.is_file() { continue; }
            let name = entry.file_name();
            if let Some(n) = name.to_str().and_then(|s| s.strip_prefix(&prefix)).and_then(|s| s.strip_suffix(".json")).and_then(|s| s.parse::<u32>().ok()) {
                max = max.max(n);
            }
        }
        max.checked_add(1).ok_or_else(|| "FS_SEQUENCE: exhausted".into())
    }).await
}

#[derive(Default)]
pub struct WatcherState(Mutex<Option<RecommendedWatcher>>);
pub fn clear_watcher(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<WatcherState>();
    *state.0.lock().map_err(|e| e.to_string())? = None;
    Ok(())
}

#[tauri::command]
pub async fn watch_dir(app: AppHandle, path: String) -> Result<(), String> {
    run_blocking(move || {
        let root = scoped(&app, &path)?;
        let (dirs, _, _) = walk(&root, Some(&app))?;
        let handle = app.clone();
        let watched_root = root.clone();
        let mut watcher = RecommendedWatcher::new(move |res: Result<notify::Event, notify::Error>| {
            match res {
                Ok(event) => {
                    let kind = match event.kind { EventKind::Create(_) => "create", EventKind::Modify(_) => "modify", EventKind::Remove(_) => "remove", _ => return };
                    for p in event.paths {
                        let text = security::public_path(&p);
                        let Ok(checked) = scoped(&handle, &text) else { continue; };
                        if !checked.starts_with(&watched_root) { continue; }
                        let _ = handle.emit("fs-change", FsChangeEvent { kind: kind.into(), path: text });
                        // Add watches for new plain directories without ever asking the
                        // OS recursive watcher to follow junctions. Revalidate in worker.
                        if checked.is_dir() && kind == "create" {
                            let handle = handle.clone();
                            let root = watched_root.clone();
                            tauri::async_runtime::spawn_blocking(move || {
                                if let Ok(p) = scoped(&handle, &security::public_path(&checked)) {
                                    if let Ok((dirs, _, _)) = walk(&p, Some(&handle)) {
                                        let state = handle.state::<WatcherState>();
                                        if let Ok(mut guard) = state.0.lock() {
                                            if storage_root::authorized_root(&handle).ok().as_ref() == Some(&root) {
                                                if let Some(w) = guard.as_mut() { for d in dirs { if security::plain(&d).is_ok() { let _ = w.watch(&d, RecursiveMode::NonRecursive); } } }
                                            }
                                        };
                                    }
                                }
                            });
                        }
                    }
                }
                Err(error) => log::warn!("FS_WATCH: {error}"),
            }
        }, Config::default()).map_err(|e| e.to_string())?;
        for dir in dirs {
            scoped(&app, &security::public_path(&dir))?;
            watcher.watch(&dir, RecursiveMode::NonRecursive).map_err(|e| e.to_string())?;
        }
        let state = app.state::<WatcherState>();
        *state.0.lock().map_err(|e| e.to_string())? = Some(watcher);
        Ok(())
    }).await
}
#[tauri::command]
pub async fn stop_watching(app: AppHandle) -> Result<(), String> { clear_watcher(&app) }

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn real_tree_reads_nested_json_and_missing_roots() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join("events/2026/11")).unwrap();
        fs::write(dir.path().join("events/2026/11/event.json"), "{}").unwrap();
        fs::write(dir.path().join("ignore.csv"), "csv").unwrap();
        let (dirs, files, skipped) = walk(dir.path(), None).unwrap();
        assert_eq!((dirs.len(), files.len(), skipped), (4, 1, 0));
        assert_eq!(fs::read_to_string(&files[0]).unwrap(), "{}");
        assert!(walk(&dir.path().join("missing"), None).unwrap().1.is_empty());
    }
    #[test]
    fn date_range_accepts_dated_and_legacy_numbered_names_only() {
        assert!(date_in_range("2026-12-18-0001.json", "2026-12-14", "2026-12-21"));
        assert!(date_in_range("2026-12-14-legacy.json", "2026-12-14", "2026-12-21"));
        assert!(!date_in_range("2026-12-21-0001.json", "2026-12-14", "2026-12-21"));
        assert!(!date_in_range("2026-12-13-0001.json", "2026-12-14", "2026-12-21"));
        // Old names without a YYYY-MM-DD prefix are only found by full completion.
        assert!(!date_in_range("event.json", "2026-12-14", "2026-12-21"));
        assert!(!date_in_range("2026-1-5-old.json", "2026-12-14", "2026-12-21"));
    }
    #[test]
    fn batch_preserves_input_order_and_rejects_out_of_scope_files() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let data = root.join("events");
        fs::create_dir(&data).unwrap();
        let protected = storage_root::ProtectedConfig::default();
        let files: Vec<_> = (0..65).rev().map(|n| {
            let file = data.join(format!("{n}.json"));
            fs::write(&file, n.to_string()).unwrap();
            file
        }).collect();
        let rows = read_batch(&data, &files, &protected).unwrap();
        assert_eq!(rows.len(), files.len());
        for (i, row) in rows.iter().enumerate() {
            assert_eq!(row.content, (64 - i).to_string());
            assert_eq!(row.path, security::public_path(&files[i]));
        }
        let outside = root.join("other.json");
        fs::write(&outside, "{}").unwrap();
        assert!(read_batch(&data, &[outside], &protected).is_err());
    }
    #[test]
    fn real_links_junctions_and_loops_are_rejected_and_skipped() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("data");
        let outside = dir.path().join("outside");
        fs::create_dir_all(&root).unwrap(); fs::create_dir_all(&outside).unwrap();
        fs::write(root.join("keep.json"), "keep").unwrap();
        fs::write(outside.join("secret.json"), "secret").unwrap();
        #[cfg(windows)]
        fn link(target: &Path, path: &Path) {
            // Junctions do not require developer mode / symlink privileges.
            let result = std::process::Command::new("cmd").args(["/D", "/C", "mklink", "/J"])
                .arg(path).arg(target).output().unwrap();
            assert!(result.status.success(), "junction: {}", String::from_utf8_lossy(&result.stderr));
        }
        #[cfg(unix)]
        fn link(target: &Path, path: &Path) { std::os::unix::fs::symlink(target, path).unwrap(); }
        link(&outside, &root.join("escape"));
        link(&root, &root.join("loop"));
        assert!(security::resolve(&root, &root.join("escape/secret.json")).is_err());
        assert!(security::resolve(&root, &root.join("escape/new.json")).is_err());
        let (_, files, skipped) = walk(&root, None).unwrap();
        assert_eq!((files.len(), skipped), (1, 2));
        assert_eq!(fs::read_to_string(outside.join("secret.json")).unwrap(), "secret");
        fs::remove_dir(root.join("escape")).or_else(|_| fs::remove_file(root.join("escape"))).unwrap();
        fs::remove_dir(root.join("loop")).or_else(|_| fs::remove_file(root.join("loop"))).unwrap();
    }
}
