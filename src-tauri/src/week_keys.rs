//! Windows-only week navigation. Invoke the existing header controls via UI Automation.
use webview2_com::{AcceleratorKeyPressedEventHandler, Microsoft::Web::WebView2::Win32::*};
use windows::{core::{Result, BSTR}, Win32::{
    System::{Com::*, Variant::VARIANT},
    UI::{Accessibility::*, Input::KeyboardAndMouse::*, WindowsAndMessaging::GetForegroundWindow},
}};

// nav.monthView is only exposed in week mode, including across month/year boundaries.
const LABELS: [[&str; 3]; 6] = [
    ["切换月视图", "上一个", "下一个"], ["Month view", "Previous", "Next"],
    ["Vista mensual", "Anterior", "Siguiente"], ["عرض الشهر", "السابق", "التالي"],
    ["Vue mois", "Précédent", "Suivant"], ["Месячный вид", "Назад", "Вперёд"],
];

pub fn install(main: &tauri::WebviewWindow) -> tauri::Result<()> {
    let hwnd = main.hwnd()?.0 as usize;
    // WebView2 blocks the browser during AcceleratorKeyPressed. Run UIA off the UI thread.
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || unsafe {
        if CoInitializeEx(None, COINIT_MULTITHREADED).is_err() { return; }
        if let Ok(ui) = CoCreateInstance::<_, IUIAutomation>(&CUIAutomation, None, CLSCTX_INPROC_SERVER) {
            for right in rx { let _ = navigate(&ui, hwnd, right); }
        }
        CoUninitialize();
    });
    main.with_webview(move |view| unsafe {
        let handler = AcceleratorKeyPressedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut key = 0;
            args.VirtualKey(&mut key)?;
            if !matches!(key, 0x25 | 0x27) { return Ok(()) }
            let mut kind = COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN;
            args.KeyEventKind(&mut kind)?;
            let mut status = COREWEBVIEW2_PHYSICAL_KEY_STATUS::default();
            args.PhysicalKeyStatus(&mut status)?;
            if kind == COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN && !status.WasKeyDown.as_bool()
                && [VK_SHIFT, VK_CONTROL, VK_MENU, VK_LWIN, VK_RWIN].iter().all(|v| GetKeyState(v.0 as i32) >= 0) {
                let _ = tx.send(key == 0x27);
            }
            Ok(())
        }));
        if let Err(e) = view.controller().add_AcceleratorKeyPressed(&handler, &mut 0) {
            log::warn!("Week key registration failed: {e}");
        }
    })
}

unsafe fn navigate(ui: &IUIAutomation, hwnd: usize, right: bool) -> Result<()> {
    let window = GetForegroundWindow();
    if window.0 as usize != hwnd { return Ok(()) }
    let root = ui.ElementFromHandle(window)?;
    let focus = ui.GetFocusedElement()?;
    let kind = focus.CurrentControlType()?;
    if kind != UIA_DocumentControlTypeId && kind != UIA_ButtonControlTypeId && kind != UIA_PaneControlTypeId { return Ok(()) }
    let button = ui.CreatePropertyCondition(UIA_ControlTypePropertyId, &VARIANT::from(UIA_ButtonControlTypeId.0))?;
    let named = |name: &str| -> Result<IUIAutomationCondition> {
        ui.CreatePropertyCondition(UIA_NamePropertyId, &VARIANT::from(BSTR::from(name)))
    };
    let mut modes = named(LABELS[0][0])?;
    for labels in &LABELS[1..] { modes = ui.CreateOrCondition(&modes, &named(labels[0])?)?; }
    let mode = root.FindFirst(TreeScope_Descendants, &ui.CreateAndCondition(&button, &modes)?)?;
    let name = mode.CurrentName()?.to_string();
    let Some(labels) = LABELS.iter().find(|l| l[0] == name) else { return Ok(()) };
    let target = root.FindFirst(TreeScope_Descendants, &ui.CreateAndCondition(&button, &named(labels[1 + right as usize])?)?)?;
    if GetForegroundWindow() == window && ui.CompareElements(&focus, &ui.GetFocusedElement()?)?.as_bool() {
        target.GetCurrentPatternAs::<IUIAutomationInvokePattern>(UIA_InvokePatternId)?.Invoke()?;
    }
    Ok(())
}
