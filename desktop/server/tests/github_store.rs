//! Tests for `<data dir>/github.json` storage (`0600`), `GithubBoard` model &
//! normalization, token redaction, and `transfer.rs` GitHub export/import.

use std::fs;
use std::path::PathBuf;
use std::time::Duration;

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use pbkdf2::pbkdf2_hmac;
use saf_kanban_server::model::{
    default_github_columns, GithubBoard, GithubColumn, SheetBoard, DEFAULT_GITHUB_CLOSED_LIMIT,
    DEFAULT_GITHUB_SORT_BY, GITHUB_BOARD_TYPE,
};
use saf_kanban_server::store::{
    normalize_closed_limit, normalize_github_board, normalize_github_columns, normalize_sort_by,
    parse_github_repo, Change, GithubBoardPatch, Store,
};
use saf_kanban_server::transfer::{
    decrypt_import_payload, decrypt_text, export_github_json, export_settings_json,
    export_sheets_json, parse_import_file, parse_import_payload, EncryptionParams, ImportedFile,
    ImportedPayload, PBKDF2_ITERATIONS,
};
use serde_json::{json, Value};
use sha2::Sha256;

struct TempDir(PathBuf);

impl TempDir {
    fn new(prefix: &str) -> Self {
        let dir = std::env::temp_dir().join(format!(
            "saf-kanban-{prefix}-{}",
            uuid::Uuid::new_v4().simple()
        ));
        Self(dir)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[cfg(unix)]
fn assert_mode_0600(path: &std::path::Path) {
    use std::os::unix::fs::PermissionsExt;
    let mode = fs::metadata(path).unwrap().permissions().mode() & 0o777;
    assert_eq!(
        mode,
        0o600,
        "expected 0600 on {}, got {mode:o}",
        path.display()
    );
}

#[cfg(not(unix))]
fn assert_mode_0600(_path: &std::path::Path) {}

fn drain(changes: &mut tokio::sync::broadcast::Receiver<Change>) -> Vec<(String, Option<String>)> {
    let mut seen = Vec::new();
    while let Ok(change) = changes.try_recv() {
        seen.push((change.kind.to_string(), change.board_id));
    }
    seen
}

fn synthetic_encrypted_envelope(
    plaintext: &str,
    password: &str,
    iterations: u32,
) -> (EncryptionParams, String) {
    let salt = [0x11u8; 16];
    let iv = [0x22u8; 12];
    let mut key = [0u8; 32];
    pbkdf2_hmac::<Sha256>(password.as_bytes(), &salt, iterations, &mut key);
    let cipher = Aes256Gcm::new_from_slice(&key).unwrap();
    let ct = cipher
        .encrypt(Nonce::from_slice(&iv), plaintext.as_bytes())
        .unwrap();
    (
        EncryptionParams {
            kdf: "PBKDF2-SHA256".to_string(),
            iterations,
            cipher: "AES-GCM".to_string(),
            salt: BASE64.encode(salt),
            iv: BASE64.encode(iv),
        },
        BASE64.encode(ct),
    )
}

// =========================================================================
// F16: Model, Normalization, Token Redaction, and Store CRUD (`github.json`)
// =========================================================================

#[test]
fn missing_github_json_returns_empty_and_none() {
    let tmp = TempDir::new("gh-empty");
    let store = Store::open(&tmp.0).unwrap();
    assert!(store.list_github().unwrap().is_empty());
    assert!(store.get_github("gh-12345678").unwrap().is_none());
}

#[test]
fn github_board_full_crud_lifecycle_and_0600_permissions() {
    let tmp = TempDir::new("gh-crud");
    let store = Store::open(&tmp.0).unwrap();
    let path = tmp.0.join("github.json");

    // 1. add_github auto-generates gh-<8hex> ID
    let added = store
        .add_github(GithubBoard {
            title: "  SAF Kanban  ".into(),
            owner: " whlshy ".into(),
            repo: " SAF_Kanban.git ".into(),
            token: " ghp_secret_1 ".into(),
            ..Default::default()
        })
        .unwrap();
    assert!(added.id.starts_with("gh-"), "id={}", added.id);
    assert_eq!(added.id.len(), 11);
    assert_eq!(added.board_type, GITHUB_BOARD_TYPE);
    assert_eq!(added.title, "SAF Kanban");
    assert_eq!(added.owner, "whlshy");
    assert_eq!(added.repo, "SAF_Kanban");
    assert_eq!(added.token, "ghp_secret_1");
    assert_eq!(added.columns, default_github_columns());
    assert_eq!(added.closed_limit, DEFAULT_GITHUB_CLOSED_LIMIT);
    assert_eq!(added.sort_by, DEFAULT_GITHUB_SORT_BY);
    assert_mode_0600(&path);

    // Check on-disk JSON envelope `{ "version": 1, "boards": [...] }`
    let raw: Value = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
    assert_eq!(raw["version"], 1);
    assert_eq!(raw["boards"].as_array().unwrap().len(), 1);
    assert_eq!(raw["boards"][0]["type"], "github");
    assert_eq!(raw["boards"][0]["columns"][0]["label"], "");
    assert_eq!(raw["boards"][0]["columns"][3]["label"], "");

    // 2. add_github preserves unique valid caller ID and deduplicates colliding ID
    let custom = store
        .add_github(GithubBoard {
            id: "gh-custom_1".into(),
            owner: "octocat".into(),
            repo: "hello-world".into(),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(custom.id, "gh-custom_1");

    let colliding = store
        .add_github(GithubBoard {
            id: "gh-custom_1".into(),
            owner: "octocat".into(),
            repo: "spoon-knife".into(),
            ..Default::default()
        })
        .unwrap();
    assert_ne!(colliding.id, "gh-custom_1");
    assert!(colliding.id.starts_with("gh-"));

    // 3. list_github & get_github
    let all = store.list_github().unwrap();
    assert_eq!(all.len(), 3);
    assert_eq!(store.get_github(&added.id).unwrap(), Some(added.clone()));
    assert_eq!(store.get_github("gh-missing").unwrap(), None);

    // 4. update_github patches subset while preserving untouched fields
    let updated = store
        .update_github(
            &added.id,
            GithubBoardPatch {
                title: Some("  Updated Title  ".into()),
                closed_limit: Some(120),
                sort_by: Some("NUMBER".into()),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(updated.id, added.id);
    assert_eq!(updated.title, "Updated Title");
    assert_eq!(updated.owner, "whlshy");
    assert_eq!(updated.repo, "SAF_Kanban");
    assert_eq!(updated.token, "ghp_secret_1");
    assert_eq!(updated.closed_limit, 120);
    assert_eq!(updated.sort_by, "number");
    assert_mode_0600(&path);

    let err = store
        .update_github("gh-unknown", GithubBoardPatch::default())
        .unwrap_err();
    assert_eq!(err.code, "BOARD_NOT_FOUND");

    // 5. delete_github removes board and returns it
    let removed = store.delete_github(&colliding.id).unwrap();
    assert_eq!(removed.id, colliding.id);
    assert_eq!(store.list_github().unwrap().len(), 2);
    assert_mode_0600(&path);

    let err = store.delete_github("gh-unknown").unwrap_err();
    assert_eq!(err.code, "BOARD_NOT_FOUND");

    // 6. replace_github deduplicates and fixes invalid/empty IDs
    let replaced = store
        .replace_github(vec![
            GithubBoard {
                id: "gh-keep".into(),
                owner: "org".into(),
                repo: "one".into(),
                ..Default::default()
            },
            GithubBoard {
                id: "gh-keep".into(),
                owner: "org".into(),
                repo: "two".into(),
                ..Default::default()
            },
            GithubBoard {
                id: "../bad".into(),
                owner: "org".into(),
                repo: "three".into(),
                ..Default::default()
            },
        ])
        .unwrap();
    assert_eq!(replaced.len(), 3);
    assert_eq!(replaced[0].id, "gh-keep");
    assert_ne!(replaced[1].id, "gh-keep");
    assert!(replaced[1].id.starts_with("gh-"));
    assert_ne!(replaced[2].id, "../bad");
    assert!(replaced[2].id.starts_with("gh-"));
    assert_mode_0600(&path);
}

#[test]
fn serde_defaults_closed_limit_sort_by_and_api_base_stripping() {
    let tmp = TempDir::new("gh-serde");
    let store = Store::open(&tmp.0).unwrap();

    // Omitted closedLimit, columns, sortBy, type
    let minimal: GithubBoard =
        serde_json::from_value(json!({ "owner": "whlshy", "repo": "SAF_Kanban" })).unwrap();
    let minimal = normalize_github_board(minimal);
    assert_eq!(minimal.board_type, "github");
    assert_eq!(minimal.columns, default_github_columns());
    assert_eq!(minimal.closed_limit, 50);
    assert_eq!(minimal.sort_by, "updated");

    // closedLimit edge cases: null -> 50, 0 -> 1, -5 -> 1, 999 -> 200, 75 -> 75
    let null_limit: GithubBoard = serde_json::from_value(json!({ "closedLimit": null })).unwrap();
    assert_eq!(normalize_github_board(null_limit).closed_limit, 50);

    let zero_limit: GithubBoard = serde_json::from_value(json!({ "closedLimit": 0 })).unwrap();
    assert_eq!(normalize_github_board(zero_limit).closed_limit, 1);

    let neg_limit: GithubBoard = serde_json::from_value(json!({ "closedLimit": -5 })).unwrap();
    assert_eq!(normalize_github_board(neg_limit).closed_limit, 1);

    let huge_limit: GithubBoard = serde_json::from_value(json!({ "closedLimit": 999 })).unwrap();
    assert_eq!(normalize_github_board(huge_limit).closed_limit, 200);

    let valid_limit: GithubBoard = serde_json::from_value(json!({ "closedLimit": 75 })).unwrap();
    assert_eq!(normalize_github_board(valid_limit).closed_limit, 75);

    assert_eq!(normalize_closed_limit(0), 1);
    assert_eq!(normalize_closed_limit(500), 200);
    assert_eq!(normalize_closed_limit(42), 42);

    // sortBy & wrong type normalization
    let wrong_type: GithubBoard = serde_json::from_value(json!({
        "type": "sheet",
        "sortBy": "CREATED"
    }))
    .unwrap();
    let wrong_type = normalize_github_board(wrong_type);
    assert_eq!(wrong_type.board_type, "github");
    assert_eq!(wrong_type.sort_by, "created");
    assert_eq!(normalize_sort_by("number"), "number");
    assert_eq!(normalize_sort_by("bogus"), "updated");

    // Untrusted apiBase silently dropped and never written to disk
    let with_evil: GithubBoard = serde_json::from_value(json!({
        "id": "gh-safe",
        "owner": "whlshy",
        "repo": "SAF_Kanban",
        "token": "ghp_tok",
        "apiBase": "https://evil.example/v3"
    }))
    .unwrap();
    store.replace_github(vec![with_evil]).unwrap();
    let raw_disk = fs::read_to_string(tmp.0.join("github.json")).unwrap();
    assert!(!raw_disk.contains("apiBase"), "{raw_disk}");
    assert!(!raw_disk.contains("evil.example"), "{raw_disk}");
}

#[test]
fn token_redaction_in_summary_and_debug_output() {
    let secret = "ghp_super_secret_1234567890";
    let with_token = GithubBoard {
        id: "gh-11223344".into(),
        owner: "whlshy".into(),
        repo: "SAF_Kanban".into(),
        token: secret.into(),
        ..Default::default()
    };
    assert!(with_token.has_token());
    assert!(!with_token.is_read_only());
    assert_eq!(with_token.display_title(), "whlshy/SAF_Kanban");
    assert_eq!(
        with_token.status_labels(),
        vec![
            "status:in-progress".to_string(),
            "status:review".to_string()
        ]
    );

    let summary_val = serde_json::to_value(with_token.summary()).unwrap();
    let summary_text = serde_json::to_string(&summary_val).unwrap();
    assert_eq!(summary_val["type"], "github");
    assert_eq!(summary_val["hasToken"], true);
    assert_eq!(summary_val["readOnly"], false);
    assert_eq!(summary_val["title"], "whlshy/SAF_Kanban");
    assert!(summary_val.get("token").is_none());
    assert!(!summary_text.contains(secret));

    let read_only = GithubBoard {
        id: "gh-55667788".into(),
        title: "Public Repo".into(),
        owner: "whlshy".into(),
        repo: "SAF_Kanban".into(),
        token: String::new(),
        ..Default::default()
    };
    assert!(!read_only.has_token());
    assert!(read_only.is_read_only());
    let ro_summary = serde_json::to_value(read_only.summary()).unwrap();
    assert_eq!(ro_summary["hasToken"], false);
    assert_eq!(ro_summary["readOnly"], true);

    // Debug formatting redacts token on both GithubBoard and GithubBoardPatch
    let board_dbg = format!("{with_token:?}");
    assert!(!board_dbg.contains(secret), "{board_dbg}");
    assert!(board_dbg.contains("<redacted>"), "{board_dbg}");

    let patch = GithubBoardPatch {
        token: Some(secret.into()),
        ..Default::default()
    };
    let patch_dbg = format!("{patch:?}");
    assert!(!patch_dbg.contains(secret), "{patch_dbg}");
    assert!(patch_dbg.contains("<redacted>"), "{patch_dbg}");
}

#[test]
fn parse_github_repo_variants_rejections_and_utf8_safety() {
    let valid_cases = [
        ("owner/repo", ("owner", "repo")),
        ("  owner/repo.git  ", ("owner", "repo")),
        ("owner/my.repo.GIT", ("owner", "my.repo")),
        ("https://github.com/owner/repo", ("owner", "repo")),
        ("HTTPS://GITHUB.COM/owner/repo.git", ("owner", "repo")),
        (
            "https://www.github.com/owner/repo/issues/123?foo=bar#top",
            ("owner", "repo"),
        ),
        ("http://github.com/owner/repo/", ("owner", "repo")),
        ("github.com/owner/repo", ("owner", "repo")),
        ("www.github.com/owner/repo/pulls", ("owner", "repo")),
        ("git@github.com:owner/repo.git", ("owner", "repo")),
        ("ssh://git@github.com/owner/repo.git", ("owner", "repo")),
    ];
    for (input, (expected_owner, expected_repo)) in valid_cases {
        assert_eq!(
            parse_github_repo(input),
            Some((expected_owner.to_string(), expected_repo.to_string())),
            "input={input}"
        );
    }

    let invalid_cases = [
        "",
        "   ",
        "owner",
        "owner/",
        "/repo",
        "a/b/c",
        "https://gitlab.com/owner/repo",
        "https://evil.example/owner/repo",
        "https://github.com.evil.com/owner/repo",
        "ftp://github.com/owner/repo",
        "owner/..",
        "owner/.",
        "owner/.git",
        "-badowner/repo",
        "badowner-/repo",
        // Multi-byte UTF-8 strings (must never panic on byte slicing)
        "所有者/專案",
        "所有者/專案.git",
        "🚀/🔥",
        "owner/專案名",
    ];
    for input in invalid_cases {
        assert_eq!(parse_github_repo(input), None, "input={input}");
    }

    // Combined owner URL splits cleanly on normalize_github_board
    let normalized = normalize_github_board(GithubBoard {
        owner: "https://github.com/whlshy/SAF_Kanban.git".into(),
        repo: String::new(),
        ..Default::default()
    });
    assert_eq!(normalized.owner, "whlshy");
    assert_eq!(normalized.repo, "SAF_Kanban");
}

#[test]
fn normalize_github_columns_handles_defaults_dedup_and_repairs() {
    // Empty -> 4 default columns
    assert_eq!(normalize_github_columns(vec![]), default_github_columns());

    // Custom valid 2-column mapping preserved
    let two_cols = vec![
        GithubColumn {
            name: "Backlog".into(),
            kind: "open".into(),
            label: String::new(),
        },
        GithubColumn {
            name: "Shipped".into(),
            kind: "closed".into(),
            label: String::new(),
        },
    ];
    assert_eq!(normalize_github_columns(two_cols.clone()), two_cols);

    // Case normalization, stray labels stripped on open/closed, dedup names & labels
    let messy = vec![
        GithubColumn {
            name: "  ".into(),
            kind: "open".into(),
            label: String::new(),
        },
        GithubColumn {
            name: "Backlog".into(),
            kind: "OPEN".into(),
            label: "should-be-cleared".into(),
        },
        GithubColumn {
            name: "Second Open".into(),
            kind: "open".into(),
            label: String::new(),
        },
        GithubColumn {
            name: "Doing".into(),
            kind: "Label".into(),
            label: " status:doing ".into(),
        },
        GithubColumn {
            name: "doing".into(), // duplicate name case-insensitively
            kind: "label".into(),
            label: "status:other".into(),
        },
        GithubColumn {
            name: "Dup Label".into(),
            kind: "label".into(),
            label: "STATUS:DOING".into(), // duplicate status label
        },
        GithubColumn {
            name: "Empty Label".into(),
            kind: "label".into(),
            label: "  ".into(), // dropped
        },
        GithubColumn {
            name: "Finished".into(),
            kind: "CLOSED".into(),
            label: "stray".into(),
        },
    ];
    let cleaned = normalize_github_columns(messy);
    assert_eq!(
        cleaned,
        vec![
            GithubColumn {
                name: "Backlog".into(),
                kind: "open".into(),
                label: String::new(),
            },
            GithubColumn {
                name: "Doing".into(),
                kind: "label".into(),
                label: "status:doing".into(),
            },
            GithubColumn {
                name: "Finished".into(),
                kind: "closed".into(),
                label: String::new(),
            },
        ]
    );

    // Missing open & closed repaired without name collisions
    let label_only = vec![
        GithubColumn {
            name: "Todo".into(),
            kind: "label".into(),
            label: "status:todo".into(),
        },
        GithubColumn {
            name: "Done".into(),
            kind: "label".into(),
            label: "status:done".into(),
        },
    ];
    let repaired = normalize_github_columns(label_only);
    assert_eq!(repaired.len(), 4);
    assert_eq!(repaired[0].kind, "open");
    assert_eq!(repaired[0].name, "Open");
    assert_eq!(repaired[3].kind, "closed");
    assert_eq!(repaired[3].name, "Closed");
}

#[test]
fn malformed_json_and_unsupported_version_return_expected_errors() {
    let tmp = TempDir::new("gh-errors");
    let store = Store::open(&tmp.0).unwrap();
    let path = tmp.0.join("github.json");

    fs::write(&path, "{ not valid json").unwrap();
    let err = store.list_github().unwrap_err();
    assert_eq!(err.code, "STORAGE_ERROR");

    fs::write(&path, r#"{"version": 99, "boards": []}"#).unwrap();
    let err = store.list_github().unwrap_err();
    assert_eq!(err.code, "UNSUPPORTED_VERSION");
}

#[test]
fn watcher_suppresses_own_github_writes_and_detects_external_changes() {
    let tmp = TempDir::new("gh-watch");
    let app = Store::open(&tmp.0).unwrap();
    let other = Store::open(&tmp.0).unwrap();
    let mut rx = app.subscribe();

    app.notice_outside_changes();
    assert!(drain(&mut rx).is_empty());

    // Own write announces once, next poll is silent
    app.add_github(GithubBoard {
        owner: "whlshy".into(),
        repo: "SAF_Kanban".into(),
        ..Default::default()
    })
    .unwrap();
    assert_eq!(drain(&mut rx), [("boards".to_string(), None)]);
    app.notice_outside_changes();
    assert!(drain(&mut rx).is_empty());

    // External write is detected by notice_outside_changes
    std::thread::sleep(Duration::from_millis(25));
    other
        .add_github(GithubBoard {
            title: "External Repo".into(),
            owner: "octocat".into(),
            repo: "hello-world".into(),
            ..Default::default()
        })
        .unwrap();
    assert!(drain(&mut rx).is_empty());
    app.notice_outside_changes();
    assert_eq!(drain(&mut rx), [("boards".to_string(), None)]);
    app.notice_outside_changes();
    assert!(drain(&mut rx).is_empty());

    // External deletion is detected
    fs::remove_file(tmp.0.join("github.json")).unwrap();
    app.notice_outside_changes();
    assert_eq!(drain(&mut rx), [("boards".to_string(), None)]);
}

// =========================================================================
// F18: Rust Transfer (`transfer.rs`) — Plain PAT Stripping & Encrypted PAT
// =========================================================================

#[test]
fn plain_github_export_strips_pat_and_roundtrips() {
    let secret = "ghp_secret_token_999";
    let custom_cols = vec![
        GithubColumn {
            name: "Backlog".into(),
            kind: "open".into(),
            label: String::new(),
        },
        GithubColumn {
            name: "Active".into(),
            kind: "label".into(),
            label: "state:active".into(),
        },
        GithubColumn {
            name: "Closed".into(),
            kind: "closed".into(),
            label: String::new(),
        },
    ];
    let board = GithubBoard {
        id: "gh-12345678".into(),
        title: "My Repo".into(),
        owner: "whlshy".into(),
        repo: "SAF_Kanban".into(),
        token: secret.into(),
        columns: custom_cols.clone(),
        closed_limit: 80,
        sort_by: "created".into(),
        ..Default::default()
    };

    let plain = export_github_json(std::slice::from_ref(&board), None).unwrap();
    assert!(
        !plain.contains(secret),
        "PAT leaked in plain export: {plain}"
    );

    let raw: Value = serde_json::from_str(&plain).unwrap();
    assert_eq!(raw["app"], "saf-kanban");
    assert_eq!(raw["version"], 1);
    assert!(raw["exportedAt"].is_string());
    assert_eq!(raw["boards"][0]["type"], "github");
    assert_eq!(raw["boards"][0]["token"], "");
    assert_eq!(raw["boards"][0]["owner"], "whlshy");
    assert_eq!(raw["boards"][0]["repo"], "SAF_Kanban");
    assert_eq!(raw["boards"][0]["closedLimit"], 80);
    assert_eq!(raw["boards"][0]["sortBy"], "created");
    assert_eq!(raw["boards"][0]["columns"].as_array().unwrap().len(), 3);

    // export_settings_json with password=None also strips PAT
    let plain_settings = export_settings_json(&[], std::slice::from_ref(&board), None).unwrap();
    assert!(!plain_settings.contains(secret));

    // Roundtrip parse_import_payload
    let ImportedPayload::Settings(settings) = parse_import_payload(&plain).unwrap() else {
        panic!("expected Settings payload");
    };
    assert!(settings.sheets.is_empty());
    assert_eq!(settings.github.len(), 1);
    assert_eq!(settings.github[0].id, "");
    assert_eq!(settings.github[0].token, "");
    assert_eq!(settings.github[0].title, "My Repo");
    assert_eq!(settings.github[0].owner, "whlshy");
    assert_eq!(settings.github[0].repo, "SAF_Kanban");
    assert_eq!(settings.github[0].columns, custom_cols);
    assert_eq!(settings.github[0].closed_limit, 80);
    assert_eq!(settings.github[0].sort_by, "created");

    // Empty exports return Err
    assert!(export_github_json(&[], None).is_err());
    assert!(export_settings_json(&[], &[], None).is_err());
}

#[test]
fn encrypted_github_export_preserves_pat_and_matches_web_crypto_params() {
    let secret = "ghp_encrypted_secret_token_999";
    let password = "correct-horse-battery";
    let board = GithubBoard {
        id: "gh-abcdef12".into(),
        title: "Private Repo".into(),
        owner: "whlshy".into(),
        repo: "SAF_Kanban".into(),
        token: secret.into(),
        closed_limit: 25,
        sort_by: "number".into(),
        ..Default::default()
    };

    // Short password rejected without plaintext fallback
    let err_short = export_github_json(std::slice::from_ref(&board), Some("short")).unwrap_err();
    assert!(err_short.contains('8'), "{err_short}");
    assert!(!err_short.contains(secret));
    assert!(export_settings_json(&[], std::slice::from_ref(&board), Some("")).is_err());

    // Valid encrypted export hides secret & metadata and matches Web Crypto parameters
    let enc = export_github_json(std::slice::from_ref(&board), Some(password)).unwrap();
    assert!(!enc.contains(secret));
    assert!(!enc.contains("SAF_Kanban"));
    assert!(!enc.contains("Private Repo"));

    let raw: Value = serde_json::from_str(&enc).unwrap();
    assert_eq!(raw["app"], "saf-kanban");
    assert_eq!(raw["version"], 1);
    assert_eq!(raw["encryption"]["kdf"], "PBKDF2-SHA256");
    assert_eq!(raw["encryption"]["iterations"], PBKDF2_ITERATIONS);
    assert_eq!(raw["encryption"]["cipher"], "AES-GCM");
    let salt_bytes = BASE64
        .decode(raw["encryption"]["salt"].as_str().unwrap())
        .unwrap();
    let iv_bytes = BASE64
        .decode(raw["encryption"]["iv"].as_str().unwrap())
        .unwrap();
    assert_eq!(salt_bytes.len(), 16);
    assert_eq!(iv_bytes.len(), 12);
    assert!(!raw["data"].as_str().unwrap().is_empty());

    let ImportedPayload::Encrypted { encryption, data } = parse_import_payload(&enc).unwrap()
    else {
        panic!("expected Encrypted payload");
    };

    // Wrong password fails cleanly without leaking secrets
    let wrong_err = decrypt_import_payload(&encryption, &data, "wrong-password").unwrap_err();
    assert!(wrong_err.contains("Wrong password"), "{wrong_err}");
    assert!(!wrong_err.contains(secret));

    // Right password restores PAT intact
    let ImportedPayload::Settings(settings) =
        decrypt_import_payload(&encryption, &data, password).unwrap()
    else {
        panic!("expected decrypted Settings payload");
    };
    assert_eq!(settings.github.len(), 1);
    assert_eq!(settings.github[0].token, secret);
    assert_eq!(settings.github[0].closed_limit, 25);
    assert_eq!(settings.github[0].sort_by, "number");
}

#[test]
fn mixed_sheet_and_github_export_import_plain_and_encrypted() {
    let sheet = SheetBoard {
        id: "default".into(),
        title: "Team Sheet".into(),
        sheet_id: "SHEET_123".into(),
        script_id: "SCRIPT_SECRET_ABC".into(),
        user_key: "alice".into(),
        jira_link: "https://jira.example/browse/".into(),
    };
    let gh = GithubBoard {
        id: "gh-11112222".into(),
        title: "Team GitHub".into(),
        owner: "whlshy".into(),
        repo: "SAF_Kanban".into(),
        token: "ghp_mixed_secret_777".into(),
        ..Default::default()
    };

    // Plain mixed export: sheet omits "type", github has "type": "github" & stripped token
    let plain = export_settings_json(
        std::slice::from_ref(&sheet),
        std::slice::from_ref(&gh),
        None,
    )
    .unwrap();
    assert!(!plain.contains("ghp_mixed_secret_777"));
    let raw: Value = serde_json::from_str(&plain).unwrap();
    assert!(raw["boards"][0].get("type").is_none());
    assert_eq!(raw["boards"][1]["type"], "github");
    assert_eq!(raw["boards"][1]["token"], "");

    let ImportedPayload::Settings(parsed) = parse_import_payload(&plain).unwrap() else {
        panic!("expected Settings");
    };
    assert_eq!(parsed.sheets.len(), 1);
    assert_eq!(parsed.github.len(), 1);
    assert_eq!(parsed.sheets[0].script_id, "SCRIPT_SECRET_ABC");
    assert_eq!(parsed.github[0].token, "");

    // Encrypted mixed export: hides both script_id and PAT, restores both on decrypt
    let enc = export_settings_json(
        std::slice::from_ref(&sheet),
        std::slice::from_ref(&gh),
        Some("mixed-passphrase"),
    )
    .unwrap();
    assert!(!enc.contains("SCRIPT_SECRET_ABC"));
    assert!(!enc.contains("ghp_mixed_secret_777"));

    let ImportedPayload::Encrypted { encryption, data } = parse_import_payload(&enc).unwrap()
    else {
        panic!("expected Encrypted");
    };
    let ImportedPayload::Settings(restored) =
        decrypt_import_payload(&encryption, &data, "mixed-passphrase").unwrap()
    else {
        panic!("expected Settings");
    };
    assert_eq!(restored.sheets.len(), 1);
    assert_eq!(restored.github.len(), 1);
    assert_eq!(restored.sheets[0].script_id, "SCRIPT_SECRET_ABC");
    assert_eq!(restored.github[0].token, "ghp_mixed_secret_777");
}

#[test]
fn import_normalization_untrusted_fields_and_unknown_types() {
    let payload = json!({
        "app": "saf-kanban",
        "version": 1,
        "exportedAt": "2026-11-28T00:00:00.000Z",
        "boards": [
            {
                "title": "Legacy Sheet",
                "sheetId": "S1",
                "scriptId": "SC1"
            },
            {
                "type": "sheet",
                "title": "Explicit Sheet",
                "sheetId": "S2",
                "scriptId": "SC2"
            },
            {
                "type": "github",
                "title": "GitHub Defaulted",
                "owner": "",
                "repo": "https://github.com/whlshy/SAF_Kanban",
                "apiBase": "https://evil.example/v3",
                "columns": [],
                "sortBy": "bogus"
            },
            {
                "type": "github",
                "owner": "org",
                "repo": "zero",
                "closedLimit": 0,
                "sortBy": "created"
            },
            {
                "type": "github",
                "owner": "org",
                "repo": "neg",
                "closedLimit": -10
            },
            {
                "type": "github",
                "owner": "org",
                "repo": "huge",
                "closedLimit": 999,
                "sortBy": "number"
            },
            {
                "type": "github",
                "owner": "org",
                "repo": "ok",
                "closedLimit": 75
            },
            {
                "type": "unknown_future_source",
                "title": "Ignored"
            }
        ]
    })
    .to_string();

    let ImportedPayload::Settings(settings) = parse_import_payload(&payload).unwrap() else {
        panic!("expected Settings");
    };
    assert_eq!(settings.sheets.len(), 2);
    assert_eq!(settings.sheets[0].title, "Legacy Sheet");
    assert_eq!(settings.sheets[1].title, "Explicit Sheet");

    assert_eq!(settings.github.len(), 5);
    assert_eq!(settings.github[0].owner, "whlshy");
    assert_eq!(settings.github[0].repo, "SAF_Kanban");
    assert_eq!(settings.github[0].columns, default_github_columns());
    assert_eq!(settings.github[0].closed_limit, 50);
    assert_eq!(settings.github[0].sort_by, "updated");
    let serialized = serde_json::to_string(&settings.github[0]).unwrap();
    assert!(!serialized.contains("apiBase"));
    assert!(!serialized.contains("evil.example"));

    assert_eq!(settings.github[1].closed_limit, 1);
    assert_eq!(settings.github[1].sort_by, "created");
    assert_eq!(settings.github[2].closed_limit, 1);
    assert_eq!(settings.github[3].closed_limit, 200);
    assert_eq!(settings.github[3].sort_by, "number");
    assert_eq!(settings.github[4].closed_limit, 75);

    // Unknown board type alone fails with "contains no boards"
    let only_unknown = json!({
        "app": "saf-kanban",
        "version": 1,
        "boards": [{ "type": "unknown", "title": "X" }]
    })
    .to_string();
    let err = parse_import_payload(&only_unknown).unwrap_err();
    assert_eq!(err, "This export file contains no boards.");
}

#[test]
fn corrupt_tampered_nested_encrypted_and_web_crypto_interop() {
    // Web Crypto AES-256-GCM + PBKDF2-SHA256 vector (16-byte salt, 12-byte IV, 128-bit tag appended)
    let inner_json = json!({
        "app": "saf-kanban",
        "version": 1,
        "exportedAt": "2026-11-28T00:00:00.000Z",
        "boards": [{
            "type": "github",
            "title": "Interop",
            "owner": "whlshy",
            "repo": "SAF_Kanban",
            "token": "ghp_interop_secret",
            "columns": default_github_columns(),
            "closedLimit": 50,
            "sortBy": "updated"
        }]
    })
    .to_string();
    let (enc, data) = synthetic_encrypted_envelope(&inner_json, "interop-pass", 1_000);
    let decrypted_text = decrypt_text(&enc, &data, "interop-pass").unwrap();
    assert_eq!(decrypted_text, inner_json);

    // Wrong password
    assert!(decrypt_text(&enc, &data, "bad-password").is_err());

    // Tampered ciphertext byte
    let mut ct_bytes = BASE64.decode(&data).unwrap();
    ct_bytes[0] ^= 0xFF;
    let tampered = BASE64.encode(ct_bytes);
    assert!(decrypt_text(&enc, &tampered, "interop-pass").is_err());

    // Corrupt Base64 in salt / iv / data
    let bad_salt = EncryptionParams {
        salt: "!!!not-b64!!!".into(),
        ..enc.clone()
    };
    assert!(decrypt_text(&bad_salt, &data, "interop-pass").is_err());

    let bad_iv_b64 = EncryptionParams {
        iv: "!!!not-b64!!!".into(),
        ..enc.clone()
    };
    assert!(decrypt_text(&bad_iv_b64, &data, "interop-pass").is_err());
    assert!(decrypt_text(&enc, "!!!not-b64!!!", "interop-pass").is_err());

    // Wrong IV length (16 bytes instead of 12)
    let bad_iv_len = EncryptionParams {
        iv: BASE64.encode([0u8; 16]),
        ..enc.clone()
    };
    assert!(decrypt_text(&bad_iv_len, &data, "interop-pass").is_err());

    // Unsupported KDF / cipher / iteration bounds
    let bad_kdf = EncryptionParams {
        kdf: "PBKDF2-SHA1".into(),
        ..enc.clone()
    };
    assert!(decrypt_text(&bad_kdf, &data, "interop-pass").is_err());

    let bad_cipher = EncryptionParams {
        cipher: "AES-CBC".into(),
        ..enc.clone()
    };
    assert!(decrypt_text(&bad_cipher, &data, "interop-pass").is_err());

    let zero_iter = EncryptionParams {
        iterations: 0,
        ..enc.clone()
    };
    assert!(decrypt_text(&zero_iter, &data, "interop-pass").is_err());

    let huge_iter = EncryptionParams {
        iterations: 10_000_001,
        ..enc.clone()
    };
    assert!(decrypt_text(&huge_iter, &data, "interop-pass").is_err());

    // Nested encrypted payload is rejected by decrypt_import_payload
    let inner_enc = json!({
        "app": "saf-kanban",
        "version": 1,
        "encryption": enc,
        "data": data
    })
    .to_string();
    let (outer_enc, outer_data) = synthetic_encrypted_envelope(&inner_enc, "outer-pass", 1_000);
    let nested_err = decrypt_import_payload(&outer_enc, &outer_data, "outer-pass").unwrap_err();
    assert_eq!(nested_err, "Nested encrypted files are not supported.");
}

#[test]
fn legacy_parse_import_file_keeps_sheet_compat_and_rejects_github_only() {
    let sheet = SheetBoard {
        id: "default".into(),
        title: "Sheet One".into(),
        sheet_id: "SID".into(),
        script_id: "SCID".into(),
        user_key: "u".into(),
        jira_link: String::new(),
    };
    let sheet_json = export_sheets_json(&[sheet], None).unwrap();
    let ImportedFile::Sheets(sheets) = parse_import_file(&sheet_json).unwrap() else {
        panic!("expected ImportedFile::Sheets");
    };
    assert_eq!(sheets.len(), 1);
    assert_eq!(sheets[0].title, "Sheet One");

    let gh = GithubBoard {
        owner: "whlshy".into(),
        repo: "SAF_Kanban".into(),
        ..Default::default()
    };
    let gh_json = export_github_json(&[gh], None).unwrap();
    let err = parse_import_file(&gh_json).unwrap_err();
    assert_eq!(err, "This export file contains only GitHub boards.");
}
