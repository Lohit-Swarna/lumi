//! Audio device listing. Enumeration problems (no sound server, no devices in a container, a
//! driver error) give empty lists and a message instead of an error.
//!
//! Linux: the microphones of the sound server (PulseAudio / PipeWire, via `pactl`), because that is
//! what the capture opens; ALSA names from cpal as a fallback. Windows / macOS: cpal.

use cpal::traits::{DeviceTrait, HostTrait};
use serde::Serialize;

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct AudioDevice {
    /// identifier passed back to the capture (device name, or sound-server source name)
    pub name: String,
    pub is_default: bool,
    /// human readable name when it differs from `name`
    pub label: Option<String>,
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct AudioDevices {
    pub host: String,
    pub inputs: Vec<AudioDevice>,
    pub outputs: Vec<AudioDevice>,
    pub selected_input: Option<String>,
    pub selected_output: Option<String>,
    pub warning: Option<String>,
}

pub fn list_devices() -> AudioDevices {
    #[cfg(target_os = "linux")]
    if let Some(d) = pulse_sources() {
        return d;
    }
    match std::panic::catch_unwind(list_inner) {
        Ok(d) => d,
        Err(_) => AudioDevices { warning: Some("audio enumeration failed".into()), ..Default::default() },
    }
}

fn list_inner() -> AudioDevices {
    let host = cpal::default_host();
    let mut out = AudioDevices { host: host.id().name().to_string(), ..Default::default() };
    let default_in = host.default_input_device().and_then(|d| d.name().ok());
    let default_out = host.default_output_device().and_then(|d| d.name().ok());
    match host.input_devices() {
        Ok(devs) => out.inputs = collect(devs, default_in.as_deref()),
        Err(e) => out.warning = Some(format!("input devices: {e}")),
    }
    match host.output_devices() {
        Ok(devs) => out.outputs = collect(devs, default_out.as_deref()),
        Err(e) => out.warning = Some(format!("output devices: {e}")),
    }
    if out.inputs.is_empty() && out.outputs.is_empty() && out.warning.is_none() {
        out.warning = Some("No audio devices were found".into());
    }
    out
}

/// Parse `pactl -f json list sources` (microphones only, no monitors) and the default source.
pub fn parse_pulse_sources(json: &str, default: Option<&str>) -> Vec<AudioDevice> {
    let Ok(serde_json::Value::Array(arr)) = serde_json::from_str::<serde_json::Value>(json) else { return Vec::new() };
    arr.iter()
        .filter_map(|s| {
            let name = s.get("name")?.as_str()?.to_string();
            let class = s.get("properties").and_then(|p| p.get("device.class")).and_then(|c| c.as_str()).unwrap_or("");
            if name.ends_with(".monitor") || class == "monitor" {
                return None;
            }
            let label = s.get("description").and_then(|d| d.as_str()).filter(|d| !d.is_empty()).map(String::from);
            Some(AudioDevice { is_default: Some(name.as_str()) == default, name, label })
        })
        .collect()
}

#[cfg(target_os = "linux")]
fn pulse_sources() -> Option<AudioDevices> {
    use std::process::Command;
    use std::time::Duration;
    let run = |args: &[&str]| crate::detect::mic::run_with_timeout(Command::new("pactl").args(args).env("LC_ALL", "C"), Duration::from_secs(2));
    let json = run(&["-f", "json", "list", "sources"])?;
    let default = run(&["get-default-source"]).map(|s| s.trim().to_string());
    let inputs = parse_pulse_sources(&json, default.as_deref());
    Some(AudioDevices {
        host: "PulseAudio".into(),
        warning: inputs.is_empty().then(|| "No microphone was found".to_string()),
        inputs,
        ..Default::default()
    })
}

fn collect(devs: impl Iterator<Item = cpal::Device>, default: Option<&str>) -> Vec<AudioDevice> {
    let mut v: Vec<AudioDevice> = Vec::new();
    for d in devs {
        if let Ok(name) = d.name() {
            if !v.iter().any(|x| x.name == name) {
                v.push(AudioDevice { is_default: Some(name.as_str()) == default, name, label: None });
            }
        }
    }
    v
}

/// Keep a stored choice only if the device still exists; `None` means "system default".
pub fn resolve_choice(stored: Option<&str>, available: &[AudioDevice]) -> Option<String> {
    stored.filter(|s| available.iter().any(|d| d.name == *s)).map(String::from)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn listing_does_not_panic() {
        let d = list_devices();
        // In CI containers there are usually no devices; either way the call must return.
        for dev in d.inputs.iter().chain(d.outputs.iter()) {
            assert!(!dev.name.is_empty());
        }
        assert!(d.inputs.iter().filter(|x| x.is_default).count() <= 1);
    }

    #[test]
    fn pulse_sources_skip_monitors() {
        let json = r#"[{"name":"spk.monitor","description":"Monitor of Speakers","properties":{"device.class":"monitor"}},
            {"name":"alsa_input.usb-mic","description":"USB Microphone","properties":{"device.class":"sound"}},
            {"name":"mic","description":""}]"#;
        let d = parse_pulse_sources(json, Some("mic"));
        assert_eq!(d.len(), 2);
        assert_eq!(d[0].label.as_deref(), Some("USB Microphone"));
        assert!(d[1].is_default && d[1].label.is_none());
        assert!(parse_pulse_sources("nope", None).is_empty());
    }

    #[test]
    fn stale_choice_falls_back_to_default() {
        let devs = vec![AudioDevice { name: "USB Mic".into(), is_default: false, label: None }];
        assert_eq!(resolve_choice(Some("USB Mic"), &devs).as_deref(), Some("USB Mic"));
        assert_eq!(resolve_choice(Some("Gone"), &devs), None);
        assert_eq!(resolve_choice(None, &devs), None);
        assert_eq!(resolve_choice(Some("x"), &[]), None);
    }
}
