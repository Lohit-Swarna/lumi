//! Menu-bar / system-tray icon: status, pause, show companion, open Lumi, settings, quit.
//! The icon shows a red dot while Lumi records and is greyed out while paused. On macOS it is a
//! monochrome template image that follows the menu bar's appearance.

use crate::companion::{self, Snapshot};
use crate::{commands, AppState};
use std::sync::atomic::Ordering;
use std::sync::Mutex;
use tauri::image::Image;
use tauri::menu::{CheckMenuItem, CheckMenuItemBuilder, MenuBuilder, MenuItem, MenuItemBuilder, PredefinedMenuItem, SubmenuBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, Wry};

pub const TRAY_ID: &str = "lumi";

pub struct TrayHandles {
    pub status: MenuItem<Wry>,
    pub show: CheckMenuItem<Wry>,
    pub resume: MenuItem<Wry>,
    pub leave: MenuItem<Wry>,
    pub meeting_page: MenuItem<Wry>,
    icon: Mutex<&'static str>,
    line: Mutex<String>,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum IconKind {
    Normal,
    Recording,
    Paused,
}

pub fn icon_kind(snap: &Snapshot) -> IconKind {
    if snap.meeting.as_ref().map(|m| m.recording).unwrap_or(false) {
        IconKind::Recording
    } else if snap.status == "paused" {
        IconKind::Paused
    } else {
        IconKind::Normal
    }
}

/// Text of the status line in the menu.
pub fn status_line(snap: &Snapshot) -> String {
    format!("Lumi \u{2014} {}", snap.status_text)
}

fn icon_bytes(kind: IconKind, dark: bool) -> (&'static str, &'static [u8]) {
    if cfg!(target_os = "macos") {
        return match kind {
            IconKind::Normal => ("template", include_bytes!("../icons/tray/tray-template.png")),
            IconKind::Recording => ("template-rec", include_bytes!("../icons/tray/tray-template-recording.png")),
            IconKind::Paused => ("template-paused", include_bytes!("../icons/tray/tray-template-paused.png")),
        };
    }
    match (kind, dark) {
        (IconKind::Normal, true) => ("dark", include_bytes!("../icons/tray/tray-dark.png")),
        (IconKind::Normal, false) => ("light", include_bytes!("../icons/tray/tray-light.png")),
        (IconKind::Recording, _) => ("rec", include_bytes!("../icons/tray/tray-recording.png")),
        (IconKind::Paused, _) => ("paused", include_bytes!("../icons/tray/tray-paused.png")),
    }
}

fn dark_bar(app: &AppHandle) -> bool {
    // Windows and Linux: follow the system theme (taskbars and panels are dark in dark mode).
    app.get_webview_window(crate::MAIN_WINDOW)
        .and_then(|w| w.theme().ok())
        .map(|t| t == tauri::Theme::Dark)
        .unwrap_or(true)
}

pub fn create(app: &AppHandle) -> tauri::Result<()> {
    let status = MenuItemBuilder::with_id("status", "Lumi \u{2014} Waking up").enabled(false).build(app)?;
    let open = MenuItemBuilder::with_id("open", "Open Lumi").build(app)?;
    let show = CheckMenuItemBuilder::with_id("show", "Show companion").checked(true).build(app)?;
    let leave = MenuItemBuilder::with_id("leave", "Leave meeting").enabled(false).build(app)?;
    let meeting_page = MenuItemBuilder::with_id("meeting_page", "Open meeting page").enabled(false).build(app)?;
    let ask_page = MenuItemBuilder::with_id("ask_page", "Ask your meetings").build(app)?;
    let resume = MenuItemBuilder::with_id("pause:resume", "Resume").enabled(false).build(app)?;
    let pause = SubmenuBuilder::with_id(app, "pause", "Pause")
        .item(&MenuItemBuilder::with_id("pause:hour", "For 1 hour").build(app)?)
        .item(&MenuItemBuilder::with_id("pause:tomorrow", "Until tomorrow").build(app)?)
        .item(&MenuItemBuilder::with_id("pause:indefinite", "Until I resume").build(app)?)
        .separator()
        .item(&resume)
        .build()?;
    let settings = MenuItemBuilder::with_id("settings", "Settings\u{2026}").build(app)?;
    let quit = MenuItemBuilder::with_id("quit", "Quit Lumi").build(app)?;
    let menu = MenuBuilder::new(app)
        .items(&[&status, &PredefinedMenuItem::separator(app)?, &open, &meeting_page, &ask_page, &show, &leave])
        .item(&pause)
        .items(&[&settings, &PredefinedMenuItem::separator(app)?, &quit])
        .build()?;

    let (name, bytes) = icon_bytes(IconKind::Normal, dark_bar(app));
    let image = Image::from_bytes(bytes)?;
    let builder = TrayIconBuilder::with_id(TRAY_ID);
    let builder = if cfg!(target_os = "macos") { builder.icon_templated(image) } else { builder.icon(image) };
    builder
        .tooltip("Lumi")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| on_menu(app, event.id().as_ref()))
        .on_tray_icon_event(|tray, event| {
            // Not emitted on Linux, where the tray always opens the menu.
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                let app = tray.app_handle();
                if app.state::<AppState>().settings.get().onboarding_done {
                    companion::set_visible(app, true);
                    companion::set_mode(app, companion::layout::Mode::Panel);
                } else {
                    commands::show_onboarding(app);
                }
            }
        })
        .build(app)?;
    app.manage(TrayHandles { status, show, resume, leave, meeting_page, icon: Mutex::new(name), line: Mutex::new(String::new()) });
    Ok(())
}

fn on_menu(app: &AppHandle, id: &str) {
    match id {
        "open" => commands::open_lumi(app),
        "meeting_page" | "ask_page" => {
            let page = if id == "meeting_page" { "meeting" } else { "ask" };
            if let Err(e) = commands::open_page(app, page) {
                log::warn!("open {page} page: {e}");
                companion::toast(app, "error", e, 6);
            }
        }
        "show" => {
            let visible = !companion::is_visible(app);
            let h = app.clone();
            tauri::async_runtime::spawn(async move {
                companion::set_visible(&h, visible);
                let _ = companion::update_settings(&h, serde_json::json!({ "show_companion": visible })).await;
            });
        }
        "leave" => {
            let h = app.clone();
            tauri::async_runtime::spawn(async move { companion::leave(&h).await });
        }
        "settings" => {
            let _ = commands::show_shell(app, "settings");
        }
        "quit" => {
            app.state::<AppState>().quitting.store(true, Ordering::SeqCst);
            app.exit(0);
        }
        other => {
            if let Some(kind) = other.strip_prefix("pause:") {
                let h = app.clone();
                let kind = kind.to_string();
                tauri::async_runtime::spawn(async move {
                    if let Err(e) = companion::pause(&h, &kind).await {
                        log::warn!("pause: {e}");
                        companion::toast(&h, "error", format!("Couldn't pause: {e}"), 6);
                    }
                });
            }
        }
    }
}

/// Reflect the companion state in the tray.
pub fn update(app: &AppHandle, snap: &Snapshot) {
    let Some(h) = app.try_state::<TrayHandles>() else { return };
    let line = status_line(snap);
    {
        let mut last = h.line.lock().unwrap();
        if *last != line {
            let _ = h.status.set_text(&line);
            if let Some(tray) = app.tray_by_id(TRAY_ID) {
                let tip = if snap.meeting.as_ref().map(|m| m.recording).unwrap_or(false) {
                    format!("Lumi \u{2014} {} (recording)", snap.status_text)
                } else {
                    line.clone()
                };
                let _ = tray.set_tooltip(Some(tip));
            }
            *last = line;
        }
    }
    let _ = h.show.set_checked(companion::is_visible(app));
    let _ = h.resume.set_enabled(snap.status == "paused" && snap.companion.join_policy != "never");
    let _ = h.leave.set_enabled(snap.meeting.is_some());
    let _ = h.meeting_page.set_enabled(snap.meeting.is_some());
    let (name, bytes) = icon_bytes(icon_kind(snap), dark_bar(app));
    let mut cur = h.icon.lock().unwrap();
    if *cur != name {
        if let (Some(tray), Ok(img)) = (app.tray_by_id(TRAY_ID), Image::from_bytes(bytes)) {
            if cfg!(target_os = "macos") {
                let _ = tray.set_icon_templated(Some(img));
            } else {
                let _ = tray.set_icon(Some(img));
            }
        }
        *cur = name;
    }
}
