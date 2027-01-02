//! Opt-in crash reports from the desktop app (docs/support/crash-reports.md).
//!
//! Two things are recorded, as small JSON files next to the engine's own reports
//! (`<data dir>/crash-reports/`):
//! - a panic in this app: the panic text (written by Lumi's own code), where it happened and the
//!   function names on the way there;
//! - the engine stopping unexpectedly: its exit code or signal. Hard crashes inside the engine are
//!   recorded by the engine itself on its next start (its fault log), so those exits are skipped here.
//!
//! Nothing is sent. The dashboard's Help page shows each report; the person chooses to post it as a
//! GitHub issue they submit themselves, copy it or delete it. The engine scrubs every field again
//! when it lists reports, keeps at most 20 and deletes them all while crash reports are off (it then
//! leaves a `.off` file here, and this module writes nothing).

use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub const OFF_MARKER: &str = ".off";
/// The engine asked to be restarted (the dashboard's "Restart Lumi's engine" quick fix).
pub const RESTART_EXIT_CODE: i32 = 75;
const MAX_FRAMES: usize = 30;
const SAME_CRASH_WINDOW: Duration = Duration::from_secs(24 * 3600);

static DIR: OnceLock<Mutex<Option<PathBuf>>> = OnceLock::new();

fn dir_cell() -> &'static Mutex<Option<PathBuf>> {
    DIR.get_or_init(|| Mutex::new(None))
}

/// Where reports go: `<engine data dir>/crash-reports`.
pub fn set_dir(data_dir: &Path) {
    if let Ok(mut g) = dir_cell().lock() {
        *g = Some(data_dir.join("crash-reports"));
    }
}

pub fn dir() -> Option<PathBuf> {
    dir_cell().lock().ok().and_then(|g| g.clone())
}

/// Record panics (after the default hook has printed them). Safe to call once at start-up.
pub fn install_panic_hook() {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        previous(info);
        let message = if let Some(s) = info.payload().downcast_ref::<&str>() {
            (*s).to_string()
        } else if let Some(s) = info.payload().downcast_ref::<String>() {
            s.clone()
        } else {
            String::new()
        };
        let location = info.location().map(|l| format!("{}:{}", short_path(l.file()), l.line())).unwrap_or_default();
        let backtrace = std::backtrace::Backtrace::force_capture().to_string();
        let thread = std::thread::current().name().unwrap_or("").to_string();
        if let Some(dir) = dir() {
            let _ = write_report(&dir, panic_report(&message, &location, &backtrace, &thread));
        }
    }));
}

/// The engine stopped while Lumi wanted it running. Returns the file written, if any.
pub fn record_engine_exit(code: Option<i32>, signal: Option<i32>) -> Option<PathBuf> {
    let exit = engine_exit_text(code, signal)?;
    let dir = dir()?;
    write_report(&dir, base("engine_exit", "Engine stopped", &exit.0, Vec::new(), "", &exit.1))
}

/// `None` for exits that are not crashes: a clean exit, a requested restart, and hard crashes that the
/// engine reports itself. Otherwise (short label for the "where" field, text for the person).
pub fn engine_exit_text(code: Option<i32>, signal: Option<i32>) -> Option<(String, String)> {
    const FAULT_SIGNALS: [i32; 5] = [4, 6, 7, 8, 11]; // SIGILL SIGABRT SIGBUS SIGFPE SIGSEGV
    const WIN_ACCESS_VIOLATION: i32 = 0xC000_0005_u32 as i32;
    match (code, signal) {
        (Some(0), _) | (Some(RESTART_EXIT_CODE), _) => None,
        (Some(WIN_ACCESS_VIOLATION), _) => None,
        (_, Some(s)) if FAULT_SIGNALS.contains(&s) => None,
        (_, Some(9)) => Some(("signal 9".into(), "stopped by signal 9 (often the computer running out of memory)".into())),
        (_, Some(s)) => Some((format!("signal {s}"), format!("stopped by signal {s}"))),
        (Some(c), _) if !(0..=255).contains(&c) => Some((format!("exit 0x{:08X}", c as u32), format!("exit code 0x{:08X}", c as u32))),
        (Some(c), _) => Some((format!("exit {c}"), format!("exit code {c}"))),
        (None, None) => Some(("exit".into(), "stopped without an exit code".into())),
    }
}

pub fn panic_report(message: &str, location: &str, backtrace: &str, thread: &str) -> Value {
    let mut frames = frames_from_backtrace(backtrace);
    if frames.is_empty() && !location.is_empty() {
        frames.push(location.to_string());
    }
    let mut v = base("panic", "panic", location, frames, &scrub(message), "");
    v["thread"] = json!(scrub(thread));
    v
}

fn base(kind: &str, error_type: &str, place: &str, stack: Vec<String>, message: &str, exit: &str) -> Value {
    let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default();
    let ts = chrono::DateTime::<chrono::Utc>::from(UNIX_EPOCH + now);
    let created = ts.format("%Y-%m-%dT%H:%M:%SZ").to_string();
    let mut rnd = [0u8; 3];
    let _ = getrandom::fill(&mut rnd);
    let id = format!("{}-desktop-{:02x}{:02x}{:02x}", ts.format("%Y%m%dT%H%M%SZ"), rnd[0], rnd[1], rnd[2]);
    let mut message: String = message.chars().take(300).collect();
    if message.is_empty() {
        message = String::new();
    }
    let mut v = json!({
        "schema": 1,
        "id": id,
        "created_at": created,
        "last_seen_at": created,
        "count": 1,
        "state": "new",
        "source": "desktop",
        "kind": kind,
        "app_version": env!("CARGO_PKG_VERSION"),
        "engine_version": "",
        "os": os_name(),
        "os_version": "",
        "arch": std::env::consts::ARCH,
        "error_type": error_type,
        "message": message,
        "where": scrub(place),
        "stack": stack,
        "during": "",
        "thread": "",
    });
    if !exit.is_empty() {
        v["exit"] = json!(exit);
    }
    v
}

fn os_name() -> &'static str {
    match std::env::consts::OS {
        "macos" => "macOS",
        "windows" => "Windows",
        "linux" => "Linux",
        other => other,
    }
}

/// Write a report unless crash reports are off; the same crash within a day is counted, not repeated.
pub fn write_report(dir: &Path, report: Value) -> Option<PathBuf> {
    if dir.join(OFF_MARKER).exists() {
        return None;
    }
    fs::create_dir_all(dir).ok()?;
    let key = |v: &Value| (v["kind"].clone(), v["error_type"].clone(), v["where"].clone(), v["message"].clone());
    if let Ok(entries) = fs::read_dir(dir) {
        for e in entries.flatten() {
            let p = e.path();
            if p.extension().and_then(|x| x.to_str()) != Some("json") {
                continue;
            }
            let recent = e.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).map(|a| a < SAME_CRASH_WINDOW);
            if recent != Some(true) {
                continue;
            }
            let Ok(mut old) = fs::read_to_string(&p).map_err(|_| ()).and_then(|t| serde_json::from_str::<Value>(&t).map_err(|_| ())) else {
                continue;
            };
            if old["source"] == "desktop" && old["state"] == "new" && key(&old) == key(&report) {
                old["count"] = json!(old["count"].as_u64().unwrap_or(1) + 1);
                old["last_seen_at"] = report["last_seen_at"].clone();
                fs::write(&p, serde_json::to_vec_pretty(&old).ok()?).ok()?;
                return Some(p);
            }
        }
    }
    let id = report["id"].as_str()?.to_string();
    let path = dir.join(format!("{id}.json"));
    let tmp = dir.join(format!("{id}.tmp"));
    fs::write(&tmp, serde_json::to_vec_pretty(&report).ok()?).ok()?;
    fs::rename(&tmp, &path).ok()?;
    Some(path)
}

/// Function names from a `std::backtrace` dump, without the panic machinery and the Rust runtime.
pub fn frames_from_backtrace(text: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut lines = text.lines().peekable();
    while let Some(line) = lines.next() {
        let t = line.trim();
        // "  12: lumi_desktop_lib::sidecar::Sidecar::spawn_once"
        let Some((num, func)) = t.split_once(": ") else { continue };
        if num.parse::<u32>().is_err() {
            continue;
        }
        let func = strip_hash(func.trim());
        let at = lines.peek().map(|l| l.trim()).filter(|l| l.starts_with("at ")).map(|l| l[3..].to_string());
        if at.is_some() {
            lines.next();
        }
        if is_noise(&func) {
            continue;
        }
        out.push(match at {
            Some(loc) => format!("{} in {}", short_path(&loc), func),
            None => func,
        });
    }
    out.reverse(); // outermost first, like the engine's reports
    if out.len() > MAX_FRAMES {
        let cut = out.len() - MAX_FRAMES;
        out.drain(0..cut);
    }
    out.into_iter().map(|f| scrub(&f)).collect()
}

fn strip_hash(f: &str) -> String {
    // "foo::bar::h1234abcd5678ef90" -> "foo::bar"
    match f.rsplit_once("::h") {
        Some((head, hash)) if hash.len() == 16 && hash.chars().all(|c| c.is_ascii_hexdigit()) => head.to_string(),
        _ => f.to_string(),
    }
}

fn is_noise(f: &str) -> bool {
    const NOISE: [&str; 12] = [
        "std::backtrace", "std::panicking", "core::panicking", "std::panic::", "rust_begin_unwind",
        "__rust", "std::rt::", "std::sys", "core::ops::function", "lumi_desktop_lib::crash::",
        "__libc_start", "_start",
    ];
    f.starts_with('<') && f.contains("as core::ops::function") || NOISE.iter().any(|n| f.starts_with(n) || f.contains(n))
}

/// `/home/asha/.cargo/registry/src/.../tokio-1.0/src/runtime/x.rs:5:9` -> `tokio-1.0/src/runtime/x.rs:5`
pub fn short_path(p: &str) -> String {
    let p = p.replace('\\', "/");
    let p = match p.rsplit_once(':') {
        // drop the column of "file:line:column"
        Some((head, col)) if col.chars().all(|c| c.is_ascii_digit()) && head.rsplit_once(':').map(|(_, l)| l.chars().all(|c| c.is_ascii_digit())).unwrap_or(false) => head.to_string(),
        _ => p,
    };
    for marker in ["/src-tauri/", "/registry/src/", "/git/checkouts/", "/rustc/"] {
        if let Some(i) = p.find(marker) {
            let rest = &p[i + marker.len()..];
            return if marker == "/registry/src/" || marker == "/git/checkouts/" || marker == "/rustc/" {
                // skip the registry or commit folder name
                rest.split_once('/').map(|(_, r)| r.to_string()).unwrap_or_else(|| rest.to_string())
            } else {
                rest.to_string()
            };
        }
    }
    if p.starts_with("src/") {
        return p;
    }
    p.rsplit('/').next().unwrap_or(&p).to_string()
}

/// A first pass at removing personal details (the engine scrubs again, more thoroughly, when it lists
/// reports): the home folder and the user name.
pub fn scrub(text: &str) -> String {
    let homes: Vec<String> = ["HOME", "USERPROFILE"].iter().filter_map(|k| std::env::var(k).ok()).collect();
    let users: Vec<String> = ["USER", "USERNAME", "LOGNAME"].iter().filter_map(|k| std::env::var(k).ok()).collect();
    scrub_with(text, &homes, &users)
}

pub fn scrub_with(text: &str, homes: &[String], users: &[String]) -> String {
    let mut out = text.to_string();
    for home in homes {
        let home = home.trim_end_matches(['/', '\\']);
        if home.len() > 3 {
            out = out.replace(home, "~");
        }
    }
    for user in users {
        if user.len() >= 3 {
            out = out.replace(user.as_str(), "<user>");
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const BT: &str = "   0: std::backtrace_rs::backtrace::libunwind::trace
             at /rustc/abc123/library/std/src/../../backtrace/src/backtrace/libunwind.rs:116:5
   1: std::backtrace::Backtrace::create
   2: lumi_desktop_lib::crash::install_panic_hook::{{closure}}
             at ./src/crash.rs:50:25
   3: std::panicking::rust_panic_with_hook
   4: lumi_desktop_lib::sidecar::Sidecar::spawn_once::h0123456789abcdef
             at /home/runner/work/lumi/apps/desktop/src-tauri/src/sidecar.rs:390:9
   5: lumi_desktop_lib::run
             at /home/runner/work/lumi/apps/desktop/src-tauri/src/lib.rs:200:5
   6: std::rt::lang_start_internal
   7: main
";

    #[test]
    fn backtrace_frames_keep_lumi_code_outermost_first() {
        let f = frames_from_backtrace(BT);
        assert_eq!(f, vec!["main", "src/lib.rs:200 in lumi_desktop_lib::run", "src/sidecar.rs:390 in lumi_desktop_lib::sidecar::Sidecar::spawn_once"]);
    }

    #[test]
    fn short_paths() {
        assert_eq!(short_path("/home/a/.cargo/registry/src/index.crates.io-6f17/tokio-1.40.0/src/runtime/park.rs:12:5"), "tokio-1.40.0/src/runtime/park.rs:12");
        assert_eq!(short_path("C:\\a\\lumi\\apps\\desktop\\src-tauri\\src\\lib.rs:7"), "src/lib.rs:7");
        assert_eq!(short_path("src/auth/oauth.rs:40"), "src/auth/oauth.rs:40");
        assert_eq!(short_path("/elsewhere/thing.rs:3:1"), "thing.rs:3");
    }

    #[test]
    fn exits_that_are_not_crashes() {
        assert!(engine_exit_text(Some(0), None).is_none());
        assert!(engine_exit_text(Some(RESTART_EXIT_CODE), None).is_none());
        assert!(engine_exit_text(None, Some(11)).is_none(), "the engine's fault log reports this one");
        assert!(engine_exit_text(Some(0xC000_0005_u32 as i32), None).is_none());
        assert_eq!(engine_exit_text(Some(1), None).unwrap().0, "exit 1");
        assert!(engine_exit_text(None, Some(9)).unwrap().1.contains("memory"));
        assert_eq!(engine_exit_text(Some(0xC000_0409_u32 as i32), None).unwrap().0, "exit 0xC0000409");
    }

    #[test]
    fn writes_counts_and_respects_off() {
        let d = tempfile::tempdir().unwrap();
        let r = panic_report("index out of bounds: the len is 3 but the index is 5", "src/lib.rs:9", BT, "main");
        let p1 = write_report(d.path(), r.clone()).unwrap();
        let mut r2 = panic_report("index out of bounds: the len is 3 but the index is 5", "src/lib.rs:9", BT, "main");
        r2["id"] = json!("20270102T000000Z-desktop-ffffff");
        let p2 = write_report(d.path(), r2).unwrap();
        assert_eq!(p1, p2, "the same panic is counted");
        let v: Value = serde_json::from_str(&fs::read_to_string(&p1).unwrap()).unwrap();
        assert_eq!(v["count"], 2);
        assert_eq!(v["source"], "desktop");
        assert_eq!(v["kind"], "panic");
        assert_eq!(v["where"], "src/lib.rs:9");
        assert!(v["id"].as_str().unwrap().contains("-desktop-"));

        fs::write(d.path().join(OFF_MARKER), "off").unwrap();
        let other = panic_report("something else", "src/x.rs:1", "", "");
        assert!(write_report(d.path(), other).is_none());
    }

    #[test]
    fn scrub_removes_home_and_user() {
        let out = scrub_with("cannot read /home/priyanka/x (priyanka)", &["/home/priyanka/".into()], &["priyanka".into()]);
        assert_eq!(out, "cannot read ~/x (<user>)");
    }
}
