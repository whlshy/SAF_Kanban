//! Board lookup and management (`new-board`, `edit-board`, `delete-board`,
//! `attach`, `import`, `export`) shared across local, Google Sheet, and GitHub boards.

use std::collections::HashSet;
use std::path::PathBuf;

use serde_json::{json, Map, Value};

use crate::github;
use crate::mcp;
use crate::model::{
    GithubBoard, GithubColumn, SheetBoard, DEFAULT_GITHUB_CLOSED_LIMIT, DEFAULT_GITHUB_SORT_BY,
    GITHUB_BOARD_TYPE,
};
use crate::sheet;
use crate::store::{
    normalize_closed_limit, normalize_github_columns, normalize_script_id, normalize_sheet_id,
    normalize_sort_by, parse_github_repo, unique_title, GithubBoardPatch, NewBoard,
    DeletedBoard, SheetBoardPatch, Store, DEFAULT_SHEET_BOARD_ID,
};
use crate::transfer::{
    decrypt_import_payload, export_local_board_json, export_settings_json, parse_import_payload,
    safe_filename_part, today_ymd, ImportedPayload,
};

use super::args::{list, read_file_text, Args};
use super::format::{show_board_info, text};
use super::{pretty, usage, Failure};

/// A resolved board: local file, Google Sheet entry, or GitHub Issues repo entry.
pub(super) enum BoardRef {
    Local(String),
    Sheet(SheetBoard),
    Github(GithubBoard),
}

pub(super) fn sheet_summary(board: &SheetBoard) -> Value {
    json!({
        "id": board.id,
        "type": "sheet",
        "title": sheet::board_title_display(board),
        "sheetId": board.sheet_id,
        "hasScript": !board.script_id.trim().is_empty(),
        "userKey": board.user_key,
        "issueLink": board.jira_link,
    })
}

/// Redacted summary for a GitHub board — NEVER includes the raw `token`.
pub(super) fn github_summary(board: &GithubBoard) -> Value {
    let has_token = !board.token.trim().is_empty();
    json!({
        "id": board.id,
        "type": "github",
        "title": board.display_title(),
        "owner": board.owner,
        "repo": board.repo,
        "hasToken": has_token,
        "readOnly": !has_token,
        "columns": board.columns,
        "closedLimit": board.closed_limit,
        "sortBy": board.sort_by,
    })
}

/// Lists all boards (local, then Google Sheet, then GitHub), never exposing secrets.
pub(super) fn list_all_boards(store: &Store) -> Result<Vec<Value>, Failure> {
    let local = mcp::run(store, "list_boards", &json!({}))?;
    let mut all: Vec<Value> = local
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .map(|mut item| {
            if let Some(obj) = item.as_object_mut() {
                obj.insert("type".to_string(), json!("local"));
            }
            item
        })
        .collect();
    let sheets = store
        .list_sheets()
        .map_err(|error| Failure::Failed(format!("{} ({})", error.message, error.code)))?;
    all.extend(sheets.iter().map(sheet_summary));
    let gh_boards = store
        .list_github()
        .map_err(|error| Failure::Failed(format!("{} ({})", error.message, error.code)))?;
    all.extend(gh_boards.iter().map(github_summary));
    Ok(all)
}

/// Resolves `<board>` by id, then exact title, then case-insensitive title,
/// searching local, Google Sheet, and GitHub boards.
pub(super) fn find_board(store: &Store, reference: &str) -> Result<BoardRef, Failure> {
    let local_val = mcp::run(store, "list_boards", &json!({}))?;
    let local = local_val.as_array().cloned().unwrap_or_default();
    let sheets = store
        .list_sheets()
        .map_err(|error| Failure::Failed(format!("{} ({})", error.message, error.code)))?;
    let gh_boards = store
        .list_github()
        .map_err(|error| Failure::Failed(format!("{} ({})", error.message, error.code)))?;

    if local.iter().any(|board| board["id"] == reference) {
        return Ok(BoardRef::Local(reference.to_string()));
    }
    if let Some(found) = sheets.iter().find(|board| board.id == reference) {
        return Ok(BoardRef::Sheet(found.clone()));
    }
    if let Some(found) = gh_boards.iter().find(|board| board.id == reference) {
        return Ok(BoardRef::Github(found.clone()));
    }

    let wanted = reference.trim();
    let mut matches: Vec<(String, BoardRef)> = Vec::new();
    for exact in [true, false] {
        for board in &local {
            let title = board["title"].as_str().unwrap_or("").trim();
            let hit = if exact {
                title == wanted
            } else {
                title.to_lowercase() == wanted.to_lowercase()
            };
            if hit {
                let id = board["id"].as_str().unwrap_or("").to_string();
                matches.push((id.clone(), BoardRef::Local(id)));
            }
        }
        for board in &sheets {
            let title = sheet::board_title_display(board);
            let hit = if exact {
                title == wanted
            } else {
                title.to_lowercase() == wanted.to_lowercase()
            };
            if hit {
                matches.push((board.id.clone(), BoardRef::Sheet(board.clone())));
            }
        }
        for board in &gh_boards {
            let title = board.display_title();
            let hit = if exact {
                title == wanted
            } else {
                title.to_lowercase() == wanted.to_lowercase()
            };
            if hit {
                matches.push((board.id.clone(), BoardRef::Github(board.clone())));
            }
        }
        if !matches.is_empty() {
            break;
        }
    }

    match matches.len() {
        1 => Ok(matches.remove(0).1),
        0 => {
            let mut known: Vec<String> = local
                .iter()
                .map(|b| format!("{} [{}]", text(&b["title"]), text(&b["id"])))
                .collect();
            known.extend(
                sheets
                    .iter()
                    .map(|b| format!("{} [{}]", sheet::board_title_display(b), b.id)),
            );
            known.extend(
                gh_boards
                    .iter()
                    .map(|b| format!("{} [{}]", b.display_title(), b.id)),
            );
            Err(Failure::Failed(if known.is_empty() {
                format!("There is no board `{reference}`; there are no boards yet.")
            } else {
                format!(
                    "There is no board `{reference}`. The boards are: {}.",
                    known.join(", ")
                )
            }))
        }
        _ => {
            let ids: Vec<String> = matches.into_iter().map(|(id, _)| id).collect();
            Err(Failure::Failed(format!(
                "Several boards are named `{reference}`; give one of their ids instead: {}.",
                ids.join(", ")
            )))
        }
    }
}

fn taken_titles(store: &Store) -> Result<HashSet<String>, Failure> {
    let mut set = HashSet::new();
    for board in list_all_boards(store)? {
        let title = text(&board["title"]).trim();
        if !title.is_empty() {
            set.insert(title.to_string());
        }
    }
    Ok(set)
}

fn parse_label_defs_arg(raw: &str) -> Result<Value, Failure> {
    let mut defs = Vec::new();
    for item in raw.split(',') {
        let entry = item.trim();
        if entry.is_empty() {
            continue;
        }
        let (name, color) = match entry.rsplit_once(':') {
            Some((left, right)) if !left.trim().is_empty() => (left.trim(), right.trim()),
            _ => (entry, ""),
        };
        if name.is_empty() {
            continue;
        }
        defs.push(json!({ "name": name, "color": color }));
    }
    Ok(Value::Array(defs))
}

/// Parses `--columns "Todo,In Progress=status:in-progress,In Review=status:review,Done"`
/// into canonical `GithubColumn` definitions.
fn parse_github_columns_arg(raw: &str) -> Vec<GithubColumn> {
    let entries: Vec<&str> = raw
        .split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .collect();
    if entries.is_empty() {
        return normalize_github_columns(Vec::new());
    }
    let plain_indices: Vec<usize> = entries
        .iter()
        .enumerate()
        .filter(|(_, s)| !s.contains('='))
        .map(|(i, _)| i)
        .collect();
    let last_plain = plain_indices.last().copied();
    let first_plain = plain_indices.first().copied();

    let mut cols = Vec::with_capacity(entries.len());
    for (idx, entry) in entries.into_iter().enumerate() {
        if let Some((name, label)) = entry.split_once('=') {
            cols.push(GithubColumn {
                name: name.trim().to_string(),
                kind: "label".to_string(),
                label: label.trim().to_string(),
            });
        } else if Some(idx) == last_plain && plain_indices.len() >= 2 {
            cols.push(GithubColumn {
                name: entry.to_string(),
                kind: "closed".to_string(),
                label: String::new(),
            });
        } else if Some(idx) == first_plain {
            cols.push(GithubColumn {
                name: entry.to_string(),
                kind: "open".to_string(),
                label: String::new(),
            });
        } else {
            cols.push(GithubColumn {
                name: entry.to_string(),
                kind: "label".to_string(),
                label: format!("status:{}", entry.to_lowercase().replace(' ', "-")),
            });
        }
    }
    normalize_github_columns(cols)
}

fn resolve_token_option(args: &Args) -> Result<Option<String>, Failure> {
    if args.option("token").is_some() && args.option("token-env").is_some() {
        return Err(usage("Give either --token or --token-env, not both."));
    }
    if let Some(raw) = args.option("token") {
        if raw == "-" {
            return read_file_text("-", "the GitHub token").map(|s| Some(s.trim().to_string()));
        }
        return Ok(Some(raw.trim().to_string()));
    }
    if let Some(env_name) = args.option("token-env") {
        let name = env_name.trim();
        let val = std::env::var(name).map_err(|_| {
            Failure::Failed(format!(
                "Environment variable `{name}` is not set for --token-env."
            ))
        })?;
        return Ok(Some(val.trim().to_string()));
    }
    Ok(None)
}

fn parse_closed_limit_opt(args: &Args) -> Result<Option<u32>, Failure> {
    args.option("closed-limit")
        .map(|raw| {
            raw.trim()
                .parse::<u32>()
                .map(normalize_closed_limit)
                .map_err(|_| usage("--closed-limit must be an integer between 1 and 200."))
        })
        .transpose()
}

pub(super) fn cmd_new_board(store: &Store, args: &Args) -> Result<String, Failure> {
    args.expect(
        &["name"],
        &[
            "columns",
            "users",
            "labels",
            "issue-link",
            "sheet",
            "script",
            "user",
            "repo",
            "token",
            "token-env",
            "closed-limit",
            "sort-by",
        ],
    )?;
    let shown = |value: Value, plain: String| if args.json { pretty(&value) } else { plain };
    let is_sheet = args.option("sheet").is_some() || args.option("script").is_some();
    let is_github = args.option("repo").is_some()
        || args.option("token").is_some()
        || args.option("token-env").is_some()
        || args.option("closed-limit").is_some()
        || args.option("sort-by").is_some();

    if is_sheet && is_github {
        return Err(usage(
            "Choose either a Google Sheet board (--script/--sheet) or a GitHub board (--repo), not both.",
        ));
    }

    if is_github {
        if args.option("users").is_some()
            || args.option("user").is_some()
            || args.option("issue-link").is_some()
            || args.option("labels").is_some()
        {
            return Err(usage(
                "GitHub boards fetch assignees, labels, and issue links directly from the repository; omit --users, --user, --issue-link, and --labels.",
            ));
        }
        let raw_repo = args
            .option("repo")
            .ok_or_else(|| usage("A GitHub board requires --repo <owner/repo or URL>."))?;
        let (owner, repo) = parse_github_repo(raw_repo).ok_or_else(|| {
            usage(format!(
                "`{raw_repo}` is not a valid GitHub repository (use owner/repo or a github.com URL)."
            ))
        })?;
        let token = resolve_token_option(args)?.unwrap_or_default();
        let columns = args
            .option("columns")
            .map(parse_github_columns_arg)
            .unwrap_or_else(|| normalize_github_columns(Vec::new()));
        let closed_limit = parse_closed_limit_opt(args)?.unwrap_or(DEFAULT_GITHUB_CLOSED_LIMIT);
        let sort_by = args
            .option("sort-by")
            .map(normalize_sort_by)
            .unwrap_or_else(|| DEFAULT_GITHUB_SORT_BY.to_string());

        let probe = GithubBoard {
            id: String::new(),
            board_type: GITHUB_BOARD_TYPE.to_string(),
            title: args.words[0].clone(),
            owner: owner.clone(),
            repo: repo.clone(),
            token: token.clone(),
            columns: columns.clone(),
            closed_limit,
            sort_by: sort_by.clone(),
        };
        let info = github::test_repo(&probe).map_err(Failure::Failed)?;
        if !info.has_issues {
            return Err(Failure::Failed(format!(
                "Issues are disabled for `{}` on GitHub (GITHUB_ISSUES_DISABLED).",
                info.full_name
            )));
        }
        let taken = taken_titles(store)?;
        let title = unique_title(&args.words[0], &taken, &format!("{owner}/{repo}"));
        let created = store
            .add_github(GithubBoard { title, ..probe })
            .map_err(|e| Failure::Failed(format!("{} ({})", e.message, e.code)))?;
        let view = github_summary(&created);
        return Ok(shown(view.clone(), show_board_info("Created", &view)));
    }

    if is_sheet {
        if args.option("columns").is_some()
            || args.option("users").is_some()
            || args.option("labels").is_some()
        {
            return Err(usage(
                "Google Sheet boards manage columns, assignees and labels in the spreadsheet's `columns`, `users` and `labels` tabs; omit --columns, --users and --labels.",
            ));
        }
        let raw_script = args.option("script").ok_or_else(|| {
            usage("A Google Sheet board requires --script <URL or ID> (Apps Script v5+).")
        })?;
        let script_id = normalize_script_id(raw_script);
        let mut sheet_id = args
            .option("sheet")
            .map(normalize_sheet_id)
            .unwrap_or_default();

        let info = sheet::check_info(&script_id, &sheet_id).map_err(Failure::Failed)?;
        if sheet_id.is_empty() {
            sheet_id = info.id;
        }
        let taken = taken_titles(store)?;
        let title = unique_title(&args.words[0], &taken, "SAF Kanban");
        let created = store
            .add_sheet(SheetBoard {
                id: String::new(),
                title,
                sheet_id,
                script_id,
                user_key: args.option("user").unwrap_or("").to_string(),
                jira_link: args.option("issue-link").unwrap_or("").to_string(),
            })
            .map_err(|e| Failure::Failed(format!("{} ({})", e.message, e.code)))?;
        let view = sheet_summary(&created);
        return Ok(shown(view.clone(), show_board_info("Created", &view)));
    }

    if args.option("user").is_some() {
        return Err(usage(
            "`--user` is only for Google Sheet boards (use `--users` for local boards).",
        ));
    }
    let mut arguments = json!({ "title": args.words[0] });
    if let Some(columns) = args.option("columns") {
        arguments["columns"] = list(columns);
    }
    if let Some(users) = args.option("users") {
        arguments["users"] = list(users);
    }
    if let Some(labels) = args.option("labels") {
        arguments["labels"] = parse_label_defs_arg(labels)?;
    }
    if let Some(link) = args.option("issue-link") {
        arguments["issueLink"] = json!(link);
    }
    let created = mcp::run(store, "create_board", &arguments)?;
    Ok(shown(created.clone(), show_board_info("Created", &created)))
}

pub(super) fn cmd_edit_board(store: &Store, args: &Args) -> Result<String, Failure> {
    args.expect(
        &["board"],
        &[
            "name",
            "columns",
            "rename",
            "users",
            "labels",
            "rename-label",
            "issue-link",
            "sheet",
            "script",
            "user",
            "repo",
            "token",
            "token-env",
            "closed-limit",
            "sort-by",
        ],
    )?;
    if args.options.is_empty() {
        return Err(usage("Say what to change, e.g. --name \"New name\"."));
    }
    let shown = |value: Value, plain: String| if args.json { pretty(&value) } else { plain };

    match find_board(store, &args.words[0])? {
        BoardRef::Github(existing) => {
            if args.option("sheet").is_some()
                || args.option("script").is_some()
                || args.option("user").is_some()
                || args.option("users").is_some()
                || args.option("issue-link").is_some()
                || !args.all("rename").is_empty()
            {
                return Err(usage(
                    "GitHub boards support --name, --repo, --token, --token-env, --columns, --closed-limit, --sort-by, --labels, and --rename-label.",
                ));
            }
            let (owner_patch, repo_patch) = match args.option("repo") {
                Some(raw_repo) => {
                    let (o, r) = parse_github_repo(raw_repo).ok_or_else(|| {
                        usage(format!("`{raw_repo}` is not a valid GitHub repository."))
                    })?;
                    (Some(o), Some(r))
                }
                None => (None, None),
            };
            let token_patch = resolve_token_option(args)?;
            let columns_patch = args.option("columns").map(parse_github_columns_arg);
            let closed_limit_patch = parse_closed_limit_opt(args)?;
            let sort_by_patch = args.option("sort-by").map(normalize_sort_by);

            let patch = GithubBoardPatch {
                title: args.option("name").map(str::to_string),
                owner: owner_patch,
                repo: repo_patch,
                token: token_patch,
                columns: columns_patch,
                closed_limit: closed_limit_patch,
                sort_by: sort_by_patch,
            };
            let updated = store
                .update_github(&existing.id, patch)
                .map_err(|e| Failure::Failed(format!("{} ({})", e.message, e.code)))?;

            let mut label_renames = Map::new();
            for rename in args.all("rename-label") {
                let (from, to) = rename
                    .split_once('=')
                    .ok_or_else(|| usage("--rename-label takes OLD=NEW."))?;
                label_renames.insert(from.trim().to_string(), json!(to.trim()));
            }
            let labels_arg = match args.option("labels") {
                Some(raw) => Some(parse_label_defs_arg(raw)?),
                None => None,
            };
            let mut view = github_summary(&updated);
            if labels_arg.is_some() || !label_renames.is_empty() {
                let saved_labels =
                    github::save_labels(&updated, labels_arg.as_ref(), &label_renames)
                        .map_err(Failure::Failed)?;
                view["labels"] = saved_labels;
            }
            Ok(shown(view.clone(), show_board_info("Updated", &view)))
        }
        BoardRef::Sheet(existing) => {
            if args.option("repo").is_some()
                || args.option("token").is_some()
                || args.option("token-env").is_some()
                || args.option("closed-limit").is_some()
                || args.option("sort-by").is_some()
            {
                return Err(usage(
                    "`--repo`, `--token`, `--token-env`, `--closed-limit` and `--sort-by` are only for GitHub boards.",
                ));
            }
            if args.option("columns").is_some()
                || args.option("users").is_some()
                || !args.all("rename").is_empty()
            {
                return Err(Failure::Failed(
                    "Google Sheet boards manage columns and assignees in the spreadsheet's `columns` and `users` tabs."
                        .to_string(),
                ));
            }
            let new_sheet_id = args
                .option("sheet")
                .map(normalize_sheet_id)
                .unwrap_or_else(|| existing.sheet_id.clone());
            let new_script_id = args
                .option("script")
                .map(normalize_script_id)
                .unwrap_or_else(|| existing.script_id.clone());
            if (args.option("sheet").is_some() || args.option("script").is_some())
                && !new_script_id.is_empty()
            {
                sheet::check_info(&new_script_id, &new_sheet_id).map_err(Failure::Failed)?;
            }
            let patch = SheetBoardPatch {
                title: args.option("name").map(str::to_string),
                sheet_id: args.option("sheet").map(str::to_string),
                script_id: args.option("script").map(str::to_string),
                user_key: args.option("user").map(str::to_string),
                jira_link: args.option("issue-link").map(str::to_string),
            };
            let updated = store
                .update_sheet(&existing.id, patch)
                .map_err(|e| Failure::Failed(format!("{} ({})", e.message, e.code)))?;

            let mut label_renames = Map::new();
            for rename in args.all("rename-label") {
                let (from, to) = rename
                    .split_once('=')
                    .ok_or_else(|| usage("--rename-label takes OLD=NEW."))?;
                label_renames.insert(from.trim().to_string(), json!(to.trim()));
            }
            let labels_arg = match args.option("labels") {
                Some(raw) => Some(parse_label_defs_arg(raw)?),
                None => None,
            };
            let mut view = sheet_summary(&updated);
            if labels_arg.is_some() || !label_renames.is_empty() {
                let saved_labels =
                    sheet::save_labels(&updated, labels_arg.as_ref(), &label_renames)
                        .map_err(Failure::Failed)?;
                view["labels"] = saved_labels;
            }
            Ok(shown(view.clone(), show_board_info("Updated", &view)))
        }
        BoardRef::Local(board_id) => {
            if args.option("sheet").is_some()
                || args.option("script").is_some()
                || args.option("user").is_some()
                || args.option("repo").is_some()
                || args.option("token").is_some()
                || args.option("token-env").is_some()
                || args.option("closed-limit").is_some()
                || args.option("sort-by").is_some()
            {
                return Err(usage(
                    "`--sheet`, `--script`, `--user` are for Google Sheet boards; `--repo`, `--token`, `--token-env`, `--closed-limit`, `--sort-by` are for GitHub boards.",
                ));
            }
            let mut arguments = json!({ "board": board_id });
            if let Some(name) = args.option("name") {
                arguments["title"] = json!(name);
            }
            if let Some(columns) = args.option("columns") {
                arguments["columns"] = list(columns);
            }
            if let Some(users) = args.option("users") {
                arguments["users"] = list(users);
            }
            if let Some(labels) = args.option("labels") {
                arguments["labels"] = parse_label_defs_arg(labels)?;
            }
            if let Some(link) = args.option("issue-link") {
                arguments["issueLink"] = json!(link);
            }
            let mut renames = Map::new();
            for rename in args.all("rename") {
                let (from, to) = rename
                    .split_once('=')
                    .ok_or_else(|| usage("--rename takes OLD=NEW."))?;
                renames.insert(from.trim().to_string(), json!(to.trim()));
            }
            if !renames.is_empty() {
                arguments["renameColumns"] = Value::Object(renames);
            }
            let mut label_renames = Map::new();
            for rename in args.all("rename-label") {
                let (from, to) = rename
                    .split_once('=')
                    .ok_or_else(|| usage("--rename-label takes OLD=NEW."))?;
                label_renames.insert(from.trim().to_string(), json!(to.trim()));
            }
            if !label_renames.is_empty() {
                arguments["renameLabels"] = Value::Object(label_renames);
            }
            let updated = mcp::run(store, "update_board", &arguments)?;
            Ok(shown(updated.clone(), show_board_info("Updated", &updated)))
        }
    }
}

pub(super) fn cmd_delete_board(store: &Store, args: &Args) -> Result<String, Failure> {
    args.expect(&["board"], &[])?;
    let shown = |value: Value, plain: String| if args.json { pretty(&value) } else { plain };

    match find_board(store, &args.words[0])? {
        BoardRef::Local(board_id) => {
            let board = store
                .get_board(&board_id)
                .map_err(|e| Failure::Failed(format!("{} ({})", e.message, e.code)))?;
            store
                .delete_board(&board_id)
                .map_err(|e| Failure::Failed(format!("{} ({})", e.message, e.code)))?;
            let result = json!({
                "deleted": true,
                "type": "local",
                "id": board.id,
                "title": board.title,
            });
            Ok(shown(
                result,
                format!(
                    "Deleted local board [{}] {} (moved to the trash folder).",
                    board.id, board.title
                ),
            ))
        }
        BoardRef::Sheet(board) => {
            let removed = store
                .delete_sheet(&board.id)
                .map_err(|e| Failure::Failed(format!("{} ({})", e.message, e.code)))?;
            let title = sheet::board_title_display(&removed);
            let result = json!({
                "deleted": true,
                "type": "sheet",
                "id": removed.id,
                "title": title,
            });
            Ok(shown(
                result,
                format!(
                    "Removed Google Sheet board [{}] {} from SAF Kanban (the Google Sheet itself was not deleted).",
                    removed.id, title
                ),
            ))
        }
        BoardRef::Github(board) => {
            let removed = store
                .delete_github(&board.id)
                .map_err(|e| Failure::Failed(format!("{} ({})", e.message, e.code)))?;
            let title = removed.display_title();
            let result = json!({
                "deleted": true,
                "type": "github",
                "id": removed.id,
                "title": title,
                "owner": removed.owner,
                "repo": removed.repo,
            });
            Ok(shown(
                result,
                format!(
                    "Removed GitHub board [{}] {} ({}/{}) from SAF Kanban (the GitHub repository was not touched).",
                    removed.id, title, removed.owner, removed.repo
                ),
            ))
        }
    }
}

pub(super) fn cmd_import(store: &Store, args: &Args) -> Result<String, Failure> {
    args.expect(&["file"], &["password"])?;
    let shown = |value: Value, plain: String| if args.json { pretty(&value) } else { plain };
    let raw_text = read_file_text(&args.words[0], "the import file")?;
    let parsed = match parse_import_payload(&raw_text).map_err(Failure::Failed)? {
        ImportedPayload::Encrypted { encryption, data } => {
            let password = args
                .option("password")
                .map(str::to_string)
                .or_else(|| {
                    std::env::var("SAF_KANBAN_PASSWORD")
                        .ok()
                        .filter(|v| !v.is_empty())
                })
                .ok_or_else(|| {
                    Failure::Failed(
                        "This export file is password-protected. Pass `--password <PASSWORD>` (or set `SAF_KANBAN_PASSWORD`)."
                            .to_string(),
                    )
                })?;
            decrypt_import_payload(&encryption, &data, &password).map_err(Failure::Failed)?
        }
        other => other,
    };

    match parsed {
        ImportedPayload::LocalBoard(exported) => {
            let taken = taken_titles(store)?;
            let title = unique_title(&exported.board.title, &taken, "Untitled board");
            let created = store
                .create_board(NewBoard {
                    title,
                    issue_link: exported.board.issue_link,
                    columns: Some(exported.board.columns),
                    users: exported.board.users,
                    labels: exported.board.labels,
                    tasks: exported.board.tasks,
                    history: exported.board.history,
                    attachments: exported.attachments,
                })
                .map_err(|e| Failure::Failed(format!("{} ({})", e.message, e.code)))?;
            let value = json!({
                "imported": "local",
                "board": created,
            });
            Ok(shown(
                value,
                format!(
                    "Imported local board [{}] {} ({} task{}).",
                    created.id,
                    created.title,
                    created.task_count,
                    if created.task_count == 1 { "" } else { "s" }
                ),
            ))
        }
        ImportedPayload::Settings(settings) => {
            let mut taken = taken_titles(store)?;
            let existing_sheet_count = store
                .list_sheets()
                .map_err(|e| Failure::Failed(format!("{} ({})", e.message, e.code)))?
                .len();
            let mut added = Vec::new();

            for (idx, mut item) in settings.sheets.into_iter().enumerate() {
                let fallback = if existing_sheet_count == 0 && idx == 0 {
                    "SAF Kanban"
                } else {
                    "Untitled board"
                };
                let title = unique_title(&item.title, &taken, fallback);
                let display = if title.is_empty() {
                    fallback.to_string()
                } else {
                    title.clone()
                };
                taken.insert(display);
                item.title = title;
                item.id = if existing_sheet_count == 0 && idx == 0 {
                    DEFAULT_SHEET_BOARD_ID.to_string()
                } else {
                    String::new()
                };
                let saved = store
                    .add_sheet(item)
                    .map_err(|e| Failure::Failed(format!("{} ({})", e.message, e.code)))?;
                added.push(sheet_summary(&saved));
            }

            for mut item in settings.github {
                let fallback = if !item.owner.is_empty() && !item.repo.is_empty() {
                    format!("{}/{}", item.owner, item.repo)
                } else {
                    "Untitled board".to_string()
                };
                let title = unique_title(&item.title, &taken, &fallback);
                let display = if title.is_empty() {
                    fallback.clone()
                } else {
                    title.clone()
                };
                taken.insert(display);
                item.title = title;
                item.id = String::new();
                let saved = store
                    .add_github(item)
                    .map_err(|e| Failure::Failed(format!("{} ({})", e.message, e.code)))?;
                added.push(github_summary(&saved));
            }

            let lines: Vec<String> = added
                .iter()
                .map(|b| format!("  [{}] {} ({})", text(&b["id"]), text(&b["title"]), text(&b["type"])))
                .collect();
            let kind = if added.iter().all(|b| text(&b["type"]) == "sheet") {
                "sheets"
            } else if added.iter().all(|b| text(&b["type"]) == "github") {
                "github"
            } else {
                "settings"
            };
            let value = json!({
                "imported": kind,
                "boards": added,
            });
            Ok(shown(
                value,
                format!(
                    "Imported {} board{}:\n{}",
                    lines.len(),
                    if lines.len() == 1 { "" } else { "s" },
                    lines.join("\n")
                ),
            ))
        }
        ImportedPayload::Encrypted { .. } => Err(Failure::Failed(
            "Nested encrypted files are not supported.".to_string(),
        )),
    }
}

pub(super) fn cmd_attach(store: &Store, args: &Args) -> Result<String, Failure> {
    args.expect(&["board", "file"], &[])?;
    let shown = |value: Value, plain: String| if args.json { pretty(&value) } else { plain };
    let board_id = match find_board(store, &args.words[0])? {
        BoardRef::Local(id) => id,
        BoardRef::Sheet(_) => {
            return Err(Failure::Failed(
                "Local image attachments are only supported on local boards (Google Sheet boards can link external https:// images in Markdown)."
                    .to_string(),
            ));
        }
        BoardRef::Github(_) => {
            return Err(Failure::Failed(
                "Local image attachments are only supported on local boards (GitHub Issues have no public image upload API; link external https:// images in Markdown)."
                    .to_string(),
            ));
        }
    };
    let file_path = PathBuf::from(&args.words[1]);
    let bytes = std::fs::read(&file_path).map_err(|e| {
        Failure::Failed(format!(
            "Couldn't read image file {}: {e}",
            file_path.display()
        ))
    })?;
    let original_name = file_path.file_name().and_then(|n| n.to_str());
    let saved = store
        .save_attachment(&board_id, &bytes, original_name)
        .map_err(|e| Failure::Failed(format!("{} ({})", e.message, e.code)))?;
    let value = serde_json::to_value(&saved).unwrap_or_else(|_| json!({}));
    Ok(shown(value, saved.markdown))
}

pub(super) fn cmd_export(store: &Store, args: &Args) -> Result<String, Failure> {
    args.expect_options(&["out", "password"])?;
    let shown = |value: Value, plain: String| if args.json { pretty(&value) } else { plain };
    let password = args.option("password");

    let (json_text, default_name, summary) = if args.words.is_empty() {
        let include_sheets = args.sheets || !args.github;
        let include_github = args.github || !args.sheets;
        let sheets = if include_sheets {
            store
                .list_sheets()
                .map_err(|e| Failure::Failed(format!("{} ({})", e.message, e.code)))?
        } else {
            Vec::new()
        };
        let gh_boards = if include_github {
            store
                .list_github()
                .map_err(|e| Failure::Failed(format!("{} ({})", e.message, e.code)))?
        } else {
            Vec::new()
        };
        let total = sheets.len() + gh_boards.len();
        let text = export_settings_json(&sheets, &gh_boards, password).map_err(Failure::Failed)?;
        let suffix = if password.is_some() { "-encrypted" } else { "" };
        let name = format!("saf-kanban-settings-{}{suffix}.json", today_ymd());
        let summary = format!(
            "Exported {total} board setting{}",
            if total == 1 { "" } else { "s" }
        );
        (text, name, summary)
    } else if !args.sheets && !args.github && args.words.len() == 1 {
        match find_board(store, &args.words[0])? {
            BoardRef::Local(id) => {
                if password.is_some() {
                    return Err(usage(
                        "`--password` is only for remote settings exports (Google Sheet / GitHub), not single local board exports.",
                    ));
                }
                let exported = store
                    .export_board(&id)
                    .map_err(|e| Failure::Failed(format!("{} ({})", e.message, e.code)))?;
                let text = export_local_board_json(&exported).map_err(Failure::Failed)?;
                let name = format!(
                    "saf-kanban-board-{}-{}.json",
                    safe_filename_part(&exported.board.title),
                    today_ymd()
                );
                let summary = format!(
                    "Exported local board [{}] {}",
                    exported.board.id, exported.board.title
                );
                (text, name, summary)
            }
            BoardRef::Sheet(sheet_board) => {
                let text = export_settings_json(std::slice::from_ref(&sheet_board), &[], password)
                    .map_err(Failure::Failed)?;
                let suffix = if password.is_some() { "-encrypted" } else { "" };
                let name = format!("saf-kanban-settings-{}{suffix}.json", today_ymd());
                let summary = format!(
                    "Exported Google Sheet board [{}] {}",
                    sheet_board.id,
                    sheet::board_title_display(&sheet_board)
                );
                (text, name, summary)
            }
            BoardRef::Github(gh_board) => {
                let text = export_settings_json(&[], std::slice::from_ref(&gh_board), password)
                    .map_err(Failure::Failed)?;
                let suffix = if password.is_some() { "-encrypted" } else { "" };
                let name = format!("saf-kanban-settings-{}{suffix}.json", today_ymd());
                let summary = format!(
                    "Exported GitHub board [{}] {}",
                    gh_board.id,
                    gh_board.display_title()
                );
                (text, name, summary)
            }
        }
    } else {
        let mut chosen_sheets = Vec::new();
        let mut chosen_github = Vec::new();
        for reference in &args.words {
            match find_board(store, reference)? {
                BoardRef::Sheet(sheet_board) => chosen_sheets.push(sheet_board),
                BoardRef::Github(gh_board) => chosen_github.push(gh_board),
                BoardRef::Local(id) => {
                    return Err(usage(format!(
                        "Board `{id}` is a local board. Export local boards one at a time (`export {id}`), or pass only Google Sheet / GitHub boards."
                    )));
                }
            }
        }
        let total = chosen_sheets.len() + chosen_github.len();
        let text =
            export_settings_json(&chosen_sheets, &chosen_github, password).map_err(Failure::Failed)?;
        let suffix = if password.is_some() { "-encrypted" } else { "" };
        let name = format!("saf-kanban-settings-{}{suffix}.json", today_ymd());
        let summary = format!(
            "Exported {total} board setting{}",
            if total == 1 { "" } else { "s" }
        );
        (text, name, summary)
    };

    if args.option("out") == Some("-") {
        return Ok(json_text);
    }

    let path = match args.option("out") {
        Some(path) => PathBuf::from(path),
        None => PathBuf::from(default_name),
    };
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent).map_err(|e| {
                Failure::Failed(format!("Couldn't create folder {}: {e}", parent.display()))
            })?;
        }
    }
    std::fs::write(&path, &json_text)
        .map_err(|e| Failure::Failed(format!("Couldn't write {}: {e}", path.display())))?;

    let value = json!({
        "exported": true,
        "path": path.display().to_string(),
        "encrypted": password.is_some(),
    });
    Ok(shown(value, format!("{summary} to {}", path.display())))
}

fn api_failure(error: crate::error::ApiError) -> Failure {
    Failure::Failed(format!("{} ({})", error.message, error.code))
}

fn deleted_board_line(board: &DeletedBoard) -> String {
    let count = board.task_count;
    format!(
        "[{}] {} · {count} task{} · deleted {}{}",
        board.entry,
        board.title,
        if count == 1 { "" } else { "s" },
        board.deleted_at,
        if board.has_attachments { " · with attachments" } else { "" }
    )
}

/// `deleted-boards`: local boards in the trash folder, newest first.
pub(super) fn cmd_deleted_boards(store: &Store, args: &Args) -> Result<String, Failure> {
    args.expect(&[], &[])?;
    let boards = store.list_deleted_boards().map_err(api_failure)?;
    if args.json {
        return Ok(pretty(&json!(boards)));
    }
    if boards.is_empty() {
        return Ok("No deleted local boards.".to_string());
    }
    Ok(boards.iter().map(deleted_board_line).collect::<Vec<_>>().join("\n"))
}

/// The deleted board a reference names: an entry from `deleted-boards`, else
/// the latest deletion of a board with that id, else of that exact name (then
/// ignoring case).
fn find_deleted_board<'a>(boards: &'a [DeletedBoard], reference: &str) -> Result<&'a DeletedBoard, Failure> {
    let wanted = reference.trim();
    let found = boards
        .iter()
        .find(|board| board.entry == wanted)
        .or_else(|| boards.iter().find(|board| board.id == wanted))
        .or_else(|| boards.iter().find(|board| board.title.trim() == wanted))
        .or_else(|| {
            boards
                .iter()
                .find(|board| board.title.trim().to_lowercase() == wanted.to_lowercase())
        });
    found.ok_or_else(|| {
        Failure::Failed(if boards.is_empty() {
            format!("There is no deleted board `{reference}`; the trash has no deleted local boards.")
        } else {
            let known: Vec<String> = boards
                .iter()
                .map(|board| format!("{} [{}]", board.title, board.entry))
                .collect();
            format!(
                "There is no deleted board `{reference}`. Deleted local boards: {}.",
                known.join(", ")
            )
        })
    })
}

/// `restore-board <deleted board>`: brings a deleted local board back.
pub(super) fn cmd_restore_board(store: &Store, args: &Args) -> Result<String, Failure> {
    args.expect(&["deleted board"], &[])?;
    let boards = store.list_deleted_boards().map_err(api_failure)?;
    let chosen = find_deleted_board(&boards, &args.words[0])?;
    let restored = store.restore_board(&chosen.entry).map_err(api_failure)?;
    if args.json {
        return Ok(pretty(&json!(restored)));
    }
    let board = &restored.board;
    let count = board.task_count;
    let mut line = format!(
        "Restored local board [{}] {} with {count} task{}.",
        board.id,
        board.title,
        if count == 1 { "" } else { "s" }
    );
    if board.id != restored.original_id {
        line.push_str(&format!(
            " Its old id [{}] belongs to another board now, so it got a new one.",
            restored.original_id
        ));
    }
    if board.title != restored.original_title.trim() {
        line.push_str(&format!(
            " Another board is called {} now, so it was renamed.",
            restored.original_title.trim()
        ));
    }
    Ok(line)
}
