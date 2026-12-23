//! Native notifications.
//!
//! When the companion is hidden, "Hey, can I join in?" is also sent as an OS notification.
//! On Linux (XDG notifications) it carries Join / Not now buttons. On macOS and Windows the
//! notification is informational and the bubble card appears next to where the orb was (the
//! notification APIs of tauri-plugin-notification have no desktop action buttons).

use crate::companion::{self, Detection};
use tauri::AppHandle;

fn body(det: &Detection) -> String {
    let app = companion::app_label(&det.app);
    match det.title.as_deref().filter(|t| !t.is_empty()) {
        Some(t) => format!("{app} \u{00b7} {t}"),
        None => app.to_string(),
    }
}

#[cfg(target_os = "linux")]
mod imp {
    use super::*;
    use std::sync::Mutex;

    static OPEN: Mutex<Option<u32>> = Mutex::new(None);

    pub fn ask(app: &AppHandle, det: &Detection, timeout_s: u32) {
        let app = app.clone();
        let det = det.clone();
        std::thread::spawn(move || {
            let res = notify_rust::Notification::new()
                .appname("Lumi")
                .summary("Hey, can I join in?")
                .body(&body(&det))
                .icon("ai.lumi.desktop")
                .action("join", "Join")
                .action("decline", "Not now")
                .hint(notify_rust::Hint::Resident(true))
                .timeout(notify_rust::Timeout::Milliseconds(timeout_s.max(5) * 1000))
                .show();
            let handle = match res {
                Ok(h) => h,
                Err(e) => {
                    log::info!("no desktop notification: {e}");
                    return;
                }
            };
            *OPEN.lock().unwrap() = Some(handle.id());
            let id = det.id.clone();
            handle.wait_for_action(move |action| {
                let action = match action {
                    "join" => "join",
                    "decline" => "decline",
                    _ => return, // closed or expired: the bubble's own countdown handles it
                };
                let app = app.clone();
                let id = id.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = companion::respond(&app, &id, action, None).await;
                });
            });
            *OPEN.lock().unwrap() = None;
        });
    }

    pub fn close() {
        if let Some(id) = OPEN.lock().unwrap().take() {
            std::thread::spawn(move || {
                // closing by id needs the D-Bus call; build a handle-less close through a new
                // notification with the same id and a 1 ms timeout
                let _ = notify_rust::Notification::new()
                    .appname("Lumi")
                    .id(id)
                    .summary("Lumi")
                    .timeout(notify_rust::Timeout::Milliseconds(1))
                    .show()
                    .map(|h| h.close());
            });
        }
    }
}

#[cfg(not(target_os = "linux"))]
mod imp {
    use super::*;
    use tauri_plugin_notification::NotificationExt;

    pub fn ask(app: &AppHandle, det: &Detection, _timeout_s: u32) {
        let _ = app.notification().builder().title("Hey, can I join in?").body(body(det)).show();
    }

    pub fn close() {}
}

pub fn ask_to_join(app: &AppHandle, det: &Detection, timeout_s: u32) {
    imp::ask(app, det, timeout_s)
}

pub fn close_prompt(_app: &AppHandle) {
    imp::close()
}
