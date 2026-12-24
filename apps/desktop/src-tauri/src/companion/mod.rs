//! The companion: Lumi's orb on the edge of the screen, the "Hey, can I join in?" prompt, the
//! meeting it is in and the local capture. The backend is the single source of truth for the
//! joining policy; this module shows what the backend decided and acts on the user's answer.

pub mod layout;

use crate::api::Api;
use crate::capture::{Capture, CaptureConfig, CaptureEvent};
use crate::detect::reporter::DetectControl;
use crate::detect::DetectEvent;
use crate::settings::{CompanionSettings, EdgePos};
use crate::AppState;
use layout::{Mode, Rect};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager};

pub const WINDOW: &str = "companion";
pub const EVENT: &str = "lumi://companion";
pub const LEVEL_EVENT: &str = "lumi://level";
pub const SETUP_EVENT: &str = "lumi://setup";
/// The backend's detection (contract v2).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub struct Detection {
    pub id: String,
    #[serde(default)]
    pub app: String,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub decision: String,
    #[serde(default)]
    pub reason: Option<String>,
    #[serde(default)]
    pub expires_at: Option<String>,
    /// optional lifecycle field (pending / joined / declined / expired / ended)
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub source: Option<String>,
    /// v3: the meeting is on the user's calendar
    #[serde(default)]
    pub on_calendar: Option<bool>,
    /// v3: the calendar invite has attendees outside the user's team
    #[serde(default)]
    pub has_guests: Option<bool>,
}

/// A web search waiting for the user's OK (contract v3, WS `tool_approval`).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub struct ToolApproval {
    pub id: String,
    #[serde(default)]
    pub meeting_id: String,
    #[serde(default)]
    pub tool: String,
    #[serde(default)]
    pub question: String,
    #[serde(default)]
    pub query: String,
    #[serde(default)]
    pub asker: Option<String>,
    #[serde(default)]
    pub channel: Option<String>,
    #[serde(default)]
    pub expires_at: Option<String>,
    /// epoch ms when the bubble stops waiting (set by the app)
    #[serde(default)]
    pub deadline_ms: i64,
    #[serde(default)]
    pub shown_at_ms: i64,
}

/// Answers the owner can give (contract v3, "Tool approvals").
pub const APPROVAL_DECISIONS: [&str; 4] = ["once", "meeting", "always", "deny"];
/// The backend's default `tools.approval_timeout_s`, used when an approval has no usable expiry.
pub const APPROVAL_TIMEOUT_S: i64 = 90;

/// When the approval bubble stops waiting: the approval's expiry, or the default timeout.
pub fn approval_deadline(now: i64, expires_at: Option<&str>) -> i64 {
    match parse_epoch_ms(expires_at) {
        Some(e) if e > now + 1000 => e,
        _ => now + APPROVAL_TIMEOUT_S * 1000,
    }
}

/// Add an approval to the queue (oldest first). Returns false for a duplicate or an empty id.
pub fn queue_approval(queue: &mut Vec<ToolApproval>, mut a: ToolApproval, now: i64) -> bool {
    if a.id.is_empty() || queue.iter().any(|q| q.id == a.id) {
        return false;
    }
    a.shown_at_ms = now;
    a.deadline_ms = approval_deadline(now, a.expires_at.as_deref());
    queue.push(a);
    true
}

/// Remove an approval by id, and any that ran out. Returns true when the queue changed.
pub fn drop_approval(queue: &mut Vec<ToolApproval>, id: Option<&str>, now: i64) -> bool {
    let before = queue.len();
    queue.retain(|a| Some(a.id.as_str()) != id && a.deadline_ms > now);
    queue.len() != before
}

pub fn app_label(app: &str) -> &'static str {
    match app {
        "google_meet" => "Google Meet",
        "teams" => "Microsoft Teams",
        "zoom" => "Zoom",
        "webex" => "Webex",
        "slack" => "Slack huddle",
        _ => "a call",
    }
}

/// What to call a meeting: its title, or its link when the title is only a Meet code.
pub fn meeting_name(title: Option<&str>, url: Option<&str>) -> Option<String> {
    let t = title.map(str::trim).unwrap_or("");
    let is_code = t.len() == 12 && t.split('-').map(str::len).eq([3, 4, 3]) && t.chars().all(|c| c == '-' || c.is_ascii_lowercase());
    if !t.is_empty() && !is_code {
        return Some(t.to_string());
    }
    url.map(|u| u.trim_start_matches("https://").trim_start_matches("http://").trim_end_matches('/').to_string())
        .filter(|u| !u.is_empty())
        .or_else(|| (!t.is_empty()).then(|| t.to_string()))
}

#[derive(Serialize, Clone, Debug)]
pub struct Prompt {
    pub detection: Detection,
    pub app_label: String,
    /// epoch ms after which the prompt quietly counts as "Not now"
    pub deadline_ms: i64,
    pub timeout_s: u32,
    pub shown_at_ms: i64,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct Toast {
    /// joined | quiet | left | ended | error | info | warning | stopped
    pub kind: String,
    pub text: String,
    pub until_ms: i64,
    /// a button on the toast: `rejoin` | `screen_permission`
    #[serde(skip_serializing_if = "Option::is_none")]
    pub action: Option<String>,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct ActiveMeeting {
    pub meeting_id: String,
    pub detection_id: Option<String>,
    pub app: String,
    pub app_label: String,
    pub title: String,
    pub started_ms: i64,
    /// listen_local | participant_bot
    pub mode: String,
    pub quiet: bool,
    pub recording: bool,
    pub connected: bool,
    pub warning: Option<String>,
    /// v4: the meeting link (for "Rejoin")
    #[serde(default)]
    pub url: Option<String>,
    /// v4: one line about the call right now ("Getting back in…", "The host muted Lumi")
    #[serde(default)]
    pub note: Option<String>,
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct SetupState {
    /// /api/setup/status answered at least once
    pub known: bool,
    pub ready: bool,
    /// a download is running
    pub active: bool,
    pub percent: Option<u8>,
    pub profile: Option<String>,
}

#[derive(Default)]
pub struct CState {
    pub mode: Mode,
    pub pos: EdgePos,
    pub monitor_key: Option<String>,
    pub prompt: Option<Prompt>,
    pub toast: Option<Toast>,
    pub meeting: Option<ActiveMeeting>,
    pub answers: Vec<Value>,
    /// web searches waiting for the user's OK, oldest first (the bubble shows the first)
    pub approvals: Vec<ToolApproval>,
    pub handled: HashSet<String>,
    /// detector key -> detection id
    pub keys: HashMap<String, String>,
    pub thinking: bool,
    pub speaking_until_ms: i64,
    pub setup: SetupState,
    pub setup_components: BTreeMap<String, Value>,
    pub backend_up: bool,
    pub backend_starting: bool,
    /// shown only for a prompt while the user hid the companion
    pub temporarily_shown: bool,
    /// v4: the meeting Lumi was in last (Rejoin after "stop listening" or leaving)
    pub last_meeting: Option<ActiveMeeting>,
    /// v4 (macOS): system audio needs the "Screen & System Audio Recording" permission
    pub needs_screen_permission: bool,
    /// v4: the meeting app's page changed under the participant (meeting id, when)
    pub platform_trouble: Option<(String, i64)>,
    /// a capture warning raised while the meeting was starting
    pub pending_warning: Option<String>,
}

/// What the companion window, the panel and the tray render.
#[derive(Serialize, Clone, Debug)]
pub struct Snapshot {
    pub status: &'static str,
    pub status_text: String,
    pub mascot: &'static str,
    pub mode: Mode,
    pub side: crate::settings::Side,
    pub prompt: Option<Prompt>,
    /// the web search waiting for an OK that the bubble shows (after any join prompt)
    pub approval: Option<ToolApproval>,
    /// how many more are waiting behind it
    pub approvals_waiting: usize,
    pub toast: Option<Toast>,
    pub meeting: Option<ActiveMeeting>,
    pub answers: Vec<Value>,
    pub setup: SetupState,
    pub paused_until: Option<String>,
    /// paused until the user resumes (no end time)
    pub paused_indefinitely: bool,
    pub companion: CompanionSettings,
    pub voice_muted: bool,
    pub backend_up: bool,
    pub onboarding_done: bool,
    pub now_ms: i64,
    /// v4: offer "Rejoin" for this meeting (after Lumi stopped listening or left)
    pub rejoin: Option<ActiveMeeting>,
    /// v4 (macOS): explain the screen & system audio permission
    pub needs_screen_permission: bool,
    /// v4: a downloaded update waits for "Restart" (its version)
    pub update_ready: Option<String>,
}

pub fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

/// Snoozes longer than this are "until I resume".
const INDEFINITE_DAYS: i64 = 365;

/// Overall setup progress from `setup_progress` components.
pub fn setup_percent(components: &BTreeMap<String, Value>) -> Option<u8> {
    let mut total = 0u64;
    let mut done = 0u64;
    for c in components.values() {
        let size = c.get("size_bytes").and_then(|v| v.as_u64()).unwrap_or(0);
        let status = c.get("status").and_then(|v| v.as_str()).unwrap_or("");
        let got = if status == "ready" {
            size
        } else {
            c.get("downloaded_bytes").and_then(|v| v.as_u64()).unwrap_or(0).min(size)
        };
        total += size;
        done += got;
    }
    if total == 0 {
        return None;
    }
    Some(((done as f64 / total as f64) * 100.0).floor().min(100.0) as u8)
}

pub fn setup_active(components: &BTreeMap<String, Value>) -> bool {
    components.values().any(|c| {
        matches!(c.get("status").and_then(|v| v.as_str()), Some("queued" | "downloading" | "verifying"))
    })
}

/// Status word, status line and mascot state.
pub fn describe(st: &CState, comp: &CompanionSettings, now: chrono::DateTime<chrono::Utc>) -> (&'static str, String, &'static str) {
    let ms = now.timestamp_millis();
    let meeting_mascot = || {
        if st.speaking_until_ms > ms {
            "speaking"
        } else if st.thinking {
            "thinking"
        } else {
            "listening"
        }
    };
    if !st.backend_up {
        return if st.backend_starting {
            ("starting", "Waking up".into(), "thinking")
        } else {
            ("offline", "Can't reach Lumi right now".into(), "error")
        };
    }
    let waiting_ok = !st.approvals.is_empty();
    if let Some(m) = &st.meeting {
        let mascot = if st.prompt.is_some() || waiting_ok { "asking" } else { meeting_mascot() };
        let text = if waiting_ok {
            "In a meeting \u{00b7} waiting for your OK"
        } else if m.recording {
            "In a meeting \u{00b7} listening"
        } else {
            "In a meeting"
        };
        return ("meeting", text.into(), mascot);
    }
    if st.prompt.is_some() {
        return ("asking", "Hey, can I join in?".into(), "asking");
    }
    if waiting_ok {
        return ("asking", "Waiting for your OK".into(), "asking");
    }
    if st.setup.known && !st.setup.ready {
        return if st.setup.active {
            let pct = st.setup.percent.map(|p| format!(" {p}%")).unwrap_or_default();
            ("setup", format!("Downloading models{pct}"), "thinking")
        } else {
            ("setup", "Finish setting up Lumi".into(), "idle")
        };
    }
    if comp.join_policy == "never" {
        return ("paused", "Paused (never join)".into(), "paused");
    }
    if let Some(until) = comp.snoozed_until(now) {
        let text = if (until - now).num_days() > INDEFINITE_DAYS {
            "Paused until you resume".to_string()
        } else {
            let local = until.with_timezone(&chrono::Local);
            let today = chrono::Local::now().date_naive();
            if local.date_naive() == today {
                format!("Paused until {}", local.format("%H:%M"))
            } else {
                format!("Paused until {}", local.format("%a %H:%M"))
            }
        };
        return ("paused", text, "paused");
    }
    ("ready", "Ready".into(), "idle")
}

pub struct Companion {
    pub state: Mutex<CState>,
    pub capture: Mutex<Option<Capture>>,
    /// Lumi records right now (the detector must not take that for a call)
    pub capturing: Arc<AtomicBool>,
    pub detect: DetectControl,
    pub dragging: AtomicBool,
    pub move_gen: AtomicU64,
}

impl Default for Companion {
    fn default() -> Self {
        Self {
            state: Mutex::new(CState::default()),
            capture: Mutex::new(None),
            capturing: Arc::new(AtomicBool::new(false)),
            detect: DetectControl::default(),
            dragging: AtomicBool::new(false),
            move_gen: AtomicU64::new(0),
        }
    }
}

fn comp(app: &AppHandle) -> &Companion {
    &app.state::<AppState>().inner().companion
}

fn api(app: &AppHandle) -> Api {
    let st = app.state::<AppState>();
    Api::new(st.http.clone(), &st.settings.get())
}

pub fn snapshot(app: &AppHandle) -> Snapshot {
    let state = app.state::<AppState>();
    let s = state.settings.get();
    let st = comp(app).state.lock().unwrap();
    let now = chrono::Utc::now();
    let (status, status_text, mascot) = describe(&st, &s.companion, now);
    let until = s.companion.snoozed_until(now);
    Snapshot {
        status,
        status_text,
        mascot,
        mode: st.mode,
        side: st.pos.side,
        prompt: st.prompt.clone(),
        approval: st.approvals.first().cloned(),
        approvals_waiting: st.approvals.len().saturating_sub(1),
        toast: st.toast.clone().filter(|t| t.until_ms > now.timestamp_millis()),
        meeting: st.meeting.clone(),
        answers: st.answers.clone(),
        setup: st.setup.clone(),
        paused_until: until.map(|u| u.to_rfc3339()),
        paused_indefinitely: until.map(|u| (u - now).num_days() > INDEFINITE_DAYS).unwrap_or(false),
        companion: s.companion.clone(),
        voice_muted: s.voice_muted,
        backend_up: st.backend_up,
        onboarding_done: s.onboarding_done,
        now_ms: now.timestamp_millis(),
        rejoin: if st.meeting.is_none() { st.last_meeting.clone().filter(|m| now.timestamp_millis() - m.started_ms < REJOIN_WINDOW_MS || m.note.as_deref() == Some(STOPPED_NOTE)) } else { None },
        needs_screen_permission: st.needs_screen_permission,
        update_ready: crate::updater::ready_version(),
    }
}

/// Send the current state to every window and the tray.
pub fn emit(app: &AppHandle) {
    let snap = snapshot(app);
    crate::tray::update(app, &snap);
    update_detection_pause(app, &snap);
    let _ = app.emit(EVENT, &snap);
}

/// Poll for meetings only when Lumi could join one.
fn update_detection_pause(app: &AppHandle, snap: &Snapshot) {
    let paused = !snap.onboarding_done
        || !snap.backend_up
        || (snap.setup.known && !snap.setup.ready)
        || snap.status == "paused";
    comp(app).detect.paused.store(paused, Ordering::Relaxed);
}

// ------------------------------------------------------------------------------ window geometry

fn work_area(app: &AppHandle) -> Option<(Rect, String)> {
    let w = app.get_webview_window(WINDOW)?;
    let s = app.state::<AppState>().settings.get();
    let monitors = w.available_monitors().ok()?;
    let mon = s
        .companion_monitor
        .as_ref()
        .and_then(|k| {
            monitors
                .iter()
                .find(|m| &layout::monitor_key(m.name().map(|n| n.as_str()), m.size().width, m.size().height) == k)
                .cloned()
        })
        .or_else(|| w.current_monitor().ok().flatten())
        .or_else(|| w.primary_monitor().ok().flatten())
        .or_else(|| monitors.first().cloned())?;
    Some(monitor_area(&mon))
}

fn monitor_area(mon: &tauri::Monitor) -> (Rect, String) {
    let sf = mon.scale_factor();
    let wa = mon.work_area();
    let rect = Rect {
        x: wa.position.x as f64 / sf,
        y: wa.position.y as f64 / sf,
        w: wa.size.width as f64 / sf,
        h: wa.size.height as f64 / sf,
    };
    // a zero work area (some X11 setups) falls back to the monitor size
    let rect = if rect.w < 100.0 || rect.h < 100.0 {
        Rect {
            x: mon.position().x as f64 / sf,
            y: mon.position().y as f64 / sf,
            w: mon.size().width as f64 / sf,
            h: mon.size().height as f64 / sf,
        }
    } else {
        rect
    };
    (rect, layout::monitor_key(mon.name().map(|n| n.as_str()), mon.size().width, mon.size().height))
}

/// Size and place the companion window for its mode.
pub fn apply_geometry(app: &AppHandle) {
    let Some(w) = app.get_webview_window(WINDOW) else { return };
    let Some((area, key)) = work_area(app) else { return };
    let (mode, pos) = {
        let mut st = comp(app).state.lock().unwrap();
        let saved = app.state::<AppState>().settings.get().companion_positions.get(&key).copied();
        if st.monitor_key.as_deref() != Some(key.as_str()) {
            st.pos = saved.unwrap_or_default();
            st.monitor_key = Some(key.clone());
        }
        (st.mode, st.pos)
    };
    let r = layout::window_rect(mode, pos, area);
    comp(app).move_gen.fetch_add(1, Ordering::SeqCst);
    let _ = w.set_size(LogicalSize::new(r.w, r.h));
    let _ = w.set_position(LogicalPosition::new(r.x, r.y));
}

pub fn set_mode(app: &AppHandle, mode: Mode) {
    {
        let mut st = comp(app).state.lock().unwrap();
        if st.mode == mode {
            drop(st);
            emit(app);
            return;
        }
        st.mode = mode;
    }
    apply_geometry(app);
    if mode == Mode::Panel {
        if let Some(w) = app.get_webview_window(WINDOW) {
            let _ = w.set_focus();
        }
    }
    emit(app);
}

/// Go back to the idle orb unless something else wants the space.
pub fn settle(app: &AppHandle) {
    let next = {
        let st = comp(app).state.lock().unwrap();
        if st.prompt.is_some() || !st.approvals.is_empty() {
            Mode::Prompt
        } else if st.toast.as_ref().map(|t| t.until_ms > now_ms()).unwrap_or(false) && st.mode != Mode::Panel {
            Mode::Toast
        } else if st.mode == Mode::Panel {
            Mode::Panel
        } else {
            Mode::Idle
        }
    };
    set_mode(app, next);
    // a prompt shown while the companion is hidden: hide again afterwards
    let hide = {
        let mut st = comp(app).state.lock().unwrap();
        let h = st.temporarily_shown && st.prompt.is_none() && st.approvals.is_empty() && st.toast.is_none();
        if h {
            st.temporarily_shown = false;
        }
        h
    };
    if hide {
        if let Some(w) = app.get_webview_window(WINDOW) {
            let _ = w.hide();
        }
    }
}

/// Show or hide the orb (the tray stays).
pub fn set_visible(app: &AppHandle, visible: bool) {
    if let Some(w) = app.get_webview_window(WINDOW) {
        if visible {
            apply_geometry(app);
            let _ = w.show();
            let _ = w.set_always_on_top(true);
        } else {
            let _ = w.hide();
        }
    }
    emit(app);
}

pub fn is_visible(app: &AppHandle) -> bool {
    app.get_webview_window(WINDOW).and_then(|w| w.is_visible().ok()).unwrap_or(false)
}

/// The window moved. While the user drags it, wait until it rests, then snap to an edge.
pub fn on_moved(app: &AppHandle) {
    if !comp(app).dragging.load(Ordering::SeqCst) {
        return;
    }
    let gen = comp(app).move_gen.fetch_add(1, Ordering::SeqCst) + 1;
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(350)).await;
        if comp(&app).move_gen.load(Ordering::SeqCst) != gen {
            return; // still moving
        }
        snap_after_drag(&app);
    });
}

pub fn snap_after_drag(app: &AppHandle) {
    comp(app).dragging.store(false, Ordering::SeqCst);
    let Some(w) = app.get_webview_window(WINDOW) else { return };
    let (Ok(pos), Ok(size), Ok(sf)) = (w.outer_position(), w.outer_size(), w.scale_factor()) else { return };
    let center = (pos.x as f64 + size.width as f64 / 2.0, pos.y as f64 + size.height as f64 / 2.0);
    let mon = w.monitor_from_point(center.0, center.1).ok().flatten().or_else(|| w.current_monitor().ok().flatten());
    let Some(mon) = mon else { return };
    let (area, key) = monitor_area(&mon);
    let rect = Rect { x: pos.x as f64 / sf, y: pos.y as f64 / sf, w: size.width as f64 / sf, h: size.height as f64 / sf };
    let new_pos = layout::snap(rect, area);
    {
        let mut st = comp(app).state.lock().unwrap();
        st.pos = new_pos;
        st.monitor_key = Some(key.clone());
    }
    let _ = app.state::<AppState>().settings.update(|s| {
        s.companion_positions.insert(key.clone(), new_pos);
        s.companion_monitor = Some(key);
    });
    apply_geometry(app);
    emit(app);
}

// ---------------------------------------------------------------------------- toasts & prompts

pub fn toast(app: &AppHandle, kind: &str, text: impl Into<String>, secs: u64) {
    toast_with(app, kind, text, secs, None)
}

/// A toast with a button (`rejoin`, `screen_permission`).
pub fn toast_with(app: &AppHandle, kind: &str, text: impl Into<String>, secs: u64, action: Option<&str>) {
    let until = now_ms() + secs as i64 * 1000;
    {
        let mut st = comp(app).state.lock().unwrap();
        st.toast = Some(Toast { kind: kind.into(), text: text.into(), until_ms: until, action: action.map(String::from) });
    }
    if is_visible(app) && comp(app).state.lock().unwrap().mode != Mode::Panel {
        set_mode(app, Mode::Toast);
    } else {
        emit(app);
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(secs)).await;
        let expired = {
            let mut st = comp(&app).state.lock().unwrap();
            let e = st.toast.as_ref().map(|t| t.until_ms <= now_ms()).unwrap_or(false);
            if e {
                st.toast = None;
            }
            e
        };
        if expired {
            settle(&app);
        }
    });
}

pub fn dismiss_toast(app: &AppHandle) {
    comp(app).state.lock().unwrap().toast = None;
    settle(app);
}

fn parse_epoch_ms(iso: Option<&str>) -> Option<i64> {
    let s = iso?;
    chrono::DateTime::parse_from_rfc3339(s)
        .map(|t| t.timestamp_millis())
        .or_else(|_| chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M:%S%.f").map(|n| n.and_utc().timestamp_millis()))
        .ok()
}

/// When the prompt quietly times out: the earlier of `ask_timeout_s` and the detection's expiry.
pub fn prompt_deadline(now: i64, timeout_s: u32, expires_at: Option<&str>) -> i64 {
    let by_timeout = now + timeout_s.max(5) as i64 * 1000;
    match parse_epoch_ms(expires_at) {
        Some(e) if e > now + 3000 => by_timeout.min(e),
        _ => by_timeout,
    }
}

const FINAL_STATES: [&str; 7] = ["joined", "declined", "dismissed", "expired", "ended", "ignored", "responded"];

/// A detection from the backend (WS `meeting_detected` / `detection_updated`, or the answer to
/// our own POST).
pub fn handle_detection(app: &AppHandle, det: Detection) {
    let s = app.state::<AppState>().settings.get();
    if !s.onboarding_done {
        return;
    }
    let mut show_prompt = false;
    let mut auto_join = false;
    {
        let mut st = comp(app).state.lock().unwrap();
        let final_state = det.status.as_deref().map(|x| FINAL_STATES.contains(&x)).unwrap_or(false);
        if final_state {
            if st.prompt.as_ref().map(|p| p.detection.id == det.id).unwrap_or(false) {
                st.prompt = None;
                drop(st);
                settle(app);
            }
            return;
        }
        if st.handled.contains(&det.id) {
            if let Some(p) = st.prompt.as_mut().filter(|p| p.detection.id == det.id) {
                if det.title.is_some() {
                    p.detection.title = det.title.clone();
                }
            }
            drop(st);
            emit(app);
            return;
        }
        st.handled.insert(det.id.clone());
        if st.meeting.is_some() {
            log::info!("detection {} ignored: already in a meeting", det.id);
            return;
        }
        match det.decision.as_str() {
            "ask" => {
                if st.prompt.is_some() {
                    log::info!("detection {} ignored: already asking", det.id);
                    return;
                }
                let now = now_ms();
                let timeout = s.companion.ask_timeout_s.max(5);
                st.prompt = Some(Prompt {
                    app_label: app_label(&det.app).into(),
                    deadline_ms: prompt_deadline(now, timeout, det.expires_at.as_deref()),
                    timeout_s: timeout,
                    shown_at_ms: now,
                    detection: det.clone(),
                });
                st.toast = None;
                show_prompt = true;
            }
            "join" | "quiet" => auto_join = true,
            _ => {}
        }
    }
    if show_prompt {
        let hidden = !is_visible(app);
        if hidden {
            comp(app).state.lock().unwrap().temporarily_shown = true;
            crate::notify::ask_to_join(app, &det, s.companion.ask_timeout_s);
            if let Some(w) = app.get_webview_window(WINDOW) {
                // show the bubble anyway: it is the keyboard-accessible way to answer
                {
                    comp(app).state.lock().unwrap().mode = Mode::Prompt;
                }
                apply_geometry(app);
                let _ = w.show();
            }
        }
        set_mode(app, Mode::Prompt);
        // quietly "Not now" after the countdown
        let app2 = app.clone();
        let id = det.id.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                let deadline = {
                    let st = comp(&app2).state.lock().unwrap();
                    match &st.prompt {
                        Some(p) if p.detection.id == id => p.deadline_ms,
                        _ => return,
                    }
                };
                let wait = deadline - now_ms();
                if wait <= 0 {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(wait.min(1000) as u64)).await;
            }
            log::info!("prompt {id} timed out: not now");
            let _ = respond(&app2, &id, "decline", None).await;
        });
    }
    if auto_join {
        let app2 = app.clone();
        tauri::async_runtime::spawn(async move {
            if let Err(e) = respond(&app2, &det.id, "join", None).await {
                toast(&app2, "error", format!("Lumi couldn't join: {e}"), 8);
            }
        });
    }
}

/// The `mode` to send with a join: only an explicit choice; `auto` (the default) lets the backend pick.
pub fn explicit_join_mode(join_mode: &str) -> Option<&str> {
    matches!(join_mode, "listen_local" | "participant_bot").then_some(join_mode)
}

/// Answer a detection: join | decline | always_app | never_app | snooze.
pub async fn respond(app: &AppHandle, id: &str, action: &str, snooze_minutes: Option<u32>) -> Result<Value, String> {
    respond_with(app, id, action, snooze_minutes, None, true).await
}

/// `respond` with an explicit join mode (rejoin, fallback to this computer) and without the
/// "Lumi joined" toast when the caller says something itself (`announce: false`).
pub async fn respond_with(
    app: &AppHandle,
    id: &str,
    action: &str,
    snooze_minutes: Option<u32>,
    mode: Option<&str>,
    announce: bool,
) -> Result<Value, String> {
    let s = app.state::<AppState>().settings.get();
    let mut body = json!({ "action": action });
    // "auto" is left to the backend, which knows whether the meeting link allows a participant
    if let Some(mode) = mode.or_else(|| explicit_join_mode(&s.companion.join_mode)) {
        body["mode"] = json!(mode);
    }
    if let Some(m) = snooze_minutes {
        body["snooze_minutes"] = json!(m);
    }
    let prompt_det = {
        let mut st = comp(app).state.lock().unwrap();
        let ours = st.prompt.as_ref().map(|p| p.detection.id == id).unwrap_or(false);
        if ours {
            st.prompt.take().map(|p| p.detection)
        } else {
            None
        }
    };
    crate::notify::close_prompt(app);
    settle(app);
    let res = api(app)
        .post_with_timeout(&format!("/api/companion/detections/{id}/respond"), &body, Duration::from_secs(30))
        .await;
    let res = match res {
        Ok(v) => v,
        Err(e) => {
            if action == "join" || action == "always_app" {
                toast(app, "error", format!("Lumi couldn't join: {e}"), 8);
            }
            return Err(e);
        }
    };
    if matches!(action, "always_app" | "never_app" | "snooze") {
        let a = app.clone();
        tauri::async_runtime::spawn(async move { refresh_settings(&a).await });
    }
    if let Some(meeting) = res.get("meeting").filter(|m| m.is_object()) {
        let det: Detection = res
            .get("detection")
            .and_then(|d| serde_json::from_value(d.clone()).ok())
            .or(prompt_det)
            .unwrap_or_else(|| Detection { id: id.into(), ..Default::default() });
        let stream_url = res.get("stream_url").and_then(|v| v.as_str()).map(String::from);
        start_meeting(app, meeting.clone(), stream_url, det, announce).await?;
    } else if action == "snooze" {
        toast(app, "info", "Okay, I'll stay quiet for a while.", 5);
    } else if action == "never_app" {
        toast(app, "info", "Got it. I won't join these calls.", 5);
    }
    Ok(res)
}

async fn start_meeting(app: &AppHandle, meeting: Value, stream_url: Option<String>, det: Detection, announce: bool) -> Result<(), String> {
    let s = app.state::<AppState>().settings.get();
    let meeting_id = meeting.get("id").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    let quiet = det.decision == "quiet" || meeting.get("response_policy").and_then(|v| v.as_str()) == Some("silent");
    let mode = if stream_url.is_some() { "listen_local" } else { "participant_bot" }.to_string();
    let title = meeting_name(det.title.as_deref(), det.url.as_deref())
        .or_else(|| meeting.get("title").and_then(|v| v.as_str()).filter(|t| !t.is_empty()).map(String::from))
        .unwrap_or_else(|| app_label(&det.app).into());
    let mut m = ActiveMeeting {
        meeting_id: meeting_id.clone(),
        detection_id: Some(det.id.clone()),
        app: det.app.clone(),
        app_label: app_label(&det.app).into(),
        title,
        started_ms: now_ms(),
        mode: mode.clone(),
        quiet,
        recording: false,
        connected: false,
        warning: None,
        url: det.url.clone().filter(|u| !u.is_empty()).or_else(|| meeting.get("url").and_then(|v| v.as_str()).filter(|u| !u.is_empty()).map(String::from)),
        note: None,
    };
    if let Some(path) = stream_url {
        let ws = api(app).ws_url(&path);
        let cfg = CaptureConfig {
            ws_url: ws,
            mic_device: s.input_device.clone(),
            mic: true,
            system_audio: s.capture_system_audio,
            // v4: the engine labels the microphone "You" and system audio "Others"
            tagged: true,
        };
        {
            // set again by the capture when the permission is still missing
            let mut st = comp(app).state.lock().unwrap();
            st.needs_screen_permission = false;
            st.pending_warning = None;
        }
        let sink_app = app.clone();
        let sink: crate::capture::EventSink = Arc::new(move |e| on_capture_event(&sink_app, e));
        let started = tauri::async_runtime::spawn_blocking(move || Capture::start(cfg, sink)).await.map_err(|e| e.to_string())?;
        match started {
            Ok(c) => {
                m.recording = true;
                comp(app).capturing.store(true, Ordering::SeqCst);
                *comp(app).capture.lock().unwrap() = Some(c);
                spawn_level_ticker(app.clone());
            }
            Err(e) => {
                log::error!("capture failed: {e}");
                let _ = api(app).post(&format!("/api/meetings/{meeting_id}/stop"), &json!({})).await;
                toast(app, "error", format!("I couldn't listen: {e}"), 10);
                return Err(e);
            }
        }
    }
    let needs_permission = {
        let mut st = comp(app).state.lock().unwrap();
        let pending = st.pending_warning.take();
        if st.needs_screen_permission && m.recording {
            m.warning = Some(SCREEN_PERMISSION_TEXT.into());
        } else if m.recording {
            m.warning = pending;
        }
        let needs = st.needs_screen_permission && m.recording;
        st.meeting = Some(m);
        st.last_meeting = None;
        st.answers.clear();
        st.thinking = false;
        needs
    };
    if needs_permission {
        toast_with(
            app,
            "warning",
            "Lumi can hear you, but not the others yet. Allow \"Screen & System Audio Recording\" so it can hear everyone.",
            20,
            Some("screen_permission"),
        );
    } else if announce {
        let text = if quiet { "Lumi is taking notes quietly" } else { "Lumi joined" };
        toast(app, if quiet { "quiet" } else { "joined" }, text, 12);
    }
    Ok(())
}

fn spawn_level_ticker(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_millis(100)).await;
            let level = {
                let c = comp(&app).capture.lock().unwrap();
                match c.as_ref() {
                    Some(c) => c.meters.level(),
                    None => return,
                }
            };
            let _ = app.emit(LEVEL_EVENT, json!({ "level": level }));
        }
    });
}

fn on_capture_event(app: &AppHandle, e: CaptureEvent) {
    match e {
        CaptureEvent::Connected | CaptureEvent::Disconnected { .. } => {
            let connected = e == CaptureEvent::Connected;
            {
                let mut st = comp(app).state.lock().unwrap();
                if let Some(m) = st.meeting.as_mut() {
                    m.connected = connected;
                }
            }
            emit(app);
        }
        CaptureEvent::SourceWarning { message } => {
            {
                let mut st = comp(app).state.lock().unwrap();
                if let Some(m) = st.meeting.as_mut() {
                    m.warning = Some(message.clone());
                } else {
                    st.pending_warning = Some(message.clone());
                }
            }
            emit(app);
        }
        CaptureEvent::NeedsScreenPermission => {
            {
                let mut st = comp(app).state.lock().unwrap();
                st.needs_screen_permission = true;
                if let Some(m) = st.meeting.as_mut() {
                    m.warning = Some(SCREEN_PERMISSION_TEXT.into());
                }
            }
            emit(app);
        }
        CaptureEvent::Speak { wav_b64, text: _ } => {
            let muted = app.state::<AppState>().settings.get().voice_muted;
            if !muted {
                let meters = comp(app).capture.lock().unwrap().as_ref().map(|c| c.meters.clone());
                if let Err(e) = crate::capture::playback::play_b64(&wav_b64, meters) {
                    log::warn!("speak: {e}");
                }
            }
        }
        CaptureEvent::StoppedListening => {
            let app = app.clone();
            tauri::async_runtime::spawn(async move { finish_meeting(&app, "stopped", false).await });
        }
        CaptureEvent::Ended => {
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                // a "stop listening" notice may be on its way: let it name the reason
                tokio::time::sleep(Duration::from_millis(500)).await;
                finish_meeting(&app, "ended", false).await
            });
        }
    }
}

/// End the meeting locally. `tell_backend`: send `stop` over the stream (or REST for the bot).
pub async fn finish_meeting(app: &AppHandle, why: &str, tell_backend: bool) {
    let meeting = {
        let mut st = comp(app).state.lock().unwrap();
        let m = st.meeting.take();
        if let Some(m) = &m {
            st.approvals.retain(|a| a.meeting_id != m.meeting_id);
        }
        m
    };
    let capture = comp(app).capture.lock().unwrap().take();
    comp(app).capturing.store(false, Ordering::SeqCst);
    let had_capture = capture.is_some();
    if let Some(c) = capture {
        let _ = tauri::async_runtime::spawn_blocking(move || c.stop(tell_backend)).await;
    }
    if let Some(m) = &meeting {
        if tell_backend && !had_capture {
            let _ = api(app).post(&format!("/api/meetings/{}/stop", m.meeting_id), &json!({})).await;
        }
        // keep it for "Rejoin" (and for a fallback to this computer)
        {
            let mut last = m.clone();
            last.note = (why == "stopped").then(|| STOPPED_NOTE.to_string());
            last.started_ms = now_ms();
            last.recording = false;
            last.connected = false;
            comp(app).state.lock().unwrap().last_meeting = Some(last);
        }
        match finish_text(why) {
            Some((text, action)) => toast_with(app, why, text, if action.is_some() { 20 } else { 8 }, action),
            None => {
                emit(app);
                // a fallback to this computer should follow; if nothing happens, say so
                let (a, mid) = (app.clone(), m.meeting_id.clone());
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(Duration::from_secs(8)).await;
                    let idle = {
                        let st = comp(&a).state.lock().unwrap();
                        st.meeting.is_none() && st.last_meeting.as_ref().map(|l| l.meeting_id == mid).unwrap_or(false)
                    };
                    if idle {
                        toast_with(&a, "error", "Lumi couldn't get into the call.", 20, Some("rejoin"));
                    }
                });
            }
        }
    } else {
        emit(app);
    }
}

/// What the toast says when Lumi is out of a meeting, and its button. `None`: say nothing (another
/// notice explains it, e.g. a fallback to this computer is starting).
pub fn finish_text(why: &str) -> Option<(&'static str, Option<&'static str>)> {
    match why {
        "left" => Some(("I left the meeting. Your notes are in Lumi.", Some("rejoin"))),
        "stopped" => Some(("I've stopped listening. Your notes so far are in Lumi.", Some("rejoin"))),
        "declined" => Some(("The host didn't let Lumi in.", None)),
        "removed" => Some(("The host removed Lumi from the call. Your notes so far are in Lumi.", None)),
        "silent" => None,
        _ => Some(("The meeting ended. Your notes are ready.", None)),
    }
}

/// "Rejoin" is offered this long after Lumi left (always after "stop listening", until the next meeting).
pub const REJOIN_WINDOW_MS: i64 = 10 * 60 * 1000;
pub const STOPPED_NOTE: &str = "stopped listening";
pub const SCREEN_PERMISSION_TEXT: &str =
    "To hear the other people in the call, Lumi needs the \"Screen & System Audio Recording\" permission. It never records your screen.";

/// The one friendly line for an engine notice (contract v4 WebSocket events). Returns the toast kind
/// and text; `None` for events that only change state.
pub fn notice_text(kind: &str, data: &Value, app_label: &str) -> Option<(&'static str, String)> {
    let app = if app_label.is_empty() || app_label == "a call" { "the meeting app" } else { app_label };
    let reason_is_auth = data.get("reason").and_then(|r| r.as_str()).map(|r| r.contains("auth")).unwrap_or(false);
    match kind {
        "fallback_local" => Some((
            "warning",
            if reason_is_auth {
                "This meeting only lets in signed-in people, so Lumi is listening on this computer instead.".to_string()
            } else {
                "Lumi couldn't get into the call, so it's listening on this computer instead.".to_string()
            },
        )),
        "platform_changed" => Some(("warning", format!("Lumi had trouble with {app}'s screen; it's listening on this computer instead."))),
        "muted_by_host" => Some(("info", "The host muted Lumi. It will answer in the chat instead.".to_string())),
        "rejoining" => {
            let attempt = data.get("attempt").and_then(|a| a.as_u64()).unwrap_or(1);
            Some(("info", format!("Lumi lost the call and is getting back in (try {attempt} of 3)\u{2026}")))
        }
        "stopped_listening" => None, // finish_meeting("stopped") says it, with "Rejoin"
        "declined" => Some(("error", "The host didn't let Lumi in.".to_string())),
        "removed" => Some(("error", "The host removed Lumi from the call.".to_string())),
        _ => None,
    }
}

/// A new version was downloaded: offer the restart (quietly during a meeting: the panel shows it).
pub fn update_ready(app: &AppHandle, version: &str) {
    let in_meeting = comp(app).state.lock().unwrap().meeting.is_some();
    if in_meeting {
        emit(app);
    } else {
        toast_with(app, "update", format!("Lumi {version} is ready. Restart to update."), 60, Some("restart_update"));
    }
}

/// The permission was granted: drop the explanation.
pub fn clear_screen_permission(app: &AppHandle) {
    {
        let mut st = comp(app).state.lock().unwrap();
        st.needs_screen_permission = false;
        if let Some(m) = st.meeting.as_mut().filter(|m| m.warning.as_deref() == Some(SCREEN_PERMISSION_TEXT)) {
            m.warning = None;
        }
    }
    emit(app);
}

/// Bring Lumi back into the meeting it was in ("Rejoin" on the orb).
pub async fn rejoin(app: &AppHandle) -> Result<(), String> {
    let last = comp(app).state.lock().unwrap().last_meeting.clone().ok_or("There's no meeting to go back to.")?;
    if comp(app).state.lock().unwrap().meeting.is_some() {
        return Err("Lumi is already in a meeting.".into());
    }
    let mode = if last.mode == "participant_bot" { "participant_bot" } else { "listen_local" };
    rejoin_as(app, &last, mode, true).await
}

/// Join `m` again as `mode`: answer its detection again, or report the meeting anew when the
/// detection is gone.
async fn rejoin_as(app: &AppHandle, m: &ActiveMeeting, mode: &str, announce: bool) -> Result<(), String> {
    if let Some(id) = m.detection_id.as_deref() {
        match respond_with(app, id, "join", None, Some(mode), announce).await {
            Ok(v) if v.get("meeting").map(|x| x.is_object()).unwrap_or(false) => return Ok(()),
            Ok(_) => {}
            Err(e) => log::info!("rejoin through detection {id} failed ({e}); reporting the meeting again"),
        }
    }
    let mut body = json!({ "source": "desktop", "app": if m.app.is_empty() { "other" } else { m.app.as_str() } });
    if let Some(u) = &m.url {
        body["url"] = json!(u);
    }
    if !m.title.is_empty() {
        body["title"] = json!(m.title);
    }
    let det: Detection = serde_json::from_value(api(app).post("/api/companion/detections", &body).await?).map_err(|e| e.to_string())?;
    comp(app).state.lock().unwrap().handled.insert(det.id.clone());
    respond_with(app, &det.id, "join", None, Some(mode), announce).await.map(|_| ())
}

/// What a `fallback_local` event says about the meeting (contract v4 notes: `{meeting_id, reason,
/// detail, url, platform, title}`), for a meeting this app was not tracking.
pub fn meeting_from_fallback(meeting_id: &str, data: &Value) -> Option<ActiveMeeting> {
    let s = |k: &str| data.get(k).and_then(|v| v.as_str()).map(str::trim).filter(|v| !v.is_empty()).map(String::from);
    let url = s("url")?;
    let app = match s("platform").as_deref() {
        Some("google_meet") => "google_meet",
        Some("teams") => "teams",
        Some("zoom") => "zoom",
        _ => "other",
    };
    Some(ActiveMeeting {
        meeting_id: meeting_id.to_string(),
        detection_id: None,
        app: app.into(),
        app_label: app_label(app).into(),
        title: s("title").unwrap_or_default(),
        mode: "participant_bot".into(),
        url: Some(url),
        ..Default::default()
    })
}

/// The participant couldn't join (or lost its footing): listen on this computer instead, then say why.
pub async fn fall_back_to_local(app: &AppHandle, meeting_id: &str, data: &Value) {
    let (current, last, trouble) = {
        let st = comp(app).state.lock().unwrap();
        (st.meeting.clone(), st.last_meeting.clone(), st.platform_trouble.clone())
    };
    let m = match (&current, &last) {
        (Some(m), _) if m.meeting_id == meeting_id || meeting_id.is_empty() => {
            if m.mode == "listen_local" {
                return; // already listening here
            }
            let m = m.clone();
            finish_meeting(app, "silent", false).await;
            m
        }
        (None, Some(m)) if m.meeting_id == meeting_id || meeting_id.is_empty() => m.clone(),
        (None, _) => match meeting_from_fallback(meeting_id, data) {
            // a participant started elsewhere (dashboard, calendar): listen here all the same
            Some(m) => m,
            None => {
                log::info!("fallback_local for {meeting_id}: no meeting link to listen for");
                return;
            }
        },
        _ => {
            log::info!("fallback_local for {meeting_id}: Lumi is in another meeting");
            return;
        }
    };
    // The engine may hand over a local session itself
    let result = if let (Some(meeting), Some(stream)) = (data.get("meeting").filter(|v| v.is_object()), data.get("stream_url").and_then(|v| v.as_str())) {
        let det = Detection { id: m.detection_id.clone().unwrap_or_default(), app: m.app.clone(), title: Some(m.title.clone()), url: m.url.clone(), ..Default::default() };
        start_meeting(app, meeting.clone(), Some(stream.to_string()), det, false).await
    } else {
        rejoin_as(app, &m, "listen_local", false).await
    };
    let recent_trouble = trouble.map(|(id, t)| id == m.meeting_id && now_ms() - t < 60_000).unwrap_or(false);
    match result {
        Ok(()) => {
            let text = if recent_trouble {
                notice_text("platform_changed", data, &m.app_label).map(|(_, t)| t)
            } else {
                notice_text("fallback_local", data, &m.app_label).map(|(_, t)| t)
            };
            if let Some(t) = text {
                toast(app, "warning", t, 12);
            }
        }
        Err(e) => {
            log::warn!("fallback to this computer failed: {e}");
            toast(app, "error", "Lumi couldn't get into the call or listen on this computer.", 10);
        }
    }
}

pub async fn leave(app: &AppHandle) {
    finish_meeting(app, "left", true).await
}

// ----------------------------------------------------------------------------- local detector

/// Report what the detector saw to the backend, end meetings that stopped.
pub async fn on_detect_event(app: &AppHandle, ev: DetectEvent) {
    match ev {
        DetectEvent::Started { key, app: meeting_app, title, url } => {
            let mut body = json!({
                "source": "desktop",
                "app": meeting_app.as_str(),
                "started_at": chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true),
            });
            if let Some(t) = title {
                body["title"] = json!(t);
            }
            if let Some(u) = url {
                body["url"] = json!(u);
            }
            log::info!("meeting detected: {body}");
            match api(app).post("/api/companion/detections", &body).await {
                Ok(v) => match serde_json::from_value::<Detection>(v) {
                    Ok(det) => {
                        comp(app).state.lock().unwrap().keys.insert(key, det.id.clone());
                        handle_detection(app, det);
                    }
                    Err(e) => log::warn!("unexpected detection answer: {e}"),
                },
                Err(e) => log::warn!("could not report the meeting: {e}"),
            }
        }
        DetectEvent::Updated { .. } => {}
        DetectEvent::Ended { key } => {
            let id = comp(app).state.lock().unwrap().keys.remove(&key);
            log::info!("meeting signals gone: {key} ({id:?})");
            let Some(id) = id else { return };
            let (was_prompt, was_meeting) = {
                let mut st = comp(app).state.lock().unwrap();
                let p = st.prompt.as_ref().map(|p| p.detection.id == id).unwrap_or(false);
                if p {
                    st.prompt = None;
                }
                let m = st.meeting.as_ref().and_then(|m| m.detection_id.as_ref()).map(|d| d == &id).unwrap_or(false);
                (p, m)
            };
            if was_prompt {
                crate::notify::close_prompt(app);
                settle(app);
            }
            if was_meeting {
                finish_meeting(app, "ended", true).await;
            }
        }
    }
}

// ------------------------------------------------------------------------------ backend events

/// An event from `WS /api/ws?meeting=*`.
pub fn on_backend_event(app: &AppHandle, kind: &str, meeting_id: &str, data: &Value) {
    match kind {
        "meeting_detected" | "detection_updated" => {
            if let Ok(det) = serde_json::from_value::<Detection>(data.clone()) {
                handle_detection(app, det);
            }
        }
        "tool_approval" => {
            if let Ok(mut a) = serde_json::from_value::<ToolApproval>(data.clone()) {
                if a.meeting_id.is_empty() {
                    a.meeting_id = meeting_id.to_string();
                }
                show_approval(app, a);
            }
        }
        "account" => {
            let s = app.state::<AppState>().settings.get();
            let acc = data.get("account").map(|a| a as &Value).unwrap_or(data);
            crate::engine_link::set_account(&s, crate::engine_link::AccountInfo::from_engine(acc));
        }
        "tool_approval_resolved" => {
            if let Some(id) = data.get("id").and_then(|v| v.as_str()) {
                let changed = drop_approval(&mut comp(app).state.lock().unwrap().approvals, Some(id), now_ms());
                if changed {
                    settle(app);
                }
            }
        }
        "setup_progress" => {
            if let Some(id) = data.get("id").and_then(|v| v.as_str()) {
                {
                    let mut st = comp(app).state.lock().unwrap();
                    st.setup_components.insert(id.to_string(), data.clone());
                    st.setup.known = true;
                    st.setup.percent = setup_percent(&st.setup_components);
                    st.setup.active = setup_active(&st.setup_components);
                    st.setup.ready = st.setup_components.values().all(|c| c.get("status").and_then(|s| s.as_str()) == Some("ready"));
                }
                let _ = app.emit(SETUP_EVENT, json!({ "type": "setup_progress", "data": data }));
                emit(app);
            }
        }
        "setup_done" => {
            {
                let mut st = comp(app).state.lock().unwrap();
                st.setup.known = true;
                st.setup.ready = data.get("ready").and_then(|v| v.as_bool()).unwrap_or(false);
                st.setup.active = false;
                if st.setup.ready {
                    st.setup.percent = Some(100);
                }
            }
            let _ = app.emit(SETUP_EVENT, json!({ "type": "setup_done", "data": data }));
            emit(app);
            let a = app.clone();
            tauri::async_runtime::spawn(async move { refresh_setup(&a).await });
        }
        "status" => {
            let active = comp(app).state.lock().unwrap().meeting.as_ref().map(|m| m.meeting_id.clone());
            let id = data.get("id").and_then(|v| v.as_str()).unwrap_or(meeting_id);
            if active.as_deref() == Some(id) {
                let status = data.get("status").and_then(|v| v.as_str()).unwrap_or("");
                if matches!(status, "ended" | "failed") {
                    let why = end_reason(data).to_string();
                    let a = app.clone();
                    tauri::async_runtime::spawn(async move { finish_meeting(&a, &why, false).await });
                } else if status == "rejoining" || data.get("join_outcome").and_then(|v| v.as_str()) == Some("rejoining") {
                    set_meeting_note(app, id, Some("Getting back into the call\u{2026}"));
                } else if status == "in_meeting" {
                    set_meeting_note(app, id, None);
                }
            }
        }
        // v4 notices about the call
        "fallback_local" => {
            let (a, mid, d) = (app.clone(), meeting_id.to_string(), data.clone());
            let mid = d.get("meeting_id").and_then(|v| v.as_str()).map(String::from).unwrap_or(mid);
            tauri::async_runtime::spawn(async move { fall_back_to_local(&a, &mid, &d).await });
        }
        "rejoined" => set_meeting_note(app, meeting_id, None),
        "network_lost" => set_meeting_note(app, meeting_id, Some("Connection lost, getting back in\u{2026}")),
        "platform_changed" | "muted_by_host" | "rejoining" | "declined" | "removed" => {
            let ours = {
                let mut st = comp(app).state.lock().unwrap();
                let ours = st.meeting.as_ref().map(|m| m.meeting_id == meeting_id).unwrap_or(false) || meeting_id.is_empty();
                if ours && kind == "platform_changed" {
                    let id = st.meeting.as_ref().map(|m| m.meeting_id.clone()).unwrap_or_default();
                    st.platform_trouble = Some((id, now_ms()));
                }
                ours
            };
            if !ours {
                return;
            }
            let label = comp(app).state.lock().unwrap().meeting.as_ref().map(|m| m.app_label.clone()).unwrap_or_default();
            match kind {
                "muted_by_host" => set_meeting_note(app, meeting_id, Some("The host muted Lumi")),
                "rejoining" => set_meeting_note(app, meeting_id, Some("Getting back into the call\u{2026}")),
                _ => {}
            }
            if matches!(kind, "declined" | "removed") {
                let (a, why) = (app.clone(), kind.to_string());
                tauri::async_runtime::spawn(async move { finish_meeting(&a, &why, false).await });
            } else if let Some((k, text)) = notice_text(kind, data, &label) {
                toast(app, k, text, 10);
            }
        }
        "stopped_listening" => {
            let ours = comp(app).state.lock().unwrap().meeting.as_ref().map(|m| m.meeting_id == meeting_id).unwrap_or(false);
            if ours {
                let a = app.clone();
                // the engine already stopped transcribing; stop the capture without ending anything else
                tauri::async_runtime::spawn(async move { finish_meeting(&a, "stopped", false).await });
            }
        }
        "thinking" | "progress" | "interaction" | "suggestion" | "speaking" => {
            let mut changed = false;
            {
                let mut st = comp(app).state.lock().unwrap();
                let ours = st.meeting.as_ref().map(|m| m.meeting_id == meeting_id).unwrap_or(false);
                if ours {
                    changed = true;
                    match kind {
                        "thinking" | "progress" => st.thinking = true,
                        "speaking" => {
                            let secs = data.get("duration_s").and_then(|v| v.as_f64()).unwrap_or(3.0);
                            st.speaking_until_ms = now_ms() + (secs * 1000.0) as i64;
                        }
                        _ => {
                            st.thinking = false;
                            push_answer(&mut st.answers, data.clone());
                        }
                    }
                }
            }
            if changed {
                emit(app);
            }
        }
        _ => {}
    }
}

/// Why a meeting ended, from its final `status` (contract v4 join outcomes).
pub fn end_reason(meeting: &Value) -> &'static str {
    let outcome = meeting.get("join_outcome").and_then(|v| v.as_str()).unwrap_or("").to_ascii_lowercase();
    let detail = meeting.get("status_detail").and_then(|v| v.as_str()).unwrap_or("").to_ascii_lowercase();
    let pick = |s: &str| -> Option<&'static str> {
        if s.starts_with("declined") || s.contains("denied") {
            Some("declined")
        } else if s.starts_with("removed") || s.contains("removed lumi") {
            Some("removed")
        } else if s.starts_with("failed") || s.starts_with("auth_required") {
            // a fallback to this computer follows (fallback_local): say nothing yet
            Some("silent")
        } else if s.starts_with("stopped_listening") || s.starts_with("stopped listening") {
            Some("stopped")
        } else {
            None
        }
    };
    pick(&outcome).or_else(|| pick(&detail)).unwrap_or("ended")
}

fn set_meeting_note(app: &AppHandle, meeting_id: &str, note: Option<&str>) {
    let changed = {
        let mut st = comp(app).state.lock().unwrap();
        match st.meeting.as_mut().filter(|m| m.meeting_id == meeting_id || meeting_id.is_empty()) {
            Some(m) if m.note.as_deref() != note => {
                m.note = note.map(String::from);
                true
            }
            _ => false,
        }
    };
    if changed {
        emit(app);
    }
}

/// A web search waits for the user's OK: show the bubble from the orb until it is answered,
/// resolved elsewhere (dashboard, another client) or runs out.
pub fn show_approval(app: &AppHandle, a: ToolApproval) {
    if !app.state::<AppState>().settings.get().onboarding_done {
        return;
    }
    let id = a.id.clone();
    let (added, deadline) = {
        let mut st = comp(app).state.lock().unwrap();
        let added = queue_approval(&mut st.approvals, a, now_ms());
        let deadline = st.approvals.iter().find(|x| x.id == id).map(|x| x.deadline_ms).unwrap_or(0);
        (added, deadline)
    };
    if !added {
        return;
    }
    if !is_visible(app) {
        // like the join prompt: show the bubble anyway, hide again once it is answered
        comp(app).state.lock().unwrap().temporarily_shown = true;
        if let Some(w) = app.get_webview_window(WINDOW) {
            comp(app).state.lock().unwrap().mode = Mode::Prompt;
            apply_geometry(app);
            let _ = w.show();
        }
    }
    settle(app);
    let app2 = app.clone();
    tauri::async_runtime::spawn(async move {
        let wait = deadline - now_ms();
        if wait > 0 {
            tokio::time::sleep(Duration::from_millis(wait as u64 + 250)).await;
        }
        let changed = drop_approval(&mut comp(&app2).state.lock().unwrap().approvals, Some(&id), now_ms());
        if changed {
            log::info!("tool approval {id} ran out");
            settle(&app2);
        }
    });
}

/// The user answered a web-search approval: once | meeting | always | deny.
pub async fn answer_approval(app: &AppHandle, id: &str, decision: &str) -> Result<Value, String> {
    if !APPROVAL_DECISIONS.contains(&decision) {
        return Err("unknown decision".into());
    }
    let approval = {
        let mut st = comp(app).state.lock().unwrap();
        let found = st.approvals.iter().find(|a| a.id == id).cloned();
        drop_approval(&mut st.approvals, Some(id), now_ms());
        found
    };
    settle(app);
    let Some(a) = approval else { return Err("This question is no longer waiting.".into()) };
    let path = format!("/api/meetings/{}/tool-approvals/{}", urlencode(&a.meeting_id), urlencode(&a.id));
    match api(app).post(&path, &json!({ "decision": decision })).await {
        Ok(v) => {
            if decision == "always" {
                let a2 = app.clone();
                tauri::async_runtime::spawn(async move { refresh_settings(&a2).await });
            }
            Ok(v)
        }
        Err(e) => {
            toast(app, "error", format!("Couldn't send your answer: {e}"), 8);
            Err(e)
        }
    }
}

/// Pending approvals of the meeting Lumi is in (after a reconnect the events may have been missed).
pub async fn refresh_approvals(app: &AppHandle) {
    let Some(mid) = comp(app).state.lock().unwrap().meeting.as_ref().map(|m| m.meeting_id.clone()) else { return };
    let Ok(v) = api(app).get(&format!("/api/meetings/{}/tool-approvals", urlencode(&mid))).await else { return };
    let list = v.get("approvals").cloned().unwrap_or(v);
    for item in list.as_array().cloned().unwrap_or_default() {
        if let Ok(mut a) = serde_json::from_value::<ToolApproval>(item) {
            if a.meeting_id.is_empty() {
                a.meeting_id = mid.clone();
            }
            show_approval(app, a);
        }
    }
}

/// Percent-encode a path segment (ids are plain, but never trust them in a URL).
pub fn urlencode(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

/// Newest first, at most 5, updates replace by id.
pub fn push_answer(answers: &mut Vec<Value>, item: Value) {
    if item.get("answer").and_then(|a| a.as_str()).map(|a| a.trim().is_empty()).unwrap_or(true) {
        return;
    }
    let id = item.get("id").cloned();
    if let Some(id) = id.filter(|i| !i.is_null()) {
        if let Some(pos) = answers.iter().position(|a| a.get("id") == Some(&id)) {
            answers[pos] = item;
            return;
        }
    }
    answers.insert(0, item);
    answers.truncate(5);
}

// ------------------------------------------------------------------------------ settings sync

fn apply_companion_settings(app: &AppHandle, before: &CompanionSettings, now: &CompanionSettings) {
    if before.show_companion != now.show_companion && app.state::<AppState>().settings.get().onboarding_done {
        set_visible(app, now.show_companion);
    }
    if before.launch_at_login != now.launch_at_login && app.state::<AppState>().settings.get().onboarding_done {
        crate::commands::set_autostart(app, now.launch_at_login);
    }
}

/// v4: who is signed in (for engine.json, which the browser extension reads through the native
/// messaging host). An engine without accounts answers 404: nobody.
pub async fn refresh_account(app: &AppHandle) {
    let s = app.state::<AppState>().settings.get();
    match api(app).get("/api/account").await {
        Ok(v) => {
            let acc = v.get("account").and_then(crate::engine_link::AccountInfo::from_engine);
            crate::engine_link::set_account(&s, acc);
        }
        Err(e) => {
            log::debug!("account not available: {e}");
            crate::engine_link::publish(&s);
        }
    }
}

/// Pull `settings.companion` from the backend.
pub async fn refresh_settings(app: &AppHandle) {
    match api(app).get("/api/settings").await {
        Ok(doc) => store_backend_settings(app, &doc),
        Err(e) => log::debug!("settings not available: {e}"),
    }
}

fn store_backend_settings(app: &AppHandle, doc: &Value) {
    if doc.get("companion").is_none() {
        return; // older backend: keep the local copy
    }
    let next = CompanionSettings::from_backend(doc);
    let state = app.state::<AppState>();
    let before = state.settings.get().companion;
    if before != next {
        let _ = state.settings.update(|s| s.companion = next.clone());
        apply_companion_settings(app, &before, &next);
    }
    emit(app);
}

/// Change `settings.companion` (partial) through `PUT /api/settings`.
pub async fn update_settings(app: &AppHandle, patch: Value) -> Result<CompanionSettings, String> {
    let doc = api(app).put("/api/settings", &json!({ "companion": patch })).await?;
    store_backend_settings(app, &doc);
    if doc.get("companion").is_none() {
        // the backend does not know the section yet: keep it locally so the app still behaves
        let state = app.state::<AppState>();
        let before = state.settings.get().companion;
        let mut v = serde_json::to_value(&before).map_err(|e| e.to_string())?;
        merge(&mut v, &patch);
        let next: CompanionSettings = serde_json::from_value(v).map_err(|e| e.to_string())?;
        state.settings.update(|s| s.companion = next.clone())?;
        apply_companion_settings(app, &before, &next);
        emit(app);
    }
    Ok(app.state::<AppState>().settings.get().companion)
}

pub fn merge(dst: &mut Value, patch: &Value) {
    match (dst, patch) {
        (Value::Object(d), Value::Object(p)) => {
            for (k, v) in p {
                merge(d.entry(k.clone()).or_insert(Value::Null), v);
            }
        }
        (d, p) => *d = p.clone(),
    }
}

/// Snooze end for a pause choice ("hour", "tomorrow", "indefinite"); `None` = resume.
pub fn pause_until(kind: &str, now: chrono::DateTime<chrono::Local>) -> Result<Option<chrono::DateTime<chrono::Utc>>, String> {
    use chrono::{Duration as D, TimeZone};
    Ok(match kind {
        "hour" => Some((now + D::hours(1)).with_timezone(&chrono::Utc)),
        "tomorrow" => {
            let day = now.date_naive() + D::days(1);
            let at = day.and_hms_opt(8, 0, 0).ok_or("bad date")?;
            let local = chrono::Local.from_local_datetime(&at).earliest().ok_or("bad local time")?;
            Some(local.with_timezone(&chrono::Utc))
        }
        "indefinite" => Some((now + D::days(3650)).with_timezone(&chrono::Utc)),
        "resume" => None,
        other => return Err(format!("unknown pause '{other}'")),
    })
}

pub async fn pause(app: &AppHandle, kind: &str) -> Result<(), String> {
    let until = pause_until(kind, chrono::Local::now())?;
    let value = until.map(|u| json!(u.to_rfc3339_opts(chrono::SecondsFormat::Secs, true))).unwrap_or(Value::Null);
    update_settings(app, json!({ "snooze_until": value })).await?;
    // a prompt on screen is answered by the pause
    let pending = comp(app).state.lock().unwrap().prompt.as_ref().map(|p| p.detection.id.clone());
    if let (Some(id), Some(_)) = (pending, until) {
        let _ = respond(app, &id, "decline", None).await;
    }
    Ok(())
}

// ---------------------------------------------------------------------------------- setup state

pub async fn refresh_setup(app: &AppHandle) {
    match api(app).get("/api/setup/status").await {
        Ok(v) => {
            {
                let mut st = comp(app).state.lock().unwrap();
                st.setup.known = true;
                st.setup.ready = v.get("ready").and_then(|r| r.as_bool()).unwrap_or(false);
                st.setup.profile = v.get("profile").and_then(|p| p.as_str()).map(String::from);
                if let Some(arr) = v.get("components").and_then(|c| c.as_array()) {
                    st.setup_components.clear();
                    for c in arr {
                        if let Some(id) = c.get("id").and_then(|i| i.as_str()) {
                            st.setup_components.insert(id.to_string(), c.clone());
                        }
                    }
                }
                st.setup.percent = if st.setup.ready { Some(100) } else { setup_percent(&st.setup_components) };
                st.setup.active = setup_active(&st.setup_components);
            }
            emit(app);
        }
        Err(e) => {
            // an older backend without the setup API is treated as ready
            if e.starts_with("HTTP 404") {
                let mut st = comp(app).state.lock().unwrap();
                st.setup = SetupState { known: true, ready: true, active: false, percent: Some(100), profile: None };
            }
            emit(app);
        }
    }
}

pub fn set_backend_up(app: &AppHandle, up: bool, starting: bool) {
    let changed = {
        let mut st = comp(app).state.lock().unwrap();
        let changed = st.backend_up != up || st.backend_starting != starting;
        st.backend_up = up;
        st.backend_starting = starting;
        changed
    };
    if changed {
        emit(app);
    }
}

// ------------------------------------------------------------------------------------ Ask Lumi

/// Ask a question: inside the current meeting, or the general assistant.
pub async fn ask(app: &AppHandle, question: String) -> Result<Value, String> {
    let q = question.trim().to_string();
    if q.is_empty() || q.len() > 2000 {
        return Err("Type a question first.".into());
    }
    let meeting = comp(app).state.lock().unwrap().meeting.as_ref().map(|m| m.meeting_id.clone());
    let long = Duration::from_secs(120);
    let res = match &meeting {
        Some(id) => api(app).post_with_timeout(&format!("/api/meetings/{id}/ask"), &json!({ "question": q, "broadcast": false }), long).await?,
        None => api(app).post_with_timeout("/api/assistant/ask", &json!({ "question": q }), long).await?,
    };
    // normalise to an interaction-like object for the panel
    let mut item = res.clone();
    if item.get("question").is_none() {
        item["question"] = json!(q);
    }
    if item.get("id").is_none() {
        item["id"] = json!(format!("local-{}", now_ms()));
    }
    {
        let mut st = comp(app).state.lock().unwrap();
        push_answer(&mut st.answers, item.clone());
    }
    emit(app);
    Ok(item)
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    fn comp_value(id: &str, size: u64, got: u64, status: &str) -> Value {
        json!({"id": id, "size_bytes": size, "downloaded_bytes": got, "status": status})
    }

    #[test]
    fn setup_progress_is_byte_weighted() {
        let mut m = BTreeMap::new();
        assert_eq!(setup_percent(&m), None);
        m.insert("llm".into(), comp_value("llm", 2_500, 1_000, "downloading"));
        m.insert("whisper".into(), comp_value("whisper", 500, 0, "queued"));
        m.insert("vad".into(), comp_value("vad", 1_000, 0, "ready"));
        assert_eq!(setup_percent(&m), Some(50));
        assert!(setup_active(&m));
        m.insert("llm".into(), comp_value("llm", 2_500, 9_999, "verifying"));
        assert_eq!(setup_percent(&m), Some(87));
    }

    #[test]
    fn prompt_deadline_uses_the_earlier_end() {
        let now = 1_000_000;
        assert_eq!(prompt_deadline(now, 45, None), now + 45_000);
        let soon = chrono::Utc.timestamp_millis_opt(now + 20_000).unwrap().to_rfc3339();
        assert_eq!(prompt_deadline(now, 45, Some(&soon)), now + 20_000);
        // an expiry in the past or too close does not cut the prompt to nothing
        let past = chrono::Utc.timestamp_millis_opt(now - 5_000).unwrap().to_rfc3339();
        assert_eq!(prompt_deadline(now, 45, Some(&past)), now + 45_000);
        assert_eq!(prompt_deadline(now, 0, None), now + 5_000);
    }

    #[test]
    fn status_and_mascot() {
        let now = chrono::Utc.with_ymd_and_hms(2026, 12, 23, 10, 0, 0).unwrap();
        let mut c = CompanionSettings::default();
        let mut st = CState::default();
        assert_eq!(describe(&st, &c, now).0, "offline");
        st.backend_starting = true;
        assert_eq!(describe(&st, &c, now), ("starting", "Waking up".into(), "thinking"));
        st.backend_up = true;
        st.setup = SetupState { known: true, ready: false, active: true, percent: Some(42), profile: None };
        assert_eq!(describe(&st, &c, now), ("setup", "Downloading models 42%".into(), "thinking"));
        st.setup.ready = true;
        assert_eq!(describe(&st, &c, now), ("ready", "Ready".into(), "idle"));
        c.snooze_until = Some("2026-12-23T11:00:00Z".into());
        let (s, text, m) = describe(&st, &c, now);
        assert_eq!((s, m), ("paused", "paused"));
        assert!(text.starts_with("Paused until "), "{text}");
        c.snooze_until = Some("2036-01-01T00:00:00Z".into());
        assert_eq!(describe(&st, &c, now).1, "Paused until you resume");
        c.snooze_until = None;
        st.prompt = Some(Prompt {
            detection: Detection { id: "d".into(), ..Default::default() },
            app_label: "Zoom".into(),
            deadline_ms: 0,
            timeout_s: 45,
            shown_at_ms: 0,
        });
        assert_eq!(describe(&st, &c, now).2, "asking");
        st.prompt = None;
        st.meeting = Some(ActiveMeeting {
            meeting_id: "m".into(),
            detection_id: None,
            app: "zoom".into(),
            app_label: "Zoom".into(),
            title: "x".into(),
            started_ms: 0,
            mode: "listen_local".into(),
            quiet: false,
            recording: true,
            connected: true,
            warning: None,
            ..Default::default()
        });
        assert_eq!(describe(&st, &c, now).2, "listening");
        st.thinking = true;
        assert_eq!(describe(&st, &c, now).2, "thinking");
        st.speaking_until_ms = now.timestamp_millis() + 2000;
        assert_eq!(describe(&st, &c, now).2, "speaking");
    }

    #[test]
    fn approvals_queue_and_expire() {
        let now = 1_000_000;
        let mut q = Vec::new();
        let a = |id: &str, exp: Option<String>| ToolApproval { id: id.into(), meeting_id: "m".into(), expires_at: exp, ..Default::default() };
        let soon = chrome_iso(now + 30_000);
        assert!(queue_approval(&mut q, a("a1", Some(soon)), now));
        assert_eq!(q[0].deadline_ms, now + 30_000);
        assert_eq!(q[0].shown_at_ms, now);
        assert!(!queue_approval(&mut q, a("a1", None), now), "duplicates are ignored");
        assert!(!queue_approval(&mut q, a("", None), now));
        assert!(queue_approval(&mut q, a("a2", Some(chrome_iso(now - 5))), now));
        assert_eq!(q[1].deadline_ms, now + APPROVAL_TIMEOUT_S * 1000, "a past expiry falls back to the timeout");
        assert_eq!(q.iter().map(|x| x.id.as_str()).collect::<Vec<_>>(), ["a1", "a2"]);
        assert!(drop_approval(&mut q, Some("a1"), now));
        assert_eq!(q.len(), 1);
        assert!(!drop_approval(&mut q, Some("zzz"), now));
        // running out also removes it
        assert!(drop_approval(&mut q, None, now + APPROVAL_TIMEOUT_S * 1000));
        assert!(q.is_empty());
    }

    fn chrome_iso(ms: i64) -> String {
        chrono::Utc.timestamp_millis_opt(ms).unwrap().to_rfc3339()
    }

    #[test]
    fn approval_event_payload_parses() {
        let a: ToolApproval = serde_json::from_value(json!({
            "id": "ap1", "meeting_id": "m1", "tool": "web_search", "question": "What's the venue capacity?",
            "query": "venue capacity", "asker": "Priya", "channel": "voice", "expires_at": "2026-12-24T10:00:00Z", "extra": true
        }))
        .unwrap();
        assert_eq!(a.asker.as_deref(), Some("Priya"));
        assert_eq!(a.deadline_ms, 0);
        let bare: ToolApproval = serde_json::from_value(json!({"id": "ap2"})).unwrap();
        assert_eq!(bare.question, "");
        assert_eq!(urlencode("ap 1/x"), "ap%201%2Fx");
        assert!(APPROVAL_DECISIONS.contains(&"meeting"));
    }

    #[test]
    fn waiting_for_an_ok_shows_on_the_orb() {
        let now = chrono::Utc.with_ymd_and_hms(2026, 12, 23, 10, 0, 0).unwrap();
        let c = CompanionSettings::default();
        let mut st = CState { backend_up: true, ..Default::default() };
        st.setup = SetupState { known: true, ready: true, active: false, percent: Some(100), profile: None };
        st.approvals.push(ToolApproval { id: "a".into(), ..Default::default() });
        assert_eq!(describe(&st, &c, now), ("asking", "Waiting for your OK".into(), "asking"));
        st.meeting = Some(ActiveMeeting {
            meeting_id: "m".into(),
            detection_id: None,
            app: "google_meet".into(),
            app_label: "Google Meet".into(),
            title: "x".into(),
            started_ms: 0,
            mode: "participant_bot".into(),
            quiet: false,
            recording: false,
            connected: true,
            warning: None,
            ..Default::default()
        });
        let (status, text, mascot) = describe(&st, &c, now);
        assert_eq!((status, mascot), ("meeting", "asking"));
        assert!(text.contains("waiting for your OK"));
        st.approvals.clear();
        assert_eq!(describe(&st, &c, now).2, "listening");
    }

    #[test]
    fn join_mode_sent_only_when_explicit() {
        assert_eq!(explicit_join_mode("auto"), None);
        assert_eq!(explicit_join_mode(""), None);
        assert_eq!(explicit_join_mode("listen_local"), Some("listen_local"));
        assert_eq!(explicit_join_mode("participant_bot"), Some("participant_bot"));
    }

    #[test]
    fn detection_carries_calendar_guests() {
        let d: Detection = serde_json::from_value(json!({"id": "d", "decision": "ask", "on_calendar": true, "has_guests": true})).unwrap();
        assert_eq!(d.has_guests, Some(true));
        let d: Detection = serde_json::from_value(json!({"id": "d", "decision": "ask"})).unwrap();
        assert_eq!(d.has_guests, None);
    }

    #[test]
    fn answers_are_deduplicated_and_capped() {
        let mut a = Vec::new();
        push_answer(&mut a, json!({"id": 1, "answer": "one"}));
        push_answer(&mut a, json!({"id": 1, "answer": "one, updated"}));
        push_answer(&mut a, json!({"id": 2, "answer": ""}));
        assert_eq!(a.len(), 1);
        assert_eq!(a[0]["answer"], "one, updated");
        for i in 3..10 {
            push_answer(&mut a, json!({"id": i, "answer": "x"}));
        }
        assert_eq!(a.len(), 5);
        assert_eq!(a[0]["id"], 9);
    }

    #[test]
    fn pause_choices() {
        let now = chrono::Local.with_ymd_and_hms(2026, 12, 23, 15, 30, 0).unwrap();
        let h = pause_until("hour", now).unwrap().unwrap();
        assert_eq!((h - now.with_timezone(&chrono::Utc)).num_minutes(), 60);
        let t = pause_until("tomorrow", now).unwrap().unwrap().with_timezone(&chrono::Local);
        assert_eq!(t.format("%Y-%m-%d %H:%M").to_string(), "2026-12-24 08:00");
        assert!(pause_until("indefinite", now).unwrap().unwrap() > now.with_timezone(&chrono::Utc) + chrono::Duration::days(365));
        assert_eq!(pause_until("resume", now).unwrap(), None);
        assert!(pause_until("forever-ish", now).is_err());
    }

    #[test]
    fn deep_merge() {
        let mut v = json!({"a": {"b": 1, "c": 2}, "d": 3});
        merge(&mut v, &json!({"a": {"b": 5}, "e": null}));
        assert_eq!(v, json!({"a": {"b": 5, "c": 2}, "d": 3, "e": null}));
    }

    #[test]
    fn meeting_names() {
        assert_eq!(meeting_name(Some("Weekly sync"), None).as_deref(), Some("Weekly sync"));
        assert_eq!(meeting_name(Some("abc-defg-hij"), Some("https://meet.google.com/abc-defg-hij")).as_deref(), Some("meet.google.com/abc-defg-hij"));
        assert_eq!(meeting_name(Some(""), None), None);
        assert_eq!(meeting_name(None, Some("https://zoom.us/j/1/")).as_deref(), Some("zoom.us/j/1"));
    }

    #[test]
    fn detection_tolerates_extra_fields() {
        let d: Detection = serde_json::from_value(json!({
            "id": "det1", "app": "google_meet", "title": "Weekly sync", "url": "https://meet.google.com/abc-defg-hij",
            "decision": "ask", "reason": "policy ask", "expires_at": "2026-12-23T10:00:45Z", "something_new": 1
        }))
        .unwrap();
        assert_eq!(d.decision, "ask");
        assert_eq!(app_label(&d.app), "Google Meet");
    }

    #[test]
    fn v4_notices_are_one_friendly_line() {
        let none = json!({});
        let (k, t) = notice_text("platform_changed", &json!({"platform": "google_meet", "missing": ["chat"]}), "Google Meet").unwrap();
        assert_eq!(k, "warning");
        assert_eq!(t, "Lumi had trouble with Google Meet's screen; it's listening on this computer instead.");
        let (_, t) = notice_text("fallback_local", &json!({"reason": "failed:timeout"}), "Zoom").unwrap();
        assert!(t.contains("listening on this computer instead"));
        assert!(!t.contains("timeout"), "no technical words: {t}");
        let (_, t) = notice_text("fallback_local", &json!({"reason": "auth_required"}), "Zoom").unwrap();
        assert!(t.contains("signed-in"));
        assert_eq!(notice_text("muted_by_host", &none, "Teams").unwrap().1, "The host muted Lumi. It will answer in the chat instead.");
        assert!(notice_text("rejoining", &json!({"attempt": 2}), "").unwrap().1.contains("try 2 of 3"));
        assert_eq!(notice_text("declined", &none, "").unwrap().1, "The host didn't let Lumi in.");
        assert!(notice_text("removed", &none, "").is_some());
        assert!(notice_text("stopped_listening", &none, "").is_none(), "said by the finish toast, with Rejoin");
        assert!(notice_text("segment", &none, "").is_none());
        // unknown app: no "a call's screen"
        assert!(notice_text("platform_changed", &none, "a call").unwrap().1.contains("the meeting app's screen"));
        for kind in ["fallback_local", "platform_changed", "muted_by_host", "rejoining", "declined", "removed"] {
            let t = notice_text(kind, &json!({"reason": "failed:selector"}), "Zoom").unwrap().1.to_lowercase();
            for word in ["backend", "server", "localhost", "token", "api", "url", "selector", "websocket"] {
                assert!(!t.split(|c: char| !c.is_alphanumeric()).any(|w| w == word), "{kind}: {t}");
            }
        }
    }

    #[test]
    fn v4_fallback_for_an_untracked_meeting() {
        let d = json!({"meeting_id": "m9", "reason": "failed:timeout", "url": "https://meet.google.com/abc-defg-hij", "platform": "google_meet", "title": "Standup"});
        let m = meeting_from_fallback("m9", &d).unwrap();
        assert_eq!((m.app.as_str(), m.app_label.as_str(), m.title.as_str()), ("google_meet", "Google Meet", "Standup"));
        assert_eq!(m.url.as_deref(), Some("https://meet.google.com/abc-defg-hij"));
        assert!(m.detection_id.is_none());
        assert!(meeting_from_fallback("m9", &json!({"reason": "x"})).is_none(), "no link, nothing to listen for");
        assert_eq!(meeting_from_fallback("m", &json!({"url": "https://x.example/j/1", "platform": "webex"})).unwrap().app, "other");
    }

    #[test]
    fn v4_finish_texts_and_end_reasons() {
        assert_eq!(finish_text("stopped").unwrap().1, Some("rejoin"));
        assert_eq!(finish_text("left").unwrap().1, Some("rejoin"));
        assert_eq!(finish_text("declined").unwrap().0, "The host didn't let Lumi in.");
        assert!(finish_text("silent").is_none());
        assert_eq!(finish_text("ended").unwrap().1, None);
        assert_eq!(end_reason(&json!({"status": "failed", "join_outcome": "declined"})), "declined");
        assert_eq!(end_reason(&json!({"status": "ended", "join_outcome": "removed"})), "removed");
        assert_eq!(end_reason(&json!({"status": "failed", "join_outcome": "failed:timeout"})), "silent");
        assert_eq!(end_reason(&json!({"status": "failed", "status_detail": "auth_required"})), "silent");
        assert_eq!(end_reason(&json!({"status": "ended", "join_outcome": "ended"})), "ended");
        assert_eq!(end_reason(&json!({"status": "ended"})), "ended");
        assert_eq!(end_reason(&json!({"status": "ended", "status_detail": "stopped_listening"})), "stopped");
        // as the engine implements it (v4 notes): reasons in words
        assert_eq!(end_reason(&json!({"status": "ended", "status_detail": "The host denied Lumi's request to join"})), "declined");
        assert_eq!(end_reason(&json!({"status": "ended", "status_detail": "The host removed Lumi from the call."})), "removed");
        assert_eq!(end_reason(&json!({"status": "ended", "status_detail": "Stopped listening (asked by Sam)"})), "stopped");
    }
}
