//! Meeting detection.
//!
//! Every ~2 s a [`SignalProvider`] takes a [`Snapshot`] of the computer: running processes, which
//! apps use the microphone and the titles of visible windows. [`Detector`] turns the stream of
//! snapshots into `Started` / `Ended` events with debouncing:
//!
//! - a desktop meeting app (Zoom, Teams, Webex, Slack) counts as "in a call" when it runs AND it
//!   (or, where the OS cannot say who, anyone but Lumi) has used the microphone for >= 3 s;
//! - a browser window titled like a meeting with a meeting code (`Meet - abc-defg-hij`,
//!   `meet.google.com/abc-defg-hij`) counts after 2 s, even before the microphone is on (that is the
//!   pre-join screen, exactly when Lumi should ask);
//! - other browser meeting titles (Teams, Zoom or Webex on the web) need the browser to use the mic;
//! - a meeting ends after 20 s without any of its signals.
//!
//! Lumi's own capture never counts: its process id and its audio client name are filtered out.
//! The OS specific providers live in `process.rs`, `mic.rs` and `titles.rs`; the decision logic
//! here is pure and unit-tested with fake snapshots.

pub mod mic;
pub mod process;
pub mod reporter;
pub mod titles;

use serde::Serialize;
use std::collections::HashMap;

/// How long the microphone must be in use before a desktop app counts as in a call.
pub const MIC_DEBOUNCE_MS: u64 = 3_000;
/// How long a meeting title with a code must be visible.
pub const TITLE_DEBOUNCE_MS: u64 = 2_000;
/// A meeting ends after this long without signals.
pub const END_AFTER_MS: u64 = 20_000;
pub const POLL_INTERVAL_MS: u64 = 2_000;

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
#[serde(rename_all = "snake_case")]
pub enum MeetingApp {
    Zoom,
    Teams,
    Webex,
    GoogleMeet,
    Slack,
    Other,
}

impl MeetingApp {
    pub fn as_str(self) -> &'static str {
        match self {
            MeetingApp::Zoom => "zoom",
            MeetingApp::Teams => "teams",
            MeetingApp::Webex => "webex",
            MeetingApp::GoogleMeet => "google_meet",
            MeetingApp::Slack => "slack",
            MeetingApp::Other => "other",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            MeetingApp::Zoom => "Zoom",
            MeetingApp::Teams => "Microsoft Teams",
            MeetingApp::Webex => "Webex",
            MeetingApp::GoogleMeet => "Google Meet",
            MeetingApp::Slack => "Slack huddle",
            MeetingApp::Other => "a call",
        }
    }

    /// Process-name fragments (lower case, without `.exe`) of the desktop app.
    fn process_patterns(self) -> &'static [&'static str] {
        match self {
            // zoom.us (macOS), Zoom.exe / zoom (Windows, Linux); CptHost / caphost run during meetings
            MeetingApp::Zoom => &["zoom.us", "zoom", "cpthost", "caphost", "zoomwebviewhost"],
            // new Teams: ms-teams.exe (Windows), MSTeams (macOS); classic: Teams.exe / "Microsoft Teams";
            // Linux: teams, teams-for-linux
            MeetingApp::Teams => &["ms-teams", "msteams", "teams", "microsoft teams", "teams-for-linux"],
            // Webex app and Webex Meetings: CiscoCollabHost.exe, atmgr.exe, webexmta.exe, "Webex"
            MeetingApp::Webex => &["webex", "ciscocollabhost", "atmgr", "cisco webex"],
            MeetingApp::Slack => &["slack"],
            MeetingApp::GoogleMeet | MeetingApp::Other => &[],
        }
    }

    pub fn all_native() -> [MeetingApp; 4] {
        // priority order when the OS cannot tell which app uses the microphone
        [MeetingApp::Zoom, MeetingApp::Teams, MeetingApp::Webex, MeetingApp::Slack]
    }
}

const BROWSERS: &[&str] = &[
    "chrome", "google chrome", "chromium", "msedge", "microsoft edge", "firefox", "brave", "brave browser", "safari",
    "arc", "opera", "vivaldi", "zen", "librewolf", "google-chrome", "chromium-browser", "microsoft-edge",
];

/// Normalise a process or app name: lower case, no directory, no `.exe`.
pub fn norm_name(name: &str) -> String {
    let base = name.rsplit(['/', '\\', '#']).next().unwrap_or(name).trim().to_lowercase();
    base.strip_suffix(".exe").map(String::from).unwrap_or(base)
}

/// Is this (normalised) process name one of `app`'s processes? Short patterns must match exactly or
/// as a word prefix, so that "zoom" does not match "zoomit" but matches "zoom.us" and "zoom (1)".
pub fn name_matches(name: &str, patterns: &[&str]) -> bool {
    patterns.iter().any(|p| {
        name == *p
            || name.starts_with(&format!("{p}.")) && *p != "zoom.us"
            || name.starts_with(&format!("{p} "))
            || name.starts_with(&format!("{p}-"))
            || (p.len() >= 5 && name.contains(p))
    })
}

pub fn is_browser(name: &str) -> bool {
    name_matches(name, BROWSERS) || name.contains("chrome") || name.contains("firefox") || name.contains("edge")
}

/// Is this our own process / audio client?
pub fn is_lumi(name: &str) -> bool {
    let n = norm_name(name);
    n == "lumi" || n.starts_with("lumi-") || n.starts_with("lumi ") || n == "lumi-api" || n == "lumi-desktop"
}

#[derive(Clone, Debug, PartialEq)]
pub struct ProcInfo {
    pub pid: u32,
    /// normalised name ([`norm_name`])
    pub name: String,
}

#[derive(Clone, Debug, PartialEq)]
pub struct MicUser {
    pub pid: Option<u32>,
    /// normalised app or binary name
    pub name: String,
}

#[derive(Clone, Debug, PartialEq, Default)]
pub enum MicState {
    /// The OS gives no information (provider missing or failed).
    #[default]
    Unknown,
    /// Nobody uses the microphone.
    Idle,
    /// These apps record from a microphone (not a speaker monitor) right now.
    Users(Vec<MicUser>),
    /// Something records from the default microphone, but the OS does not say what (macOS < 14.2).
    ActiveUnattributed,
}

#[derive(Clone, Debug, PartialEq)]
pub struct WindowInfo {
    pub title: String,
    pub pid: Option<u32>,
    /// normalised owner process name when known
    pub owner: String,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Snapshot {
    pub procs: Vec<ProcInfo>,
    pub mic: MicState,
    pub windows: Vec<WindowInfo>,
    pub self_pid: u32,
    /// Lumi itself records right now (its own capture must not look like a call).
    pub self_capturing: bool,
}

pub trait SignalProvider: Send {
    fn snapshot(&mut self) -> Snapshot;
}

/// A meeting candidate seen in one snapshot.
#[derive(Clone, Debug, PartialEq)]
pub struct Candidate {
    pub key: String,
    pub app: MeetingApp,
    pub title: Option<String>,
    pub url: Option<String>,
    /// Satisfied right now (title with code, or app + mic).
    pub active: bool,
    /// The title has a meeting code: counts after [`TITLE_DEBOUNCE_MS`] without the mic.
    pub strong: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum DetectEvent {
    Started { key: String, app: MeetingApp, title: Option<String>, url: Option<String> },
    /// New information about a started meeting (e.g. the Meet title after the code).
    Updated { key: String, title: Option<String> },
    Ended { key: String },
}

/// Parsed browser meeting title.
#[derive(Clone, Debug, PartialEq)]
pub struct TitleMatch {
    pub app: MeetingApp,
    pub code: Option<String>,
    pub name: Option<String>,
}

fn is_meet_code(s: &str) -> bool {
    let parts: Vec<&str> = s.split('-').collect();
    parts.len() == 3
        && [3usize, 4, 3].iter().zip(&parts).all(|(n, p)| p.len() == *n && p.chars().all(|c| c.is_ascii_lowercase()))
}

/// Find a Meet code (`abc-defg-hij`) anywhere in `s`.
fn find_meet_code(s: &str) -> Option<String> {
    let b = s.as_bytes();
    if b.len() < 12 {
        return None;
    }
    for i in 0..=b.len() - 12 {
        let cand = &s.get(i..i + 12)?;
        let before_ok = i == 0 || !b[i - 1].is_ascii_alphanumeric();
        let after_ok = i + 12 == b.len() || !b[i + 12].is_ascii_alphanumeric();
        if before_ok && after_ok && is_meet_code(cand) {
            return Some(cand.to_string());
        }
    }
    None
}

/// Strip the browser suffix: "Meet - abc - Google Chrome" -> "Meet - abc".
fn strip_browser_suffix(t: &str) -> &str {
    for suf in [
        " - Google Chrome", " - Chromium", " - Microsoft Edge", " - Microsoft\u{200b} Edge", " — Mozilla Firefox",
        " - Mozilla Firefox", " - Brave", " - Opera", " - Vivaldi", " - Arc", " — Firefox", " - Firefox",
    ] {
        if let Some(s) = t.strip_suffix(suf) {
            return s;
        }
    }
    // Edge appends " and N more pages - Profile 1 - Microsoft Edge"
    t
}

/// Recognise a meeting in a window title.
pub fn parse_title(title: &str) -> Option<TitleMatch> {
    let t = strip_browser_suffix(title.trim()).trim();
    let lower = t.to_lowercase();
    // Google Meet: "Meet - abc-defg-hij", "Meet – Weekly sync", "meet.google.com/abc-defg-hij".
    // The tab title can follow other text ("(2) Meet - ...", a browser's own prefix).
    for prefix in ["meet - ", "meet – ", "meet — "] {
        let at = lower.match_indices(prefix).map(|(i, _)| i).find(|&i| i == 0 || !lower.as_bytes()[i - 1].is_ascii_alphanumeric());
        if let Some(i) = at {
            // ASCII lower-casing keeps byte offsets, so the index is valid in `t`
            let rest = t.get(i + prefix.len()..).unwrap_or("").trim();
            // Edge: "Meet - x and 2 more pages - Profile 1"
            let rest = match rest.find(" and ") {
                Some(j) if rest[j..].contains(" more page") => rest[..j].trim(),
                _ => rest,
            };
            let code = find_meet_code(rest);
            let name = if code.is_some() || rest.is_empty() { None } else { Some(rest.to_string()) };
            return Some(TitleMatch { app: MeetingApp::GoogleMeet, code, name });
        }
    }
    if lower.contains("meet.google.com/") {
        let code = find_meet_code(&lower[lower.find("meet.google.com/").unwrap()..]);
        if code.is_some() {
            return Some(TitleMatch { app: MeetingApp::GoogleMeet, code, name: None });
        }
    }
    if lower.contains("microsoft teams") {
        let name = t.split('|').next().map(str::trim).filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("Microsoft Teams"));
        return Some(TitleMatch { app: MeetingApp::Teams, code: None, name: name.map(String::from) });
    }
    if lower.starts_with("zoom meeting") || lower.contains("zoom workplace - meeting") || lower == "zoom" || lower.contains("| zoom") {
        return Some(TitleMatch { app: MeetingApp::Zoom, code: None, name: None });
    }
    if lower.contains("webex") {
        return Some(TitleMatch { app: MeetingApp::Webex, code: None, name: None });
    }
    None
}

/// Who uses the mic, apart from Lumi itself (pid or audio client name).
fn mic_users_excluding_self(snap: &Snapshot) -> Vec<&MicUser> {
    match &snap.mic {
        MicState::Users(v) => v
            .iter()
            .filter(|u| u.pid != Some(snap.self_pid) && !is_lumi(&u.name))
            .collect(),
        _ => Vec::new(),
    }
}

/// Does `app` (identified by process name patterns or by being a browser) use the microphone?
/// `None` = cannot tell (no attribution).
fn app_uses_mic(snap: &Snapshot, pids: &[u32], name_ok: &dyn Fn(&str) -> bool) -> Option<bool> {
    match &snap.mic {
        MicState::Users(_) => {
            let users = mic_users_excluding_self(snap);
            Some(users.iter().any(|u| u.pid.map(|p| pids.contains(&p)).unwrap_or(false) || name_ok(&u.name)))
        }
        MicState::Idle => Some(false),
        MicState::ActiveUnattributed | MicState::Unknown => None,
    }
}

/// Build this snapshot's candidates.
pub fn candidates(snap: &Snapshot) -> Vec<Candidate> {
    let mut out: Vec<Candidate> = Vec::new();
    let unattributed_active = matches!(snap.mic, MicState::ActiveUnattributed) && !snap.self_capturing;
    let mut unattributed_claimed = false;

    // Browser titles first (they carry names and codes).
    let browser_pids: Vec<u32> = snap.procs.iter().filter(|p| is_browser(&p.name)).map(|p| p.pid).collect();
    let browser_mic = app_uses_mic(snap, &browser_pids, &|n| is_browser(n));
    for w in &snap.windows {
        if w.pid == Some(snap.self_pid) || is_lumi(&w.owner) {
            continue;
        }
        let Some(m) = parse_title(&w.title) else { continue };
        let owner_is_browser = is_browser(&w.owner) || w.owner.is_empty();
        // Native app windows ("Zoom Meeting" of zoom.us, "... | Microsoft Teams" of ms-teams) are
        // handled with their app below; only browser (or unknown-owner) windows here.
        let native_owner = MeetingApp::all_native().iter().any(|a| name_matches(&w.owner, a.process_patterns()));
        if native_owner && !owner_is_browser {
            continue;
        }
        let strong = m.app == MeetingApp::GoogleMeet && m.code.is_some();
        let key = match &m.code {
            Some(c) => format!("{}:{c}", m.app.as_str()),
            None => format!("{}:web", m.app.as_str()),
        };
        let mic = match browser_mic {
            Some(v) => v,
            None => {
                if unattributed_active && !unattributed_claimed {
                    unattributed_claimed = true;
                    true
                } else {
                    false
                }
            }
        };
        let url = m.code.as_ref().filter(|_| m.app == MeetingApp::GoogleMeet).map(|c| format!("https://meet.google.com/{c}"));
        let title = m.name.clone().or_else(|| m.code.clone());
        // A Meet tab without a code (the landing page "Meet - Google Meet") is not a meeting unless
        // the browser records.
        let active = strong || mic;
        if out.iter().any(|c| c.key == key) {
            continue;
        }
        out.push(Candidate { key, app: m.app, title, url, active, strong });
    }

    // Desktop apps.
    for app in MeetingApp::all_native() {
        let pids: Vec<u32> = snap
            .procs
            .iter()
            .filter(|p| p.pid != snap.self_pid && name_matches(&p.name, app.process_patterns()))
            .map(|p| p.pid)
            .collect();
        if pids.is_empty() {
            continue;
        }
        let pats = app.process_patterns();
        let mic = match app_uses_mic(snap, &pids, &|n| name_matches(n, pats)) {
            Some(v) => v,
            None => {
                if unattributed_active && !unattributed_claimed {
                    unattributed_claimed = true;
                    true
                } else {
                    false
                }
            }
        };
        // A title from the app's own window, e.g. "Weekly sync | Microsoft Teams".
        let title = snap
            .windows
            .iter()
            .filter(|w| w.pid.map(|p| pids.contains(&p)).unwrap_or(false) || name_matches(&w.owner, pats))
            .filter_map(|w| parse_title(&w.title).and_then(|m| m.name))
            .next();
        out.push(Candidate {
            key: format!("{}:app", app.as_str()),
            app,
            title,
            url: None,
            active: mic,
            strong: false,
        });
    }
    out
}

#[derive(Clone, Debug)]
struct Track {
    app: MeetingApp,
    title: Option<String>,
    /// first time the candidate was continuously active (reset when it goes inactive before starting)
    active_since: Option<u64>,
    last_active: u64,
    started: bool,
}

/// Debouncing state machine. Feed it snapshots with a monotonic clock in milliseconds.
#[derive(Default)]
pub struct Detector {
    tracks: HashMap<String, Track>,
}

impl Detector {
    pub fn new() -> Self {
        Self::default()
    }

    /// Keys of meetings currently considered started.
    pub fn active_keys(&self) -> Vec<String> {
        let mut v: Vec<String> = self.tracks.iter().filter(|(_, t)| t.started).map(|(k, _)| k.clone()).collect();
        v.sort();
        v
    }

    pub fn step(&mut self, snap: &Snapshot, now_ms: u64) -> Vec<DetectEvent> {
        let cands = candidates(snap);
        let mut events = Vec::new();
        // A started browser meeting stays alive while the browser keeps the microphone open.
        let browser_pids: Vec<u32> = snap.procs.iter().filter(|p| is_browser(&p.name)).map(|p| p.pid).collect();
        let browser_mic = app_uses_mic(snap, &browser_pids, &|n| is_browser(n)).unwrap_or(snap.self_capturing);

        for c in &cands {
            let t = self.tracks.entry(c.key.clone()).or_insert_with(|| Track {
                app: c.app,
                title: c.title.clone(),
                active_since: None,
                last_active: 0,
                started: false,
            });
            if !c.active {
                if !t.started {
                    t.active_since = None;
                }
                continue;
            }
            t.last_active = now_ms;
            let since = *t.active_since.get_or_insert(now_ms);
            if !t.started {
                let need = if c.strong { TITLE_DEBOUNCE_MS } else { MIC_DEBOUNCE_MS };
                if now_ms.saturating_sub(since) >= need {
                    t.started = true;
                    t.title = c.title.clone();
                    events.push(DetectEvent::Started {
                        key: c.key.clone(),
                        app: c.app,
                        title: c.title.clone(),
                        url: c.url.clone(),
                    });
                }
            } else if c.title.is_some() && c.title != t.title {
                t.title = c.title.clone();
                events.push(DetectEvent::Updated { key: c.key.clone(), title: c.title.clone() });
            }
        }

        // Keep-alive and endings.
        let mut ended = Vec::new();
        for (key, t) in self.tracks.iter_mut() {
            if !t.started {
                continue;
            }
            let seen = cands.iter().any(|c| &c.key == key && c.active);
            let web = !key.ends_with(":app");
            // Our own capture keeps an unattributed native call alive (macOS: we cannot tell our
            // microphone use from the meeting app's).
            let alive = seen
                || (web && browser_mic)
                || (!web && snap.self_capturing && matches!(snap.mic, MicState::ActiveUnattributed) && {
                    let pats = t.app.process_patterns();
                    snap.procs.iter().any(|p| name_matches(&p.name, pats))
                });
            if alive {
                t.last_active = now_ms;
            } else if now_ms.saturating_sub(t.last_active) >= END_AFTER_MS {
                ended.push(key.clone());
            }
        }
        for key in ended {
            self.tracks.remove(&key);
            events.push(DetectEvent::Ended { key });
        }
        // Forget stale, never started tracks.
        self.tracks.retain(|_, t| t.started || t.active_since.is_some() || now_ms.saturating_sub(t.last_active) < 60_000);
        events
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn proc(pid: u32, name: &str) -> ProcInfo {
        ProcInfo { pid, name: norm_name(name) }
    }
    fn win(title: &str, pid: u32, owner: &str) -> WindowInfo {
        WindowInfo { title: title.into(), pid: Some(pid), owner: norm_name(owner) }
    }
    fn user(pid: u32, name: &str) -> MicUser {
        MicUser { pid: Some(pid), name: norm_name(name) }
    }

    /// Run the detector over `secs` seconds of identical snapshots (2 s polls) and collect events.
    fn run(d: &mut Detector, snap: &Snapshot, from_ms: u64, secs: u64) -> (Vec<DetectEvent>, u64) {
        let mut ev = Vec::new();
        let mut t = from_ms;
        while t < from_ms + secs * 1000 {
            ev.extend(d.step(snap, t));
            t += POLL_INTERVAL_MS;
        }
        (ev, t)
    }

    #[test]
    fn names_are_normalised() {
        assert_eq!(norm_name("C:#Program Files#Zoom#bin#Zoom.exe"), "zoom");
        assert_eq!(norm_name("/usr/bin/teams-for-linux"), "teams-for-linux");
        assert_eq!(norm_name("ms-teams.exe"), "ms-teams");
        assert!(name_matches("zoom.us", MeetingApp::Zoom.process_patterns()));
        assert!(name_matches("zoom", MeetingApp::Zoom.process_patterns()));
        assert!(!name_matches("zoomit", MeetingApp::Zoom.process_patterns()));
        assert!(name_matches("msteams_8wekyb3d8bbwe", MeetingApp::Teams.process_patterns()));
        assert!(name_matches("ciscocollabhost", MeetingApp::Webex.process_patterns()));
        assert!(!name_matches("steam", MeetingApp::Teams.process_patterns()));
        assert!(is_browser("google chrome"));
        assert!(is_browser("msedge"));
        assert!(is_lumi("Lumi"));
        assert!(is_lumi("lumi-api"));
        assert!(!is_lumi("illuminate"));
    }

    #[test]
    fn meet_titles_are_parsed() {
        let m = parse_title("Meet - abc-defg-hij - Google Chrome").unwrap();
        assert_eq!(m.app, MeetingApp::GoogleMeet);
        assert_eq!(m.code.as_deref(), Some("abc-defg-hij"));
        assert_eq!(m.name, None);
        let m = parse_title("Meet – Weekly sync").unwrap();
        assert_eq!(m.app, MeetingApp::GoogleMeet);
        assert_eq!(m.code, None);
        assert_eq!(m.name.as_deref(), Some("Weekly sync"));
        let m = parse_title("https://meet.google.com/xyz-abcd-efg?authuser=0 - Chromium").unwrap();
        assert_eq!(m.code.as_deref(), Some("xyz-abcd-efg"));
        assert_eq!(parse_title("Inbox (3) - Gmail - Google Chrome"), None);
        // prefixes and Edge's tab count
        assert_eq!(parse_title("(1) Meet - abc-defg-hij - Google Chrome").unwrap().code.as_deref(), Some("abc-defg-hij"));
        assert_eq!(parse_title("@x:- | Meet - abc-defg-hij").unwrap().code.as_deref(), Some("abc-defg-hij"));
        let e = parse_title("Meet - Weekly sync and 2 more pages - Profile 1 - Microsoft Edge").unwrap();
        assert_eq!(e.name.as_deref(), Some("Weekly sync"));
        assert_eq!(parse_title("Comet - launch plan"), None);
        assert_eq!(parse_title("Meeting notes - Docs"), None);
        assert_eq!(parse_title("Meeting notes.txt - Notepad"), None);
        let t = parse_title("Weekly sync | Microsoft Teams").unwrap();
        assert_eq!(t.app, MeetingApp::Teams);
        assert_eq!(t.name.as_deref(), Some("Weekly sync"));
        assert_eq!(parse_title("Zoom Meeting").unwrap().app, MeetingApp::Zoom);
    }

    #[test]
    fn native_app_needs_mic_for_three_seconds() {
        let mut d = Detector::new();
        let mut snap = Snapshot {
            procs: vec![proc(10, "zoom.us"), proc(1, "launchd")],
            mic: MicState::Idle,
            self_pid: 99,
            ..Default::default()
        };
        // app running, mic idle: nothing
        let (ev, t) = run(&mut d, &snap, 0, 30);
        assert!(ev.is_empty(), "{ev:?}");
        // mic on: starts after >= 3 s (polls at t, t+2, t+4)
        snap.mic = MicState::Users(vec![user(10, "zoom.us")]);
        assert!(d.step(&snap, t).is_empty());
        assert!(d.step(&snap, t + 2000).is_empty());
        let ev = d.step(&snap, t + 4000);
        assert_eq!(ev.len(), 1);
        assert!(matches!(&ev[0], DetectEvent::Started { app: MeetingApp::Zoom, key, .. } if key == "zoom:app"));
        // stays started, no duplicate
        let (ev, t2) = run(&mut d, &snap, t + 6000, 60);
        assert!(ev.is_empty());
        // mic off: ends after 20 s, not before
        snap.mic = MicState::Idle;
        let (ev, t3) = run(&mut d, &snap, t2, 18);
        assert!(ev.is_empty(), "{ev:?}");
        let (ev, _) = run(&mut d, &snap, t3, 4);
        assert_eq!(ev, vec![DetectEvent::Ended { key: "zoom:app".into() }]);
    }

    #[test]
    fn short_mic_blip_is_ignored() {
        let mut d = Detector::new();
        let on = Snapshot {
            procs: vec![proc(5, "Slack")],
            mic: MicState::Users(vec![user(5, "slack")]),
            self_pid: 99,
            ..Default::default()
        };
        let off = Snapshot { mic: MicState::Idle, ..on.clone() };
        assert!(d.step(&on, 0).is_empty());
        assert!(d.step(&on, 2000).is_empty()); // only 2 s
        assert!(d.step(&off, 4000).is_empty());
        assert!(d.step(&on, 6000).is_empty()); // restarts the 3 s window
        assert!(d.step(&on, 8000).is_empty());
        assert_eq!(d.step(&on, 10000).len(), 1);
    }

    #[test]
    fn mic_used_by_another_app_does_not_start_slack() {
        let mut d = Detector::new();
        let snap = Snapshot {
            procs: vec![proc(5, "Slack"), proc(6, "obs")],
            mic: MicState::Users(vec![user(6, "obs")]),
            self_pid: 99,
            ..Default::default()
        };
        let (ev, _) = run(&mut d, &snap, 0, 20);
        assert!(ev.is_empty());
    }

    #[test]
    fn meet_title_with_code_starts_without_mic() {
        let mut d = Detector::new();
        let snap = Snapshot {
            procs: vec![proc(20, "chrome")],
            mic: MicState::Idle,
            windows: vec![win("Meet - abc-defg-hij - Google Chrome", 20, "chrome")],
            self_pid: 99,
            ..Default::default()
        };
        assert!(d.step(&snap, 0).is_empty());
        let ev = d.step(&snap, 2000);
        assert_eq!(
            ev,
            vec![DetectEvent::Started {
                key: "google_meet:abc-defg-hij".into(),
                app: MeetingApp::GoogleMeet,
                title: Some("abc-defg-hij".into()),
                url: Some("https://meet.google.com/abc-defg-hij".into()),
            }]
        );
    }

    #[test]
    fn meet_stays_alive_while_browser_records_after_tab_switch() {
        let mut d = Detector::new();
        let mut snap = Snapshot {
            procs: vec![proc(20, "chrome")],
            mic: MicState::Users(vec![user(20, "Google Chrome")]),
            windows: vec![win("Meet - abc-defg-hij - Google Chrome", 20, "chrome")],
            self_pid: 99,
            ..Default::default()
        };
        let (ev, t) = run(&mut d, &snap, 0, 6);
        assert_eq!(ev.len(), 1);
        snap.windows = vec![win("Docs - Google Chrome", 20, "chrome")];
        let (ev, t) = run(&mut d, &snap, t, 120);
        assert!(ev.is_empty(), "tab switch must not end the meeting: {ev:?}");
        snap.mic = MicState::Idle;
        let (ev, _) = run(&mut d, &snap, t, 24);
        assert_eq!(ev, vec![DetectEvent::Ended { key: "google_meet:abc-defg-hij".into() }]);
    }

    #[test]
    fn teams_web_needs_browser_mic() {
        let mut d = Detector::new();
        let mut snap = Snapshot {
            procs: vec![proc(20, "msedge")],
            mic: MicState::Idle,
            windows: vec![win("Chat | Microsoft Teams - Microsoft Edge", 20, "msedge")],
            self_pid: 99,
            ..Default::default()
        };
        let (ev, t) = run(&mut d, &snap, 0, 20);
        assert!(ev.is_empty());
        snap.mic = MicState::Users(vec![user(20, "msedge")]);
        let (ev, _) = run(&mut d, &snap, t, 6);
        assert!(matches!(&ev[..], [DetectEvent::Started { app: MeetingApp::Teams, key, .. }] if key == "teams:web"));
    }

    #[test]
    fn lumi_own_capture_is_never_a_meeting() {
        let mut d = Detector::new();
        // Lumi records (by pid and by client name) while a browser and Slack are open.
        let snap = Snapshot {
            procs: vec![proc(5, "slack"), proc(20, "chrome"), proc(99, "lumi")],
            mic: MicState::Users(vec![user(99, "Lumi"), MicUser { pid: None, name: "lumi".into() }]),
            windows: vec![win("Lumi", 99, "lumi")],
            self_pid: 99,
            self_capturing: true,
        };
        let (ev, _) = run(&mut d, &snap, 0, 60);
        assert!(ev.is_empty(), "{ev:?}");
    }

    #[test]
    fn unattributed_mic_goes_to_the_most_likely_app_once() {
        // macOS before 14.2: we only know that someone records.
        let mut d = Detector::new();
        let snap = Snapshot {
            procs: vec![proc(5, "Slack"), proc(10, "zoom.us")],
            mic: MicState::ActiveUnattributed,
            self_pid: 99,
            ..Default::default()
        };
        let (ev, _) = run(&mut d, &snap, 0, 6);
        assert_eq!(ev.len(), 1);
        assert!(matches!(&ev[0], DetectEvent::Started { app: MeetingApp::Zoom, .. }));
        // ...but not while Lumi itself is the one recording
        let mut d = Detector::new();
        let mine = Snapshot { self_capturing: true, ..snap };
        let (ev, _) = run(&mut d, &mine, 0, 30);
        assert!(ev.is_empty());
    }

    #[test]
    fn unknown_mic_state_only_uses_titles() {
        let mut d = Detector::new();
        let snap = Snapshot {
            procs: vec![proc(10, "zoom")],
            mic: MicState::Unknown,
            windows: vec![win("Meet - Weekly sync - Google Chrome", 20, "chrome")],
            self_pid: 99,
            ..Default::default()
        };
        let (ev, _) = run(&mut d, &snap, 0, 30);
        assert!(ev.is_empty(), "{ev:?}");
    }

    #[test]
    fn teams_native_title_is_used() {
        let mut d = Detector::new();
        let snap = Snapshot {
            procs: vec![proc(30, "ms-teams")],
            mic: MicState::Users(vec![MicUser { pid: None, name: norm_name("MSTeams_8wekyb3d8bbwe") }]),
            windows: vec![win("Design review | Microsoft Teams", 30, "ms-teams")],
            self_pid: 99,
            ..Default::default()
        };
        let (ev, _) = run(&mut d, &snap, 0, 6);
        assert_eq!(
            ev,
            vec![DetectEvent::Started {
                key: "teams:app".into(),
                app: MeetingApp::Teams,
                title: Some("Design review".into()),
                url: None
            }]
        );
    }
}
