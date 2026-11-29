//! Client for GitHub Issues boards (`type: "github"`) via GitHub REST API v3.
//!
//! Uses `ureq` synchronously for `saf-kanban-cli`, mirroring `sheet.rs`.
//! Respects `SAF_KANBAN_GITHUB_API_BASE` for local mock testing (never read
//! from untrusted board files or export JSON).

use std::collections::{HashMap, HashSet};
use std::time::Duration;

use serde::Deserialize;
use serde_json::{json, Map, Value};

use crate::model::{GithubBoard, GithubColumn, LabelDef};
use crate::store::{normalize_github_columns, parse_time_bound};

const DEFAULT_API_BASE: &str = "https://api.github.com";
const GITHUB_API_VERSION: &str = "2022-11-28";
const GITHUB_ACCEPT: &str = "application/vnd.github+json";

#[derive(Debug, Clone)]
pub struct RepoInfo {
    pub full_name: String,
    pub private: bool,
    pub has_issues: bool,
}

#[derive(Debug, Clone)]
pub struct GithubTask {
    pub id: String,
    pub number: u64,
    pub title: String,
    pub issue_id: String,
    pub issue_url: String,
    pub des: String,
    pub column: String,
    pub assignees: Vec<String>,
    pub labels: Vec<String>,
    pub created_at: String,
    pub moved_at: String,
    pub updated_at: String,
    pub state: String,
    pub state_reason: String,
}

#[derive(Debug, Clone)]
pub struct GithubClosedTask {
    pub id: String,
    pub number: u64,
    pub title: String,
    pub issue_id: String,
    pub issue_url: String,
    pub des: String,
    pub column: String,
    pub assignees: Vec<String>,
    pub labels: Vec<String>,
    pub deleted_at: String,
    pub created_at: String,
    pub moved_at: String,
    pub state_reason: String,
}

#[derive(Debug, Clone, Default)]
pub struct GithubSnapshot {
    pub columns: Vec<String>,
    pub users: Vec<String>,
    pub labels: Vec<LabelDef>,
    pub tasks: Vec<GithubTask>,
}

pub struct GithubTaskFilter<'a> {
    pub column: Option<&'a str>,
    pub assignee: Option<&'a str>,
    pub label: Option<&'a str>,
    pub query: Option<&'a str>,
    pub since: Option<&'a str>,
    pub until: Option<&'a str>,
    pub limit: Option<usize>,
}

pub struct GithubTaskCreate<'a> {
    pub title: &'a str,
    pub column: Option<&'a str>,
    pub assignees: Vec<String>,
    pub des: Option<&'a str>,
    pub labels: Option<Vec<String>>,
}

pub struct GithubTaskEdit<'a> {
    pub title: Option<&'a str>,
    pub des: Option<&'a str>,
    pub append_des: Option<&'a str>,
    pub assignees: Option<Vec<String>>,
    pub add_assignees: Option<Vec<String>>,
    pub remove_assignees: Option<Vec<String>>,
    pub labels: Option<Vec<String>>,
    pub add_labels: Option<Vec<String>>,
    pub remove_labels: Option<Vec<String>>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct RawUser {
    login: String,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct RawLabel {
    name: String,
    color: String,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct RawIssue {
    number: u64,
    title: String,
    body: Option<String>,
    state: String,
    state_reason: Option<String>,
    html_url: String,
    created_at: String,
    updated_at: String,
    closed_at: Option<String>,
    labels: Vec<Value>,
    assignees: Vec<RawUser>,
    assignee: Option<RawUser>,
    pull_request: Option<Value>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct RawRepo {
    full_name: String,
    private: bool,
    has_issues: Option<bool>,
}

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(30)))
        .max_redirects(10)
        .http_status_as_error(false)
        .build()
        .into()
}

fn api_base() -> String {
    std::env::var("SAF_KANBAN_GITHUB_API_BASE")
        .ok()
        .map(|s| s.trim().trim_end_matches('/').to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| DEFAULT_API_BASE.to_string())
}

fn user_agent() -> String {
    format!("saf-kanban-cli/{}", env!("CARGO_PKG_VERSION"))
}

fn percent_encode_segment(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for byte in input.bytes() {
        let safe = byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~');
        if safe {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

fn repo_path(board: &GithubBoard) -> Result<String, String> {
    let owner = board.owner.trim();
    let repo = board.repo.trim();
    if owner.is_empty() || repo.is_empty() {
        return Err(
            "This GitHub board has no repository configured. Set one with `edit-board <board> --repo owner/repo`."
                .to_string(),
        );
    }
    Ok(format!(
        "/repos/{}/{}",
        percent_encode_segment(owner),
        percent_encode_segment(repo)
    ))
}

fn require_token(board: &GithubBoard) -> Result<(), String> {
    if board.token.trim().is_empty() {
        return Err(
            "This GitHub board is read-only (no Personal Access Token configured). Set one with `edit-board <board> --token <PAT>` or `--token-env <ENV>`."
                .to_string(),
        );
    }
    Ok(())
}

fn parse_next_link(header: Option<&str>) -> Option<String> {
    let header = header?;
    for part in header.split(',') {
        let mut segments = part.split(';');
        let url_part = segments.next()?.trim();
        let url = url_part.strip_prefix('<')?.strip_suffix('>')?.trim();
        let is_next = segments.any(|param| {
            let trimmed = param.trim();
            trimmed.eq_ignore_ascii_case("rel=\"next\"") || trimmed.eq_ignore_ascii_case("rel=next")
        });
        if is_next && !url.is_empty() {
            return Some(url.to_string());
        }
    }
    None
}

fn url_origin(url: &str) -> Option<String> {
    let (scheme, rest) = url.split_once("://")?;
    let host_port = rest.split('/').next()?;
    Some(format!(
        "{}://{}",
        scheme.to_ascii_lowercase(),
        host_port.to_ascii_lowercase()
    ))
}

fn classify_error(status: u16, body: &str, rate_remaining: Option<&str>) -> String {
    let parsed_msg = serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|v| {
            let base = v
                .get("message")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim();
            let details: Vec<String> = v
                .get("errors")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(|item| {
                            if let Some(s) = item.as_str() {
                                return (!s.trim().is_empty()).then(|| s.trim().to_string());
                            }
                            let msg = item.get("message").and_then(Value::as_str).unwrap_or("");
                            if !msg.is_empty() {
                                Some(msg.to_string())
                            } else {
                                let parts: Vec<&str> = ["resource", "field", "code"]
                                    .iter()
                                    .filter_map(|k| item.get(*k).and_then(Value::as_str))
                                    .filter(|s| !s.is_empty())
                                    .collect();
                                (!parts.is_empty()).then(|| parts.join(" "))
                            }
                        })
                        .collect()
                })
                .unwrap_or_default();
            if base.is_empty() && details.is_empty() {
                None
            } else if details.is_empty() {
                Some(base.to_string())
            } else {
                Some(format!("{base} ({})", details.join("; ")))
            }
        })
        .unwrap_or_else(|| format!("HTTP {status}"));

    match status {
        401 => "GitHub token is invalid or expired. Update it with `edit-board <board> --token <PAT>` (GITHUB_UNAUTHORIZED).".to_string(),
        429 => "GitHub API rate limit exceeded. Try again later (GITHUB_RATE_LIMIT).".to_string(),
        403 if rate_remaining == Some("0")
            || parsed_msg.to_ascii_lowercase().contains("rate limit") =>
        {
            "GitHub API rate limit exceeded. Try again later or configure a Personal Access Token (GITHUB_RATE_LIMIT).".to_string()
        }
        403 => format!(
            "GitHub denied access ({parsed_msg}). Check that your token has Issues read/write access (GITHUB_FORBIDDEN)."
        ),
        404 => "GitHub repository or issue not found. For private repos, configure a Personal Access Token (GITHUB_NOT_FOUND).".to_string(),
        410 => "Issues are disabled for this GitHub repository (GITHUB_ISSUES_DISABLED).".to_string(),
        422 => format!("GitHub rejected the request: {parsed_msg} (GITHUB_VALIDATION)."),
        _ => format!("GitHub API error (HTTP {status}): {parsed_msg} (GITHUB_API_ERROR)."),
    }
}

fn send_json(
    method: &str,
    url: &str,
    token: &str,
    body: Option<&Value>,
) -> Result<(u16, Option<String>, Value), String> {
    let client = agent();
    let token = token.trim();

    macro_rules! with_headers {
        ($req:expr) => {{
            let mut r = $req
                .header("User-Agent", &user_agent())
                .header("Accept", GITHUB_ACCEPT)
                .header("X-GitHub-Api-Version", GITHUB_API_VERSION);
            if !token.is_empty() {
                r = r.header("Authorization", &format!("Bearer {token}"));
            }
            r
        }};
    }

    let response = match method {
        "GET" => with_headers!(client.get(url)).call(),
        "DELETE" => with_headers!(client.delete(url)).call(),
        "POST" => {
            let payload = body.cloned().unwrap_or_else(|| json!({}));
            with_headers!(client.post(url)).send_json(&payload)
        }
        "PATCH" => {
            let payload = body.cloned().unwrap_or_else(|| json!({}));
            with_headers!(client.patch(url)).send_json(&payload)
        }
        other => return Err(format!("Unsupported HTTP method `{other}`.")),
    }
    .map_err(|error| format!("Could not reach GitHub API: {error}"))?;

    let status = response.status().as_u16();
    let next_link = response
        .headers()
        .get("link")
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    let rate_remaining = response
        .headers()
        .get("x-ratelimit-remaining")
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    let text = response
        .into_body()
        .read_to_string()
        .map_err(|error| format!("Couldn't read GitHub response: {error}"))?;

    if !(200..300).contains(&status) {
        return Err(classify_error(status, &text, rate_remaining.as_deref()));
    }
    if status == 204 || text.trim().is_empty() {
        return Ok((status, next_link, Value::Null));
    }
    let json: Value = serde_json::from_str(&text)
        .map_err(|error| format!("GitHub returned invalid JSON: {error}"))?;
    Ok((status, next_link, json))
}

fn paginate_raw(
    board: &GithubBoard,
    path_and_query: &str,
    max_pages: usize,
    max_items: Option<usize>,
    keep: impl Fn(&Value) -> bool,
) -> Result<Vec<Value>, String> {
    let base = api_base();
    let expected_origin = url_origin(&base);
    let mut url = format!("{base}{path_and_query}");
    let mut items = Vec::new();

    for _ in 0..max_pages {
        let (_, link_header, value) = send_json("GET", &url, &board.token, None)?;
        let Some(arr) = value.as_array() else {
            break;
        };
        for item in arr {
            if keep(item) {
                items.push(item.clone());
                if let Some(limit) = max_items {
                    if items.len() >= limit {
                        return Ok(items);
                    }
                }
            }
        }
        let Some(next) = parse_next_link(link_header.as_deref()) else {
            break;
        };
        if expected_origin.is_some() && url_origin(&next) != expected_origin {
            break;
        }
        url = next;
    }

    Ok(items)
}

fn status_label_set(columns: &[GithubColumn]) -> HashSet<String> {
    columns
        .iter()
        .filter(|col| col.kind == "label" && !col.label.trim().is_empty())
        .map(|col| col.label.trim().to_lowercase())
        .collect()
}

fn is_status_label(name: &str, columns: &[GithubColumn]) -> bool {
    let lower = name.trim().to_lowercase();
    !lower.is_empty() && status_label_set(columns).contains(&lower)
}

fn find_column_by_kind<'a>(columns: &'a [GithubColumn], kind: &str) -> Option<&'a GithubColumn> {
    columns.iter().find(|col| col.kind == kind)
}

fn find_column_by_name<'a>(columns: &'a [GithubColumn], name: &str) -> Option<&'a GithubColumn> {
    let target = name.trim();
    if target.is_empty() {
        return None;
    }
    columns.iter().find(|col| col.name == target).or_else(|| {
        let lower = target.to_lowercase();
        columns.iter().find(|col| col.name.to_lowercase() == lower)
    })
}

fn extract_raw_label_names(issue: &RawIssue) -> Vec<String> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for item in &issue.labels {
        let name = item
            .as_str()
            .or_else(|| item.get("name").and_then(Value::as_str))
            .unwrap_or("")
            .trim();
        if name.is_empty() {
            continue;
        }
        if seen.insert(name.to_lowercase()) {
            out.push(name.to_string());
        }
    }
    out
}

fn extract_assignees(issue: &RawIssue) -> Vec<String> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for user in &issue.assignees {
        let login = user.login.trim();
        if !login.is_empty() && seen.insert(login.to_lowercase()) {
            out.push(login.to_string());
        }
    }
    if out.is_empty() {
        if let Some(user) = &issue.assignee {
            let login = user.login.trim();
            if !login.is_empty() {
                out.push(login.to_string());
            }
        }
    }
    out
}

fn strip_status_labels(labels: &[String], columns: &[GithubColumn]) -> Vec<String> {
    let reserved = status_label_set(columns);
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for label in labels {
        let clean = label.trim();
        if clean.is_empty() {
            continue;
        }
        let lower = clean.to_lowercase();
        if reserved.contains(&lower) || !seen.insert(lower) {
            continue;
        }
        out.push(clean.to_string());
    }
    out
}

fn classify_issue_column(issue: &RawIssue, columns: &[GithubColumn]) -> Option<String> {
    if issue.state == "closed" {
        if issue.state_reason.as_deref() == Some("not_planned") {
            return None;
        }
        return find_column_by_kind(columns, "closed").map(|c| c.name.clone());
    }
    let names: HashSet<String> = extract_raw_label_names(issue)
        .into_iter()
        .map(|s| s.to_lowercase())
        .collect();
    for col in columns {
        if col.kind == "label" && !col.label.is_empty() && names.contains(&col.label.to_lowercase())
        {
            return Some(col.name.clone());
        }
    }
    find_column_by_kind(columns, "open")
        .or_else(|| columns.first())
        .map(|c| c.name.clone())
}

fn canonical_issue_url(issue: &RawIssue, board: &GithubBoard) -> String {
    if issue.html_url.starts_with("https://") || issue.html_url.starts_with("http://") {
        return issue.html_url.clone();
    }
    format!(
        "https://github.com/{}/{}/issues/{}",
        board.owner, board.repo, issue.number
    )
}

fn issue_to_task(
    issue: &RawIssue,
    columns: &[GithubColumn],
    board: &GithubBoard,
) -> Option<GithubTask> {
    let column = classify_issue_column(issue, columns)?;
    let raw_labels = extract_raw_label_names(issue);
    let visible_labels = strip_status_labels(&raw_labels, columns);
    let assignees = extract_assignees(issue);
    let moved_at = if !issue.updated_at.is_empty() {
        issue.updated_at.clone()
    } else {
        issue.created_at.clone()
    };
    Some(GithubTask {
        id: issue.number.to_string(),
        number: issue.number,
        title: issue.title.clone(),
        issue_id: format!("#{}", issue.number),
        issue_url: canonical_issue_url(issue, board),
        des: issue.body.clone().unwrap_or_default(),
        column,
        assignees,
        labels: visible_labels,
        created_at: issue.created_at.clone(),
        moved_at,
        updated_at: issue.updated_at.clone(),
        state: issue.state.clone(),
        state_reason: issue.state_reason.clone().unwrap_or_default(),
    })
}

fn issue_to_closed(
    issue: &RawIssue,
    columns: &[GithubColumn],
    board: &GithubBoard,
) -> GithubClosedTask {
    let raw_labels = extract_raw_label_names(issue);
    let visible_labels = strip_status_labels(&raw_labels, columns);
    let assignees = extract_assignees(issue);
    let deleted_at = issue
        .closed_at
        .clone()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| issue.updated_at.clone());
    let moved_at = if !issue.updated_at.is_empty() {
        issue.updated_at.clone()
    } else {
        issue.created_at.clone()
    };
    let closed_col = find_column_by_kind(columns, "closed")
        .map(|c| c.name.clone())
        .unwrap_or_else(|| "Done".to_string());
    GithubClosedTask {
        id: issue.number.to_string(),
        number: issue.number,
        title: issue.title.clone(),
        issue_id: format!("#{}", issue.number),
        issue_url: canonical_issue_url(issue, board),
        des: issue.body.clone().unwrap_or_default(),
        column: closed_col,
        assignees,
        labels: visible_labels,
        deleted_at,
        created_at: issue.created_at.clone(),
        moved_at,
        state_reason: issue
            .state_reason
            .clone()
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "completed".to_string()),
    }
}

fn sort_tasks(tasks: &mut [GithubTask], sort_by: &str) {
    match sort_by {
        "created" => tasks.sort_by(|a, b| {
            b.created_at
                .cmp(&a.created_at)
                .then_with(|| b.number.cmp(&a.number))
        }),
        "number" => tasks.sort_by_key(|a| std::cmp::Reverse(a.number)),
        _ => tasks.sort_by(|a, b| {
            b.updated_at
                .cmp(&a.updated_at)
                .then_with(|| b.number.cmp(&a.number))
        }),
    }
}

pub fn task_to_json(task: &GithubTask) -> Value {
    json!({
        "id": task.id,
        "title": task.title,
        "issueId": task.issue_id,
        "issueUrl": task.issue_url,
        "description": task.des,
        "column": task.column,
        "priority": "",
        "assignee": task.assignees.join(", "),
        "assignees": task.assignees,
        "labels": task.labels,
        "createdAt": task.created_at,
        "movedAt": task.moved_at,
        "updatedAt": task.updated_at,
    })
}

pub fn closed_to_json(task: &GithubClosedTask) -> Value {
    json!({
        "id": task.id,
        "title": task.title,
        "issueId": task.issue_id,
        "issueUrl": task.issue_url,
        "description": task.des,
        "column": task.column,
        "priority": "",
        "assignee": task.assignees.join(", "),
        "assignees": task.assignees,
        "labels": task.labels,
        "deletedAt": task.deleted_at,
        "createdAt": task.created_at,
        "movedAt": task.moved_at,
        "stateReason": task.state_reason,
    })
}

fn parse_issue_number(raw: &str) -> Result<u64, String> {
    let trimmed = raw.trim().trim_start_matches('#');
    trimmed
        .parse::<u64>()
        .ok()
        .filter(|&n| n > 0)
        .ok_or_else(|| format!("`{raw}` is not a valid GitHub issue number (e.g. 42 or #42)."))
}

fn normalize_assignees_vec(list: Vec<String>) -> Vec<String> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for raw in list {
        for part in raw.split(',') {
            let login = part.trim().trim_start_matches('@');
            if !login.is_empty() && seen.insert(login.to_lowercase()) {
                out.push(login.to_string());
            }
        }
    }
    out
}

fn palette_color_to_hex6(color: &str, name: &str) -> String {
    let trimmed = color.trim();
    if let Some(hex) = trimmed.strip_prefix('#') {
        if hex.len() == 6 && hex.bytes().all(|b| b.is_ascii_hexdigit()) {
            return hex.to_lowercase();
        }
    } else if trimmed.len() == 6 && trimmed.bytes().all(|b| b.is_ascii_hexdigit()) {
        return trimmed.to_lowercase();
    }
    let lower = trimmed.to_lowercase();
    let key = match lower.as_str() {
        "red" | "orange" | "amber" | "green" | "teal" | "blue" | "indigo" | "purple" | "pink"
        | "gray" => lower.as_str(),
        _ => crate::store::hash_label_color(name),
    };
    match key {
        "red" => "e11d48",
        "orange" => "ea580c",
        "amber" => "d97706",
        "green" => "16a34a",
        "teal" => "0d9488",
        "blue" => "2563eb",
        "indigo" => "4f46e5",
        "purple" => "9333ea",
        "pink" => "db2777",
        "gray" => "64748b",
        _ => "2563eb",
    }
    .to_string()
}

pub fn test_repo(board: &GithubBoard) -> Result<RepoInfo, String> {
    let path = repo_path(board)?;
    let url = format!("{}{path}", api_base());
    let (_, _, val) = send_json("GET", &url, &board.token, None)?;
    let raw: RawRepo =
        serde_json::from_value(val).map_err(|e| format!("Invalid GitHub repo response: {e}"))?;
    Ok(RepoInfo {
        full_name: if raw.full_name.is_empty() {
            format!("{}/{}", board.owner, board.repo)
        } else {
            raw.full_name
        },
        private: raw.private,
        has_issues: raw.has_issues.unwrap_or(true),
    })
}

fn fetch_repo_labels(board: &GithubBoard) -> Result<Vec<RawLabel>, String> {
    let path = format!("{}/labels?per_page=100", repo_path(board)?);
    let raw_items = paginate_raw(board, &path, 10, None, |_| true)?;
    let mut out = Vec::with_capacity(raw_items.len());
    for item in raw_items {
        if let Ok(label) = serde_json::from_value::<RawLabel>(item) {
            if !label.name.trim().is_empty() {
                out.push(label);
            }
        }
    }
    Ok(out)
}

fn fetch_repo_assignees(board: &GithubBoard) -> Result<Vec<String>, String> {
    let path = format!("{}/assignees?per_page=100", repo_path(board)?);
    let raw_items = paginate_raw(board, &path, 10, None, |_| true)?;
    let mut users = Vec::new();
    let mut seen = HashSet::new();
    for item in raw_items {
        if let Ok(user) = serde_json::from_value::<RawUser>(item) {
            let login = user.login.trim();
            if !login.is_empty() && seen.insert(login.to_lowercase()) {
                users.push(login.to_string());
            }
        }
    }
    Ok(users)
}

fn fetch_single_issue(board: &GithubBoard, number: u64) -> Result<RawIssue, String> {
    let url = format!("{}{}/issues/{number}", api_base(), repo_path(board)?);
    let (_, _, value) = send_json("GET", &url, &board.token, None)?;
    let issue: RawIssue =
        serde_json::from_value(value).map_err(|e| format!("Invalid GitHub issue response: {e}"))?;
    if issue.pull_request.is_some() {
        return Err(format!(
            "Item #{number} is a Pull Request, not an Issue (GITHUB_PR_NOT_ISSUE)."
        ));
    }
    Ok(issue)
}

pub fn read_board(board: &GithubBoard) -> Result<GithubSnapshot, String> {
    let columns = normalize_github_columns(board.columns.clone());
    let base_repo = repo_path(board)?;
    let has_closed = find_column_by_kind(&columns, "closed").is_some();

    let open_vals = paginate_raw(
        board,
        &format!("{base_repo}/issues?state=open&per_page=100"),
        20,
        None,
        |item| item.get("pull_request").is_none(),
    )?;
    let closed_vals = if has_closed {
        paginate_raw(
            board,
            &format!("{base_repo}/issues?state=closed&sort=updated&direction=desc&per_page=100"),
            10,
            Some(board.closed_limit as usize),
            |item| {
                item.get("pull_request").is_none()
                    && item.get("state_reason").and_then(Value::as_str) != Some("not_planned")
            },
        )?
    } else {
        Vec::new()
    };

    let mut by_number: HashMap<u64, RawIssue> = HashMap::new();
    for val in open_vals.into_iter().chain(closed_vals) {
        if let Ok(issue) = serde_json::from_value::<RawIssue>(val) {
            if issue.pull_request.is_some() || issue.number == 0 {
                continue;
            }
            by_number.insert(issue.number, issue);
        }
    }

    let mut tasks: Vec<GithubTask> = by_number
        .values()
        .filter_map(|issue| issue_to_task(issue, &columns, board))
        .collect();
    sort_tasks(&mut tasks, &board.sort_by);

    let users = fetch_repo_assignees(board).unwrap_or_default();
    let raw_labels = fetch_repo_labels(board).unwrap_or_default();
    let reserved = status_label_set(&columns);
    let labels: Vec<LabelDef> = raw_labels
        .into_iter()
        .filter(|l| !reserved.contains(&l.name.trim().to_lowercase()))
        .map(|l| {
            let color = if l.color.trim().len() == 6
                && l.color.trim().bytes().all(|b| b.is_ascii_hexdigit())
            {
                format!("#{}", l.color.trim().to_lowercase())
            } else {
                String::new()
            };
            LabelDef {
                name: l.name.trim().to_string(),
                color,
            }
        })
        .collect();

    Ok(GithubSnapshot {
        columns: columns.into_iter().map(|c| c.name).collect(),
        users,
        labels,
        tasks,
    })
}

pub fn snapshot_to_board_json(board: &GithubBoard, snapshot: &GithubSnapshot) -> Value {
    let columns: Vec<Value> = snapshot
        .columns
        .iter()
        .map(|name| {
            let tasks: Vec<Value> = snapshot
                .tasks
                .iter()
                .filter(|task| task.column == *name)
                .map(task_to_json)
                .collect();
            json!({ "name": name, "tasks": tasks })
        })
        .collect();
    json!({
        "id": board.id,
        "type": "github",
        "title": board.display_title(),
        "owner": board.owner,
        "repo": board.repo,
        "hasToken": !board.token.trim().is_empty(),
        "readOnly": board.token.trim().is_empty(),
        "issueLink": format!("https://github.com/{}/{}/issues/", board.owner, board.repo),
        "users": snapshot.users,
        "labels": snapshot.labels,
        "columns": columns,
    })
}

pub fn filter_tasks(
    snapshot: &GithubSnapshot,
    filter: &GithubTaskFilter<'_>,
) -> Result<Vec<Value>, String> {
    let since = filter
        .since
        .map(|s| parse_time_bound(s, false))
        .transpose()
        .map_err(|e| format!("{} ({})", e.message, e.code))?;
    let until = filter
        .until
        .map(|s| parse_time_bound(s, true))
        .transpose()
        .map_err(|e| format!("{} ({})", e.message, e.code))?;

    let words: Vec<String> = filter
        .query
        .map(|q| {
            q.split_whitespace()
                .map(|w| w.to_lowercase())
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();

    let mut matched: Vec<&GithubTask> = snapshot
        .tasks
        .iter()
        .filter(|task| {
            if let Some(col) = filter.column {
                if !task.column.eq_ignore_ascii_case(col.trim()) {
                    return false;
                }
            }
            if let Some(assignee) = filter.assignee {
                let wanted = assignee.trim().trim_start_matches('@');
                if wanted.is_empty() {
                    if !task.assignees.is_empty() {
                        return false;
                    }
                } else if !task
                    .assignees
                    .iter()
                    .any(|login| login.eq_ignore_ascii_case(wanted))
                {
                    return false;
                }
            }
            if let Some(label) = filter.label {
                let wanted = label.trim();
                if wanted.is_empty() || wanted == "__unlabeled__" {
                    if !task.labels.is_empty() {
                        return false;
                    }
                } else if !task.labels.iter().any(|l| l.eq_ignore_ascii_case(wanted)) {
                    return false;
                }
            }
            if !words.is_empty() {
                let haystack = format!(
                    "{} {} {} {} {}",
                    task.title,
                    task.des,
                    task.issue_id,
                    task.assignees.join(" "),
                    task.labels.join(" ")
                )
                .to_lowercase();
                if !words.iter().all(|word| haystack.contains(word)) {
                    return false;
                }
            }
            if since.is_some() || until.is_some() {
                let ts = parse_time_bound(&task.moved_at, false).ok();
                match ts {
                    Some(ref t) => {
                        if let Some(ref s) = since {
                            if t < s {
                                return false;
                            }
                        }
                        if let Some(ref u) = until {
                            if t > u {
                                return false;
                            }
                        }
                    }
                    None => return false,
                }
            }
            true
        })
        .collect();

    if let Some(limit) = filter.limit {
        matched.truncate(limit);
    }

    Ok(matched.into_iter().map(task_to_json).collect())
}

pub fn get_task(board: &GithubBoard, issue_id: &str) -> Result<Value, String> {
    let number = parse_issue_number(issue_id)?;
    let columns = normalize_github_columns(board.columns.clone());
    let issue = fetch_single_issue(board, number)?;
    if let Some(task) = issue_to_task(&issue, &columns, board) {
        return Ok(task_to_json(&task));
    }
    let closed = issue_to_closed(&issue, &columns, board);
    Ok(closed_to_json(&closed))
}

fn compose_labels(
    regular: &[String],
    target_column: &GithubColumn,
    columns: &[GithubColumn],
) -> Result<Vec<String>, String> {
    for label in regular {
        if is_status_label(label, columns) {
            return Err(format!(
                "Label `{label}` is reserved for a board column status and cannot be managed as a regular label (GITHUB_STATUS_LABEL_COLLISION)."
            ));
        }
    }
    let mut out = strip_status_labels(regular, columns);
    if target_column.kind == "label" && !target_column.label.trim().is_empty() {
        out.push(target_column.label.trim().to_string());
    }
    Ok(out)
}

pub fn add_task(board: &GithubBoard, input: &GithubTaskCreate<'_>) -> Result<Value, String> {
    require_token(board)?;
    let columns = normalize_github_columns(board.columns.clone());
    let target_col = match input.column {
        Some(name) => find_column_by_name(&columns, name).ok_or_else(|| {
            let names: Vec<&str> = columns.iter().map(|c| c.name.as_str()).collect();
            format!(
                "Column `{name}` does not exist on this GitHub board. Its columns are: {}.",
                names.join(", ")
            )
        })?,
        None => find_column_by_kind(&columns, "open")
            .or_else(|| columns.first())
            .ok_or_else(|| "This GitHub board has no columns configured.".to_string())?,
    };
    let regular_labels = input.labels.clone().unwrap_or_default();
    let labels = compose_labels(&regular_labels, target_col, &columns)?;
    let assignees = normalize_assignees_vec(input.assignees.clone());

    let url = format!("{}{}/issues", api_base(), repo_path(board)?);
    let body = json!({
        "title": input.title.trim(),
        "body": input.des.unwrap_or(""),
        "labels": labels,
        "assignees": assignees,
    });
    let (_, _, val) = send_json("POST", &url, &board.token, Some(&body))?;
    let mut issue: RawIssue =
        serde_json::from_value(val).map_err(|e| format!("Invalid GitHub issue response: {e}"))?;

    if target_col.kind == "closed" && issue.number > 0 {
        let patch_url = format!("{url}/{}", issue.number);
        let close_body = json!({ "state": "closed", "state_reason": "completed" });
        let (_, _, closed_val) = send_json("PATCH", &patch_url, &board.token, Some(&close_body))?;
        if let Ok(closed_issue) = serde_json::from_value::<RawIssue>(closed_val) {
            issue = closed_issue;
        }
    }

    let task = issue_to_task(&issue, &columns, board)
        .ok_or_else(|| "Created issue could not be classified into a board column.".to_string())?;
    Ok(task_to_json(&task))
}

pub fn edit_task(
    board: &GithubBoard,
    issue_id: &str,
    input: &GithubTaskEdit<'_>,
) -> Result<Value, String> {
    require_token(board)?;
    let number = parse_issue_number(issue_id)?;
    let columns = normalize_github_columns(board.columns.clone());
    let current = fetch_single_issue(board, number)?;
    let current_col_name = classify_issue_column(&current, &columns).unwrap_or_else(|| {
        find_column_by_kind(&columns, "open")
            .map(|c| c.name.clone())
            .unwrap_or_default()
    });
    let current_col = find_column_by_name(&columns, &current_col_name)
        .or_else(|| find_column_by_kind(&columns, "open"))
        .unwrap_or(&columns[0]);

    let mut patch = Map::new();
    if let Some(title) = input.title {
        patch.insert("title".to_string(), json!(title.trim()));
    }
    if let Some(des) = input.des {
        patch.insert("body".to_string(), json!(des));
    } else if let Some(append) = input.append_des {
        let existing_body = current.body.clone().unwrap_or_default();
        let next_body = if existing_body.trim().is_empty() {
            append.to_string()
        } else {
            format!("{}\n\n{append}", existing_body.trim_end())
        };
        patch.insert("body".to_string(), json!(next_body));
    }

    if input.assignees.is_some()
        || input.add_assignees.is_some()
        || input.remove_assignees.is_some()
    {
        let mut next_assignees = match &input.assignees {
            Some(list) => normalize_assignees_vec(list.clone()),
            None => extract_assignees(&current),
        };
        if let Some(adds) = &input.add_assignees {
            let mut combined = next_assignees;
            combined.extend(adds.iter().cloned());
            next_assignees = normalize_assignees_vec(combined);
        }
        if let Some(removes) = &input.remove_assignees {
            let remove_set: HashSet<String> = normalize_assignees_vec(removes.clone())
                .into_iter()
                .map(|s| s.to_lowercase())
                .collect();
            next_assignees.retain(|login| !remove_set.contains(&login.to_lowercase()));
        }
        patch.insert("assignees".to_string(), json!(next_assignees));
    }

    if input.labels.is_some() || input.add_labels.is_some() || input.remove_labels.is_some() {
        let mut regular = match &input.labels {
            Some(list) => list.clone(),
            None => strip_status_labels(&extract_raw_label_names(&current), &columns),
        };
        if let Some(adds) = &input.add_labels {
            for label in adds {
                if is_status_label(label, &columns) {
                    return Err(format!(
                        "Label `{label}` is reserved for a board column status and cannot be managed as a regular label (GITHUB_STATUS_LABEL_COLLISION)."
                    ));
                }
                if !regular
                    .iter()
                    .any(|existing| existing.eq_ignore_ascii_case(label))
                {
                    regular.push(label.clone());
                }
            }
        }
        if let Some(removes) = &input.remove_labels {
            let remove_set: HashSet<String> = removes.iter().map(|s| s.to_lowercase()).collect();
            regular.retain(|label| !remove_set.contains(&label.to_lowercase()));
        }
        let next_labels = compose_labels(&regular, current_col, &columns)?;
        patch.insert("labels".to_string(), json!(next_labels));
    }

    let url = format!("{}{}/issues/{number}", api_base(), repo_path(board)?);
    let (_, _, val) = send_json("PATCH", &url, &board.token, Some(&Value::Object(patch)))?;
    let updated: RawIssue =
        serde_json::from_value(val).map_err(|e| format!("Invalid GitHub issue response: {e}"))?;
    if let Some(task) = issue_to_task(&updated, &columns, board) {
        return Ok(task_to_json(&task));
    }
    Ok(closed_to_json(&issue_to_closed(&updated, &columns, board)))
}

pub fn move_tasks(
    board: &GithubBoard,
    issue_ids: &[String],
    column_name: &str,
) -> Result<Vec<Value>, String> {
    require_token(board)?;
    let columns = normalize_github_columns(board.columns.clone());
    let target_col = find_column_by_name(&columns, column_name).ok_or_else(|| {
        let names: Vec<&str> = columns.iter().map(|c| c.name.as_str()).collect();
        format!(
            "Column `{column_name}` does not exist on this GitHub board. Its columns are: {}.",
            names.join(", ")
        )
    })?;

    let mut moved = Vec::with_capacity(issue_ids.len());
    for raw_id in issue_ids {
        let number = parse_issue_number(raw_id)?;
        let current = fetch_single_issue(board, number)?;
        let non_status = strip_status_labels(&extract_raw_label_names(&current), &columns);
        let payload = if target_col.kind == "closed" {
            json!({
                "state": "closed",
                "state_reason": "completed",
                "labels": non_status,
            })
        } else {
            let next_labels = compose_labels(&non_status, target_col, &columns)?;
            let mut map = Map::new();
            map.insert("labels".to_string(), json!(next_labels));
            if current.state == "closed" {
                map.insert("state".to_string(), json!("open"));
                map.insert("state_reason".to_string(), json!("reopened"));
            }
            Value::Object(map)
        };
        let url = format!("{}{}/issues/{number}", api_base(), repo_path(board)?);
        let (_, _, val) = send_json("PATCH", &url, &board.token, Some(&payload))?;
        let updated: RawIssue = serde_json::from_value(val)
            .map_err(|e| format!("Invalid GitHub issue response: {e}"))?;
        let task = issue_to_task(&updated, &columns, board).ok_or_else(|| {
            "Moved issue could not be classified into the target column.".to_string()
        })?;
        moved.push(task_to_json(&task));
    }
    Ok(moved)
}

pub fn delete_task(board: &GithubBoard, issue_id: &str) -> Result<Value, String> {
    require_token(board)?;
    let number = parse_issue_number(issue_id)?;
    let columns = normalize_github_columns(board.columns.clone());
    let current = fetch_single_issue(board, number)?;
    let non_status = strip_status_labels(&extract_raw_label_names(&current), &columns);
    let url = format!("{}{}/issues/{number}", api_base(), repo_path(board)?);
    let payload = json!({
        "state": "closed",
        "state_reason": "not_planned",
        "labels": non_status,
    });
    let (_, _, val) = send_json("PATCH", &url, &board.token, Some(&payload))?;
    let closed: RawIssue =
        serde_json::from_value(val).map_err(|e| format!("Invalid GitHub issue response: {e}"))?;
    Ok(json!({
        "deleted": true,
        "closed": true,
        "stateReason": "not_planned",
        "id": closed.number.to_string(),
        "title": closed.title,
    }))
}

pub fn list_deleted(board: &GithubBoard) -> Result<Vec<Value>, String> {
    let columns = normalize_github_columns(board.columns.clone());
    let path = format!(
        "{}/issues?state=closed&sort=updated&direction=desc&per_page=100",
        repo_path(board)?
    );
    let raw_items = paginate_raw(
        board,
        &path,
        10,
        Some(board.closed_limit as usize),
        |item| item.get("pull_request").is_none(),
    )?;
    let mut records: Vec<GithubClosedTask> = raw_items
        .into_iter()
        .filter_map(|val| serde_json::from_value::<RawIssue>(val).ok())
        .filter(|issue| issue.pull_request.is_none() && issue.number > 0)
        .map(|issue| issue_to_closed(&issue, &columns, board))
        .collect();
    records.sort_by(|a, b| {
        b.deleted_at
            .cmp(&a.deleted_at)
            .then_with(|| b.number.cmp(&a.number))
    });
    Ok(records.iter().map(closed_to_json).collect())
}

pub fn restore_task(
    board: &GithubBoard,
    issue_id: &str,
    column: Option<&str>,
) -> Result<Value, String> {
    require_token(board)?;
    let number = parse_issue_number(issue_id)?;
    let columns = normalize_github_columns(board.columns.clone());
    let target_col = match column {
        Some(name) => find_column_by_name(&columns, name).ok_or_else(|| {
            let names: Vec<&str> = columns.iter().map(|c| c.name.as_str()).collect();
            format!(
                "Column `{name}` does not exist on this GitHub board. Its columns are: {}.",
                names.join(", ")
            )
        })?,
        None => find_column_by_kind(&columns, "open")
            .or_else(|| columns.iter().find(|c| c.kind != "closed"))
            .unwrap_or(&columns[0]),
    };
    let current = fetch_single_issue(board, number)?;
    let non_status = strip_status_labels(&extract_raw_label_names(&current), &columns);
    let next_labels = if target_col.kind == "label" {
        compose_labels(&non_status, target_col, &columns)?
    } else {
        non_status
    };
    let url = format!("{}{}/issues/{number}", api_base(), repo_path(board)?);
    let payload = json!({
        "state": "open",
        "state_reason": "reopened",
        "labels": next_labels,
    });
    let (_, _, val) = send_json("PATCH", &url, &board.token, Some(&payload))?;
    let updated: RawIssue =
        serde_json::from_value(val).map_err(|e| format!("Invalid GitHub issue response: {e}"))?;
    let task = issue_to_task(&updated, &columns, board)
        .ok_or_else(|| "Reopened issue could not be classified into a board column.".to_string())?;
    Ok(task_to_json(&task))
}

pub fn save_labels(
    board: &GithubBoard,
    next_defs: Option<&Value>,
    renames: &Map<String, Value>,
) -> Result<Value, String> {
    require_token(board)?;
    let columns = normalize_github_columns(board.columns.clone());
    let reserved = status_label_set(&columns);
    let existing_raw = fetch_repo_labels(board)?;
    let existing: Vec<(String, String)> = existing_raw
        .into_iter()
        .filter(|l| !reserved.contains(&l.name.trim().to_lowercase()))
        .map(|l| (l.name.trim().to_string(), l.color.trim().to_lowercase()))
        .collect();

    let mut target: Vec<(String, String)> = if let Some(val) = next_defs {
        let arr = val
            .as_array()
            .ok_or_else(|| "--labels must be a list of label definitions.".to_string())?;
        let mut parsed = Vec::new();
        let mut seen = HashSet::new();
        for item in arr {
            let name = item
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim();
            if name.is_empty() {
                continue;
            }
            if reserved.contains(&name.to_lowercase()) {
                return Err(format!(
                    "Label `{name}` is reserved for a board column status and cannot be managed as a regular label (GITHUB_STATUS_LABEL_COLLISION)."
                ));
            }
            if !seen.insert(name.to_lowercase()) {
                continue;
            }
            let color = item.get("color").and_then(Value::as_str).unwrap_or("");
            parsed.push((name.to_string(), palette_color_to_hex6(color, name)));
        }
        parsed
    } else {
        existing.clone()
    };

    // Apply --rename-label pairs when --labels wasn't explicitly replacing the list.
    for (old_name, new_val) in renames {
        let new_name = new_val.as_str().unwrap_or("").trim();
        if new_name.is_empty() {
            continue;
        }
        if reserved.contains(&new_name.to_lowercase()) {
            return Err(format!(
                "Label `{new_name}` is reserved for a board column status and cannot be managed as a regular label (GITHUB_STATUS_LABEL_COLLISION)."
            ));
        }
        if next_defs.is_none() {
            if let Some(entry) = target
                .iter_mut()
                .find(|(name, _)| name.eq_ignore_ascii_case(old_name))
            {
                entry.0 = new_name.to_string();
            }
        }
    }

    let base_by_lower: HashMap<String, (String, String)> = existing
        .iter()
        .map(|(n, c)| (n.to_lowercase(), (n.clone(), c.clone())))
        .collect();

    let mut rename_source: HashMap<String, (String, String)> = HashMap::new();
    for (old_name, new_val) in renames {
        let old_lower = old_name.trim().to_lowercase();
        let new_lower = new_val.as_str().unwrap_or("").trim().to_lowercase();
        if let Some(entry) = base_by_lower.get(&old_lower) {
            rename_source.insert(new_lower, entry.clone());
        }
    }

    let mut handled_old = HashSet::new();
    let mut to_patch = Vec::new();
    let mut to_create = Vec::new();

    for (name, hex6) in &target {
        let lower = name.to_lowercase();
        let matched = rename_source
            .get(&lower)
            .filter(|(old_name, _)| !handled_old.contains(&old_name.to_lowercase()))
            .or_else(|| {
                (!handled_old.contains(&lower))
                    .then(|| base_by_lower.get(&lower))
                    .flatten()
            });
        if let Some((old_name, old_hex)) = matched {
            handled_old.insert(old_name.to_lowercase());
            if old_name != name || old_hex != hex6 {
                to_patch.push((old_name.clone(), name.clone(), hex6.clone()));
            }
        } else {
            to_create.push((name.clone(), hex6.clone()));
        }
    }

    let to_delete: Vec<String> = existing
        .iter()
        .filter(|(name, _)| !handled_old.contains(&name.to_lowercase()))
        .map(|(name, _)| name.clone())
        .collect();

    // Enforce in-use label deletion protection matching local & Google Sheet boards.
    if !to_delete.is_empty() {
        let snapshot = read_board(board)?;
        for del_name in &to_delete {
            let count = snapshot
                .tasks
                .iter()
                .filter(|t| t.labels.iter().any(|l| l.eq_ignore_ascii_case(del_name)))
                .count();
            if count > 0 {
                return Err(format!(
                    "Label `{del_name}` is still used by {count} issue{}. Remove it from those issues first (LABEL_IN_USE).",
                    if count == 1 { "" } else { "s" }
                ));
            }
        }
    }

    let labels_base = format!("{}{}/labels", api_base(), repo_path(board)?);
    for name in to_delete {
        let url = format!("{labels_base}/{}", percent_encode_segment(&name));
        send_json("DELETE", &url, &board.token, None)?;
    }
    for (old_name, new_name, color) in to_patch {
        let url = format!("{labels_base}/{}", percent_encode_segment(&old_name));
        let body = json!({ "new_name": new_name, "color": color });
        send_json("PATCH", &url, &board.token, Some(&body))?;
    }
    for (name, color) in to_create {
        let body = json!({ "name": name, "color": color });
        send_json("POST", &labels_base, &board.token, Some(&body))?;
    }

    let refreshed: Vec<LabelDef> = fetch_repo_labels(board)?
        .into_iter()
        .filter(|l| !reserved.contains(&l.name.trim().to_lowercase()))
        .map(|l| LabelDef {
            name: l.name.trim().to_string(),
            color: format!("#{}", l.color.trim().to_lowercase()),
        })
        .collect();
    Ok(serde_json::to_value(refreshed).unwrap_or_else(|_| json!([])))
}
