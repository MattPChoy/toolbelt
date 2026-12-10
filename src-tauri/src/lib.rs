use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::menu::{CheckMenuItemBuilder, MenuBuilder, MenuItemBuilder};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow, WindowEvent};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_global_shortcut::ShortcutState;
use tauri_plugin_store::StoreExt;

mod hotkey;

/// Ignore blur events this long after a summon (ms).
const BLUR_GUARD_MS: u64 = 150;

/// Timestamp (ms since epoch) of the last summon.
#[derive(Default)]
struct LastSummon(AtomicU64);

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Enable autostart once, on first run. The flag is persisted so that a user
/// who later disables it is never opted back in.
fn init_autostart(app: &AppHandle) {
    let store = match app.store(hotkey::STORE) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("toolbelt: failed to open settings store: {e}");
            return;
        }
    };
    let done = store
        .get("autostartInitialized")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    if done {
        return;
    }
    if let Err(e) = app.autolaunch().enable() {
        eprintln!("toolbelt: failed to enable autostart: {e}");
        return;
    }
    store.set("autostartInitialized", serde_json::json!(true));
    if let Err(e) = store.save() {
        eprintln!("toolbelt: failed to save settings store: {e}");
    }
}

/// Show and focus the main window.
fn show(app: &AppHandle) -> Option<WebviewWindow> {
    let window = app.get_webview_window("main")?;
    app.state::<LastSummon>().0.store(now_ms(), Ordering::SeqCst);
    let _ = window.show();
    let _ = window.set_focus();
    Some(window)
}

fn summon(app: &AppHandle) {
    if let Some(window) = show(app) {
        let _ = window.emit("toolbelt://summon", ());
    }
}

/// Show the window on the settings page (tray). Emits only the settings event
/// so the summon handler does not race it back to the bar.
fn open_settings(app: &AppHandle) {
    if let Some(window) = show(app) {
        let _ = window.emit("toolbelt://settings", ());
    }
}

fn toggle(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let visible = window.is_visible().unwrap_or(false);
    let focused = window.is_focused().unwrap_or(false);
    if visible && focused {
        let _ = window.hide();
    } else {
        summon(app);
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(LastSummon::default())
        .manage(hotkey::Hotkey::default())
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            summon(app);
        }))
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, None))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                // Only one shortcut is ever registered, so any press is ours.
                .with_handler(|app, _shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        toggle(app);
                    }
                })
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            hotkey::get_shortcut,
            hotkey::set_shortcut,
            hotkey::suspend_shortcut,
            hotkey::resume_shortcut,
        ])
        .on_window_event(|window, event| {
            if let WindowEvent::Focused(false) = event {
                if window.label() != "main" {
                    return;
                }
                // Safety net: never leave the hotkey suspended once the
                // settings page is out of sight.
                let _ = hotkey::resume(window.app_handle());
                let last = window.app_handle().state::<LastSummon>().0.load(Ordering::SeqCst);
                if now_ms().saturating_sub(last) >= BLUR_GUARD_MS {
                    let _ = window.hide();
                }
            }
        })
        .setup(|app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            hotkey::init(app.handle());

            init_autostart(app.handle());

            let open = MenuItemBuilder::with_id("open", "Open Toolbelt").build(app)?;
            let autostart_enabled = app.autolaunch().is_enabled().unwrap_or(false);
            let autostart = CheckMenuItemBuilder::with_id("autostart", "Start at login")
                .checked(autostart_enabled)
                .build(app)?;
            let settings = MenuItemBuilder::with_id("settings", "Settings…").build(app)?;
            let quit = MenuItemBuilder::with_id("quit", "Quit").build(app)?;
            let menu = MenuBuilder::new(app)
                .items(&[&open, &settings, &autostart, &quit])
                .build()?;
            let mut tray = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("Toolbelt")
                .on_menu_event(move |app, event| match event.id().as_ref() {
                    "open" => summon(app),
                    "settings" => open_settings(app),
                    "autostart" => {
                        let manager = app.autolaunch();
                        let result = if manager.is_enabled().unwrap_or(false) {
                            manager.disable()
                        } else {
                            manager.enable()
                        };
                        if let Err(e) = result {
                            eprintln!("toolbelt: failed to toggle autostart: {e}");
                        }
                        let _ = autostart.set_checked(manager.is_enabled().unwrap_or(false));
                    }
                    "quit" => app.exit(0),
                    _ => {}
                });
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.build(app)?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Toolbelt");
}
