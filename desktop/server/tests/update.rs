//! `saf-kanban-cli update` against a stand-in for GitHub Releases: it checks,
//! refuses a download that doesn't match SHA256SUMS.txt, swaps itself for the
//! new release, and leaves the desktop app's copy to the app.
#![cfg(all(target_os = "linux", target_arch = "x86_64"))]

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex};

use axum::extract::{Path as UrlPath, State};
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use sha2::{Digest, Sha256};

const CURRENT: &str = env!("CARGO_PKG_VERSION");

/// A folder of its own, removed afterwards.
struct TempDir(PathBuf);
impl TempDir {
    fn new() -> Self {
        let dir = std::env::temp_dir().join(format!("saf-kanban-update-test-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&dir).unwrap();
        TempDir(dir)
    }
    fn path(&self) -> &Path {
        &self.0
    }
}
impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[derive(Default)]
struct Release {
    base: String,
    tag: String,
    archive: Vec<u8>,
    sums: String,
}

type Shared = Arc<Mutex<Release>>;

async fn latest(State(state): State<Shared>) -> Response {
    let r = state.lock().unwrap();
    (StatusCode::FOUND, [(header::LOCATION, format!("{}/tag/{}", r.base, r.tag))]).into_response()
}

async fn asset(State(state): State<Shared>, UrlPath((tag, name)): UrlPath<(String, String)>) -> Response {
    let r = state.lock().unwrap();
    if tag != r.tag {
        return StatusCode::NOT_FOUND.into_response();
    }
    if name == "SHA256SUMS.txt" {
        return r.sums.clone().into_response();
    }
    if name.ends_with(".tar.gz") {
        return r.archive.clone().into_response();
    }
    StatusCode::NOT_FOUND.into_response()
}

async fn serve() -> Shared {
    let state: Shared = Arc::default();
    let app = Router::new()
        .route("/latest", get(latest))
        .route("/download/{tag}/{name}", get(asset))
        .with_state(state.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    state.lock().unwrap().base = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    state
}

/// A release whose "program" is a small script that says it is `version`.
fn publish(state: &Shared, dir: &Path, version: &str, honest_sums: bool) {
    let stage = dir.join(format!("stage-{version}"));
    std::fs::create_dir_all(&stage).unwrap();
    let program = stage.join("saf-kanban-cli");
    std::fs::write(
        &program,
        format!("#!/bin/sh\ncase \"$1\" in\n  --version) echo \"saf-kanban-cli {version}\" ;;\n  skill) echo \"Refreshed the AI agent skill:\"; echo \"  ~/.claude/skills/saf-kanban/SKILL.md\" ;;\nesac\n"),
    )
    .unwrap();
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o755)).unwrap();
    let name = format!("saf-kanban-cli-{version}-linux-x64.tar.gz");
    let archive = dir.join(&name);
    assert!(Command::new("tar").arg("-czf").arg(&archive).arg("-C").arg(&stage).arg("saf-kanban-cli").status().unwrap().success());
    let bytes = std::fs::read(&archive).unwrap();
    let sum: String = if honest_sums {
        Sha256::digest(&bytes).iter().map(|b| format!("{b:02x}")).collect()
    } else {
        "0".repeat(64)
    };
    let mut r = state.lock().unwrap();
    r.tag = format!("desktop-v{version}");
    r.archive = bytes;
    r.sums = format!("{sum}  {name}\n{}  saf-kanban-cli-{version}-windows-x64.zip\n", "1".repeat(64));
}

/// A copy of the command line in its own folder, as an install would leave it.
fn install(dir: &Path, folder: &str) -> PathBuf {
    let bin = dir.join(folder);
    std::fs::create_dir_all(&bin).unwrap();
    let exe = bin.join("saf-kanban-cli");
    std::fs::copy(env!("CARGO_BIN_EXE_saf-kanban-cli"), &exe).unwrap();
    exe
}

fn run(exe: &Path, state: &Shared, data: &Path, args: &[&str]) -> (bool, String, String) {
    let base = state.lock().unwrap().base.clone();
    let out = Command::new(exe)
        .args(args)
        .arg("--data-dir")
        .arg(data)
        .env("SAF_KANBAN_RELEASES_BASE", &base)
        .env("HOME", data)
        .env_remove("CLAUDE_CONFIG_DIR")
        .output()
        .unwrap();
    (out.status.success(), String::from_utf8_lossy(&out.stdout).trim().to_string(), String::from_utf8_lossy(&out.stderr).trim().to_string())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_command_line_updates_itself_from_the_newest_release() {
    let state = serve().await;
    let dir = TempDir::new();
    let data = dir.path().join("data");
    std::fs::create_dir_all(&data).unwrap();
    let exe = install(dir.path(), "bin");

    // Already the newest.
    publish(&state, dir.path(), CURRENT, true);
    let (ok, out, err) = run(&exe, &state, &data, &["update"]);
    assert!(ok, "{err}");
    assert_eq!(out, format!("saf-kanban-cli {CURRENT} is already the newest version."));

    // A newer one: --check only tells.
    publish(&state, dir.path(), "9.9.9", true);
    let (ok, out, _) = run(&exe, &state, &data, &["update", "--check"]);
    assert!(ok);
    assert_eq!(out, format!("saf-kanban-cli 9.9.9 is available (you have {CURRENT}). Run `saf-kanban-cli update` to install it."));
    let (ok, out, _) = run(&exe, &state, &data, &["update", "--check", "--json"]);
    assert!(ok);
    let json: serde_json::Value = serde_json::from_str(&out).unwrap();
    assert_eq!(json["latest"], "9.9.9");
    assert_eq!(json["updateAvailable"], true);
    assert_eq!(json["updated"], false);

    // A download that doesn't match SHA256SUMS.txt changes nothing.
    publish(&state, dir.path(), "9.9.9", false);
    let (ok, _, err) = run(&exe, &state, &data, &["update"]);
    assert!(!ok);
    assert!(err.contains("doesn't match SHA256SUMS.txt") && err.contains("nothing was changed"), "{err}");
    let version = Command::new(&exe).arg("--version").output().unwrap();
    assert_eq!(String::from_utf8_lossy(&version.stdout).trim(), format!("saf-kanban-cli {CURRENT}"));

    // The real thing: swapped in place, and installed skills refreshed by the new version.
    publish(&state, dir.path(), "9.9.9", true);
    let (ok, out, err) = run(&exe, &state, &data, &["update"]);
    assert!(ok, "{err}");
    assert!(out.starts_with(&format!("Updated saf-kanban-cli {CURRENT} → 9.9.9 (")), "{out}");
    assert!(out.contains("Refreshed the AI agent skill"), "{out}");
    let version = Command::new(&exe).arg("--version").output().unwrap();
    assert_eq!(String::from_utf8_lossy(&version.stdout).trim(), "saf-kanban-cli 9.9.9");
    let leftovers: Vec<_> = std::fs::read_dir(exe.parent().unwrap()).unwrap().map(|e| e.unwrap().file_name()).collect();
    assert_eq!(leftovers.len(), 1, "{leftovers:?}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_desktop_apps_copy_is_left_to_the_app() {
    let state = serve().await;
    let dir = TempDir::new();
    let data = dir.path().join("data");
    std::fs::create_dir_all(&data).unwrap();
    let exe = install(dir.path(), "app");
    std::fs::write(exe.with_file_name("saf-kanban"), b"the desktop app").unwrap();
    publish(&state, dir.path(), "9.9.9", true);

    let (ok, _, err) = run(&exe, &state, &data, &["update"]);
    assert!(!ok);
    assert!(err.contains("came with the SAF Kanban desktop app"), "{err}");
    let (ok, out, _) = run(&exe, &state, &data, &["update", "--check"]);
    assert!(ok);
    assert!(out.contains("9.9.9 is available") && out.contains("update the app"), "{out}");
    let version = Command::new(&exe).arg("--version").output().unwrap();
    assert_eq!(String::from_utf8_lossy(&version.stdout).trim(), format!("saf-kanban-cli {CURRENT}"));
}
