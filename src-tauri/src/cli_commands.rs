//! User-scoped desktop CLI registration. No shell, npm install or administrator privileges.
use serde::Serialize;
use std::path::PathBuf;
use tauri::Manager;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CliStatus {
    pub supported: bool,
    pub enabled: bool,
    pub installed: bool,
    pub can_enable: bool,
    pub node_available: bool,
    pub node_path: Option<String>,
    pub node_version: Option<String>,
    pub resources_available: bool,
    pub command_path: Option<String>,
    pub reason: Option<String>,
    pub restart_terminal: bool,
}

fn resources(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let packaged = app
        .path()
        .resource_dir()
        .map_err(|e| format!("CLI_RESOURCE: {e}"))?
        .join("cli");
    if packaged.join("package.json").is_file() {
        return Ok(packaged);
    }
    #[cfg(debug_assertions)]
    {
        let development = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources/cli");
        if development.join("package.json").is_file() {
            return Ok(development);
        }
    }
    Ok(packaged)
}

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| format!("CLI_TASK: {e}"))?
}

#[tauri::command]
pub async fn cli_status(app: tauri::AppHandle) -> Result<CliStatus, String> {
    let source = resources(&app)?;
    blocking(move || platform::status(&source)).await
}

#[tauri::command]
pub async fn cli_enable(app: tauri::AppHandle) -> Result<CliStatus, String> {
    let source = resources(&app)?;
    blocking(move || platform::enable(&source)).await
}

#[tauri::command]
pub async fn cli_disable(app: tauri::AppHandle) -> Result<CliStatus, String> {
    let source = resources(&app)?;
    blocking(move || platform::disable(&source)).await
}

#[cfg(not(windows))]
mod platform {
    use super::*;
    use std::path::Path;
    pub fn status(_: &Path) -> Result<CliStatus, String> {
        Ok(CliStatus {
            supported: false,
            enabled: false,
            installed: false,
            can_enable: false,
            node_available: false,
            node_path: None,
            node_version: None,
            resources_available: false,
            command_path: None,
            reason: Some("当前仅支持 Windows 用户级命令行注册。其他平台可使用 npm link。".into()),
            restart_terminal: false,
        })
    }
    pub fn enable(_: &Path) -> Result<CliStatus, String> {
        Err("CLI_UNSUPPORTED: 当前仅支持 Windows。".into())
    }
    pub fn disable(source: &Path) -> Result<CliStatus, String> {
        status(source)
    }
}

#[cfg(windows)]
mod platform {
    use super::*;
    use serde::{Deserialize, Serialize};
    use std::ffi::OsString;
    use std::{
        env, fs,
        io::Write,
        os::windows::{
            ffi::{OsStrExt, OsStringExt},
            process::CommandExt,
        },
        path::Path,
        process::Command,
        sync::Mutex,
    };

    static MUTATION: Mutex<()> = Mutex::new(());
    const OWNER: &str = "com.cailens.app.desktop-cli.v1";
    const CREATE_NO_WINDOW: u32 = 0x08000000;
    const HKCU: isize = -2147483647;
    const HKLM: isize = -2147483646;
    const USER_ENV: &str = "Environment";
    const MACHINE_ENV: &str = "SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment";
    const EXTENSIONS: [&str; 6] = [".com", ".exe", ".bat", ".cmd", ".ps1", ""];

    #[link(name = "advapi32")]
    extern "system" {
        fn RegOpenKeyExW(
            key: isize,
            subkey: *const u16,
            options: u32,
            access: u32,
            result: *mut isize,
        ) -> i32;
        fn RegQueryValueExW(
            key: isize,
            name: *const u16,
            reserved: *mut u32,
            kind: *mut u32,
            data: *mut u8,
            size: *mut u32,
        ) -> i32;
        fn RegSetValueExW(
            key: isize,
            name: *const u16,
            reserved: u32,
            kind: u32,
            data: *const u8,
            size: u32,
        ) -> i32;
        fn RegDeleteValueW(key: isize, name: *const u16) -> i32;
        fn RegCloseKey(key: isize) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn ExpandEnvironmentStringsW(source: *const u16, destination: *mut u16, size: u32) -> u32;
    }
    #[link(name = "user32")]
    extern "system" {
        fn SendMessageTimeoutW(
            window: isize,
            message: u32,
            wparam: usize,
            lparam: isize,
            flags: u32,
            timeout: u32,
            result: *mut usize,
        ) -> isize;
    }

    fn wide(s: &str) -> Vec<u16> {
        std::ffi::OsStr::new(s)
            .encode_wide()
            .chain(Some(0))
            .collect()
    }
    struct Key(isize);
    impl Drop for Key {
        fn drop(&mut self) {
            unsafe {
                RegCloseKey(self.0);
            }
        }
    }
    #[derive(Clone)]
    struct RegistryPath {
        value: Option<String>,
        kind: u32,
    }
    fn open(root: isize, name: &str, write: bool) -> Result<Key, String> {
        let mut key = 0;
        let result = unsafe {
            RegOpenKeyExW(
                root,
                wide(name).as_ptr(),
                0,
                if write { 0x0003 } else { 0x0001 },
                &mut key,
            )
        };
        if result != 0 {
            return Err(format!("CLI_REGISTRY: 打开 {name} 失败 (Windows {result})"));
        }
        Ok(Key(key))
    }
    fn read_path(root: isize, name: &str) -> Result<RegistryPath, String> {
        let key = open(root, name, false)?;
        let mut kind = 0;
        let mut size = 0;
        let result = unsafe {
            RegQueryValueExW(
                key.0,
                wide("Path").as_ptr(),
                std::ptr::null_mut(),
                &mut kind,
                std::ptr::null_mut(),
                &mut size,
            )
        };
        if result == 2 {
            return Ok(RegistryPath {
                value: None,
                kind: 2,
            });
        }
        if result != 0 || ![1, 2].contains(&kind) {
            return Err(format!(
                "CLI_REGISTRY: PATH 类型或读取失败 (Windows {result}, type {kind})"
            ));
        }
        let mut data = vec![0u16; size as usize / 2 + 1];
        let result = unsafe {
            RegQueryValueExW(
                key.0,
                wide("Path").as_ptr(),
                std::ptr::null_mut(),
                &mut kind,
                data.as_mut_ptr().cast(),
                &mut size,
            )
        };
        if result != 0 {
            return Err(format!("CLI_REGISTRY: 读取 PATH 失败 (Windows {result})"));
        }
        while data.last() == Some(&0) {
            data.pop();
        }
        Ok(RegistryPath {
            value: Some(OsString::from_wide(&data).to_string_lossy().into_owned()),
            kind,
        })
    }
    fn write_path(value: &RegistryPath) -> Result<(), String> {
        let key = open(HKCU, USER_ENV, true)?;
        let result = if let Some(text) = &value.value {
            let data = wide(text);
            unsafe {
                RegSetValueExW(
                    key.0,
                    wide("Path").as_ptr(),
                    0,
                    value.kind,
                    data.as_ptr().cast(),
                    (data.len() * 2) as u32,
                )
            }
        } else {
            unsafe { RegDeleteValueW(key.0, wide("Path").as_ptr()) }
        };
        if result != 0 && !(result == 2 && value.value.is_none()) {
            return Err(format!(
                "CLI_REGISTRY: 写入用户 PATH 失败 (Windows {result})"
            ));
        }
        let environment = wide("Environment");
        unsafe {
            SendMessageTimeoutW(
                0xffff,
                0x001a,
                0,
                environment.as_ptr() as isize,
                0x0002,
                2000,
                std::ptr::null_mut(),
            );
        }
        Ok(())
    }
    fn expand(s: &str) -> String {
        let input = wide(s.trim().trim_matches('"'));
        let len = unsafe { ExpandEnvironmentStringsW(input.as_ptr(), std::ptr::null_mut(), 0) };
        if len == 0 {
            return s.to_owned();
        }
        let mut data = vec![0u16; len as usize];
        let actual = unsafe { ExpandEnvironmentStringsW(input.as_ptr(), data.as_mut_ptr(), len) };
        if actual == 0 || actual > len {
            return s.to_owned();
        }
        OsString::from_wide(&data[..actual.saturating_sub(1) as usize])
            .to_string_lossy()
            .into_owned()
    }
    fn normalized(p: &str) -> String {
        expand(p)
            .replace('/', "\\")
            .trim_end_matches('\\')
            .to_lowercase()
    }
    fn same(a: &Path, b: &Path) -> bool {
        normalized(&a.to_string_lossy()) == normalized(&b.to_string_lossy())
    }
    fn directories(path: &RegistryPath) -> Vec<PathBuf> {
        let text = path.value.as_deref().unwrap_or("");
        text.split(';')
            .filter(|p| !p.trim().is_empty())
            .map(|p| {
                PathBuf::from(if path.kind == 2 {
                    expand(p)
                } else {
                    p.trim().trim_matches('"').to_owned()
                })
            })
            .collect()
    }
    fn effective_paths(user: &RegistryPath) -> Result<Vec<PathBuf>, String> {
        let mut paths = directories(&read_path(HKLM, MACHINE_ENV)?);
        paths.extend(directories(user));
        Ok(paths)
    }
    fn foreign_command(paths: &[PathBuf], own: &Path) -> Option<PathBuf> {
        for dir in paths {
            for ext in EXTENSIONS {
                let candidate = dir.join(format!("cailens{ext}"));
                if candidate.exists() && !same(&candidate, own) {
                    return Some(candidate);
                }
            }
        }
        None
    }
    fn root() -> Result<PathBuf, String> {
        let base = env::var_os("LOCALAPPDATA").ok_or("CLI_HOME: 缺少 LOCALAPPDATA")?;
        Ok(PathBuf::from(base).join("CaILens/cli"))
    }
    fn io(context: &str, e: impl std::fmt::Display) -> String {
        format!("CLI_IO: {context}: {e}")
    }
    fn plain(path: &Path) -> Result<(), String> {
        // Reject reparse points in every existing ancestor (junctions included).
        use std::os::windows::fs::MetadataExt;
        for item in path.ancestors() {
            match fs::symlink_metadata(item) {
                Ok(m) if m.file_attributes() & 0x400 != 0 => {
                    return Err(format!(
                        "CLI_CONFLICT: 注册路径包含链接或 junction: {}",
                        item.display()
                    ))
                }
                Ok(_) => (),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
                Err(e) => return Err(io(&item.display().to_string(), e)),
            }
        }
        Ok(())
    }
    #[derive(Serialize, Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Registration {
        owner: String,
        shim: String,
        #[serde(default)]
        previous_shim: Option<String>,
        node_path: PathBuf,
        path_added: bool,
        path_was_missing: bool,
    }
    fn registration(root: &Path) -> Result<Option<Registration>, String> {
        let file = root.join("registration.json");
        if !file.exists() {
            return Ok(None);
        }
        plain(&file)?;
        let value: Registration =
            serde_json::from_slice(&fs::read(&file).map_err(|e| io("读取 CLI 注册信息", e))?)
                .map_err(|e| format!("CLI_CONFLICT: 注册信息损坏: {e}"))?;
        if value.owner != OWNER {
            return Err("CLI_CONFLICT: 注册目录不属于 CaILens".into());
        }
        Ok(Some(value))
    }
    fn check_node_version(node: &Path) -> Result<String, String> {
        let result = Command::new(node)
            .arg("--version")
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("CLI_NODE: 启动 {} 失败: {e}", node.display()))?;
        let version = String::from_utf8_lossy(&result.stdout).trim().to_owned();
        let numbers: Vec<u32> = version
            .trim_start_matches('v')
            .split('.')
            .filter_map(|n| n.parse().ok())
            .collect();
        if !result.status.success()
            || numbers.len() != 3
            || numbers[0] < 20
            || (numbers[0] == 20 && numbers[1] < 19)
        {
            return Err(format!(
                "CLI_NODE: 需要 Node.js >=20.19.0，{} 返回 {version}",
                node.display()
            ));
        }
        Ok(version)
    }
    fn find_node(paths: &[PathBuf]) -> Result<(PathBuf, String), String> {
        let mut all = paths.to_vec();
        if let Some(path) = env::var_os("PATH") {
            all.extend(env::split_paths(&path));
        }
        if let Some(program_files) = env::var_os("ProgramFiles") {
            all.push(PathBuf::from(program_files).join("nodejs"));
        }
        let mut last =
            "CLI_NODE: 未找到 Node.js，请安装 Node.js >=20.19.0，再重新开启命令行。".to_owned();
        for dir in all {
            let node = dir.join("node.exe");
            if !node.is_file() {
                continue;
            }
            match check_node_version(&node) {
                Ok(version) => return Ok((node, version)),
                Err(error) => last = error,
            }
        }
        Err(last)
    }
    fn probe(source: &Path, node: &Path) -> Result<(), String> {
        let package = fs::read(source.join("package.json"))
            .map_err(|e| io("CLI 资源缺失，请重新安装桌面应用", e))?;
        let package: serde_json::Value =
            serde_json::from_slice(&package).map_err(|e| io("CLI package.json", e))?;
        if package["cailensDesktopCli"] != 1 || !source.join("bin/cailens.js").is_file() {
            return Err("CLI_RESOURCE: 桌面 CLI 资源无效；运行 scripts/prepare-cli.mjs 并配置 bundle.resources".into());
        }
        let output = Command::new(node)
            .args([
                "--input-type=module",
                "-e",
                "await import('./bin/cli.js'); await import('age-encryption')",
            ])
            .current_dir(source)
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| io("检查 CLI 依赖", e))?;
        if !output.status.success() {
            return Err(format!(
                "CLI_RESOURCE: CLI 或加密依赖加载失败: {}",
                String::from_utf8_lossy(&output.stderr).trim()
            ));
        }
        Ok(())
    }
    fn shim(node: &Path, entry: &Path) -> Result<String, String> {
        fn quoted(path: &Path) -> Result<String, String> {
            let text = path.to_str().ok_or("CLI_PATH: 路径不是有效 Unicode")?;
            if text.contains(['\r', '\n', '"']) {
                return Err("CLI_PATH: 路径包含不支持的字符".into());
            }
            Ok(format!("\"{}\"", text.replace('%', "%%")))
        }
        Ok(format!("@echo off\r\n@rem {OWNER}\r\n@setlocal DisableDelayedExpansion\r\n@{} {} %*\r\n@exit /b %errorlevel%\r\n", quoted(node)?, quoted(entry)?))
    }
    fn copy_tree(source: &Path, target: &Path) -> Result<(), String> {
        plain(source)?;
        fs::create_dir_all(target).map_err(|e| io("创建 CLI 运行目录", e))?;
        for item in fs::read_dir(source).map_err(|e| io("读取 CLI 资源", e))? {
            let item = item.map_err(|e| io("读取 CLI 资源项", e))?;
            let source = item.path();
            plain(&source)?;
            let target = target.join(item.file_name());
            let kind = item.file_type().map_err(|e| io("读取 CLI 资源类型", e))?;
            if kind.is_dir() {
                copy_tree(&source, &target)?;
            } else if kind.is_file() {
                fs::copy(&source, &target).map_err(|e| io("复制 CLI 资源", e))?;
            } else {
                return Err(format!(
                    "CLI_RESOURCE: 资源不是普通文件: {}",
                    source.display()
                ));
            }
        }
        Ok(())
    }
    fn installed(root: &Path, state: &Registration) -> Result<bool, String> {
        let file = root.join("bin/cailens.cmd");
        plain(&file)?;
        if !file.exists() {
            return Ok(false);
        }
        let actual = fs::read_to_string(&file).map_err(|e| io("读取 CLI 命令", e))?;
        if actual != state.shim && state.previous_shim.as_ref() != Some(&actual) {
            return Err("CLI_CONFLICT: cailens.cmd 已被其他程序修改，保留现有文件。".into());
        }
        Ok(true)
    }
    fn inspect(source: &Path) -> Result<CliStatus, String> {
        let root = root()?;
        plain(&root)?;
        let own = root.join("bin/cailens.cmd");
        let state = registration(&root)?;
        let user = read_path(HKCU, USER_ENV)?;
        let paths = effective_paths(&user)?;
        let mut reason = None;
        let installed = match &state {
            Some(state) => installed(&root, state)?,
            None => false,
        };
        let found = find_node(&paths);
        let (node_path, node_version, node_available) = match &found {
            Ok((node, version)) => (
                Some(node.to_string_lossy().into_owned()),
                Some(version.clone()),
                true,
            ),
            Err(error) => {
                reason = Some(error.clone());
                (None, None, false)
            }
        };
        let resources_available = match &found {
            Ok((node, _)) => match probe(source, node) {
                Ok(()) => true,
                Err(e) => {
                    reason = Some(e);
                    false
                }
            },
            Err(_) => {
                source.join("bin/cailens.js").is_file()
                    && source
                        .join("node_modules/age-encryption/package.json")
                        .is_file()
            }
        };
        let mut collision_paths = paths.clone();
        collision_paths.push(root.join("bin"));
        let collision = foreign_command(&collision_paths, &own);
        if let Some(path) = &collision {
            reason = Some(format!(
                "CLI_CONFLICT: PATH 已有其他 cailens 命令: {}",
                path.display()
            ));
        }
        if own.exists() && state.is_none() {
            reason = Some(format!(
                "CLI_CONFLICT: 注册位置已有非本功能文件: {}",
                own.display()
            ));
        }
        let on_path = directories(&user)
            .iter()
            .any(|dir| same(dir, &root.join("bin")));
        let runtime_ready = if installed {
            let state = state.as_ref().expect("installed registration");
            match check_node_version(&state.node_path)
                .and_then(|_| probe(&root.join("runtime"), &state.node_path))
            {
                Ok(()) => true,
                Err(e) => {
                    reason = Some(e);
                    false
                }
            }
        } else {
            false
        };
        let enabled = installed && on_path && collision.is_none() && runtime_ready;
        if installed && !on_path && reason.is_none() {
            reason = Some("CLI_PATH: 用户 PATH 已移除命令目录，可重新开启修复。".into());
        }
        Ok(CliStatus {
            supported: true,
            enabled,
            installed,
            can_enable: node_available
                && resources_available
                && collision.is_none()
                && (!own.exists() || state.is_some()),
            node_available,
            node_path,
            node_version,
            resources_available,
            command_path: Some(own.to_string_lossy().into_owned()),
            reason,
            restart_terminal: enabled,
        })
    }
    pub fn status(source: &Path) -> Result<CliStatus, String> {
        let _lock = MUTATION.lock().map_err(|e| format!("CLI_LOCK: {e}"))?;
        inspect(source)
    }
    pub fn enable(source: &Path) -> Result<CliStatus, String> {
        let _lock = MUTATION.lock().map_err(|e| format!("CLI_LOCK: {e}"))?;
        let initial = inspect(source)?;
        if !initial.can_enable {
            return Err(initial
                .reason
                .unwrap_or_else(|| "CLI_UNAVAILABLE: 命令行暂不可启用".into()));
        }
        let root = root()?;
        let old = registration(&root)?;
        let user = read_path(HKCU, USER_ENV)?;
        let (node, _) = find_node(&effective_paths(&user)?)?;
        let bin = root.join("bin");
        let own = bin.join("cailens.cmd");
        fs::create_dir_all(&bin).map_err(|e| io("创建命令目录", e))?;
        // A persistent ownership record is written before generated files. Failed operations remain repairable.
        let added = !directories(&user).iter().any(|dir| same(dir, &bin));
        let generated = shim(&node, &root.join("runtime/bin/cailens.js"))?;
        let state = Registration {
            owner: OWNER.into(),
            shim: generated.clone(),
            previous_shim: old.as_ref().map(|s| s.shim.clone()),
            node_path: node.clone(),
            path_added: old.as_ref().map(|s| s.path_added).unwrap_or(false) || added,
            path_was_missing: old
                .as_ref()
                .map(|s| s.path_was_missing)
                .unwrap_or(user.value.is_none()),
        };
        if old.is_none()
            && fs::read_dir(&root)
                .map_err(|e| io("检查注册目录", e))?
                .any(|entry| entry.map(|e| e.file_name() != "bin").unwrap_or(true))
        {
            return Err(format!(
                "CLI_CONFLICT: 专用目录已有非本功能内容: {}",
                root.display()
            ));
        }
        save(
            &root.join("registration.json"),
            &serde_json::to_vec_pretty(&state).map_err(|e| io("序列化注册信息", e))?,
        )?;
        let runtime = root.join("runtime");
        plain(&runtime)?;
        // Copy to a fresh version first; the previous runtime is kept if validation fails.
        let stage = root.join("runtime.pending");
        plain(&stage)?;
        if stage.exists() {
            fs::remove_dir_all(&stage).map_err(|e| io("清理上次未完成部署", e))?;
        }
        copy_tree(source, &stage)?;
        let package_path = stage.join("package.json");
        let mut package: serde_json::Value =
            serde_json::from_slice(&fs::read(&package_path).map_err(|e| io("读取部署包", e))?)
                .map_err(|e| io("解析部署包", e))?;
        package["desktopExecutable"] = serde_json::Value::String(
            env::current_exe()
                .map_err(|e| io("定位桌面应用", e))?
                .to_string_lossy()
                .into_owned(),
        );
        fs::write(
            &package_path,
            serde_json::to_vec_pretty(&package).map_err(|e| io("序列化部署包", e))?,
        )
        .map_err(|e| io("写入部署包", e))?;
        probe(&stage, &node)?;
        let backup = root.join("runtime.previous");
        plain(&backup)?;
        if backup.exists() {
            fs::remove_dir_all(&backup).map_err(|e| io("清理上次 CLI 运行时备份", e))?;
        }
        if runtime.exists() {
            fs::rename(&runtime, &backup)
                .map_err(|e| io("备份 CLI 运行时，请关闭正在运行的 CLI", e))?;
        }
        if let Err(error) = fs::rename(&stage, &runtime) {
            if backup.exists() {
                fs::rename(&backup, &runtime).map_err(|rollback| {
                    io("CLI 部署失败且回滚失败", format!("{error}; {rollback}"))
                })?;
            }
            return Err(io("部署 CLI 运行时", error));
        }
        if backup.exists() {
            fs::remove_dir_all(&backup).map_err(|e| io("清理 CLI 备份", e))?;
        }
        // create_new protects third-party commands that appear after preflight.
        if own.exists() {
            if let Some(previous) = &old {
                installed(&root, previous)?;
            } else {
                return Err("CLI_CONFLICT: 命令文件已存在，保留原文件".into());
            }
            save(&own, generated.as_bytes())?;
        } else {
            let mut file = fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&own)
                .map_err(|e| io("创建 CLI 命令", e))?;
            file.write_all(generated.as_bytes())
                .map_err(|e| io("写入 CLI 命令", e))?;
        }
        // Re-read before mutation to preserve PATH edits made while copying dependencies.
        let mut current = read_path(HKCU, USER_ENV)?;
        if !directories(&current).iter().any(|dir| same(dir, &bin)) {
            let text = current.value.as_deref().unwrap_or("");
            // Always add a separator to a non-empty value, preserving an existing
            // trailing empty PATH component when our item is later removed.
            let separator = if text.is_empty() { "" } else { ";" };
            current.value = Some(format!("{text}{separator}{}", bin.display()));
            write_path(&current)?;
        }
        inspect(source)
    }
    fn save(path: &Path, bytes: &[u8]) -> Result<(), String> {
        plain(path)?;
        fs::write(path, bytes).map_err(|e| io(&format!("写入 {}", path.display()), e))
    }
    pub fn disable(source: &Path) -> Result<CliStatus, String> {
        let _lock = MUTATION.lock().map_err(|e| format!("CLI_LOCK: {e}"))?;
        let root = root()?;
        plain(&root)?;
        let Some(state) = registration(&root)? else {
            return inspect(source);
        };
        // Validate ownership before altering either PATH or the launcher.
        let present = installed(&root, &state)?;
        if state.path_added {
            let mut user = read_path(HKCU, USER_ENV)?;
            let bin = root.join("bin");
            let text = user.value.as_deref().unwrap_or("");
            let parts: Vec<&str> = text
                .split(';')
                .filter(|p| {
                    !same(
                        &PathBuf::from(if user.kind == 2 {
                            expand(p)
                        } else {
                            p.trim().trim_matches('"').to_owned()
                        }),
                        &bin,
                    )
                })
                .collect();
            let new = parts.join(";");
            if new != text {
                user.value = if new.is_empty() && state.path_was_missing {
                    None
                } else {
                    Some(new)
                };
                write_path(&user)?;
            }
        }
        if present {
            fs::remove_file(root.join("bin/cailens.cmd")).map_err(|e| io("移除 CLI 命令", e))?;
        }
        // Retain the marked cache/receipt for recovery and future upgrades. No user data is touched.
        let mut result = inspect(source)?;
        result.restart_terminal = true;
        Ok(result)
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        #[test]
        fn shim_quotes_paths_and_forwards_arguments() {
            let result = shim(
                Path::new("C:\\Node Space\\node.exe"),
                Path::new("C:\\100%\\cli.js"),
            )
            .unwrap();
            assert!(result.contains("\"C:\\Node Space\\node.exe\" \"C:\\100%%\\cli.js\" %*"));
            assert!(result.contains("DisableDelayedExpansion"));
            assert!(result.contains("exit /b %errorlevel%"));
        }
        #[test]
        fn ownership_and_collisions_are_checked_without_changing_path() {
            let root = std::env::temp_dir().join(format!(
                "cailens-cli-unit-{}-{}",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
            fs::create_dir_all(root.join("bin")).unwrap();
            let own = root.join("bin/cailens.cmd");
            let generated = shim(Path::new("C:\\node.exe"), Path::new("C:\\cli.js")).unwrap();
            let state = Registration {
                owner: OWNER.into(),
                shim: generated.clone(),
                previous_shim: None,
                node_path: PathBuf::from("C:\\node.exe"),
                path_added: true,
                path_was_missing: false,
            };
            assert!(!installed(&root, &state).unwrap());
            fs::write(&own, &generated).unwrap();
            assert!(installed(&root, &state).unwrap());
            assert!(foreign_command(&[root.join("bin")], &own).is_none());
            fs::write(root.join("bin/cailens.ps1"), "third party").unwrap();
            assert_eq!(
                foreign_command(&[root.join("bin")], &own),
                Some(root.join("bin/cailens.ps1"))
            );
            fs::write(&own, "third party").unwrap();
            assert!(installed(&root, &state)
                .unwrap_err()
                .starts_with("CLI_CONFLICT:"));
            assert_eq!(fs::read_to_string(&own).unwrap(), "third party");
            fs::remove_dir_all(&root).unwrap();
        }
        #[test]
        fn registry_path_parsing_preserves_literal_values() {
            let path = RegistryPath {
                value: Some("\"C:\\One Space\\\";D:/two/;".into()),
                kind: 1,
            };
            let dirs = directories(&path);
            assert_eq!(dirs.len(), 2);
            assert!(same(&dirs[0], Path::new("c:/one space")));
            assert!(same(&dirs[1], Path::new("d:\\two")));
        }
        #[test]
        fn equivalent_windows_paths_match() {
            assert!(same(
                Path::new("C:/Users/Test/bin/"),
                Path::new("c:\\users\\test\\bin")
            ));
        }
    }
}
