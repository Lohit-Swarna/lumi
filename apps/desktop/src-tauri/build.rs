use std::path::Path;

/// The extension ID that unpacked and side-loaded copies of the Lumi extension get from the `key` in
/// its manifest (`apps/extension/EXTENSION_ID`, written by the extension's build). Used when that
/// file is missing (e.g. building the desktop app from a source archive without apps/extension).
const FALLBACK_DEV_EXTENSION_ID: &str = "klbndfjoggjdgiooooogknmpppallaie";

fn is_extension_id(s: &str) -> bool {
    s.len() == 32 && s.bytes().all(|b| (b'a'..=b'p').contains(&b))
}

fn main() {
    let id_file = Path::new("../../extension/EXTENSION_ID");
    println!("cargo:rerun-if-changed={}", id_file.display());
    for var in ["LUMI_EXTENSION_IDS", "LUMI_UPDATE_OWNER", "LUMI_UPDATER_PUBKEY"] {
        println!("cargo:rerun-if-env-changed={var}");
    }
    let id = std::fs::read_to_string(id_file)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| is_extension_id(s))
        .unwrap_or_else(|| FALLBACK_DEV_EXTENSION_ID.to_string());
    println!("cargo:rustc-env=LUMI_DEV_EXTENSION_ID={id}");
    tauri_build::build()
}
