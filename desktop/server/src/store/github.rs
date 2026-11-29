//! GitHub Issues board settings stored in `<data dir>/github.json` (mode `0600`
//! on Unix), shared between the desktop app and `saf-kanban-cli`. Protected by
//! the same `boards.lock` as local board files and `sheets.json`.

use std::collections::HashSet;
use std::fmt;
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::error::{ApiError, ApiResult};
use crate::model::{
    default_github_columns, GithubBoard, GithubColumn, ALLOWED_GITHUB_SORT_BY,
    DEFAULT_GITHUB_SORT_BY, FILE_VERSION, GITHUB_BOARD_TYPE, MAX_GITHUB_CLOSED_LIMIT,
    MIN_GITHUB_CLOSED_LIMIT,
};

use super::{new_id, valid_id, Store};

const GITHUB_FILE: &str = "github.json";

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct GithubFile {
    version: u32,
    boards: Vec<GithubBoard>,
}

/// Patch for an existing GitHub Issues board's stored settings.
#[derive(Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct GithubBoardPatch {
    pub title: Option<String>,
    pub owner: Option<String>,
    pub repo: Option<String>,
    pub token: Option<String>,
    pub columns: Option<Vec<GithubColumn>>,
    pub closed_limit: Option<u32>,
    pub sort_by: Option<String>,
}

impl fmt::Debug for GithubBoardPatch {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let token_view: Option<&str> =
            self.token
                .as_deref()
                .map(|value| if value.is_empty() { "" } else { "<redacted>" });
        f.debug_struct("GithubBoardPatch")
            .field("title", &self.title)
            .field("owner", &self.owner)
            .field("repo", &self.repo)
            .field("token", &token_view)
            .field("columns", &self.columns)
            .field("closed_limit", &self.closed_limit)
            .field("sort_by", &self.sort_by)
            .finish()
    }
}

/// Generates a fresh GitHub board ID (`gh-<8 lowercase hex>`).
pub fn new_github_id() -> String {
    format!("gh-{}", new_id())
}

fn strip_ascii_prefix_ignore_case<'a>(input: &'a str, prefix: &[u8]) -> Option<&'a str> {
    let bytes = input.as_bytes();
    if bytes.len() >= prefix.len() && bytes[..prefix.len()].eq_ignore_ascii_case(prefix) {
        Some(&input[prefix.len()..])
    } else {
        None
    }
}

fn strip_git_suffix(raw: &str) -> &str {
    let bytes = raw.as_bytes();
    if bytes.len() >= 4 && bytes[bytes.len() - 4..].eq_ignore_ascii_case(b".git") {
        &raw[..bytes.len() - 4]
    } else {
        raw
    }
}

fn valid_github_owner(owner: &str) -> bool {
    !owner.is_empty()
        && owner.len() <= 39
        && !owner.starts_with('-')
        && !owner.ends_with('-')
        && owner
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn valid_github_repo(repo: &str) -> bool {
    !repo.is_empty()
        && repo.len() <= 100
        && repo != "."
        && repo != ".."
        && !repo.eq_ignore_ascii_case(".git")
        && repo
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_' || b == b'.')
}

/// Parses a GitHub repository reference (`owner/repo`, `owner/repo.git`,
/// `https://(www.)github.com/owner/repo(/...)`, `github.com/owner/repo`,
/// `git@github.com:owner/repo.git`, or `ssh://git@github.com/owner/repo.git`)
/// into `(owner, repo)`.
///
/// Rejects non-GitHub hosts, path traversal segments, and malformed names.
pub fn parse_github_repo(raw: &str) -> Option<(String, String)> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let without_query = trimmed.split(['?', '#']).next().unwrap_or("").trim();
    if without_query.is_empty() {
        return None;
    }

    let (rest, from_github_host) = if let Some(after) =
        strip_ascii_prefix_ignore_case(without_query, b"ssh://git@github.com/")
            .or_else(|| strip_ascii_prefix_ignore_case(without_query, b"git@github.com:"))
    {
        (after, true)
    } else if let Some(after_scheme) = strip_ascii_prefix_ignore_case(without_query, b"https://")
        .or_else(|| strip_ascii_prefix_ignore_case(without_query, b"http://"))
    {
        let (host, path) = after_scheme.split_once('/')?;
        if !host.eq_ignore_ascii_case("github.com") && !host.eq_ignore_ascii_case("www.github.com")
        {
            return None;
        }
        (path, true)
    } else if without_query.contains("://") {
        // Reject any other URL scheme (e.g. ftp:// or ssh://other-host/...).
        return None;
    } else if let Some(after) = strip_ascii_prefix_ignore_case(without_query, b"github.com/")
        .or_else(|| strip_ascii_prefix_ignore_case(without_query, b"www.github.com/"))
    {
        (after, true)
    } else {
        (without_query, false)
    };

    let cleaned = rest.trim_matches('/');
    if cleaned.is_empty() {
        return None;
    }
    let segments: Vec<&str> = cleaned.split('/').collect();
    if segments.len() < 2 {
        return None;
    }
    if !from_github_host && segments.len() != 2 {
        return None;
    }

    let owner = segments[0];
    let repo = strip_git_suffix(segments[1]);
    if !valid_github_owner(owner) || !valid_github_repo(repo) {
        return None;
    }
    Some((owner.to_string(), repo.to_string()))
}

/// Clamps `closedLimit` into `1..=200`.
pub fn normalize_closed_limit(limit: u32) -> u32 {
    limit.clamp(MIN_GITHUB_CLOSED_LIMIT, MAX_GITHUB_CLOSED_LIMIT)
}

/// Normalizes `sortBy` to `"updated"`, `"created"`, or `"number"` (default `"updated"`).
pub fn normalize_sort_by(raw: &str) -> String {
    let lower = raw.trim().to_lowercase();
    if ALLOWED_GITHUB_SORT_BY.contains(&lower.as_str()) {
        lower
    } else {
        DEFAULT_GITHUB_SORT_BY.to_string()
    }
}

fn pick_unique_column_name(
    primary: &str,
    secondary: &str,
    seen_names: &mut HashSet<String>,
) -> String {
    if seen_names.insert(primary.to_lowercase()) {
        return primary.to_string();
    }
    if seen_names.insert(secondary.to_lowercase()) {
        return secondary.to_string();
    }
    let mut n = 1usize;
    loop {
        let candidate = format!("{primary} ({n})");
        if seen_names.insert(candidate.to_lowercase()) {
            return candidate;
        }
        n += 1;
    }
}

/// Normalizes GitHub column mappings:
/// - Falls back to [`default_github_columns`] when input is empty or all invalid.
/// - Deduplicates column names and status labels case-insensitively.
/// - Strips `label` on `"open"` and `"closed"` columns; drops `"label"` columns
///   with an empty status label.
/// - Guarantees exactly one `"open"` column and one `"closed"` column.
pub fn normalize_github_columns(columns: Vec<GithubColumn>) -> Vec<GithubColumn> {
    if columns.is_empty() {
        return default_github_columns();
    }

    let mut seen_names: HashSet<String> = HashSet::new();
    let mut seen_labels: HashSet<String> = HashSet::new();
    let mut has_open = false;
    let mut has_closed = false;
    let mut cleaned: Vec<GithubColumn> = Vec::with_capacity(columns.len());

    for col in columns {
        let name = col.name.trim().to_string();
        if name.is_empty() {
            continue;
        }
        let name_key = name.to_lowercase();
        if seen_names.contains(&name_key) {
            continue;
        }
        let label = col.label.trim().to_string();
        let raw_kind = col.kind.trim().to_lowercase();
        let kind = match raw_kind.as_str() {
            "open" | "closed" | "label" => raw_kind,
            _ => {
                if !label.is_empty() {
                    "label".to_string()
                } else {
                    "open".to_string()
                }
            }
        };

        match kind.as_str() {
            "open" => {
                if has_open {
                    continue;
                }
                has_open = true;
                seen_names.insert(name_key);
                cleaned.push(GithubColumn {
                    name,
                    kind,
                    label: String::new(),
                });
            }
            "closed" => {
                if has_closed {
                    continue;
                }
                has_closed = true;
                seen_names.insert(name_key);
                cleaned.push(GithubColumn {
                    name,
                    kind,
                    label: String::new(),
                });
            }
            "label" => {
                if label.is_empty() {
                    continue;
                }
                let label_key = label.to_lowercase();
                if !seen_labels.insert(label_key) {
                    continue;
                }
                seen_names.insert(name_key);
                cleaned.push(GithubColumn { name, kind, label });
            }
            _ => unreachable!(),
        }
    }

    if cleaned.is_empty() {
        return default_github_columns();
    }

    if !has_open {
        let name = pick_unique_column_name("Todo", "Open", &mut seen_names);
        cleaned.insert(
            0,
            GithubColumn {
                name,
                kind: "open".to_string(),
                label: String::new(),
            },
        );
    }

    if !has_closed {
        let name = pick_unique_column_name("Done", "Closed", &mut seen_names);
        cleaned.push(GithubColumn {
            name,
            kind: "closed".to_string(),
            label: String::new(),
        });
    }

    cleaned
}

/// Normalizes a [`GithubBoard`] (trims strings, splits URL/`owner/repo` inputs,
/// enforces `type: "github"`, validates columns, clamps `closedLimit`, and
/// validates `sortBy`).
pub fn normalize_github_board(mut board: GithubBoard) -> GithubBoard {
    board.id = board.id.trim().to_string();
    board.board_type = GITHUB_BOARD_TYPE.to_string();
    board.title = board.title.trim().to_string();
    board.token = board.token.trim().to_string();

    let raw_owner = board.owner.trim().to_string();
    let raw_repo = board.repo.trim().to_string();
    if raw_repo.is_empty() {
        if let Some((owner, repo)) = parse_github_repo(&raw_owner) {
            board.owner = owner;
            board.repo = repo;
        } else {
            board.owner = raw_owner.trim_matches('/').to_string();
            board.repo = String::new();
        }
    } else if raw_owner.is_empty() {
        if let Some((owner, repo)) = parse_github_repo(&raw_repo) {
            board.owner = owner;
            board.repo = repo;
        } else {
            board.owner = String::new();
            board.repo = strip_git_suffix(raw_repo.trim_matches('/')).to_string();
        }
    } else {
        board.owner = raw_owner.trim_matches('/').to_string();
        board.repo = strip_git_suffix(raw_repo.trim_matches('/')).to_string();
    }

    board.columns = normalize_github_columns(board.columns);
    board.closed_limit = normalize_closed_limit(board.closed_limit);
    board.sort_by = normalize_sort_by(&board.sort_by);
    board
}

#[cfg(unix)]
fn restrict_permissions(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
}

#[cfg(not(unix))]
fn restrict_permissions(_path: &Path) {}

#[cfg(unix)]
fn write_private_file(path: &Path, content: &str) -> std::io::Result<()> {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)?;
    file.write_all(content.as_bytes())
}

#[cfg(not(unix))]
fn write_private_file(path: &Path, content: &str) -> std::io::Result<()> {
    fs::write(path, content)
}

impl Store {
    pub(super) fn github_path(&self) -> PathBuf {
        self.dir.join(GITHUB_FILE)
    }

    fn read_github_unlocked(&self) -> ApiResult<Vec<GithubBoard>> {
        let path = self.github_path();
        let text = match fs::read_to_string(&path) {
            Ok(text) => text,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(error) => return Err(ApiError::storage(error)),
        };
        let file: GithubFile = serde_json::from_str(&text)
            .map_err(|error| ApiError::storage(format!("`{GITHUB_FILE}` is damaged: {error}")))?;
        if file.version > FILE_VERSION {
            return Err(ApiError::invalid(
                "UNSUPPORTED_VERSION",
                format!("`{GITHUB_FILE}` was saved by a newer version of SAF Kanban."),
            ));
        }
        Ok(file
            .boards
            .into_iter()
            .map(normalize_github_board)
            .collect())
    }

    fn write_github_unlocked(&self, boards: &[GithubBoard]) -> ApiResult<()> {
        let file = GithubFile {
            version: FILE_VERSION,
            boards: boards.to_vec(),
        };
        let content = serde_json::to_string_pretty(&file).map_err(ApiError::storage)?;
        let path = self.github_path();
        let temp = self.dir.join(format!("{GITHUB_FILE}.{}.tmp", new_id()));
        if let Err(error) = write_private_file(&temp, &content) {
            let _ = fs::remove_file(&temp);
            return Err(ApiError::storage(error));
        }
        restrict_permissions(&temp);
        if let Err(error) = Self::rename_replacing(&temp, &path) {
            let _ = fs::remove_file(&temp);
            return Err(error);
        }
        restrict_permissions(&path);
        self.remember_github();
        Ok(())
    }

    pub fn list_github(&self) -> ApiResult<Vec<GithubBoard>> {
        let _guard = self.reading()?;
        self.read_github_unlocked()
    }

    pub fn get_github(&self, id: &str) -> ApiResult<Option<GithubBoard>> {
        let _guard = self.reading()?;
        let boards = self.read_github_unlocked()?;
        Ok(boards.into_iter().find(|board| board.id == id))
    }

    /// Replaces the whole GitHub board list (used by the desktop app to keep
    /// its UI state synchronized with `<data dir>/github.json`).
    pub fn replace_github(&self, boards: Vec<GithubBoard>) -> ApiResult<Vec<GithubBoard>> {
        let _guard = self.writing()?;
        let mut seen_ids = HashSet::new();
        let mut normalized = Vec::with_capacity(boards.len());
        for mut board in boards.into_iter().map(normalize_github_board) {
            if board.id.is_empty() || !valid_id(&board.id) || !seen_ids.insert(board.id.clone()) {
                let mut id = new_github_id();
                while !seen_ids.insert(id.clone()) {
                    id = new_github_id();
                }
                board.id = id;
            }
            normalized.push(board);
        }
        self.write_github_unlocked(&normalized)?;
        self.announce("boards", None);
        Ok(normalized)
    }

    /// Adds one GitHub board to `github.json`, preserving a unique valid caller
    /// ID or generating a fresh `gh-<8hex>` ID.
    pub fn add_github(&self, input: GithubBoard) -> ApiResult<GithubBoard> {
        let _guard = self.writing()?;
        let mut boards = self.read_github_unlocked()?;
        let mut board = normalize_github_board(input);
        let id = if !board.id.is_empty()
            && valid_id(&board.id)
            && boards.iter().all(|b| b.id != board.id)
        {
            board.id.clone()
        } else {
            let mut candidate = new_github_id();
            while boards.iter().any(|b| b.id == candidate) {
                candidate = new_github_id();
            }
            candidate
        };
        board.id = id;
        boards.push(board.clone());
        self.write_github_unlocked(&boards)?;
        self.announce("boards", None);
        Ok(board)
    }

    /// Updates one GitHub board's stored settings in `github.json`.
    pub fn update_github(&self, id: &str, patch: GithubBoardPatch) -> ApiResult<GithubBoard> {
        let _guard = self.writing()?;
        let mut boards = self.read_github_unlocked()?;
        let Some(board) = boards.iter_mut().find(|b| b.id == id) else {
            return Err(ApiError::board_not_found(id));
        };
        let original_id = board.id.clone();
        if let Some(title) = patch.title {
            board.title = title;
        }
        match (patch.owner, patch.repo) {
            (Some(owner), Some(repo)) => {
                board.owner = owner;
                board.repo = repo;
            }
            (Some(owner), None) => {
                if let Some((parsed_owner, parsed_repo)) = parse_github_repo(&owner) {
                    board.owner = parsed_owner;
                    board.repo = parsed_repo;
                } else {
                    board.owner = owner;
                }
            }
            (None, Some(repo)) => {
                if let Some((parsed_owner, parsed_repo)) = parse_github_repo(&repo) {
                    board.owner = parsed_owner;
                    board.repo = parsed_repo;
                } else {
                    board.repo = repo;
                }
            }
            (None, None) => {}
        }
        if let Some(token) = patch.token {
            board.token = token;
        }
        if let Some(columns) = patch.columns {
            board.columns = columns;
        }
        if let Some(closed_limit) = patch.closed_limit {
            board.closed_limit = closed_limit;
        }
        if let Some(sort_by) = patch.sort_by {
            board.sort_by = sort_by;
        }
        let mut normalized = normalize_github_board(board.clone());
        normalized.id = original_id;
        *board = normalized.clone();
        self.write_github_unlocked(&boards)?;
        self.announce("boards", None);
        Ok(normalized)
    }

    /// Removes one GitHub board from `github.json` (never touches the remote
    /// GitHub repository).
    pub fn delete_github(&self, id: &str) -> ApiResult<GithubBoard> {
        let _guard = self.writing()?;
        let mut boards = self.read_github_unlocked()?;
        let Some(index) = boards.iter().position(|b| b.id == id) else {
            return Err(ApiError::board_not_found(id));
        };
        let removed = boards.remove(index);
        self.write_github_unlocked(&boards)?;
        self.announce("boards", None);
        Ok(removed)
    }
}
