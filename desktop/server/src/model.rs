//! What a board file holds. Field names are camelCase in the files and in the
//! API, matching the web UI.

use std::fmt;

use serde::{Deserialize, Serialize};

/// Bumped when the file layout changes in a way older versions can't read.
pub const FILE_VERSION: u32 = 1;

pub const GITHUB_BOARD_TYPE: &str = "github";
pub const DEFAULT_GITHUB_CLOSED_LIMIT: u32 = 50;
pub const MIN_GITHUB_CLOSED_LIMIT: u32 = 1;
pub const MAX_GITHUB_CLOSED_LIMIT: u32 = 200;
pub const DEFAULT_GITHUB_SORT_BY: &str = "updated";
pub const ALLOWED_GITHUB_SORT_BY: [&str; 3] = ["updated", "created", "number"];

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LabelDef {
    pub name: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub color: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Task {
    pub id: String,
    pub title: String,
    pub issue_id: String,
    pub des: String,
    /// Name of the column the task is in.
    pub column: String,
    pub priority: String,
    pub assignee: String,
    /// Labels attached to this task.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub labels: Vec<String>,
    /// UTC, like `2026-11-16T08:30:00.000Z`.
    pub created_at: String,
    pub updated_at: String,
    /// UTC time the task last entered its current column. Empty for tasks
    /// saved before this was tracked.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub moved_at: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct DeletedTask {
    #[serde(flatten)]
    pub task: Task,
    pub deleted_at: String,
    /// The tasks right before and after it in its column when it was deleted,
    /// to put it back in the same place. Empty when there was none, and in
    /// files from before restoring existed.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub previous_id: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub next_id: String,
}

/// One board file. `tasks` is in board order: a column shows its tasks in the
/// order they appear here.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Board {
    pub version: u32,
    pub id: String,
    pub title: String,
    /// Prefix for issue links, e.g. `https://github.com/OWNER/REPO/issues/`.
    pub issue_link: String,
    /// Boards are listed oldest first.
    pub created_at: String,
    pub columns: Vec<String>,
    pub users: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub labels: Vec<LabelDef>,
    pub tasks: Vec<Task>,
    /// Deleted tasks, oldest first.
    pub history: Vec<DeletedTask>,
}

/// A board without its tasks and history.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardInfo {
    pub id: String,
    pub title: String,
    pub issue_link: String,
    pub columns: Vec<String>,
    pub users: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub labels: Vec<LabelDef>,
    pub task_count: usize,
}

impl From<&Board> for BoardInfo {
    fn from(board: &Board) -> Self {
        Self {
            id: board.id.clone(),
            title: board.title.clone(),
            issue_link: board.issue_link.clone(),
            columns: board.columns.clone(),
            users: board.users.clone(),
            labels: board.labels.clone(),
            task_count: board.tasks.len(),
        }
    }
}

/// Settings for a Google Sheet board, shared between the desktop app and the CLI
/// in `<data dir>/sheets.json`. Field names match the web UI's `BOARD_FIELDS`.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SheetBoard {
    pub id: String,
    pub title: String,
    pub sheet_id: String,
    pub script_id: String,
    pub user_key: String,
    pub jira_link: String,
}

/// One column mapping for a GitHub Issues board.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct GithubColumn {
    pub name: String,
    /// `"open"` (catch-all open issues), `"label"` (open issues with `label`),
    /// or `"closed"` (closed issues).
    pub kind: String,
    /// Status label name for `"label"` columns; empty for `"open"` and `"closed"`.
    pub label: String,
}

/// Default 4-column mapping matching the Web UI and canonical schema.
pub fn default_github_columns() -> Vec<GithubColumn> {
    vec![
        GithubColumn {
            name: "Todo".to_string(),
            kind: "open".to_string(),
            label: String::new(),
        },
        GithubColumn {
            name: "In Progress".to_string(),
            kind: "label".to_string(),
            label: "status:in-progress".to_string(),
        },
        GithubColumn {
            name: "In Review".to_string(),
            kind: "label".to_string(),
            label: "status:review".to_string(),
        },
        GithubColumn {
            name: "Done".to_string(),
            kind: "closed".to_string(),
            label: String::new(),
        },
    ]
}

fn deserialize_closed_limit<'de, D>(deserializer: D) -> Result<u32, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let value = Option::<i64>::deserialize(deserializer)?;
    Ok(match value {
        None => DEFAULT_GITHUB_CLOSED_LIMIT,
        Some(n) if n <= 0 => 0, // clamped to MIN_GITHUB_CLOSED_LIMIT (1) on normalize
        Some(n) => u32::try_from(n).unwrap_or(u32::MAX),
    })
}

/// Settings for a GitHub Issues board, shared between the desktop app and the
/// CLI in `<data dir>/github.json` (mode `0600` on Unix).
///
/// Unknown fields (such as untrusted `apiBase`) are intentionally ignored on
/// deserialization and never stored.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct GithubBoard {
    pub id: String,
    #[serde(rename = "type")]
    pub board_type: String,
    pub title: String,
    pub owner: String,
    pub repo: String,
    pub token: String,
    pub columns: Vec<GithubColumn>,
    #[serde(deserialize_with = "deserialize_closed_limit")]
    pub closed_limit: u32,
    pub sort_by: String,
}

impl Default for GithubBoard {
    fn default() -> Self {
        Self {
            id: String::new(),
            board_type: GITHUB_BOARD_TYPE.to_string(),
            title: String::new(),
            owner: String::new(),
            repo: String::new(),
            token: String::new(),
            columns: default_github_columns(),
            closed_limit: DEFAULT_GITHUB_CLOSED_LIMIT,
            sort_by: DEFAULT_GITHUB_SORT_BY.to_string(),
        }
    }
}

impl fmt::Debug for GithubBoard {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("GithubBoard")
            .field("id", &self.id)
            .field("board_type", &self.board_type)
            .field("title", &self.title)
            .field("owner", &self.owner)
            .field("repo", &self.repo)
            .field(
                "token",
                if self.token.is_empty() {
                    &""
                } else {
                    &"<redacted>"
                },
            )
            .field("columns", &self.columns)
            .field("closed_limit", &self.closed_limit)
            .field("sort_by", &self.sort_by)
            .finish()
    }
}

impl GithubBoard {
    /// Human-readable display title: explicit `title`, else `owner/repo`, else `"Untitled board"`.
    pub fn display_title(&self) -> String {
        let trimmed = self.title.trim();
        if !trimmed.is_empty() {
            trimmed.to_string()
        } else if !self.owner.trim().is_empty() && !self.repo.trim().is_empty() {
            format!("{}/{}", self.owner.trim(), self.repo.trim())
        } else {
            "Untitled board".to_string()
        }
    }

    pub fn has_token(&self) -> bool {
        !self.token.trim().is_empty()
    }

    pub fn is_read_only(&self) -> bool {
        !self.has_token()
    }

    pub fn summary(&self) -> GithubBoardSummary {
        GithubBoardSummary::from(self)
    }

    /// Status label names configured on `"label"` columns.
    pub fn status_labels(&self) -> Vec<String> {
        self.columns
            .iter()
            .filter(|c| c.kind == "label" && !c.label.trim().is_empty())
            .map(|c| c.label.trim().to_string())
            .collect()
    }
}

/// Redacted view of a [`GithubBoard`] for CLI output and summaries.
/// Structurally omits `token` and exposes only `hasToken` / `readOnly`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubBoardSummary {
    pub id: String,
    #[serde(rename = "type")]
    pub board_type: String,
    pub title: String,
    pub owner: String,
    pub repo: String,
    pub has_token: bool,
    pub read_only: bool,
    pub columns: Vec<GithubColumn>,
    pub closed_limit: u32,
    pub sort_by: String,
}

impl From<&GithubBoard> for GithubBoardSummary {
    fn from(board: &GithubBoard) -> Self {
        let has_token = board.has_token();
        Self {
            id: board.id.clone(),
            board_type: GITHUB_BOARD_TYPE.to_string(),
            title: board.display_title(),
            owner: board.owner.clone(),
            repo: board.repo.clone(),
            has_token,
            read_only: !has_token,
            columns: board.columns.clone(),
            closed_limit: board.closed_limit,
            sort_by: board.sort_by.clone(),
        }
    }
}
