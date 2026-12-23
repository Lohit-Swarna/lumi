//! Optional Docker mode: `docker compose up -d` / `docker compose stop` in a MeetMind checkout.

use std::path::{Path, PathBuf};
use std::process::Command;

pub const COMPOSE_FILES: [&str; 4] = ["compose.yaml", "compose.yml", "docker-compose.yaml", "docker-compose.yml"];

pub fn find_compose_file(dir: &Path) -> Option<PathBuf> {
    COMPOSE_FILES.iter().map(|f| dir.join(f)).find(|p| p.is_file())
}

/// Program and arguments for a compose action ("up" or "stop").
pub fn compose_args(action: &str) -> Result<(String, Vec<String>), String> {
    let args: Vec<&str> = match action {
        "up" => vec!["compose", "up", "-d"],
        "stop" => vec!["compose", "stop"],
        "ps" => vec!["compose", "ps", "--format", "json"],
        other => return Err(format!("unknown docker action '{other}'")),
    };
    Ok(("docker".into(), args.into_iter().map(String::from).collect()))
}

pub fn build_command(dir: &Path, action: &str) -> Result<Command, String> {
    if !dir.is_dir() {
        return Err(format!("{} is not a folder", dir.display()));
    }
    if find_compose_file(dir).is_none() {
        return Err(format!("no docker-compose.yml in {}", dir.display()));
    }
    let (program, args) = compose_args(action)?;
    let mut cmd = Command::new(program);
    cmd.args(args).current_dir(dir);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    Ok(cmd)
}

/// Run a compose action and return its combined output (blocking; call from a worker thread).
pub fn run(dir: &Path, action: &str) -> Result<String, String> {
    let out = build_command(dir, action)?
        .output()
        .map_err(|e| format!("could not run docker ({e}); is Docker installed and on PATH?"))?;
    let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    if out.status.success() {
        Ok(text)
    } else {
        Err(format!("docker compose {action} failed: {}", text.trim()))
    }
}

pub fn docker_available() -> bool {
    which::which("docker").is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn args() {
        assert_eq!(compose_args("up").unwrap().1, vec!["compose", "up", "-d"]);
        assert_eq!(compose_args("stop").unwrap().1, vec!["compose", "stop"]);
        assert!(compose_args("rm").is_err());
    }

    #[test]
    fn needs_compose_file() {
        let dir = tempfile::tempdir().unwrap();
        assert!(build_command(dir.path(), "up").is_err());
        std::fs::write(dir.path().join("docker-compose.yml"), "services: {}\n").unwrap();
        let cmd = build_command(dir.path(), "up").unwrap();
        assert_eq!(cmd.get_program(), "docker");
        assert_eq!(cmd.get_current_dir(), Some(dir.path()));
        let args: Vec<_> = cmd.get_args().map(|a| a.to_string_lossy().to_string()).collect();
        assert_eq!(args, vec!["compose", "up", "-d"]);
        assert!(build_command(&dir.path().join("missing"), "up").is_err());
    }
}
