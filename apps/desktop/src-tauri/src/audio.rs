//! Audio device listing with cpal. Enumeration problems (no sound server, no devices in a
//! container, a driver error) give empty lists and a message instead of an error.

use cpal::traits::{DeviceTrait, HostTrait};
use serde::Serialize;

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct AudioDevice {
    pub name: String,
    pub is_default: bool,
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

fn collect(devs: impl Iterator<Item = cpal::Device>, default: Option<&str>) -> Vec<AudioDevice> {
    let mut v: Vec<AudioDevice> = Vec::new();
    for d in devs {
        if let Ok(name) = d.name() {
            if !v.iter().any(|x| x.name == name) {
                v.push(AudioDevice { is_default: Some(name.as_str()) == default, name });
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
    fn stale_choice_falls_back_to_default() {
        let devs = vec![AudioDevice { name: "USB Mic".into(), is_default: false }];
        assert_eq!(resolve_choice(Some("USB Mic"), &devs).as_deref(), Some("USB Mic"));
        assert_eq!(resolve_choice(Some("Gone"), &devs), None);
        assert_eq!(resolve_choice(None, &devs), None);
        assert_eq!(resolve_choice(Some("x"), &[]), None);
    }
}
