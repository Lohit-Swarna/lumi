//! Chrome native messaging host `ai.lumi.desktop`: how the browser extension finds Lumi on this
//! computer with nothing to type.
//!
//! - On every start the app writes the host manifest for Chrome, Chrome Beta, Chromium, Edge and
//!   Brave ([`install_manifests`]): JSON files in each browser's `NativeMessagingHosts` folder on
//!   Linux and macOS; on Windows one JSON file in the app data dir plus a registry key per browser
//!   (`HKCU\Software\<vendor>\NativeMessagingHosts\ai.lumi.desktop`).
//! - The browser starts the Lumi executable with the extension's origin
//!   (`chrome-extension://<id>/`) as an argument; [`is_host_invocation`] spots it and `main` runs
//!   [`run_host`] instead of the app: no window, just the protocol on stdin/stdout.
//!
//! Protocol (contract v4): 4-byte little-endian length + UTF-8 JSON, both ways, one request → one
//! response; the connection may carry several requests.
//! `{"type":"pair","version":1}` → `paired` | `starting` | `not_running` | `error`.

use crate::engine_link::{self, AccountInfo, EngineInfo, Os};
use serde_json::{json, Value};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

pub const HOST_NAME: &str = "ai.lumi.desktop";
pub const HOST_DESCRIPTION: &str = "Lumi on this computer";
/// Stable ID of unpacked / side-loaded copies of the extension (from the `key` in its manifest).
pub const DEV_EXTENSION_ID: &str = env!("LUMI_DEV_EXTENSION_ID");
/// Chrome limits messages from the host to 1 MB; messages to the host to 64 MB (ours are tiny).
pub const MAX_MESSAGE: usize = 1024 * 1024;
/// Argument that starts the app without showing a window (the host starts it this way).
pub const BACKGROUND_ARG: &str = "--background";

pub fn is_extension_id(s: &str) -> bool {
    s.len() == 32 && s.bytes().all(|b| (b'a'..=b'p').contains(&b))
}

/// The extension IDs allowed to talk to the host: the dev ID plus `LUMI_EXTENSION_IDS` (comma
/// separated, set at build time for the Chrome Web Store / Edge Add-ons IDs).
pub fn extension_ids_from(dev: &str, extra: Option<&str>) -> Vec<String> {
    let mut ids: Vec<String> = Vec::new();
    for id in std::iter::once(dev).chain(extra.unwrap_or("").split([',', ' ', ';'])) {
        let id = id.trim();
        if is_extension_id(id) && !ids.iter().any(|x| x == id) {
            ids.push(id.to_string());
        }
    }
    ids
}

pub fn extension_ids() -> Vec<String> {
    extension_ids_from(DEV_EXTENSION_ID, option_env!("LUMI_EXTENSION_IDS"))
}

pub fn allowed_origins(ids: &[String]) -> Vec<String> {
    ids.iter().map(|id| format!("chrome-extension://{id}/")).collect()
}

/// The host manifest (https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging).
pub fn manifest_json(exe: &Path, ids: &[String]) -> Value {
    json!({
        "name": HOST_NAME,
        "description": HOST_DESCRIPTION,
        "path": exe.display().to_string(),
        "type": "stdio",
        "allowed_origins": allowed_origins(ids),
    })
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Browser {
    Chrome,
    ChromeBeta,
    Chromium,
    Edge,
    Brave,
}

pub const BROWSERS: [Browser; 5] = [Browser::Chrome, Browser::ChromeBeta, Browser::Chromium, Browser::Edge, Browser::Brave];

impl Browser {
    pub fn label(self) -> &'static str {
        match self {
            Browser::Chrome => "Chrome",
            Browser::ChromeBeta => "Chrome Beta",
            Browser::Chromium => "Chromium",
            Browser::Edge => "Edge",
            Browser::Brave => "Brave",
        }
    }

    /// Per-user manifest folder on Linux / macOS (relative to the home folder).
    pub fn manifest_dir(self, os: Os, home: &Path) -> Option<PathBuf> {
        let rel: &[&str] = match (os, self) {
            (Os::Linux, Browser::Chrome) => &[".config", "google-chrome"],
            (Os::Linux, Browser::ChromeBeta) => &[".config", "google-chrome-beta"],
            (Os::Linux, Browser::Chromium) => &[".config", "chromium"],
            (Os::Linux, Browser::Edge) => &[".config", "microsoft-edge"],
            (Os::Linux, Browser::Brave) => &[".config", "BraveSoftware", "Brave-Browser"],
            (Os::MacOs, Browser::Chrome) => &["Library", "Application Support", "Google", "Chrome"],
            (Os::MacOs, Browser::ChromeBeta) => &["Library", "Application Support", "Google", "Chrome Beta"],
            (Os::MacOs, Browser::Chromium) => &["Library", "Application Support", "Chromium"],
            (Os::MacOs, Browser::Edge) => &["Library", "Application Support", "Microsoft Edge"],
            (Os::MacOs, Browser::Brave) => &["Library", "Application Support", "BraveSoftware", "Brave-Browser"],
            (Os::Windows, _) => return None,
        };
        let mut p = home.to_path_buf();
        for part in rel {
            p.push(part);
        }
        Some(p.join("NativeMessagingHosts"))
    }

    /// Registry key under HKEY_CURRENT_USER (Windows). Chrome Beta reads Chrome's key.
    pub fn registry_key(self) -> &'static str {
        match self {
            Browser::Chrome | Browser::ChromeBeta => r"Software\Google\Chrome\NativeMessagingHosts\ai.lumi.desktop",
            Browser::Chromium => r"Software\Chromium\NativeMessagingHosts\ai.lumi.desktop",
            Browser::Edge => r"Software\Microsoft\Edge\NativeMessagingHosts\ai.lumi.desktop",
            Browser::Brave => r"Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\ai.lumi.desktop",
        }
    }
}

/// Where the manifests go for `os`: one file per browser (Linux, macOS), or one shared file in the
/// app data dir plus registry keys (Windows).
pub fn manifest_paths(os: Os, home: &Path, data_dir: &Path) -> Vec<PathBuf> {
    match os {
        Os::Windows => vec![data_dir.join(format!("{HOST_NAME}.json"))],
        _ => BROWSERS
            .iter()
            .filter_map(|b| b.manifest_dir(os, home))
            .map(|d| d.join(format!("{HOST_NAME}.json")))
            .collect(),
    }
}

/// The program the browser should start: the AppImage itself (not its temporary mount) on Linux,
/// otherwise this executable.
pub fn host_executable() -> Option<PathBuf> {
    if let Some(appimage) = std::env::var_os("APPIMAGE").map(PathBuf::from).filter(|p| p.is_file()) {
        return Some(appimage);
    }
    std::env::current_exe().ok().map(|p| p.canonicalize().unwrap_or(p))
}

#[derive(Debug, Default, Clone, PartialEq)]
pub struct InstallReport {
    pub written: Vec<String>,
    pub errors: Vec<String>,
}

/// Write a manifest only when its content changed (idempotent; no needless disk writes).
fn write_if_changed(path: &Path, text: &str) -> io::Result<bool> {
    if std::fs::read_to_string(path).map(|t| t == text).unwrap_or(false) {
        return Ok(false);
    }
    if let Some(d) = path.parent() {
        std::fs::create_dir_all(d)?;
    }
    std::fs::write(path, text)?;
    Ok(true)
}

/// Write the host manifests for every supported browser (safe to call on every start).
pub fn install_manifests_at(os: Os, home: &Path, data_dir: &Path, exe: &Path, ids: &[String]) -> InstallReport {
    let mut r = InstallReport::default();
    let text = serde_json::to_string_pretty(&manifest_json(exe, ids)).unwrap_or_default() + "\n";
    for path in manifest_paths(os, home, data_dir) {
        match write_if_changed(&path, &text) {
            Ok(_) => r.written.push(path.display().to_string()),
            Err(e) => r.errors.push(format!("{}: {e}", path.display())),
        }
    }
    r
}

/// Install for the current user (called by the app at start).
pub fn install_manifests() -> InstallReport {
    let Some(exe) = host_executable() else {
        return InstallReport { errors: vec!["the Lumi program path is unknown".into()], ..Default::default() };
    };
    let Some(data_dir) = engine_link::app_data_dir() else {
        return InstallReport { errors: vec!["no home folder".into()], ..Default::default() };
    };
    let home = home_dir().unwrap_or_default();
    let ids = extension_ids();
    #[allow(unused_mut)]
    let mut r = install_manifests_at(Os::current(), &home, &data_dir, &exe, &ids);
    #[cfg(windows)]
    {
        let file = data_dir.join(format!("{HOST_NAME}.json"));
        let mut done: Vec<&str> = Vec::new();
        for b in BROWSERS {
            if done.contains(&b.registry_key()) {
                continue; // Chrome Beta shares Chrome's key
            }
            done.push(b.registry_key());
            match windows_registry::set_default_value(b.registry_key(), &file.display().to_string()) {
                Ok(()) => r.written.push(format!(r"HKCU\{}", b.registry_key())),
                Err(e) => r.errors.push(format!(r"HKCU\{}: {e}", b.registry_key())),
            }
        }
    }
    r
}

pub fn home_dir() -> Option<PathBuf> {
    let var = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    std::env::var_os(var).map(PathBuf::from).filter(|p| !p.as_os_str().is_empty())
}

#[cfg(windows)]
mod windows_registry {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;

    /// Create `HKCU\<key>` with its default value set to `value` (no change when it already is).
    pub fn set_default_value(key: &str, value: &str) -> std::io::Result<()> {
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let (k, _) = hkcu.create_subkey(key)?;
        let current: std::io::Result<String> = k.get_value("");
        if current.as_deref().ok() == Some(value) {
            return Ok(());
        }
        k.set_value("", &value)
    }
}

// ------------------------------------------------------------------------------------ host mode

/// Started by a browser for the extension? (Chrome passes the caller's origin as an argument; on
/// Windows also `--parent-window=<id>`.)
pub fn is_host_invocation<I, S>(args: I) -> bool
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    args.into_iter().skip(1).any(|a| a.as_ref().starts_with("chrome-extension://"))
}

/// The calling extension's ID (from the `chrome-extension://<id>/` argument).
pub fn caller_id<I, S>(args: I) -> Option<String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    args.into_iter().skip(1).find_map(|a| {
        let id = a.as_ref().strip_prefix("chrome-extension://")?.trim_end_matches('/').to_string();
        is_extension_id(&id).then_some(id)
    })
}

/// Read one message. `Ok(None)` at end of input (the browser closed the port).
pub fn read_message(r: &mut impl Read) -> io::Result<Option<Value>> {
    let mut len = [0u8; 4];
    match r.read_exact(&mut len) {
        Ok(()) => {}
        Err(e) if e.kind() == io::ErrorKind::UnexpectedEof => return Ok(None),
        Err(e) => return Err(e),
    }
    let n = u32::from_le_bytes(len) as usize;
    if n > MAX_MESSAGE {
        return Err(io::Error::new(io::ErrorKind::InvalidData, format!("message too large ({n} bytes)")));
    }
    let mut buf = vec![0u8; n];
    r.read_exact(&mut buf)?;
    serde_json::from_slice(&buf).map(Some).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))
}

pub fn write_message(w: &mut impl Write, v: &Value) -> io::Result<()> {
    let bytes = serde_json::to_vec(v)?;
    if bytes.len() > MAX_MESSAGE {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "response too large"));
    }
    w.write_all(&(bytes.len() as u32).to_le_bytes())?;
    w.write_all(&bytes)?;
    w.flush()
}

/// What the host can see of the running app.
pub trait HostEnv {
    /// `engine.json`, if any.
    fn engine_info(&self) -> Option<EngineInfo>;
    fn pid_alive(&self, pid: u32) -> bool;
    /// Does something answer on the engine URL?
    fn engine_reachable(&self, info: &EngineInfo) -> bool;
    /// Start Lumi in the background (detached). Err when it could not be started.
    fn start_app(&self) -> Result<(), String>;
    fn app_version(&self) -> String;
}

/// Answer one request.
pub fn handle(req: &Value, env: &dyn HostEnv) -> Value {
    match req.get("type").and_then(|t| t.as_str()) {
        Some("pair") => pair(env),
        Some("ping") => json!({"type": "pong", "app_version": env.app_version()}),
        Some(other) => json!({"type": "error", "message": format!("unknown request '{}'", other.chars().take(40).collect::<String>())}),
        None => json!({"type": "error", "message": "missing request type"}),
    }
}

fn pair(env: &dyn HostEnv) -> Value {
    if let Some(info) = env.engine_info() {
        if env.pid_alive(info.pid) && !info.extension_token.is_empty() && env.engine_reachable(&info) {
            let account = info.account.as_ref().map(|a: &AccountInfo| json!({"name": a.name, "email": a.email, "picture": a.picture}));
            return json!({
                "type": "paired",
                "engine_url": info.engine_url(),
                "token": info.extension_token,
                "account": account.unwrap_or(Value::Null),
                "app_version": if info.app_version.is_empty() { env.app_version() } else { info.app_version.clone() },
            });
        }
        // The app is up but its engine is still starting: the extension retries.
        if env.pid_alive(info.pid) {
            return json!({"type": "starting"});
        }
    }
    match env.start_app() {
        Ok(()) => json!({"type": "starting"}),
        Err(e) => {
            log::warn!("native host: could not start Lumi: {e}");
            json!({"type": "not_running"})
        }
    }
}

/// Serve requests until the browser closes the port.
pub fn serve(input: &mut impl Read, output: &mut impl Write, env: &dyn HostEnv) -> io::Result<()> {
    while let Some(req) = read_message(input)? {
        write_message(output, &handle(&req, env))?;
    }
    Ok(())
}

/// The real environment: files in the app data dir, a TCP probe, a detached start.
pub struct SystemHostEnv {
    pub data_dir: Option<PathBuf>,
}

impl HostEnv for SystemHostEnv {
    fn engine_info(&self) -> Option<EngineInfo> {
        engine_link::read_engine_info(self.data_dir.as_deref()?)
    }

    fn pid_alive(&self, pid: u32) -> bool {
        engine_link::pid_alive(pid)
    }

    fn engine_reachable(&self, info: &EngineInfo) -> bool {
        let Ok(u) = url::Url::parse(&info.engine_url()) else { return false };
        let Some(addrs) = u.socket_addrs(|| Some(if u.scheme() == "https" { 443 } else { 80 })).ok() else { return false };
        addrs.iter().any(|a| std::net::TcpStream::connect_timeout(a, Duration::from_millis(800)).is_ok())
    }

    fn start_app(&self) -> Result<(), String> {
        let exe = host_executable().ok_or("the Lumi program path is unknown")?;
        start_detached(&exe)
    }

    fn app_version(&self) -> String {
        env!("CARGO_PKG_VERSION").to_string()
    }
}

/// Start Lumi so that it outlives the host (which the browser ends when the port closes).
pub fn start_detached(exe: &Path) -> Result<(), String> {
    use std::process::{Command, Stdio};
    #[cfg(target_os = "macos")]
    {
        // .../Lumi.app/Contents/MacOS/lumi -> open the bundle (LaunchServices), in the background
        if let Some(bundle) = exe.ancestors().find(|p| p.extension().map(|e| e == "app").unwrap_or(false)) {
            return Command::new("/usr/bin/open")
                .args(["-g", "-a"])
                .arg(bundle)
                .args(["--args", BACKGROUND_ARG])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .map_err(|e| e.to_string())
                .and_then(|s| if s.success() { Ok(()) } else { Err(format!("open exited with {s}")) });
        }
    }
    let mut cmd = Command::new(exe);
    cmd.arg(BACKGROUND_ARG).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        // a new session: not killed with the browser's process group
        unsafe {
            cmd.pre_exec(|| {
                libc::setsid();
                Ok(())
            });
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const DETACHED_PROCESS: u32 = 0x0000_0008;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
        const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x0100_0000;
        // Chrome runs hosts in a job object that is closed with the host; break away from it so
        // Lumi keeps running. Not every job allows that: then start it inside the job.
        cmd.creation_flags(DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP | CREATE_BREAKAWAY_FROM_JOB);
        if cmd.spawn().is_ok() {
            return Ok(());
        }
        cmd.creation_flags(DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP);
    }
    cmd.spawn().map(|_| ()).map_err(|e| e.to_string())
}

/// Entry point in host mode: stdin/stdout belong to the browser; nothing else may be printed.
pub fn run_host() -> i32 {
    let env = SystemHostEnv { data_dir: engine_link::app_data_dir() };
    let stdin = io::stdin();
    let stdout = io::stdout();
    match serve(&mut stdin.lock(), &mut stdout.lock(), &env) {
        Ok(()) => 0,
        Err(e) => {
            eprintln!("lumi native host: {e}");
            1
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    #[test]
    fn ids_and_origins() {
        assert!(is_extension_id(DEV_EXTENSION_ID), "build.rs must provide a valid dev ID: {DEV_EXTENSION_ID}");
        let ids = extension_ids_from(
            "klbndfjoggjdgiooooogknmpppallaie",
            Some(" abcdefghijklmnopabcdefghijklmnop, not-an-id ,klbndfjoggjdgiooooogknmpppallaie,"),
        );
        assert_eq!(ids, vec!["klbndfjoggjdgiooooogknmpppallaie", "abcdefghijklmnopabcdefghijklmnop"]);
        assert_eq!(
            allowed_origins(&ids),
            vec!["chrome-extension://klbndfjoggjdgiooooogknmpppallaie/", "chrome-extension://abcdefghijklmnopabcdefghijklmnop/"]
        );
        assert!(!is_extension_id("ABCDEFGHIJKLMNOPABCDEFGHIJKLMNOP"));
        assert!(!is_extension_id("qbcdefghijklmnopabcdefghijklmnop"));
    }

    #[test]
    fn manifest_content() {
        let m = manifest_json(Path::new("/opt/Lumi/lumi"), &["klbndfjoggjdgiooooogknmpppallaie".to_string()]);
        assert_eq!(m["name"], "ai.lumi.desktop");
        assert_eq!(m["type"], "stdio");
        assert_eq!(m["path"], "/opt/Lumi/lumi");
        assert_eq!(m["allowed_origins"][0], "chrome-extension://klbndfjoggjdgiooooogknmpppallaie/");
        // Chrome rejects host names with capitals or other characters
        assert!(HOST_NAME.chars().all(|c| c.is_ascii_lowercase() || c == '.' || c == '_'));
    }

    #[test]
    fn manifest_paths_per_os() {
        let home = Path::new("/home/a");
        let data = Path::new("/data/ai.lumi.desktop");
        let linux = manifest_paths(Os::Linux, home, data);
        assert_eq!(
            linux,
            vec![
                "/home/a/.config/google-chrome/NativeMessagingHosts/ai.lumi.desktop.json",
                "/home/a/.config/google-chrome-beta/NativeMessagingHosts/ai.lumi.desktop.json",
                "/home/a/.config/chromium/NativeMessagingHosts/ai.lumi.desktop.json",
                "/home/a/.config/microsoft-edge/NativeMessagingHosts/ai.lumi.desktop.json",
                "/home/a/.config/BraveSoftware/Brave-Browser/NativeMessagingHosts/ai.lumi.desktop.json",
            ]
            .iter()
            .map(PathBuf::from)
            .collect::<Vec<_>>()
        );
        let mac = manifest_paths(Os::MacOs, Path::new("/Users/a"), data);
        assert_eq!(
            mac,
            vec![
                "/Users/a/Library/Application Support/Google/Chrome/NativeMessagingHosts/ai.lumi.desktop.json",
                "/Users/a/Library/Application Support/Google/Chrome Beta/NativeMessagingHosts/ai.lumi.desktop.json",
                "/Users/a/Library/Application Support/Chromium/NativeMessagingHosts/ai.lumi.desktop.json",
                "/Users/a/Library/Application Support/Microsoft Edge/NativeMessagingHosts/ai.lumi.desktop.json",
                "/Users/a/Library/Application Support/BraveSoftware/Brave-Browser/NativeMessagingHosts/ai.lumi.desktop.json",
            ]
            .iter()
            .map(PathBuf::from)
            .collect::<Vec<_>>()
        );
        assert_eq!(manifest_paths(Os::Windows, home, data), vec![data.join("ai.lumi.desktop.json")]);
        let keys: Vec<&str> = BROWSERS.iter().map(|b| b.registry_key()).collect();
        assert_eq!(keys[0], r"Software\Google\Chrome\NativeMessagingHosts\ai.lumi.desktop");
        assert_eq!(keys[1], keys[0], "Chrome Beta reads Chrome's key");
        assert_eq!(keys[3], r"Software\Microsoft\Edge\NativeMessagingHosts\ai.lumi.desktop");
        assert_eq!(keys[4], r"Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\ai.lumi.desktop");
    }

    #[test]
    fn install_is_idempotent() {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().join("home");
        let data = dir.path().join("data");
        let ids = vec![DEV_EXTENSION_ID.to_string()];
        let r = install_manifests_at(Os::Linux, &home, &data, Path::new("/opt/lumi"), &ids);
        assert!(r.errors.is_empty(), "{:?}", r.errors);
        assert_eq!(r.written.len(), 5);
        let p = home.join(".config/chromium/NativeMessagingHosts/ai.lumi.desktop.json");
        let v: Value = serde_json::from_str(&std::fs::read_to_string(&p).unwrap()).unwrap();
        assert_eq!(v["path"], "/opt/lumi");
        let before = std::fs::metadata(&p).unwrap().modified().unwrap();
        std::thread::sleep(Duration::from_millis(20));
        install_manifests_at(Os::Linux, &home, &data, Path::new("/opt/lumi"), &ids);
        assert_eq!(std::fs::metadata(&p).unwrap().modified().unwrap(), before, "unchanged manifests are not rewritten");
        // the app moved: the path is updated
        install_manifests_at(Os::Linux, &home, &data, Path::new("/usr/bin/lumi"), &ids);
        let v: Value = serde_json::from_str(&std::fs::read_to_string(&p).unwrap()).unwrap();
        assert_eq!(v["path"], "/usr/bin/lumi");
    }

    #[test]
    fn host_invocation_args() {
        assert!(is_host_invocation(["lumi", "chrome-extension://klbndfjoggjdgiooooogknmpppallaie/"]));
        assert!(is_host_invocation(["lumi.exe", "chrome-extension://klbndfjoggjdgiooooogknmpppallaie/", "--parent-window=0"]));
        assert!(!is_host_invocation(["lumi", "--autostart"]));
        assert!(!is_host_invocation(["chrome-extension://x/"]), "argv[0] does not count");
        assert_eq!(
            caller_id(["lumi", "chrome-extension://klbndfjoggjdgiooooogknmpppallaie/"]).as_deref(),
            Some("klbndfjoggjdgiooooogknmpppallaie")
        );
    }

    #[test]
    fn framing_roundtrip() {
        let mut buf = Vec::new();
        write_message(&mut buf, &json!({"type": "pair", "version": 1})).unwrap();
        let n = u32::from_le_bytes(buf[..4].try_into().unwrap()) as usize;
        assert_eq!(n, buf.len() - 4);
        let mut r = io::Cursor::new(buf);
        assert_eq!(read_message(&mut r).unwrap().unwrap()["type"], "pair");
        assert!(read_message(&mut r).unwrap().is_none(), "clean end of input");
        // oversized and malformed input are errors, not panics
        let mut big = io::Cursor::new(((MAX_MESSAGE + 1) as u32).to_le_bytes().to_vec());
        assert!(read_message(&mut big).is_err());
        let mut bad = io::Cursor::new([3u8, 0, 0, 0, b'{', b'x', b'}'].to_vec());
        assert!(read_message(&mut bad).is_err());
        let mut short = io::Cursor::new([10u8, 0, 0, 0, b'{'].to_vec());
        assert!(read_message(&mut short).is_err());
    }

    struct FakeEnv {
        dir: PathBuf,
        alive: bool,
        reachable: bool,
        start_ok: bool,
        started: Cell<u32>,
    }

    impl HostEnv for FakeEnv {
        fn engine_info(&self) -> Option<EngineInfo> {
            engine_link::read_engine_info(&self.dir)
        }
        fn pid_alive(&self, _pid: u32) -> bool {
            self.alive
        }
        fn engine_reachable(&self, _info: &EngineInfo) -> bool {
            self.reachable
        }
        fn start_app(&self) -> Result<(), String> {
            self.started.set(self.started.get() + 1);
            if self.start_ok {
                Ok(())
            } else {
                Err("no".into())
            }
        }
        fn app_version(&self) -> String {
            "9.9.9".into()
        }
    }

    fn fake(dir: &Path, alive: bool, reachable: bool, start_ok: bool) -> FakeEnv {
        FakeEnv { dir: dir.to_path_buf(), alive, reachable, start_ok, started: Cell::new(0) }
    }

    /// Full round trip over the framed protocol with a fake engine.json.
    #[test]
    fn pair_round_trip_with_engine_json() {
        let dir = tempfile::tempdir().unwrap();
        engine_link::write_engine_info(
            dir.path(),
            &EngineInfo {
                port: 8123,
                url: String::new(),
                extension_token: "ext-tok".into(),
                pid: 4242,
                app_version: "1.4.0".into(),
                account: Some(AccountInfo { name: "Priya".into(), email: "p@x.com".into(), picture: None }),
            },
        )
        .unwrap();
        let env = fake(dir.path(), true, true, true);
        let mut input = Vec::new();
        write_message(&mut input, &json!({"type": "pair", "version": 1})).unwrap();
        write_message(&mut input, &json!({"type": "ping"})).unwrap();
        write_message(&mut input, &json!({"type": "nope"})).unwrap();
        let mut out = Vec::new();
        serve(&mut io::Cursor::new(input), &mut out, &env).unwrap();
        let mut r = io::Cursor::new(out);
        let paired = read_message(&mut r).unwrap().unwrap();
        assert_eq!(paired["type"], "paired");
        assert_eq!(paired["engine_url"], "http://127.0.0.1:8123");
        assert_eq!(paired["token"], "ext-tok");
        assert_eq!(paired["account"]["name"], "Priya");
        assert_eq!(paired["app_version"], "1.4.0");
        assert_eq!(read_message(&mut r).unwrap().unwrap()["type"], "pong");
        assert_eq!(read_message(&mut r).unwrap().unwrap()["type"], "error");
        assert!(read_message(&mut r).unwrap().is_none());
        assert_eq!(env.started.get(), 0);
    }

    #[test]
    fn pair_when_app_is_closed_or_starting() {
        let dir = tempfile::tempdir().unwrap();
        // no engine.json: start the app, answer "starting"
        let env = fake(dir.path(), false, false, true);
        assert_eq!(handle(&json!({"type": "pair"}), &env)["type"], "starting");
        assert_eq!(env.started.get(), 1);
        // the app can't be started
        let env = fake(dir.path(), false, false, false);
        assert_eq!(handle(&json!({"type": "pair"}), &env)["type"], "not_running");
        // a stale engine.json (the app crashed): start it again
        engine_link::write_engine_info(dir.path(), &EngineInfo { port: 1, extension_token: "t".into(), pid: 7, ..Default::default() }).unwrap();
        let env = fake(dir.path(), false, false, true);
        assert_eq!(handle(&json!({"type": "pair"}), &env)["type"], "starting");
        assert_eq!(env.started.get(), 1);
        // the app runs but its engine doesn't answer yet: don't start a second copy
        let env = fake(dir.path(), true, false, true);
        assert_eq!(handle(&json!({"type": "pair"}), &env)["type"], "starting");
        assert_eq!(env.started.get(), 0);
    }

    #[test]
    fn system_env_probes_a_real_port() {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        let env = SystemHostEnv { data_dir: None };
        assert!(env.engine_reachable(&EngineInfo { port, ..Default::default() }));
        drop(l);
        assert!(env.engine_info().is_none());
    }
}
