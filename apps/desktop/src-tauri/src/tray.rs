//! System tray: status line and service controls. Closing the window hides it to the tray.

use crate::commands;
use crate::AppState;
use std::sync::atomic::Ordering;
use tauri::image::Image;
use tauri::menu::{MenuBuilder, MenuItem, MenuItemBuilder, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, Wry};

pub const TRAY_ID: &str = "meetmind";

pub struct TrayHandles {
    pub status: MenuItem<Wry>,
}

pub fn create(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItemBuilder::with_id("open", "Open MeetMind").build(app)?;
    let status = MenuItemBuilder::with_id("status", crate::health::status_line(false, false, false))
        .enabled(false)
        .build(app)?;
    let start = MenuItemBuilder::with_id("start", "Start services").build(app)?;
    let stop = MenuItemBuilder::with_id("stop", "Stop services").build(app)?;
    let browser = MenuItemBuilder::with_id("browser", "Open dashboard in browser").build(app)?;
    let settings = MenuItemBuilder::with_id("settings", "Settings").build(app)?;
    let quit = MenuItemBuilder::with_id("quit", "Quit MeetMind").build(app)?;
    let menu = MenuBuilder::new(app)
        .items(&[&open, &PredefinedMenuItem::separator(app)?, &status, &PredefinedMenuItem::separator(app)?])
        .items(&[&start, &stop, &browser, &settings, &PredefinedMenuItem::separator(app)?, &quit])
        .build()?;

    let icon = Image::from_bytes(include_bytes!("../icons/tray.png"))?;
    TrayIconBuilder::with_id(TRAY_ID)
        .icon(icon)
        .tooltip("MeetMind AI")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| on_menu(app, event.id().as_ref()))
        .on_tray_icon_event(|tray, event| {
            // Not emitted on Linux, where the tray always opens the menu.
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                commands::show_main_window(tray.app_handle());
            }
        })
        .build(app)?;
    app.manage(TrayHandles { status });
    Ok(())
}

fn on_menu(app: &AppHandle, id: &str) {
    match id {
        "open" => commands::show_main_window(app),
        "start" => {
            let h = app.clone();
            tauri::async_runtime::spawn(async move {
                if let Err(e) = commands::start_services_inner(&h).await {
                    log::error!("start services: {e}");
                    let _ = commands::show_shell(&h, "status");
                }
            });
        }
        "stop" => {
            let h = app.clone();
            tauri::async_runtime::spawn(async move {
                if let Err(e) = commands::stop_services_inner(&h).await {
                    log::error!("stop services: {e}");
                }
            });
        }
        "browser" => {
            let _ = commands::open_in_browser(app.clone());
        }
        "settings" => {
            let _ = commands::show_shell(app, "settings");
        }
        "quit" => {
            app.state::<AppState>().quitting.store(true, Ordering::SeqCst);
            app.exit(0);
        }
        _ => {}
    }
}

pub fn set_status_line(app: &AppHandle, line: &str) {
    if let Some(h) = app.try_state::<TrayHandles>() {
        let _ = h.status.set_text(line);
    }
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let _ = tray.set_tooltip(Some(format!("MeetMind AI \u{2014} {line}")));
    }
}
