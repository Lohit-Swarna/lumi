//! "Is the microphone in use, and by whom?" per OS.
//!
//! - Linux: PulseAudio / PipeWire (pipewire-pulse) source outputs through `pactl`, attributed by
//!   `application.process.id` / `application.process.binary` / `application.name`. Recordings
//!   from speaker monitors (screen recorders) and internal filter streams do not count.
//! - Windows: the privacy "capability access" store, `HKCU\Software\Microsoft\Windows\
//!   CurrentVersion\CapabilityAccessManager\ConsentStore\microphone` (packaged apps) and its
//!   `NonPackaged` subkey (desktop apps, path with `#` separators). An app whose
//!   `LastUsedTimeStop` is 0 is recording right now.
//! - macOS: CoreAudio. On 14.2+ the process objects (`kAudioHardwarePropertyProcessObjectList`)
//!   say which process records; on older versions only `kAudioDevicePropertyDeviceIsRunningSomewhere`
//!   of the default input device is known (unattributed).

use super::{norm_name, MicState, MicUser};

pub fn mic_state() -> MicState {
    imp::mic_state()
}

// ------------------------------------------------------------------------------------- Linux
/// Parsed source output (a recording stream).
#[derive(Debug, Clone, PartialEq, Default)]
pub struct SourceOutput {
    pub source: Option<u32>,
    pub corked: bool,
    pub app_name: Option<String>,
    pub pid: Option<u32>,
    pub binary: Option<String>,
    pub media_role: Option<String>,
}

/// Parse `pactl -f json list source-outputs`.
pub fn parse_source_outputs_json(text: &str) -> Option<Vec<SourceOutput>> {
    let v: serde_json::Value = serde_json::from_str(text).ok()?;
    let arr = v.as_array()?;
    Some(
        arr.iter()
            .map(|o| {
                let props = o.get("properties");
                let prop = |k: &str| props.and_then(|p| p.get(k)).and_then(|x| x.as_str()).map(String::from);
                SourceOutput {
                    source: o.get("source").and_then(|s| s.as_u64().or_else(|| s.as_str().and_then(|x| x.parse().ok()))).map(|s| s as u32),
                    corked: o.get("corked").and_then(|c| c.as_bool()).unwrap_or(false),
                    app_name: prop("application.name"),
                    pid: prop("application.process.id").and_then(|p| p.parse().ok()),
                    binary: prop("application.process.binary"),
                    media_role: prop("media.role"),
                }
            })
            .collect(),
    )
}

/// Parse the text form of `pactl list source-outputs` (pactl < 16 has no JSON). Run with LC_ALL=C.
pub fn parse_source_outputs_text(text: &str) -> Vec<SourceOutput> {
    let mut out: Vec<SourceOutput> = Vec::new();
    for line in text.lines() {
        let l = line.trim();
        if l.starts_with("Source Output #") {
            out.push(SourceOutput::default());
            continue;
        }
        let Some(cur) = out.last_mut() else { continue };
        if let Some(v) = l.strip_prefix("Source: ") {
            cur.source = v.trim().parse().ok();
        } else if let Some(v) = l.strip_prefix("Corked: ") {
            cur.corked = v.trim() == "yes";
        } else if let Some((k, v)) = l.split_once(" = ") {
            let v = v.trim().trim_matches('"').to_string();
            match k.trim() {
                "application.name" => cur.app_name = Some(v),
                "application.process.id" => cur.pid = v.parse().ok(),
                "application.process.binary" => cur.binary = Some(v),
                "media.role" => cur.media_role = Some(v),
                _ => {}
            }
        }
    }
    out
}

/// Indexes of monitor sources from `pactl -f json list sources` (or `pactl list short sources`).
pub fn parse_monitor_sources(json_or_short: &str) -> Vec<u32> {
    if let Ok(serde_json::Value::Array(arr)) = serde_json::from_str::<serde_json::Value>(json_or_short) {
        return arr
            .iter()
            .filter(|s| {
                let name = s.get("name").and_then(|n| n.as_str()).unwrap_or("");
                let class = s.get("properties").and_then(|p| p.get("device.class")).and_then(|c| c.as_str()).unwrap_or("");
                name.ends_with(".monitor") || class == "monitor"
            })
            .filter_map(|s| s.get("index").and_then(|i| i.as_u64()).map(|i| i as u32))
            .collect();
    }
    json_or_short
        .lines()
        .filter_map(|l| {
            let mut it = l.split('\t');
            let idx = it.next()?.trim().parse::<u32>().ok()?;
            let name = it.next()?.trim();
            name.ends_with(".monitor").then_some(idx)
        })
        .collect()
}

/// Recording streams from a real microphone, as mic users.
pub fn mic_users_from(outputs: &[SourceOutput], monitors: &[u32]) -> Vec<MicUser> {
    outputs
        .iter()
        .filter(|o| !o.corked)
        .filter(|o| o.source.map(|s| !monitors.contains(&s)).unwrap_or(true))
        // internal streams (remap/loopback filters) have no client process
        .filter(|o| o.pid.is_some() || o.app_name.is_some() || o.binary.is_some())
        .filter(|o| !matches!(o.media_role.as_deref(), Some("filter") | Some("abstract")))
        .flat_map(|o| {
            let mut v = Vec::new();
            if let Some(b) = &o.binary {
                v.push(MicUser { pid: o.pid, name: norm_name(b) });
            }
            if let Some(a) = &o.app_name {
                v.push(MicUser { pid: o.pid, name: norm_name(a) });
            }
            if v.is_empty() {
                v.push(MicUser { pid: o.pid, name: String::new() });
            }
            v
        })
        .collect()
}

/// Run a command with a timeout; `None` on failure or timeout.
#[allow(dead_code)]
pub fn run_with_timeout(cmd: &mut std::process::Command, timeout: std::time::Duration) -> Option<String> {
    use std::io::Read;
    use std::process::Stdio;
    let mut child = cmd.stdout(Stdio::piped()).stderr(Stdio::null()).stdin(Stdio::null()).spawn().ok()?;
    let deadline = std::time::Instant::now() + timeout;
    let mut out = String::new();
    let mut stdout = child.stdout.take()?;
    let reader = std::thread::spawn(move || {
        let mut s = String::new();
        let _ = stdout.read_to_string(&mut s);
        s
    });
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                if let Ok(s) = reader.join() {
                    out = s;
                }
                return status.success().then_some(out);
            }
            Ok(None) if std::time::Instant::now() < deadline => std::thread::sleep(std::time::Duration::from_millis(20)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
}

#[cfg(target_os = "linux")]
mod imp {
    use super::*;
    use std::process::Command;
    use std::time::Duration;

    fn pactl(args: &[&str]) -> Option<String> {
        run_with_timeout(Command::new("pactl").args(args).env("LC_ALL", "C"), Duration::from_secs(2))
    }

    pub fn mic_state() -> MicState {
        let outputs = match pactl(&["-f", "json", "list", "source-outputs"]).and_then(|t| parse_source_outputs_json(&t)) {
            Some(o) => o,
            None => match pactl(&["list", "source-outputs"]) {
                Some(t) => parse_source_outputs_text(&t),
                None => return MicState::Unknown,
            },
        };
        let monitors = pactl(&["-f", "json", "list", "sources"])
            .or_else(|| pactl(&["list", "short", "sources"]))
            .map(|t| parse_monitor_sources(&t))
            .unwrap_or_default();
        let users = mic_users_from(&outputs, &monitors);
        if users.is_empty() {
            MicState::Idle
        } else {
            MicState::Users(users)
        }
    }
}

// ----------------------------------------------------------------------------------- Windows
/// Turn a `NonPackaged` key name (`C:#Program Files#Zoom#bin#Zoom.exe`) or a packaged app id
/// (`MSTeams_8wekyb3d8bbwe`) into a process-like name.
pub fn consent_key_to_name(key: &str) -> String {
    norm_name(key)
}

#[cfg(windows)]
mod imp {
    use super::*;
    use std::ffi::c_void;

    type Hkey = isize;
    const HKEY_CURRENT_USER: Hkey = 0x8000_0001u32 as i32 as isize;
    const KEY_READ: u32 = 0x20019;
    const ERROR_SUCCESS: i32 = 0;

    #[link(name = "advapi32")]
    extern "system" {
        fn RegOpenKeyExW(hkey: Hkey, sub: *const u16, options: u32, sam: u32, result: *mut Hkey) -> i32;
        fn RegEnumKeyExW(
            hkey: Hkey,
            index: u32,
            name: *mut u16,
            name_len: *mut u32,
            reserved: *mut u32,
            class: *mut u16,
            class_len: *mut u32,
            last_write: *mut c_void,
        ) -> i32;
        fn RegQueryValueExW(hkey: Hkey, name: *const u16, reserved: *mut u32, kind: *mut u32, data: *mut u8, len: *mut u32) -> i32;
        fn RegCloseKey(hkey: Hkey) -> i32;
    }

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    struct Key(Hkey);
    impl Drop for Key {
        fn drop(&mut self) {
            // SAFETY: handle opened by RegOpenKeyExW
            unsafe { RegCloseKey(self.0) };
        }
    }

    fn open(parent: Hkey, path: &str) -> Option<Key> {
        let mut h: Hkey = 0;
        let p = wide(path);
        // SAFETY: valid NUL-terminated wide string and out pointer
        let r = unsafe { RegOpenKeyExW(parent, p.as_ptr(), 0, KEY_READ, &mut h) };
        (r == ERROR_SUCCESS).then_some(Key(h))
    }

    fn subkeys(k: &Key) -> Vec<String> {
        let mut out = Vec::new();
        let mut i = 0u32;
        loop {
            let mut buf = [0u16; 512];
            let mut len = buf.len() as u32;
            // SAFETY: buffer and length are valid
            let r = unsafe {
                RegEnumKeyExW(k.0, i, buf.as_mut_ptr(), &mut len, std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut())
            };
            if r != ERROR_SUCCESS {
                break;
            }
            out.push(String::from_utf16_lossy(&buf[..len as usize]));
            i += 1;
        }
        out
    }

    fn qword(k: &Key, name: &str) -> Option<u64> {
        let n = wide(name);
        let mut data = [0u8; 8];
        let mut len = 8u32;
        let mut kind = 0u32;
        // SAFETY: valid buffers
        let r = unsafe { RegQueryValueExW(k.0, n.as_ptr(), std::ptr::null_mut(), &mut kind, data.as_mut_ptr(), &mut len) };
        (r == ERROR_SUCCESS && len == 8).then(|| u64::from_le_bytes(data))
    }

    fn in_use(k: &Key) -> bool {
        let start = qword(k, "LastUsedTimeStart").unwrap_or(0);
        let stop = qword(k, "LastUsedTimeStop");
        start > 0 && stop == Some(0)
    }

    pub fn mic_state() -> MicState {
        const BASE: &str = r"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone";
        let Some(root) = open(HKEY_CURRENT_USER, BASE) else { return MicState::Unknown };
        let mut users = Vec::new();
        for name in subkeys(&root) {
            if name.eq_ignore_ascii_case("NonPackaged") {
                if let Some(np) = open(root.0, &name) {
                    for app in subkeys(&np) {
                        if let Some(k) = open(np.0, &app) {
                            if in_use(&k) {
                                users.push(MicUser { pid: None, name: consent_key_to_name(&app) });
                            }
                        }
                    }
                }
            } else if let Some(k) = open(root.0, &name) {
                if in_use(&k) {
                    users.push(MicUser { pid: None, name: consent_key_to_name(&name) });
                }
            }
        }
        if users.is_empty() {
            MicState::Idle
        } else {
            MicState::Users(users)
        }
    }
}

// ------------------------------------------------------------------------------------- macOS
#[cfg(target_os = "macos")]
mod imp {
    use super::*;
    use std::ffi::c_void;

    type AudioObjectId = u32;
    type OsStatus = i32;

    #[repr(C)]
    struct AudioObjectPropertyAddress {
        selector: u32,
        scope: u32,
        element: u32,
    }

    const fn fourcc(s: &[u8; 4]) -> u32 {
        ((s[0] as u32) << 24) | ((s[1] as u32) << 16) | ((s[2] as u32) << 8) | (s[3] as u32)
    }

    const SYSTEM_OBJECT: AudioObjectId = 1;
    const SCOPE_GLOBAL: u32 = fourcc(b"glob");
    const ELEMENT_MAIN: u32 = 0;
    const DEFAULT_INPUT_DEVICE: u32 = fourcc(b"dIn ");
    const DEVICE_IS_RUNNING_SOMEWHERE: u32 = fourcc(b"gone");
    // macOS 14.2+
    const PROCESS_OBJECT_LIST: u32 = fourcc(b"prs#");
    const PROCESS_PID: u32 = fourcc(b"ppid");
    const PROCESS_IS_RUNNING_INPUT: u32 = fourcc(b"piri");

    #[link(name = "CoreAudio", kind = "framework")]
    extern "C" {
        fn AudioObjectGetPropertyDataSize(
            id: AudioObjectId,
            addr: *const AudioObjectPropertyAddress,
            qualifier_size: u32,
            qualifier: *const c_void,
            size: *mut u32,
        ) -> OsStatus;
        fn AudioObjectGetPropertyData(
            id: AudioObjectId,
            addr: *const AudioObjectPropertyAddress,
            qualifier_size: u32,
            qualifier: *const c_void,
            size: *mut u32,
            data: *mut c_void,
        ) -> OsStatus;
    }

    fn get_u32(id: AudioObjectId, selector: u32) -> Option<u32> {
        let addr = AudioObjectPropertyAddress { selector, scope: SCOPE_GLOBAL, element: ELEMENT_MAIN };
        let mut v: u32 = 0;
        let mut size = std::mem::size_of::<u32>() as u32;
        // SAFETY: valid address struct and out buffer of `size` bytes
        let st = unsafe { AudioObjectGetPropertyData(id, &addr, 0, std::ptr::null(), &mut size, &mut v as *mut u32 as *mut c_void) };
        (st == 0).then_some(v)
    }

    fn get_i32(id: AudioObjectId, selector: u32) -> Option<i32> {
        get_u32(id, selector).map(|v| v as i32)
    }

    fn process_objects() -> Option<Vec<AudioObjectId>> {
        let addr = AudioObjectPropertyAddress { selector: PROCESS_OBJECT_LIST, scope: SCOPE_GLOBAL, element: ELEMENT_MAIN };
        let mut size: u32 = 0;
        // SAFETY: querying the size only
        let st = unsafe { AudioObjectGetPropertyDataSize(SYSTEM_OBJECT, &addr, 0, std::ptr::null(), &mut size) };
        if st != 0 {
            return None;
        }
        let n = size as usize / std::mem::size_of::<AudioObjectId>();
        let mut ids = vec![0 as AudioObjectId; n];
        // SAFETY: buffer of `size` bytes
        let st = unsafe { AudioObjectGetPropertyData(SYSTEM_OBJECT, &addr, 0, std::ptr::null(), &mut size, ids.as_mut_ptr() as *mut c_void) };
        if st != 0 {
            return None;
        }
        ids.truncate(size as usize / std::mem::size_of::<AudioObjectId>());
        Some(ids)
    }

    pub fn mic_state() -> MicState {
        // 14.2+: per-process attribution (names are resolved from the pid by the detector).
        if let Some(objs) = process_objects() {
            let mut users = Vec::new();
            for o in objs {
                if get_u32(o, PROCESS_IS_RUNNING_INPUT).unwrap_or(0) != 0 {
                    if let Some(pid) = get_i32(o, PROCESS_PID) {
                        users.push(MicUser { pid: Some(pid as u32), name: String::new() });
                    }
                }
            }
            return if users.is_empty() { MicState::Idle } else { MicState::Users(users) };
        }
        let Some(dev) = get_u32(SYSTEM_OBJECT, DEFAULT_INPUT_DEVICE) else { return MicState::Unknown };
        if dev == 0 {
            return MicState::Idle;
        }
        match get_u32(dev, DEVICE_IS_RUNNING_SOMEWHERE) {
            Some(0) => MicState::Idle,
            Some(_) => MicState::ActiveUnattributed,
            None => MicState::Unknown,
        }
    }
}

#[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
mod imp {
    use super::*;
    pub fn mic_state() -> MicState {
        MicState::Unknown
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const JSON: &str = r#"[
      {"index":0,"driver":"module-remap-source.c","client":null,"source":3,"corked":false,
       "properties":{"media.name":"Remapped Stream","media.role":"filter"}},
      {"index":1,"driver":"protocol-native.c","client":"13","source":4,"corked":false,
       "properties":{"application.name":"ZOOM VoiceEngine","application.process.id":"4242","application.process.binary":"zoom"}},
      {"index":2,"client":"14","source":1,"corked":false,
       "properties":{"application.name":"OBS","application.process.id":"77","application.process.binary":"obs"}},
      {"index":3,"client":"15","source":4,"corked":true,
       "properties":{"application.name":"Slack","application.process.id":"88","application.process.binary":"slack"}},
      {"index":4,"client":"16","source":4,"corked":false,
       "properties":{"application.name":"Lumi","application.process.id":"99","application.process.binary":"lumi"}}
    ]"#;

    const SOURCES: &str = r#"[{"index":1,"name":"spk.monitor","properties":{"device.class":"monitor"}},
      {"index":3,"name":"micsink.monitor","properties":{"device.class":"monitor"}},
      {"index":4,"name":"alsa_input.usb","properties":{"device.class":"sound"}}]"#;

    #[test]
    fn json_source_outputs() {
        let outs = parse_source_outputs_json(JSON).unwrap();
        assert_eq!(outs.len(), 5);
        let mons = parse_monitor_sources(SOURCES);
        assert_eq!(mons, vec![1, 3]);
        let users = mic_users_from(&outs, &mons);
        let names: Vec<&str> = users.iter().map(|u| u.name.as_str()).collect();
        // filter stream, monitor recording (OBS) and corked Slack are out; Lumi stays (the
        // detector removes it by pid)
        assert_eq!(names, vec!["zoom", "zoom voiceengine", "lumi", "lumi"]);
        assert_eq!(users[0].pid, Some(4242));
    }

    #[test]
    fn text_source_outputs() {
        let text = "Source Output #1\n\tDriver: protocol-native.c\n\tSource: 4\n\tCorked: no\n\tProperties:\n\t\tapplication.name = \"parec\"\n\t\tapplication.process.id = \"25222\"\n\t\tapplication.process.binary = \"zoom\"\n\nSource Output #2\n\tSource: 1\n\tCorked: no\n\tProperties:\n\t\tapplication.name = \"rec\"\n";
        let outs = parse_source_outputs_text(text);
        assert_eq!(outs.len(), 2);
        assert_eq!(outs[0].pid, Some(25222));
        assert_eq!(outs[0].binary.as_deref(), Some("zoom"));
        let mons = parse_monitor_sources("1\tspk.monitor\tmodule-null-sink.c\ts16le 2ch 44100Hz\tIDLE\n4\tmic\tx\ty\tz\n");
        assert_eq!(mons, vec![1]);
        let users = mic_users_from(&outs, &mons);
        assert_eq!(users.iter().map(|u| u.name.as_str()).collect::<Vec<_>>(), vec!["zoom", "parec"]);
    }

    #[test]
    fn consent_store_names() {
        assert_eq!(consent_key_to_name(r"C:#Program Files#Zoom#bin#Zoom.exe"), "zoom");
        assert_eq!(consent_key_to_name("MSTeams_8wekyb3d8bbwe"), "msteams_8wekyb3d8bbwe");
    }

    #[test]
    fn live_state_does_not_panic() {
        let _ = mic_state();
    }
}
