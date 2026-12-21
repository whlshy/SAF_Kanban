//! `saf-kanban-cli update`: replaces this command line with the newest release,
//! the way the install scripts do: the newest tag comes from the
//! `releases/latest` redirect (no API rate limit), the download is checked
//! against the release's SHA256SUMS.txt, and the file is swapped in place.
//!
//! The command line that comes with the desktop app is left alone: the app
//! updates it together with itself, so the two never disagree.

use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

use serde_json::json;
use sha2::{Digest, Sha256};

use super::args::Args;
use super::{pretty, Failure};

const RELEASES: &str = "https://github.com/whlshy/SAF_Kanban/releases";
const MAX_DOWNLOAD: u64 = 64 * 1024 * 1024;

fn releases_base() -> String {
    std::env::var("SAF_KANBAN_RELEASES_BASE")
        .ok()
        .map(|s| s.trim().trim_end_matches('/').to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| RELEASES.to_string())
}

fn agent(redirects: u32) -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(120)))
        .max_redirects(redirects)
        .http_status_as_error(false)
        .user_agent(format!("saf-kanban-cli/{}", env!("CARGO_PKG_VERSION")))
        .build()
        .into()
}

/// `0.12.0` from `desktop-v0.12.0` (or `v0.12.0`, `0.12.0`).
pub fn version_of_tag(tag: &str) -> &str {
    tag.strip_prefix("desktop-v")
        .or_else(|| tag.strip_prefix('v'))
        .unwrap_or(tag)
}

/// Compares `1.2.3`-style versions; anything after a `-` or `+` is ignored.
pub fn newer(candidate: &str, current: &str) -> bool {
    let parts = |v: &str| -> Vec<u64> {
        v.split(['-', '+'])
            .next()
            .unwrap_or("")
            .split('.')
            .map(|n| n.parse().unwrap_or(0))
            .collect()
    };
    let (a, b) = (parts(candidate), parts(current));
    for i in 0..a.len().max(b.len()) {
        let (x, y) = (a.get(i).copied().unwrap_or(0), b.get(i).copied().unwrap_or(0));
        if x != y {
            return x > y;
        }
    }
    false
}

/// The release archive for this computer: its name label and whether it is a zip.
pub fn platform() -> Option<(&'static str, bool)> {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("windows", "x86_64") => Some(("windows-x64", true)),
        ("macos", "aarch64") => Some(("macos-arm64", false)),
        ("macos", "x86_64") => Some(("macos-x64", false)),
        ("linux", "x86_64") => Some(("linux-x64", false)),
        _ => None,
    }
}

pub fn asset_name(version: &str, label: &str, zip: bool) -> String {
    format!("saf-kanban-cli-{version}-{label}.{}", if zip { "zip" } else { "tar.gz" })
}

/// The expected checksum of `file` in a SHA256SUMS.txt (`<hex>  <name>`).
pub fn expected_sum(sums: &str, file: &str) -> Option<String> {
    sums.lines().find_map(|line| {
        let mut parts = line.split_whitespace();
        let hex = parts.next()?;
        let name = parts.next()?.trim_start_matches('*');
        (name == file && hex.len() == 64).then(|| hex.to_ascii_lowercase())
    })
}

/// A command line installed next to the desktop app (`saf-kanban.exe`).
pub fn bundled_with_app(exe: &Path) -> bool {
    exe.parent()
        .is_some_and(|dir| dir.join("saf-kanban.exe").is_file() || dir.join("saf-kanban").is_file())
}

fn latest_tag() -> Result<String, String> {
    let url = format!("{}/latest", releases_base());
    let response = agent(0)
        .get(&url)
        .call()
        .map_err(|error| format!("Couldn't reach {url}: {error}"))?;
    let location = response
        .headers()
        .get("location")
        .and_then(|value| value.to_str().ok())
        .unwrap_or("");
    let tag = location.trim_end_matches('/').rsplit('/').next().unwrap_or("");
    if tag.is_empty() || tag == "latest" {
        return Err("Couldn't find the newest SAF Kanban release.".to_string());
    }
    Ok(tag.to_string())
}

fn download(url: &str) -> Result<Vec<u8>, String> {
    let response = agent(10)
        .get(url)
        .call()
        .map_err(|error| format!("Couldn't download {url}: {error}"))?;
    if !response.status().is_success() {
        return Err(format!("Couldn't download {url}: HTTP {}", response.status().as_u16()));
    }
    let mut bytes = Vec::new();
    response
        .into_body()
        .into_reader()
        .take(MAX_DOWNLOAD)
        .read_to_end(&mut bytes)
        .map_err(|error| format!("Couldn't download {url}: {error}"))?;
    Ok(bytes)
}

fn hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

/// Unpacks the archive with the system's `tar` (also on Windows 10 and
/// later, which reads zip files too) and returns the new program.
fn unpack(archive: &[u8], name: &str, zip: bool, dir: &Path) -> Result<PathBuf, String> {
    let file = dir.join(name);
    fs::write(&file, archive).map_err(|error| format!("Couldn't save the download: {error}"))?;
    let flags = if zip { "-xf" } else { "-xzf" };
    let status = Command::new("tar").arg(flags).arg(&file).arg("-C").arg(dir).status();
    let unpacked = matches!(status, Ok(s) if s.success());
    if !unpacked && zip {
        // Older Windows without tar.exe.
        let script = format!(
            "Expand-Archive -LiteralPath '{}' -DestinationPath '{}' -Force",
            file.display(),
            dir.display()
        );
        let _ = Command::new("powershell").args(["-NoProfile", "-Command", &script]).status();
    }
    let program = dir.join(if cfg!(windows) { "saf-kanban-cli.exe" } else { "saf-kanban-cli" });
    if !program.is_file() {
        return Err(format!("saf-kanban-cli was not found inside {name}."));
    }
    Ok(program)
}

/// Puts `new` where `exe` is. The running program can be renamed but not
/// overwritten on Windows, so the old one steps aside first and is removed
/// the next time `update` runs.
fn swap(exe: &Path, new: &Path) -> Result<(), String> {
    let failed = |error: std::io::Error| {
        format!(
            "Couldn't replace {}: {error}. If it is in a folder that needs administrator rights, run the install command again instead.",
            shown(exe)
        )
    };
    let staged = exe.with_file_name(format!(
        "{}.new",
        exe.file_name().and_then(|n| n.to_str()).unwrap_or("saf-kanban-cli")
    ));
    fs::copy(new, &staged).map_err(failed)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&staged, fs::Permissions::from_mode(0o755)).map_err(failed)?;
    }
    if cfg!(windows) {
        let old = old_copy(exe);
        let _ = fs::remove_file(&old);
        fs::rename(exe, &old).map_err(|error| {
            let _ = fs::remove_file(&staged);
            failed(error)
        })?;
        if let Err(error) = fs::rename(&staged, exe) {
            let _ = fs::rename(&old, exe);
            let _ = fs::remove_file(&staged);
            return Err(failed(error));
        }
    } else if let Err(error) = fs::rename(&staged, exe) {
        let _ = fs::remove_file(&staged);
        return Err(failed(error));
    }
    Ok(())
}

/// The path as people write it (Windows' canonical paths start with `\\?\`).
fn shown(path: &Path) -> String {
    let text = path.display().to_string();
    text.strip_prefix(r"\\?\").map(str::to_string).unwrap_or(text)
}

fn old_copy(exe: &Path) -> PathBuf {
    exe.with_file_name(format!(
        "{}.old",
        exe.file_name().and_then(|n| n.to_str()).unwrap_or("saf-kanban-cli")
    ))
}

pub(super) fn cmd_update(args: &Args) -> Result<String, Failure> {
    args.expect(&[], &[])?;
    let current = env!("CARGO_PKG_VERSION");
    let exe = std::env::current_exe()
        .and_then(fs::canonicalize)
        .map_err(|error| Failure::Failed(format!("Couldn't find this program's file: {error}")))?;
    let _ = fs::remove_file(old_copy(&exe));
    let bundled = bundled_with_app(&exe);

    let tag = latest_tag().map_err(Failure::Failed)?;
    let latest = version_of_tag(&tag).to_string();
    let available = newer(&latest, current);
    let report = |updated: bool, note: String| -> String {
        if args.json {
            pretty(&json!({
                "current": current,
                "latest": latest,
                "updateAvailable": available,
                "updated": updated,
                "path": shown(&exe),
                "bundledWithDesktopApp": bundled,
            }))
        } else {
            note
        }
    };

    if bundled {
        let note = if available {
            format!("saf-kanban-cli {latest} is available (you have {current}). This command line came with the SAF Kanban desktop app: update the app (board menu → Check for updates) and it is updated too.")
        } else {
            format!("saf-kanban-cli {current} is the newest version. It came with the SAF Kanban desktop app, which keeps it up to date.")
        };
        return if args.check || !available { Ok(report(false, note)) } else { Err(Failure::Failed(note)) };
    }
    if args.check {
        return Ok(report(false, if available {
            format!("saf-kanban-cli {latest} is available (you have {current}). Run `saf-kanban-cli update` to install it.")
        } else {
            format!("saf-kanban-cli {current} is the newest version.")
        }));
    }
    if !available && !args.force {
        return Ok(report(false, format!("saf-kanban-cli {current} is already the newest version.")));
    }

    let Some((label, zip)) = platform() else {
        return Err(Failure::Failed(format!(
            "There is no ready-made saf-kanban-cli for {} {}. See {RELEASES}.",
            std::env::consts::OS,
            std::env::consts::ARCH
        )));
    };
    let name = asset_name(&latest, label, zip);
    let base = format!("{}/download/{tag}", releases_base());
    let sums = String::from_utf8_lossy(&download(&format!("{base}/SHA256SUMS.txt")).map_err(Failure::Failed)?).to_string();
    let Some(expected) = expected_sum(&sums, &name) else {
        return Err(Failure::Failed(format!("SHA256SUMS.txt has no entry for {name}.")));
    };
    let archive = download(&format!("{base}/{name}")).map_err(Failure::Failed)?;
    let actual = hex(&archive);
    if actual != expected {
        return Err(Failure::Failed(format!(
            "The download of {name} doesn't match SHA256SUMS.txt (expected {expected}, got {actual}); nothing was changed."
        )));
    }

    let work = std::env::temp_dir().join(format!("saf-kanban-update-{}", uuid::Uuid::new_v4().simple()));
    fs::create_dir_all(&work).map_err(|error| Failure::Failed(format!("Couldn't make a temporary folder: {error}")))?;
    let result = unpack(&archive, &name, zip, &work).and_then(|program| swap(&exe, &program));
    let _ = fs::remove_dir_all(&work);
    result.map_err(Failure::Failed)?;

    // Skills that were installed earlier get the new version's text.
    let mut note = if available {
        format!("Updated saf-kanban-cli {current} → {latest} ({}).", shown(&exe))
    } else {
        format!("Reinstalled saf-kanban-cli {latest} ({}).", shown(&exe))
    };
    let refreshed = Command::new(&exe)
        .args(["skill", "--refresh", "--data-dir"])
        .arg(&args.data_dir)
        .output();
    if let Ok(out) = refreshed {
        let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if out.status.success() && !text.is_empty() {
            note.push('\n');
            note.push_str(&text);
        }
    }
    Ok(report(true, note))
}

/// `skill --refresh`: only skill files installed earlier are rewritten.
pub(super) fn refresh_skills(content: &str) -> String {
    let files = crate::skill::update_installed(content);
    if files.is_empty() {
        return String::new();
    }
    let list: Vec<String> = files.iter().map(|file| format!("  {}", file.display())).collect();
    format!("Refreshed the AI agent skill:\n{}", list.join("\n"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_compare_by_number() {
        assert!(newer("0.12.0", "0.11.9"));
        assert!(newer("0.10.0", "0.9.0"));
        assert!(newer("1.0.0", "0.99.99"));
        assert!(!newer("0.12.0", "0.12.0"));
        assert!(!newer("0.11.0", "0.12.0"));
        assert!(newer("0.12.1", "0.12.0-beta"));
        assert_eq!(version_of_tag("desktop-v0.12.0"), "0.12.0");
        assert_eq!(version_of_tag("v1.2.3"), "1.2.3");
    }

    #[test]
    fn checksums_are_found_by_file_name() {
        let sums = "AB12".repeat(16) + "  saf-kanban-cli-0.12.0-linux-x64.tar.gz\n" + &"cd34".repeat(16) + " *saf-kanban-cli-0.12.0-windows-x64.zip\n";
        assert_eq!(expected_sum(&sums, "saf-kanban-cli-0.12.0-linux-x64.tar.gz"), Some("ab12".repeat(16)));
        assert_eq!(expected_sum(&sums, "saf-kanban-cli-0.12.0-windows-x64.zip"), Some("cd34".repeat(16)));
        assert_eq!(expected_sum(&sums, "saf-kanban-cli-0.12.0-macos-x64.tar.gz"), None);
    }

    #[test]
    fn asset_names_match_the_release() {
        assert_eq!(asset_name("0.12.0", "linux-x64", false), "saf-kanban-cli-0.12.0-linux-x64.tar.gz");
        assert_eq!(asset_name("0.12.0", "windows-x64", true), "saf-kanban-cli-0.12.0-windows-x64.zip");
    }
}
