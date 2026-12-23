//! Running processes (all OSes) through `sysinfo`. Only names and process ids are read.

use super::{norm_name, ProcInfo};
use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};

pub struct ProcessLister {
    sys: System,
}

impl Default for ProcessLister {
    fn default() -> Self {
        Self { sys: System::new() }
    }
}

impl ProcessLister {
    pub fn list(&mut self) -> Vec<ProcInfo> {
        // Names come with every refresh; the executable path helps on macOS, where the name of an
        // app's helper can be truncated.
        self.sys.refresh_processes_specifics(
            ProcessesToUpdate::All,
            true,
            ProcessRefreshKind::nothing().with_exe(UpdateKind::OnlyIfNotSet),
        );
        let mut out: Vec<ProcInfo> = Vec::with_capacity(self.sys.processes().len());
        for (pid, p) in self.sys.processes() {
            let name = norm_name(&p.name().to_string_lossy());
            if name.is_empty() {
                continue;
            }
            out.push(ProcInfo { pid: pid.as_u32(), name: name.clone() });
            // macOS: "Microsoft Teams (work or school).app/Contents/MacOS/MSTeams" -> also add the
            // executable's file name when it differs from the process name.
            if let Some(exe) = p.exe() {
                let ename = norm_name(&exe.to_string_lossy());
                if !ename.is_empty() && ename != name {
                    out.push(ProcInfo { pid: pid.as_u32(), name: ename });
                }
            }
        }
        out
    }
}

/// Total physical memory in bytes (for the Standard / Light recommendation).
pub fn total_memory_bytes() -> u64 {
    let mut sys = System::new();
    sys.refresh_memory();
    sys.total_memory()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_this_test_process() {
        let mut l = ProcessLister::default();
        let me = std::process::id();
        let procs = l.list();
        assert!(procs.iter().any(|p| p.pid == me), "own pid missing among {} processes", procs.len());
        assert!(total_memory_bytes() > 100 * 1024 * 1024);
    }
}
