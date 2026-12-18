use regex::Regex;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;

static IDENT_RE: OnceLock<Regex> = OnceLock::new();

pub fn validate_identifier(input: &str, label: &str) -> Result<String, String> {
    let re = IDENT_RE.get_or_init(|| Regex::new(r"^[a-zA-Z0-9_-]+$").expect("valid regex"));
    let trimmed = input.trim();
    if trimmed.is_empty() || !re.is_match(trimmed) {
        return Err(format!(
            "Invalid {}: must match ^[a-zA-Z0-9_-]+$",
            label
        ));
    }
    Ok(trimmed.to_string())
}

pub fn resolve_sandboxed_path(base_dir: &Path, relative_child: &str) -> Result<PathBuf, String> {
    let canonical_base = base_dir
        .canonicalize()
        .map_err(|e| format!("Sandbox base unavailable: {}", e))?;

    let candidate = canonical_base.join(relative_child);
    if let Some(parent) = candidate.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Failed creating parent directory: {}", e))?;
    }
    let normalized_parent = candidate
        .parent()
        .ok_or_else(|| "Invalid path".to_string())?
        .canonicalize()
        .map_err(|e| format!("Path canonicalization failed: {}", e))?;

    if !normalized_parent.starts_with(&canonical_base) {
        return Err("Path traversal rejected: escapes sandboxed workspace".to_string());
    }
    Ok(candidate)
}

/// Safe process invocation using discrete argument arrays (never `sh -c`).
pub fn run_safe_command(program: &str, args: &[&str], cwd: Option<&Path>) -> Result<String, String> {
    let mut cmd = Command::new(program);
    cmd.args(args);
    if let Some(dir) = cwd {
        cmd.current_dir(dir);
    }
    let output = cmd
        .output()
        .map_err(|e| format!("Failed to spawn {}: {}", program, e))?;

    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).to_string();
    if output.status.success() {
        Ok(if stdout.trim().is_empty() { stderr } else { stdout })
    } else {
        Err(format!("{} exited with {}: {}", program, output.status, stderr))
    }
}
