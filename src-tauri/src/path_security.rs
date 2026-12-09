//! Shared path boundary for native data I/O. Checks are deliberately repeated near
//! use, but are not handle-relative: a hostile local process can still race them.
use std::{fs, io::Write, path::{Component, Path, PathBuf}};

pub fn public_path(path: &Path) -> String {
    let text = path.to_string_lossy();
    if let Some(unc) = text.strip_prefix(r"\\?\UNC\") {
        format!("//{}", unc.replace('\\', "/"))
    } else {
        text.strip_prefix(r"\\?\").unwrap_or(&text).replace('\\', "/")
    }
}

pub fn lexical(path: &Path) -> Result<(), String> {
    let text = path.to_str().ok_or("FS_PATH: non-UTF-8 path")?;
    if !path.is_absolute() || text.chars().any(char::is_control) {
        return Err("FS_PATH: expected an absolute plain path".into());
    }
    let slash = text.replace('\\', "/");
    if slash.starts_with("//?/") || slash.starts_with("//./") || slash.starts_with("/??/") {
        return Err("FS_PATH: device and verbatim paths are forbidden".into());
    }
    for (i, part) in slash.split('/').enumerate() {
        if part.is_empty() { continue; }
        // A drive colon is allowed only at the start, never in filenames (ADS).
        if i == 0 && part.len() == 2 && part.as_bytes()[0].is_ascii_alphabetic() && part.ends_with(':') {
            continue;
        }
        let base = part.split('.').next().unwrap_or("").to_uppercase();
        let device = matches!(base.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "CLOCK$" | "CONIN$" | "CONOUT$")
            || ["COM", "LPT"].iter().any(|prefix| base.strip_prefix(prefix)
                .map(|n| matches!(n, "1"|"2"|"3"|"4"|"5"|"6"|"7"|"8"|"9"|"¹"|"²"|"³")).unwrap_or(false));
        if part == "." || part == ".." || part.ends_with(['.', ' '])
            || part.contains([':', '<', '>', '"', '|', '?', '*']) || device {
            return Err(format!("FS_PATH: unsafe path component: {part}"));
        }
    }
    for c in path.components() {
        match c {
            Component::ParentDir | Component::CurDir => return Err("FS_PATH: traversal forbidden".into()),
            #[cfg(windows)]
            Component::Prefix(p) if !matches!(p.kind(), std::path::Prefix::Disk(_) | std::path::Prefix::UNC(_, _)) =>
                return Err("FS_PATH: device prefix forbidden".into()),
            _ => ()
        }
    }
    Ok(())
}

pub fn is_link(metadata: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if metadata.file_attributes() & 0x400 != 0 { return true; }
    }
    metadata.file_type().is_symlink()
}

/// Check each existing ancestor, including dangling links and Windows junctions.
pub fn plain(path: &Path) -> Result<(), String> {
    for ancestor in path.ancestors() {
        match fs::symlink_metadata(ancestor) {
            Ok(m) if is_link(&m) => return Err(format!("FS_LINK: {}", ancestor.display())),
            Ok(_) => (),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
            Err(e) => return Err(format!("FS_METADATA: {}: {e}", ancestor.display())),
        }
    }
    Ok(())
}

pub fn selected_root(path: &Path) -> Result<PathBuf, String> {
    lexical(path)?;
    plain(path)?;
    if !path.is_dir() { return Err("FS_ROOT: selected directory is unavailable".into()); }
    let canonical = path.canonicalize().map_err(|e| format!("FS_ROOT: {e}"))?;
    plain(&canonical)?;
    Ok(canonical)
}

pub fn resolve(root: &Path, path: &Path) -> Result<PathBuf, String> {
    lexical(path)?;
    let root = selected_root(Path::new(&public_path(root)))?;
    plain(path)?;
    // Canonicalize the nearest existing ancestor to validate even new paths.
    let mut existing = path;
    let mut suffix = Vec::new();
    loop {
        match fs::symlink_metadata(existing) {
            Ok(_) => break,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                suffix.push(existing.file_name().ok_or("FS_PATH: missing ancestor")?.to_owned());
                existing = existing.parent().ok_or("FS_PATH: missing parent")?;
            }
            Err(e) => return Err(format!("FS_METADATA: {e}")),
        }
    }
    let mut resolved = existing.canonicalize().map_err(|e| format!("FS_PATH: {e}"))?;
    for part in suffix.iter().rev() { resolved.push(part); }
    if !resolved.starts_with(&root) { return Err("FS_SCOPE: path outside selected data directory".into()); }
    plain(&resolved)?;
    Ok(resolved)
}

/// Exclusive, random, same-directory staging; never touches a predictable .tmp.
/// tempfile is already in the lockfile/cache. Persist replaces the destination.
pub fn atomic_write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    plain(path)?;
    let parent = path.parent().ok_or("FS_WRITE: missing parent")?;
    let mut tmp = tempfile::Builder::new().prefix(".cailens-").suffix(".pending").tempfile_in(parent)
        .map_err(|e| format!("FS_TEMP: {e}"))?;
    tmp.write_all(bytes).map_err(|e| format!("FS_WRITE: {e}"))?;
    tmp.as_file().sync_all().map_err(|e| format!("FS_SYNC: {e}"))?;
    plain(path)?;
    tmp.persist(path).map_err(|e| format!("FS_RENAME: {}", e.error))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_escape_ads_devices_and_aliases() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("data");
        fs::create_dir(&root).unwrap();
        for name in ["../outside", "child/../../outside", "file:stream", "NUL.json", "COM1", "LPT¹.txt", "name.", "name ", "./x"] {
            assert!(resolve(&root, &root.join(name)).is_err(), "{name}");
        }
        for raw in [r"\\?\C:\Windows", r"\\.\NUL", r"C:relative"] { assert!(lexical(Path::new(raw)).is_err()); }
        assert!(resolve(&root, &dir.path().join("data-sibling/x")).is_err());
        assert!(resolve(&root, &root.join("new/deep/file.json")).is_ok());
    }
    #[test]
    fn random_staging_preserves_existing_files_and_fixed_tmp_traps() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("data.json");
        fs::write(path.with_extension("json.tmp"), "trap").unwrap();
        atomic_write(&path, b"old").unwrap();
        atomic_write(&path, b"new").unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "new");
        assert_eq!(fs::read_to_string(path.with_extension("json.tmp")).unwrap(), "trap");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 2);
        assert!(atomic_write(&dir.path().join("missing/file"), b"bad").is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "new");
    }
}
