//! Ollama helpers: find the binary, start `ollama serve`, list and pull models.
//! Ollama is never bundled; when it is missing the UI shows a download link.

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::fs::{self, OpenOptions};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;

pub const DOWNLOAD_URL: &str = "https://ollama.com/download";

pub fn find_binary() -> Option<PathBuf> {
    if let Ok(p) = which::which("ollama") {
        return Some(p);
    }
    let mut extra: Vec<PathBuf> = Vec::new();
    #[cfg(target_os = "macos")]
    {
        extra.push("/usr/local/bin/ollama".into());
        extra.push("/opt/homebrew/bin/ollama".into());
        extra.push("/Applications/Ollama.app/Contents/Resources/ollama".into());
    }
    #[cfg(target_os = "windows")]
    if let Some(l) = std::env::var_os("LOCALAPPDATA") {
        extra.push(PathBuf::from(l).join("Programs").join("Ollama").join("ollama.exe"));
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        extra.push("/usr/local/bin/ollama".into());
        extra.push("/usr/bin/ollama".into());
    }
    extra.into_iter().find(|p| p.is_file())
}

/// Where Ollama keeps its models on this OS (OLLAMA_MODELS wins).
pub fn models_dir() -> PathBuf {
    if let Some(p) = std::env::var_os("OLLAMA_MODELS") {
        return PathBuf::from(p);
    }
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
        .map(PathBuf::from)
        .unwrap_or_default();
    let user = home.join(".ollama").join("models");
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        // The Linux install script runs Ollama as a system service with its own home.
        let system = PathBuf::from("/usr/share/ollama/.ollama/models");
        if !user.exists() && system.exists() {
            return system;
        }
    }
    user
}

/// `host:port` for OLLAMA_HOST, when the configured URL is local; `None` for a remote Ollama,
/// which the desktop app must not try to start.
pub fn local_bind(url: &str) -> Option<String> {
    let u = url::Url::parse(url).ok()?;
    let host = u.host_str()?;
    if !matches!(host, "127.0.0.1" | "localhost" | "::1" | "[::1]") {
        return None;
    }
    Some(format!("{}:{}", if host == "localhost" { "127.0.0.1" } else { host }, u.port().unwrap_or(11434)))
}

#[derive(Default)]
pub struct OllamaProcess {
    child: Mutex<Option<Child>>,
}

impl OllamaProcess {
    /// Start `ollama serve` (only for a local URL). Output goes to `<log_dir>/ollama.log`.
    pub fn start(&self, url: &str, log_dir: &Path) -> Result<u32, String> {
        let bind = local_bind(url).ok_or("Ollama is configured on another machine; start it there")?;
        let bin = find_binary().ok_or("Ollama is not installed")?;
        let mut guard = self.child.lock().unwrap();
        if let Some(c) = guard.as_mut() {
            if c.try_wait().map(|s| s.is_none()).unwrap_or(false) {
                return Ok(c.id());
            }
        }
        fs::create_dir_all(log_dir).ok();
        let log = OpenOptions::new()
            .create(true)
            .append(true)
            .open(log_dir.join("ollama.log"))
            .map_err(|e| e.to_string())?;
        let mut cmd = Command::new(bin);
        cmd.arg("serve")
            .env("OLLAMA_HOST", bind)
            .stdin(Stdio::null())
            .stdout(Stdio::from(log.try_clone().map_err(|e| e.to_string())?))
            .stderr(Stdio::from(log));
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        }
        let child = cmd.spawn().map_err(|e| format!("could not start ollama: {e}"))?;
        let pid = child.id();
        *guard = Some(child);
        Ok(pid)
    }

    pub fn started_by_us(&self) -> bool {
        let mut g = self.child.lock().unwrap();
        match g.as_mut() {
            Some(c) => c.try_wait().map(|s| s.is_none()).unwrap_or(false),
            None => false,
        }
    }

    /// Stop Ollama only if this app started it.
    pub fn stop(&self) {
        if let Some(mut c) = self.child.lock().unwrap().take() {
            #[cfg(unix)]
            unsafe {
                libc::kill(c.id() as libc::pid_t, libc::SIGTERM);
            }
            for _ in 0..30 {
                if c.try_wait().map(|s| s.is_some()).unwrap_or(true) {
                    return;
                }
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
            let _ = c.kill();
            let _ = c.wait();
        }
    }
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct PullProgress {
    pub name: String,
    pub status: String,
    pub completed: Option<u64>,
    pub total: Option<u64>,
    pub done: bool,
    pub error: Option<String>,
}

/// Parse one NDJSON line of `POST /api/pull`.
pub fn parse_pull_line(name: &str, line: &str) -> Option<PullProgress> {
    #[derive(Deserialize)]
    struct Line {
        #[serde(default)]
        status: String,
        completed: Option<u64>,
        total: Option<u64>,
        error: Option<String>,
    }
    let l: Line = serde_json::from_str(line.trim()).ok()?;
    Some(PullProgress {
        name: name.to_string(),
        done: l.status == "success",
        status: l.status,
        completed: l.completed,
        total: l.total,
        error: l.error,
    })
}

/// Stream `POST /api/pull` and call `on_progress` for every line.
pub async fn pull(base: &str, name: &str, mut on_progress: impl FnMut(PullProgress)) -> Result<(), String> {
    let client = reqwest::Client::builder().no_proxy().build().map_err(|e| e.to_string())?;
    let resp = client
        .post(format!("{base}/api/pull"))
        .json(&serde_json::json!({"model": name, "name": name, "stream": true}))
        .send()
        .await
        .map_err(|e| crate::health::short_error(&e))?;
    if !resp.status().is_success() {
        let code = resp.status().as_u16();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("Ollama answered HTTP {code}: {}", body.trim()));
    }
    let mut stream = resp.bytes_stream();
    let mut buf: Vec<u8> = Vec::new();
    let mut finished = false;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| e.to_string())?;
        buf.extend_from_slice(&chunk);
        while let Some(pos) = buf.iter().position(|b| *b == b'\n') {
            let line: Vec<u8> = buf.drain(..=pos).collect();
            if let Some(p) = parse_pull_line(name, &String::from_utf8_lossy(&line)) {
                if let Some(e) = &p.error {
                    let e = e.clone();
                    on_progress(p);
                    return Err(e);
                }
                finished |= p.done;
                on_progress(p);
            }
        }
    }
    if let Some(p) = parse_pull_line(name, &String::from_utf8_lossy(&buf)) {
        finished |= p.done;
        on_progress(p);
    }
    if finished {
        Ok(())
    } else {
        Err("the download stopped before it finished".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pull_lines() {
        let p = parse_pull_line("qwen3:4b", r#"{"status":"pulling abc","digest":"sha256:abc","total":2600,"completed":1300}"#).unwrap();
        assert_eq!(p.completed, Some(1300));
        assert_eq!(p.total, Some(2600));
        assert!(!p.done);
        assert!(parse_pull_line("m", r#"{"status":"success"}"#).unwrap().done);
        assert_eq!(parse_pull_line("m", r#"{"error":"pull model manifest: file does not exist"}"#).unwrap().error.as_deref(),
            Some("pull model manifest: file does not exist"));
        assert!(parse_pull_line("m", "").is_none());
    }

    #[test]
    fn local_bind_only_for_local_urls() {
        assert_eq!(local_bind("http://127.0.0.1:11434").as_deref(), Some("127.0.0.1:11434"));
        assert_eq!(local_bind("http://localhost:11500").as_deref(), Some("127.0.0.1:11500"));
        assert_eq!(local_bind("http://localhost").as_deref(), Some("127.0.0.1:11434"));
        assert_eq!(local_bind("http://gpu-box:11434"), None);
        assert_eq!(local_bind("nonsense"), None);
    }

    #[test]
    fn models_dir_is_absolute_or_env() {
        let d = models_dir();
        assert!(d.ends_with("models") || std::env::var_os("OLLAMA_MODELS").is_some());
    }
}
