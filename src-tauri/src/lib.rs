mod ai_commands;
mod fs_commands;
mod startup;
mod path_security;
mod storage_root;
mod export_commands;
mod desktop_settings;
mod cli_commands;
#[cfg(windows)]
mod week_keys;

use tauri::{Emitter, Manager};
use tauri_plugin_global_shortcut::{Builder, GlobalShortcutExt};

/// 设置窗口的 label。前端靠 `getCurrentWindow().label` 判断自己是不是设置窗口，
/// 因此这里不能随需求改名。
const SETTINGS_WINDOW_LABEL: &str = "settings";

/// 主窗口的 label。`tauri.conf.json` 只声明了一个窗口且没写 `label`，
/// Tauri 给第一个窗口的默认值就是 `main`，这里对齐它。
const MAIN_WINDOW_LABEL: &str = "main";

struct QuickCaptureState {
    window_label: &'static str,
    last_toggle: std::sync::atomic::AtomicBool,
}

impl QuickCaptureState {
    fn new() -> Self {
        Self {
            window_label: "quick-capture",
            last_toggle: std::sync::atomic::AtomicBool::new(false),
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Read native settings before creating any WebView (including the main window).
    let mut context = tauri::generate_context!();
    let mut main_config = context.config().app.windows[0].clone();
    context.config_mut().app.windows[0].create = false;
    main_config.create = true;

    tauri::Builder::default()
        .setup(move |app| {
            desktop_settings::initialize(app.handle()).map_err(std::io::Error::other)?;
            storage_root::initialize(app.handle()).map_err(std::io::Error::other)?;
            startup::begin(app.handle());
            #[cfg(target_os = "windows")]
            {
                main_config.additional_browser_args = Some(desktop_settings::browser_args(app.handle()));
            }
            let main = tauri::WebviewWindowBuilder::from_config(app, &main_config)?.build()?;
            #[cfg(windows)]
            week_keys::install(&main)?;
            #[cfg(not(windows))]
            let _ = main;

            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }

            #[cfg(desktop)]
            {
                app.handle().plugin(tauri_plugin_updater::Builder::new().build())?;
            }

            // Register global shortcut: Alt+Space
            register_global_shortcut(app.handle().clone())?;

            Ok(())
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(Builder::new().build())
        // 主窗口 = 应用本体：它一关，附属窗口（设置、快速捕获）都必须跟着消失。
        //
        // Tauri 默认语义是「**最后一个**窗口关闭才退出进程」——主窗口关掉、设置
        // 窗口还开着时，进程会赖在后台：没有任务栏图标、也没有托盘，用户只能去
        // 任务管理器杀。所以这里把主窗口的关闭请求直接升级成 `exit(0)`，由进程
        // 退出统一带走其余窗口，而不是逐个 `close()`（那样要处理顺序和竞态）。
        //
        // 挂在 Builder 上而不是 setup 里逐个窗口注册：它从第一刻就生效，不依赖
        // 注册时窗口是否已经创建。只认 `CloseRequested`（点关闭 / Alt+F4 /
        // 前端 `win.close()` 都汇聚到这里）；`Destroyed` 在其后必到，再挂一个
        // 就是重复触发。
        .on_window_event(|window, event| {
            if window.label() != MAIN_WINDOW_LABEL {
                return;
            }
            if matches!(event, tauri::WindowEvent::CloseRequested { .. }) {
                window.app_handle().exit(0);
            }
        })
        .manage(QuickCaptureState::new())
        .manage(fs_commands::WatcherState::default())
        .invoke_handler(tauri::generate_handler![
            fs_commands::read_dir_recursive,
            fs_commands::list_dir_files,
            fs_commands::read_files,
            startup::read_event_files_in_range,
            fs_commands::read_dir_with_content,
            fs_commands::read_text_file,
            fs_commands::write_text_file,
            fs_commands::delete_file,
            fs_commands::create_dir_all,
            fs_commands::get_next_sequence,
            fs_commands::watch_dir,
            fs_commands::stop_watching,
            storage_root::get_storage_root,
            storage_root::select_storage_root,
            export_commands::export_text_file,
            open_settings_window,
            desktop_settings::get_hardware_acceleration,
            desktop_settings::set_hardware_acceleration,
            cli_commands::cli_status,
            cli_commands::cli_enable,
            cli_commands::cli_disable,
            ai_commands::ai_get_key_status,
            ai_commands::ai_set_key,
            ai_commands::ai_list_models,
            ai_commands::ai_complete,
        ])
        .run(context)
        .expect("error while running tauri application");
}

fn register_global_shortcut(app: tauri::AppHandle) -> tauri::Result<()> {
    let global_shortcut = app.global_shortcut();

    let _ = global_shortcut.on_shortcut(
        "Ctrl+Alt+Space",
        move |app: &tauri::AppHandle, _shortcut, _event| {
            let state = app.state::<QuickCaptureState>();
            toggle_quick_capture(app, &state);
        },
    );

    let _ = global_shortcut.on_shortcut(
        "Ctrl+Shift+A",
        move |app: &tauri::AppHandle, _shortcut, _event| {
            let state = app.state::<QuickCaptureState>();
            toggle_quick_capture(app, &state);
        },
    );

    Ok(())
}

fn toggle_quick_capture(
    app: &tauri::AppHandle,
    state: &tauri::State<QuickCaptureState>,
) {
    let was_pressed = state
        .last_toggle
        .compare_exchange(false, true, std::sync::atomic::Ordering::SeqCst, std::sync::atomic::Ordering::SeqCst)
        .is_ok();

    let window = app.get_webview_window(state.window_label);

    if was_pressed {
        // First press: show and focus the window
        if let Some(w) = window {
            w.show().ok();
            w.set_focus().ok();
            w.set_always_on_top(true).ok();
        } else {
            let builder = tauri::WebviewWindowBuilder::new(
                app,
                state.window_label,
                tauri::WebviewUrl::App("/quick-capture".into()),
            );
            #[cfg(target_os = "windows")]
            let builder = builder.additional_browser_args(&desktop_settings::browser_args(app));
            if let Ok(w) = builder
            .title("")
            .inner_size(560.0, 88.0)
            .decorations(false)
            .always_on_top(true)
            .center()
            .resizable(false)
            .skip_taskbar(true)
            .build()
            {
                w.show().ok();
                w.set_focus().ok();
            }
        }
    } else {
        if let Some(w) = window {
            w.hide().ok();
        }
        state.last_toggle.store(false, std::sync::atomic::Ordering::SeqCst);
    }
}

/// 打开（或聚焦）独立的设置窗口。
///
/// 与主窗口完全独立：有自己的标题栏、可最小化/最大化/全屏、可拖拽缩放。
/// 前端路由是 HashRouter，因此 URL 必须带 `#/`——写成 `/settings-window`
/// 在 HashRouter 下匹配不到路由（quick-capture 那个窗口就踩过这个坑）。
///
/// 单例语义：窗口已存在时不重复创建，只 show + unminimize + focus，
/// 并通过 `settings:set-tab` 事件把要打开的 tab 送进去（用于「从账户菜单
/// 直接跳到外观」这类入口）。前端若还没加载完，事件会丢，但窗口本身会正常
/// 显示默认 tab——可接受的降级。
#[tauri::command]
async fn open_settings_window(app: tauri::AppHandle, tab: Option<String>) -> Result<(), String> {
    if let Some(w) = app.get_webview_window(SETTINGS_WINDOW_LABEL) {
        w.show().map_err(|e| e.to_string())?;
        w.unminimize().map_err(|e| e.to_string())?;
        w.set_focus().map_err(|e| e.to_string())?;
        if let Some(tab) = tab {
            app.emit_to(SETTINGS_WINDOW_LABEL, "settings:set-tab", tab)
                .map_err(|e| e.to_string())?;
        }
        return Ok(());
    }

    // 首次打开时也要把目标 tab 带进去。不能靠 emit：此刻 WebView 还没加载完，
    // 事件发出去就丢了。塞进 hash 的 query 里，前端挂载时读一次即可。
    let url = match tab.as_deref() {
        Some(t) if !t.is_empty() => {
            format!("index.html#/settings-window?tab={}", t)
        }
        _ => "index.html#/settings-window".to_string(),
    };

    let builder = tauri::WebviewWindowBuilder::new(
        &app,
        SETTINGS_WINDOW_LABEL,
        tauri::WebviewUrl::App(url.into()),
    );
    #[cfg(target_os = "windows")]
    let builder = builder.additional_browser_args(&desktop_settings::browser_args(&app));
    builder.title("设置 · CaILens")
    .inner_size(1040.0, 760.0)
    .min_inner_size(720.0, 520.0)
    .decorations(false)
    .resizable(true)
    .center()
    .build()
    .map_err(|e| e.to_string())?;

    Ok(())
}
