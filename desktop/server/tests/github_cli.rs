//! End-to-end tests for `saf-kanban-cli` GitHub Issues board support against an
//! in-process stateful mock GitHub REST API v3 server.

use std::collections::HashMap;
use std::process::Command;
use std::sync::{Arc, Mutex};

use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::IntoResponse;
use axum::routing::get;
use axum::{Json, Router};
use serde_json::{json, Value};
use std::path::{Path as StdPath, PathBuf};

struct TempDir(PathBuf);
impl TempDir {
    fn new() -> std::io::Result<Self> {
        let dir = std::env::temp_dir().join(format!(
            "saf-kanban-gh-cli-{}",
            uuid::Uuid::new_v4().simple()
        ));
        std::fs::create_dir_all(&dir)?;
        Ok(Self(dir))
    }
    fn path(&self) -> &StdPath {
        &self.0
    }
}
impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[derive(Clone, Default)]
struct MockGithub {
    inner: Arc<Mutex<MockState>>,
}

struct MockState {
    expected_token: String,
    next_number: u64,
    issues: Vec<Value>,
    labels: Vec<(String, String)>,
    assignees: Vec<String>,
}

impl Default for MockState {
    fn default() -> Self {
        Self {
            expected_token: "ghp_super_secret_test_token_12345".to_string(),
            next_number: 10,
            issues: vec![
                json!({
                    "number": 1,
                    "title": "Open bug in Todo",
                    "body": "Repro steps",
                    "state": "open",
                    "state_reason": null,
                    "html_url": "https://github.com/acme/demo/issues/1",
                    "created_at": "2026-11-20T10:00:00Z",
                    "updated_at": "2026-11-25T10:00:00Z",
                    "closed_at": null,
                    "labels": [{ "name": "bug", "color": "d73a4a" }],
                    "assignees": [{ "login": "alice" }, { "login": "bob" }]
                }),
                json!({
                    "number": 2,
                    "title": "In progress task",
                    "body": null,
                    "state": "open",
                    "state_reason": null,
                    "html_url": "https://github.com/acme/demo/issues/2",
                    "created_at": "2026-11-21T10:00:00Z",
                    "updated_at": "2026-11-26T10:00:00Z",
                    "closed_at": null,
                    "labels": [
                        { "name": "status:in-progress", "color": "0e8a16" },
                        { "name": "feature", "color": "0075ca" }
                    ],
                    "assignees": [{ "login": "alice" }]
                }),
                // Pull request mixed into /issues response: MUST be filtered out!
                json!({
                    "number": 3,
                    "title": "PR that must be filtered",
                    "body": "Pull request body",
                    "state": "open",
                    "state_reason": null,
                    "html_url": "https://github.com/acme/demo/pull/3",
                    "created_at": "2026-11-22T10:00:00Z",
                    "updated_at": "2026-11-26T12:00:00Z",
                    "closed_at": null,
                    "labels": [],
                    "assignees": [],
                    "pull_request": { "url": "https://api.github.com/repos/acme/demo/pulls/3" }
                }),
                json!({
                    "number": 4,
                    "title": "Shipped feature",
                    "body": "Done!",
                    "state": "closed",
                    "state_reason": "completed",
                    "html_url": "https://github.com/acme/demo/issues/4",
                    "created_at": "2026-11-18T10:00:00Z",
                    "updated_at": "2026-11-24T10:00:00Z",
                    "closed_at": "2026-11-24T10:00:00Z",
                    "labels": [{ "name": "feature", "color": "0075ca" }],
                    "assignees": [{ "login": "bob" }]
                }),
            ],
            labels: vec![
                ("bug".to_string(), "d73a4a".to_string()),
                ("feature".to_string(), "0075ca".to_string()),
                ("unused".to_string(), "cccccc".to_string()),
                ("status:in-progress".to_string(), "0e8a16".to_string()),
                ("status:review".to_string(), "fbca04".to_string()),
            ],
            assignees: vec!["alice".to_string(), "bob".to_string(), "carol".to_string()],
        }
    }
}

fn check_auth(headers: &HeaderMap, expected: &str) -> bool {
    let Some(val) = headers.get("authorization").and_then(|v| v.to_str().ok()) else {
        return false;
    };
    val == format!("Bearer {expected}")
}

async fn get_repo(State(mock): State<MockGithub>, headers: HeaderMap) -> impl IntoResponse {
    assert!(
        headers.get("user-agent").is_some(),
        "GitHub requests must send User-Agent"
    );
    let _st = mock.inner.lock().unwrap();
    (
        StatusCode::OK,
        Json(json!({
            "full_name": "acme/demo",
            "private": false,
            "has_issues": true
        })),
    )
}

async fn list_issues(
    State(mock): State<MockGithub>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let st = mock.inner.lock().unwrap();
    let wanted = params.get("state").map(String::as_str).unwrap_or("open");
    let items: Vec<Value> = st
        .issues
        .iter()
        .filter(|i| wanted == "all" || i["state"].as_str() == Some(wanted))
        .cloned()
        .collect();
    (StatusCode::OK, Json(Value::Array(items)))
}

async fn get_issue(
    State(mock): State<MockGithub>,
    Path((_owner, _repo, number)): Path<(String, String, u64)>,
) -> impl IntoResponse {
    let st = mock.inner.lock().unwrap();
    match st
        .issues
        .iter()
        .find(|i| i["number"].as_u64() == Some(number))
    {
        Some(issue) => (StatusCode::OK, Json(issue.clone())),
        None => (
            StatusCode::NOT_FOUND,
            Json(json!({ "message": "Not Found" })),
        ),
    }
}

async fn create_issue(
    State(mock): State<MockGithub>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> impl IntoResponse {
    let mut st = mock.inner.lock().unwrap();
    if !check_auth(&headers, &st.expected_token) {
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "message": "Bad credentials" })),
        );
    }
    let number = st.next_number;
    st.next_number += 1;
    let labels: Vec<Value> = body["labels"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|v| v.as_str().map(str::to_string))
        .map(|name| {
            let color = st
                .labels
                .iter()
                .find(|(n, _)| n.eq_ignore_ascii_case(&name))
                .map(|(_, c)| c.clone())
                .unwrap_or_else(|| "ededed".to_string());
            json!({ "name": name, "color": color })
        })
        .collect();
    let assignees: Vec<Value> = body["assignees"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|v| v.as_str().map(|login| json!({ "login": login })))
        .collect();
    let issue = json!({
        "number": number,
        "title": body["title"].as_str().unwrap_or(""),
        "body": body["body"].as_str().unwrap_or(""),
        "state": "open",
        "state_reason": null,
        "html_url": format!("https://github.com/acme/demo/issues/{number}"),
        "created_at": "2026-11-28T10:00:00Z",
        "updated_at": "2026-11-28T10:00:00Z",
        "closed_at": null,
        "labels": labels,
        "assignees": assignees,
    });
    st.issues.push(issue.clone());
    (StatusCode::CREATED, Json(issue))
}

async fn patch_issue(
    State(mock): State<MockGithub>,
    headers: HeaderMap,
    Path((_owner, _repo, number)): Path<(String, String, u64)>,
    Json(body): Json<Value>,
) -> impl IntoResponse {
    let mut st = mock.inner.lock().unwrap();
    if !check_auth(&headers, &st.expected_token) {
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "message": "Bad credentials" })),
        );
    }
    let label_lookup = st.labels.clone();
    let Some(issue) = st
        .issues
        .iter_mut()
        .find(|i| i["number"].as_u64() == Some(number))
    else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "message": "Not Found" })),
        );
    };
    if let Some(title) = body.get("title") {
        issue["title"] = title.clone();
    }
    if let Some(desc) = body.get("body") {
        issue["body"] = desc.clone();
    }
    if let Some(state) = body.get("state").and_then(Value::as_str) {
        issue["state"] = json!(state);
        if state == "closed" {
            issue["closed_at"] = json!("2026-11-28T11:00:00Z");
        } else {
            issue["closed_at"] = Value::Null;
        }
    }
    if let Some(reason) = body.get("state_reason") {
        issue["state_reason"] = reason.clone();
    }
    if let Some(assignees) = body.get("assignees").and_then(Value::as_array) {
        let mapped: Vec<Value> = assignees
            .iter()
            .filter_map(|v| v.as_str().map(|login| json!({ "login": login })))
            .collect();
        issue["assignees"] = Value::Array(mapped);
    }
    if let Some(labels) = body.get("labels").and_then(Value::as_array) {
        let mapped: Vec<Value> = labels
            .iter()
            .filter_map(|v| v.as_str().map(str::to_string))
            .map(|name| {
                let color = label_lookup
                    .iter()
                    .find(|(n, _)| n.eq_ignore_ascii_case(&name))
                    .map(|(_, c)| c.clone())
                    .unwrap_or_else(|| "ededed".to_string());
                json!({ "name": name, "color": color })
            })
            .collect();
        issue["labels"] = Value::Array(mapped);
    }
    issue["updated_at"] = json!("2026-11-28T11:30:00Z");
    (StatusCode::OK, Json(issue.clone()))
}

async fn list_assignees(State(mock): State<MockGithub>) -> impl IntoResponse {
    let st = mock.inner.lock().unwrap();
    let users: Vec<Value> = st
        .assignees
        .iter()
        .map(|login| json!({ "login": login }))
        .collect();
    (StatusCode::OK, Json(Value::Array(users)))
}

async fn list_labels(State(mock): State<MockGithub>) -> impl IntoResponse {
    let st = mock.inner.lock().unwrap();
    let labels: Vec<Value> = st
        .labels
        .iter()
        .map(|(name, color)| json!({ "name": name, "color": color }))
        .collect();
    (StatusCode::OK, Json(Value::Array(labels)))
}

async fn create_label(
    State(mock): State<MockGithub>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> impl IntoResponse {
    let mut st = mock.inner.lock().unwrap();
    if !check_auth(&headers, &st.expected_token) {
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "message": "Bad credentials" })),
        );
    }
    let name = body["name"].as_str().unwrap_or("").to_string();
    let color = body["color"].as_str().unwrap_or("2563eb").to_string();
    st.labels.push((name.clone(), color.clone()));
    (
        StatusCode::CREATED,
        Json(json!({ "name": name, "color": color })),
    )
}

async fn patch_label(
    State(mock): State<MockGithub>,
    headers: HeaderMap,
    Path((_owner, _repo, old_name)): Path<(String, String, String)>,
    Json(body): Json<Value>,
) -> impl IntoResponse {
    let mut st = mock.inner.lock().unwrap();
    if !check_auth(&headers, &st.expected_token) {
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "message": "Bad credentials" })),
        );
    }
    let new_name = body["new_name"].as_str().unwrap_or(&old_name).to_string();
    let new_color = body["color"].as_str().unwrap_or("2563eb").to_string();
    for (name, color) in &mut st.labels {
        if name.eq_ignore_ascii_case(&old_name) {
            *name = new_name.clone();
            *color = new_color.clone();
        }
    }
    for issue in &mut st.issues {
        if let Some(arr) = issue["labels"].as_array_mut() {
            for label in arr {
                if label["name"]
                    .as_str()
                    .is_some_and(|n| n.eq_ignore_ascii_case(&old_name))
                {
                    label["name"] = json!(new_name);
                    label["color"] = json!(new_color);
                }
            }
        }
    }
    (
        StatusCode::OK,
        Json(json!({ "name": new_name, "color": new_color })),
    )
}

async fn delete_label(
    State(mock): State<MockGithub>,
    headers: HeaderMap,
    Path((_owner, _repo, target)): Path<(String, String, String)>,
) -> impl IntoResponse {
    let mut st = mock.inner.lock().unwrap();
    if !check_auth(&headers, &st.expected_token) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    st.labels
        .retain(|(name, _)| !name.eq_ignore_ascii_case(&target));
    StatusCode::NO_CONTENT.into_response()
}

async fn spawn_mock_github() -> (String, MockGithub) {
    let mock = MockGithub::default();
    let app = Router::new()
        .route("/repos/{owner}/{repo}", get(get_repo))
        .route(
            "/repos/{owner}/{repo}/issues",
            get(list_issues).post(create_issue),
        )
        .route(
            "/repos/{owner}/{repo}/issues/{number}",
            get(get_issue).patch(patch_issue),
        )
        .route("/repos/{owner}/{repo}/assignees", get(list_assignees))
        .route(
            "/repos/{owner}/{repo}/labels",
            get(list_labels).post(create_label),
        )
        .route(
            "/repos/{owner}/{repo}/labels/{name}",
            axum::routing::patch(patch_label).delete(delete_label),
        )
        .with_state(mock.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    (format!("http://{addr}"), mock)
}

fn cli(data_dir: &std::path::Path, api_base: &str, args: &[&str]) -> (bool, String, String) {
    let out = Command::new(env!("CARGO_BIN_EXE_saf-kanban-cli"))
        .arg("--data-dir")
        .arg(data_dir)
        .args(args)
        .env("SAF_KANBAN_GITHUB_API_BASE", api_base)
        .output()
        .expect("run saf-kanban-cli");
    (
        out.status.success(),
        String::from_utf8_lossy(&out.stdout).to_string(),
        String::from_utf8_lossy(&out.stderr).to_string(),
    )
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn github_cli_end_to_end_crud_redaction_and_export_import() {
    let (api_base, _mock) = spawn_mock_github().await;
    let dir = TempDir::new().unwrap();
    let secret = "ghp_super_secret_test_token_12345";

    // 1. Create GitHub board (via URL) with token; verify PAT is NEVER printed!
    let (ok, out, err) = cli(
        dir.path(),
        &api_base,
        &[
            "new-board",
            "Acme Repo",
            "--repo",
            "https://github.com/acme/demo",
            "--token",
            secret,
            "--json",
        ],
    );
    assert!(ok, "new-board failed: {err}");
    assert!(!out.contains(secret), "token leaked in new-board output!");
    let created: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(created["type"], "github");
    assert_eq!(created["owner"], "acme");
    assert_eq!(created["repo"], "demo");
    assert_eq!(created["hasToken"], true);
    assert!(created.get("token").is_none());

    // 2. `boards --json` lists it without leaking token
    let (ok, out, err) = cli(dir.path(), &api_base, &["boards", "--json"]);
    assert!(ok, "boards failed: {err}");
    assert!(!out.contains(secret), "token leaked in boards output!");

    // 3. `board` classifies open/label/closed, strips status labels, filters out PR #3
    let (ok, out, err) = cli(dir.path(), &api_base, &["board", "Acme Repo", "--json"]);
    assert!(ok, "board failed: {err}");
    let board: Value = serde_json::from_str(&out).unwrap();
    let cols = board["columns"].as_array().unwrap();
    assert_eq!(cols[0]["name"], "Todo");
    assert_eq!(cols[0]["tasks"].as_array().unwrap().len(), 1);
    assert_eq!(cols[0]["tasks"][0]["issueId"], "#1");
    assert_eq!(cols[0]["tasks"][0]["assignees"], json!(["alice", "bob"]));
    assert_eq!(cols[1]["name"], "In Progress");
    assert_eq!(cols[1]["tasks"][0]["id"], "2");
    // Status label `status:in-progress` must be stripped from visible task labels & board labels!
    assert_eq!(cols[1]["tasks"][0]["labels"], json!(["feature"]));
    assert_eq!(cols[3]["name"], "Done");
    assert_eq!(cols[3]["tasks"][0]["id"], "4");

    // 4. Reject --priority on GitHub boards
    let (ok, _out, err) = cli(
        dir.path(),
        &api_base,
        &["add", "Acme Repo", "Bad task", "--priority", "high"],
    );
    assert!(!ok);
    assert!(err.contains("Priority"));

    // 5. `add` with multi-assignees + labels + column
    let (ok, out, err) = cli(
        dir.path(),
        &api_base,
        &[
            "add",
            "Acme Repo",
            "New CLI Issue",
            "--column",
            "In Review",
            "--assignees",
            "alice,carol",
            "--labels",
            "bug",
            "--description",
            "Initial line",
            "--json",
        ],
    );
    assert!(ok, "add failed: {err}");
    let added: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(added["id"], "10");
    assert_eq!(added["issueId"], "#10");
    assert_eq!(added["column"], "In Review");
    assert_eq!(added["assignees"], json!(["alice", "carol"]));
    assert_eq!(added["labels"], json!(["bug"]));

    // 6. `edit` with --append-description, --add-assignee, --remove-assignee
    let (ok, out, err) = cli(
        dir.path(),
        &api_base,
        &[
            "edit",
            "Acme Repo",
            "#10",
            "--append-description",
            "Second paragraph",
            "--add-assignee",
            "bob",
            "--remove-assignee",
            "alice",
            "--json",
        ],
    );
    assert!(ok, "edit failed: {err}");
    let edited: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(edited["description"], "Initial line\n\nSecond paragraph");
    assert_eq!(edited["assignees"], json!(["carol", "bob"]));

    // 7. `move` to Done (closes as completed), then back to Todo (reopens)
    let (ok, out, err) = cli(
        dir.path(),
        &api_base,
        &["move", "Acme Repo", "10", "Done", "--json"],
    );
    assert!(ok, "move to Done failed: {err}");
    let moved_done: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(moved_done["column"], "Done");

    let (ok, out, err) = cli(
        dir.path(),
        &api_base,
        &["move", "Acme Repo", "10", "Todo", "--json"],
    );
    assert!(ok, "move to Todo failed: {err}");
    let moved_todo: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(moved_todo["column"], "Todo");

    // 8. `delete` closes as not_planned -> appears in `deleted` -> `reopen` puts back in Todo
    let (ok, out, err) = cli(
        dir.path(),
        &api_base,
        &["delete", "Acme Repo", "10", "--json"],
    );
    assert!(ok, "delete failed: {err}");
    let deleted_res: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(deleted_res["stateReason"], "not_planned");

    let (ok, out, err) = cli(dir.path(), &api_base, &["deleted", "Acme Repo", "--json"]);
    assert!(ok, "deleted list failed: {err}");
    let closed_list: Value = serde_json::from_str(&out).unwrap();
    assert!(closed_list
        .as_array()
        .unwrap()
        .iter()
        .any(|item| item["id"] == "10" && item["stateReason"] == "not_planned"));

    let (ok, out, err) = cli(
        dir.path(),
        &api_base,
        &["reopen", "Acme Repo", "10", "--json"],
    );
    assert!(ok, "reopen failed: {err}");
    let reopened: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(reopened["column"], "Todo");

    // 9. `edit-board --labels` protects in-use label `bug` from deletion, allows removing `unused`
    let (ok, _out, err) = cli(
        dir.path(),
        &api_base,
        &["edit-board", "Acme Repo", "--labels", "feature:0075ca"],
    );
    assert!(!ok);
    assert!(err.contains("LABEL_IN_USE"));

    let (ok, out, err) = cli(
        dir.path(),
        &api_base,
        &[
            "edit-board",
            "Acme Repo",
            "--labels",
            "bug:d73a4a,feature:0075ca,docs:16a34a",
            "--json",
        ],
    );
    assert!(ok, "edit-board labels failed: {err}");
    assert!(!out.contains(secret));

    // 10. Plain export strips PAT; encrypted export preserves PAT
    let plain_path = dir.path().join("plain.json");
    let enc_path = dir.path().join("enc.json");
    let (ok, _, err) = cli(
        dir.path(),
        &api_base,
        &["export", "--github", "--out", plain_path.to_str().unwrap()],
    );
    assert!(ok, "plain export failed: {err}");
    let plain_text = std::fs::read_to_string(&plain_path).unwrap();
    assert!(!plain_text.contains(secret), "plain export MUST strip PAT!");

    let (ok, _, err) = cli(
        dir.path(),
        &api_base,
        &[
            "export",
            "--github",
            "--password",
            "strongpass123",
            "--out",
            enc_path.to_str().unwrap(),
        ],
    );
    assert!(ok, "encrypted export failed: {err}");
    let enc_text = std::fs::read_to_string(&enc_path).unwrap();
    assert!(!enc_text.contains(secret));

    let dir2 = TempDir::new().unwrap();
    let (ok, out, err) = cli(
        dir2.path(),
        &api_base,
        &[
            "import",
            enc_path.to_str().unwrap(),
            "--password",
            "strongpass123",
            "--json",
        ],
    );
    assert!(ok, "encrypted import failed: {err}");
    assert!(
        !out.contains(secret),
        "import output must never print token!"
    );
    let imported: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(imported["boards"][0]["hasToken"], true);

    // 11. Read-only GitHub board (no token) reads fine but blocks writes
    let (ok, _, err) = cli(
        dir.path(),
        &api_base,
        &["new-board", "Public RO", "--repo", "acme/demo"],
    );
    assert!(ok, "read-only new-board failed: {err}");
    let (ok, _, err) = cli(dir.path(), &api_base, &["board", "Public RO"]);
    assert!(ok, "read-only board read failed: {err}");
    let (ok, _, err) = cli(dir.path(), &api_base, &["add", "Public RO", "Blocked"]);
    assert!(!ok);
    assert!(err.contains("read-only"));
}
