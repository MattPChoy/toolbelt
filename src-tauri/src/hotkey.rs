//! The global hotkey: parsing, persistence, and the commands the settings page
//! uses to change it.
//!
//! Accelerators are strings in the `global-hotkey` format, always written as
//! `Ctrl+Alt+Shift+Super+<Code>` (modifiers in that order, then a W3C key code
//! such as `Space` or `KeyK`). Only that string is ever stored or logged.
//!
//! Commands are synchronous, so they run on the main thread like the window
//! event handler that calls [`resume`]. The state lock is never held across a
//! plugin call.

use std::sync::{Mutex, MutexGuard};

use tauri::{AppHandle, Manager, State};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut};
use tauri_plugin_store::StoreExt;

pub const STORE: &str = "settings.json";
const STORE_KEY: &str = "shortcut";

/// The shortcut Toolbelt listens on. It is registered with the OS unless the
/// settings page has suspended it while recording a new one.
pub struct Hotkey(Mutex<Shortcut>);

impl Default for Hotkey {
    fn default() -> Self {
        Self(Mutex::new(default_shortcut()))
    }
}

const MODIFIERS: [(Modifiers, &str); 4] = [
    (Modifiers::CONTROL, "Ctrl"),
    (Modifiers::ALT, "Alt"),
    (Modifiers::SHIFT, "Shift"),
    (Modifiers::SUPER, "Super"),
];

/// Ctrl+Space on Windows (Alt+Space opens the system window menu there),
/// Option+Space on macOS, Alt+Space elsewhere.
pub fn default_shortcut() -> Shortcut {
    let modifier = if cfg!(target_os = "windows") {
        Modifiers::CONTROL
    } else {
        Modifiers::ALT
    };
    Shortcut::new(Some(modifier), Code::Space)
}

/// The canonical accelerator string for a shortcut.
pub fn format(shortcut: &Shortcut) -> String {
    let mut parts: Vec<String> = MODIFIERS
        .iter()
        .filter(|(m, _)| shortcut.mods.contains(*m))
        .map(|(_, name)| (*name).to_string())
        .collect();
    parts.push(shortcut.key.to_string());
    parts.join("+")
}

/// Parse an accelerator. A global hotkey needs Ctrl, Alt or Super, otherwise
/// it would swallow ordinary typing.
pub fn parse(accelerator: &str) -> Result<Shortcut, String> {
    let shortcut: Shortcut = accelerator
        .parse()
        .map_err(|_| "That key isn't supported for a shortcut.".to_string())?;
    if !shortcut
        .mods
        .intersects(Modifiers::CONTROL | Modifiers::ALT | Modifiers::SUPER)
    {
        return Err("Include Ctrl, Alt or the Windows/Command key.".to_string());
    }
    Ok(shortcut)
}

fn lock(state: &Hotkey) -> MutexGuard<'_, Shortcut> {
    state.0.lock().unwrap_or_else(|e| e.into_inner())
}

fn ensure_registered(app: &AppHandle, shortcut: Shortcut) -> Result<(), String> {
    let gs = app.global_shortcut();
    if gs.is_registered(shortcut) {
        return Ok(());
    }
    gs.register(shortcut).map_err(|e| {
        let acc = format(&shortcut);
        eprintln!("toolbelt: failed to register {acc}: {e}");
        "Couldn't use that shortcut. Another app may already be using it.".to_string()
    })
}

fn ensure_unregistered(app: &AppHandle, shortcut: Shortcut) {
    let gs = app.global_shortcut();
    if gs.is_registered(shortcut) {
        if let Err(e) = gs.unregister(shortcut) {
            eprintln!("toolbelt: failed to unregister {}: {e}", format(&shortcut));
        }
    }
}

fn save(app: &AppHandle, shortcut: Shortcut) {
    let store = match app.store(STORE) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("toolbelt: failed to open settings store: {e}");
            return;
        }
    };
    // The default is not stored, so a future default change still applies.
    if shortcut == default_shortcut() {
        store.delete(STORE_KEY);
    } else {
        store.set(STORE_KEY, serde_json::json!(format(&shortcut)));
    }
    if let Err(e) = store.save() {
        eprintln!("toolbelt: failed to save settings store: {e}");
    }
}

/// Register the stored shortcut at startup, falling back to the platform
/// default when it is missing, invalid or cannot be registered.
pub fn init(app: &AppHandle) {
    let default = default_shortcut();
    let stored = app
        .store(STORE)
        .ok()
        .and_then(|s| s.get(STORE_KEY))
        .and_then(|v| v.as_str().map(str::to_string));
    let mut chosen = default;
    if let Some(acc) = stored {
        match parse(&acc) {
            Ok(shortcut) => chosen = shortcut,
            Err(e) => eprintln!("toolbelt: ignoring stored shortcut {acc:?}: {e}"),
        }
    }
    if ensure_registered(app, chosen).is_err() && chosen != default {
        eprintln!("toolbelt: falling back to {}", format(&default));
        chosen = default;
        let _ = ensure_registered(app, chosen);
    }
    *lock(&app.state::<Hotkey>()) = chosen;
}

/// Make sure the current shortcut is live again. Safe to call at any time.
pub fn resume(app: &AppHandle) -> Result<(), String> {
    let current = *lock(&app.state::<Hotkey>());
    ensure_registered(app, current)
}

#[tauri::command]
pub fn get_shortcut(state: State<'_, Hotkey>) -> serde_json::Value {
    serde_json::json!({
        "current": format(&lock(&state)),
        "default": format(&default_shortcut()),
    })
}

/// Switch to a new shortcut. The new one is registered before the old one is
/// released, so a failure leaves the old shortcut working.
#[tauri::command]
pub fn set_shortcut(
    app: AppHandle,
    state: State<'_, Hotkey>,
    accelerator: String,
) -> Result<String, String> {
    let next = parse(&accelerator)?;
    let prev = *lock(&state);
    if next == prev {
        ensure_registered(&app, prev)?;
        return Ok(format(&next));
    }
    if let Err(e) = ensure_registered(&app, next) {
        let _ = ensure_registered(&app, prev);
        return Err(e);
    }
    ensure_unregistered(&app, prev);
    *lock(&state) = next;
    save(&app, next);
    Ok(format(&next))
}

/// Release the shortcut while the settings page records a new one, so the OS
/// does not swallow the keys.
#[tauri::command]
pub fn suspend_shortcut(app: AppHandle, state: State<'_, Hotkey>) {
    let current = *lock(&state);
    ensure_unregistered(&app, current);
}

#[tauri::command]
pub fn resume_shortcut(app: AppHandle) -> Result<(), String> {
    resume(&app)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_is_ctrl_space_on_windows_else_alt_space() {
        let expected = if cfg!(target_os = "windows") {
            "Ctrl+Space"
        } else {
            "Alt+Space"
        };
        assert_eq!(format(&default_shortcut()), expected);
        assert_eq!(parse(expected).unwrap(), default_shortcut());
    }

    #[test]
    fn formats_in_canonical_order() {
        let sc = parse("shift+super+control+alt+KeyK").unwrap();
        assert_eq!(format(&sc), "Ctrl+Alt+Shift+Super+KeyK");
    }

    #[test]
    fn round_trips_frontend_strings() {
        for acc in [
            "Ctrl+Space",
            "Alt+Space",
            "Ctrl+Shift+KeyK",
            "Super+Digit1",
            "Alt+F5",
        ] {
            assert_eq!(format(&parse(acc).unwrap()), acc);
        }
    }

    #[test]
    fn rejects_weak_or_unknown_shortcuts() {
        assert!(parse("Space").is_err());
        assert!(parse("Shift+KeyK").is_err());
        assert!(parse("Ctrl+Nope").is_err());
        assert!(parse("Ctrl+").is_err());
        assert!(parse("").is_err());
    }
}
