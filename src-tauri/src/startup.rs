//! Overlap the initial week scan with WebView creation. No persistent cache.
use crate::{
    fs_commands::{self, FileEntryWithContent},
    path_security, storage_root,
};
use chrono::{Datelike, Duration as ChronoDuration, Local, NaiveDate};
use std::{
    collections::HashMap,
    fs,
    path::Path,
    sync::Mutex,
    time::{Duration, Instant, UNIX_EPOCH},
};
use tauri::{async_runtime, AppHandle, Manager, WebviewWindow};

type Scan = async_runtime::JoinHandle<Result<Vec<FileEntryWithContent>, String>>;
struct StartupReads {
    started: Instant,
    pending: Mutex<HashMap<String, Scan>>,
}

/// 当周读取范围(与前端 quickScanInitial 一致):
/// 从前一个周日读到下周一（不含），覆盖周日跨夜进入本周的事件。
/// 这只是按起始日文件名筛选的候选项；更早开始的长事件、移动/旧文件名事件由后台补齐纠正。
pub(crate) fn week_range(today: NaiveDate) -> (String, String) {
    let monday = today - ChronoDuration::days(today.weekday().num_days_from_monday() as i64);
    let from = monday - ChronoDuration::days(1);
    let to = monday + ChronoDuration::days(7);
    (from.format("%Y-%m-%d").to_string(), to.format("%Y-%m-%d").to_string())
}

fn range_key(from: &str, to: &str) -> String {
    format!("{from}..{to}")
}

pub fn begin(app: &AppHandle) {
    let mut pending = HashMap::new();
    // Only the native configuration establishes the root. Never use a web-provided hint.
    if let Ok(root) = app.state::<storage_root::StorageRoot>().0.lock() {
        if let Some(root) = root.as_ref() {
            let events = path_security::public_path(&root.join("events"));
            let (from, to) = week_range(Local::now().date_naive());
            let key = range_key(&from, &to);
            let scan = fs_commands::read_event_files_in_range(app.clone(), events, from, to);
            pending.insert(key, async_runtime::spawn(scan));
        }
    }
    app.manage(StartupReads {
        started: Instant::now(),
        pending: Mutex::new(pending),
    });
}

// Recheck the live tree before handing off the one-shot result: a changed file,
// nested layout or reparse point falls back to the normal scoped reader.
fn unchanged_range(root: &Path, from: &str, to: &str, rows: &[FileEntryWithContent]) -> std::io::Result<bool> {
    let mut expected: HashMap<&str, &FileEntryWithContent> =
        rows.iter().map(|row| (row.path.as_str(), row)).collect();
    let (_, files, _) = fs_commands::walk(root, None).map_err(std::io::Error::other)?;
    for path in files {
        let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
        if !fs_commands::date_in_range(name, from, to) {
            continue;
        }
        let meta = fs::symlink_metadata(&path)?;
        if path_security::is_link(&meta) {
            return Ok(false);
        }
        let Some(row) = expected.remove(path_security::public_path(&path).as_str()) else {
            return Ok(false);
        };
        let modified = meta.modified()?.duration_since(UNIX_EPOCH).ok().map(|d| d.as_millis() as u64);
        if modified != Some(row.modified) || meta.len() != row.content.len() as u64 {
            return Ok(false);
        }
    }
    Ok(expected.is_empty())
}

/// 启动预热的「当周」事件读取:命中预热结果且文件未变才复用,否则走正常读取。
#[tauri::command]
pub async fn read_event_files_in_range(
    app: AppHandle,
    window: WebviewWindow,
    path: String,
    from: String,
    to: String,
    startup: Option<bool>,
) -> Result<Vec<FileEntryWithContent>, String> {
    if startup == Some(true) && window.label() == crate::MAIN_WINDOW_LABEL {
        let scan = {
            let reads = app.state::<StartupReads>();
            let mut pending = reads.pending.lock().map_err(|e| e.to_string())?;
            if reads.started.elapsed() > Duration::from_secs(5) {
                pending.clear();
            }
            pending.remove(&range_key(&from, &to))
        };
        if let Some(scan) = scan {
            if let Ok(Ok(rows)) = scan.await {
                let handle = app.clone();
                let (requested, from_c, to_c) = (path.clone(), from.clone(), to.clone());
                let checked = async_runtime::spawn_blocking(move || {
                    let root = storage_root::authorized_root(&handle)?;
                    let dir = path_security::resolve(&root, Path::new(&requested))?;
                    storage_root::protect_config(&handle, &dir)?;
                    Ok::<_, String>(unchanged_range(&dir, &from_c, &to_c, &rows).unwrap_or(false).then_some(rows))
                })
                .await
                .map_err(|e| e.to_string())??;
                if let Some(rows) = checked {
                    return Ok(rows);
                }
            }
        }
    }
    fs_commands::read_event_files_in_range(app, path, from, to).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn week_range_starts_the_previous_sunday_and_ends_next_monday() {
        // 2027-01-31 是周日:所属周从 2027-01-25(周一)开始
        let (from, to) = week_range(NaiveDate::from_ymd_opt(2027, 1, 31).unwrap());
        assert_eq!((from.as_str(), to.as_str()), ("2027-01-24", "2027-02-01"));
        // 周一当天:同一周
        let (from, to) = week_range(NaiveDate::from_ymd_opt(2027, 1, 25).unwrap());
        assert_eq!((from.as_str(), to.as_str()), ("2027-01-24", "2027-02-01"));
        // 2026-12-31(周四):周跨年
        let (from, to) = week_range(NaiveDate::from_ymd_opt(2026, 12, 31).unwrap());
        assert_eq!((from.as_str(), to.as_str()), ("2026-12-27", "2027-01-04"));
        // 2026-12-18(周五):本周
        let (from, to) = week_range(NaiveDate::from_ymd_opt(2026, 12, 18).unwrap());
        assert_eq!((from.as_str(), to.as_str()), ("2026-12-13", "2026-12-21"));
    }

    #[test]
    fn changed_week_file_is_never_reused() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path();
        fs::create_dir_all(dir.join("2026/12")).unwrap();
        let file = dir.join("2026/12/2026-12-18-event.json");
        fs::write(&file, "{}").unwrap();
        let rows = [FileEntryWithContent {
            path: path_security::public_path(&file),
            content: "{}".into(),
            modified: file
                .metadata()
                .unwrap()
                .modified()
                .unwrap()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_millis() as u64,
        }];
        assert!(unchanged_range(dir, "2026-12-14", "2026-12-21", &rows).unwrap());
        // 范围外的文件变动不算变化
        fs::write(dir.join("2026/12/2026-11-01-old.json"), "{}").unwrap();
        assert!(unchanged_range(dir, "2026-12-14", "2026-12-21", &rows).unwrap());
        // 范围内的文件内容变了 → 不可复用
        fs::write(&file, "{\"data\":1}").unwrap();
        assert!(!unchanged_range(dir, "2026-12-14", "2026-12-21", &rows).unwrap());
        // 范围内多了一个文件 → 不可复用
        fs::write(&file, "{}").unwrap();
        fs::write(dir.join("2026/12/2026-12-15-new.json"), "{}").unwrap();
        assert!(!unchanged_range(dir, "2026-12-14", "2026-12-21", &rows).unwrap());
    }
}
