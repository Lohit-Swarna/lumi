// Prevents an additional console window on Windows in release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Started by Chrome/Edge/Brave for the Lumi extension: answer on stdin/stdout, open no window.
    if lumi_desktop_lib::nmhost::is_host_invocation(std::env::args()) {
        std::process::exit(lumi_desktop_lib::nmhost::run_host());
    }
    lumi_desktop_lib::run()
}
