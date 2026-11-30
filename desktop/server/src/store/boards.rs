//! Board-level CRUD operations on [`Store`].

use std::collections::{HashMap, HashSet};
use std::fs;

use serde::Serialize;

use crate::error::{ApiError, ApiResult};
use crate::model::{Board, BoardInfo, FILE_VERSION};

use super::{
    clean_label_defs, clean_labels, clean_names, new_id, now, unique_title, valid_id, BoardPatch,
    NewBoard, Store, DEFAULT_COLUMNS, DEFAULT_PRIORITY,
};

impl Store {
    /// All boards, oldest first. Files that can't be read are skipped.
    pub fn list_boards(&self) -> ApiResult<Vec<BoardInfo>> {
        let _guard = self.reading()?;
        let mut boards = Vec::new();
        for entry in fs::read_dir(self.dir.join("boards")).map_err(ApiError::storage)? {
            let path = entry.map_err(ApiError::storage)?.path();
            if path.extension().and_then(|ext| ext.to_str()) != Some("json") {
                continue;
            }
            let Some(id) = path.file_stem().and_then(|stem| stem.to_str()) else {
                continue;
            };
            match self.read(id) {
                Ok(board) => boards.push(board),
                Err(error) => {
                    eprintln!("Skipping board file {}: {}", path.display(), error.message)
                }
            }
        }
        boards.sort_by(|a, b| {
            (&a.created_at, &a.title, &a.id).cmp(&(&b.created_at, &b.title, &b.id))
        });
        Ok(boards.iter().map(BoardInfo::from).collect())
    }

    pub fn get_board(&self, id: &str) -> ApiResult<Board> {
        let _guard = self.reading()?;
        self.read(id)
    }

    pub fn export_board(&self, id: &str) -> ApiResult<super::ExportedBoard> {
        let _guard = self.reading()?;
        let board = self.read(id)?;
        let attachments = self.export_attachments(&board)?;
        Ok(super::ExportedBoard { board, attachments })
    }

    pub fn create_board(&self, input: NewBoard) -> ApiResult<BoardInfo> {
        let mut columns = match input.columns {
            Some(columns) => clean_names(columns, "DUPLICATE_COLUMN")?,
            None if input.tasks.is_empty() => DEFAULT_COLUMNS
                .iter()
                .map(|name| name.to_string())
                .collect(),
            // The tasks say which columns there are.
            None => Vec::new(),
        };
        let time = now();

        let mut ids = HashSet::new();
        let mut tasks = Vec::new();
        for mut task in input.tasks {
            task.column = task.column.trim().to_string();
            if task.column.is_empty() {
                task.column = match columns.first() {
                    Some(first) => first.clone(),
                    None => DEFAULT_COLUMNS[0].to_string(),
                };
            }
            if !columns.contains(&task.column) {
                columns.push(task.column.clone());
            }
            // Keeps its id where it can, so it can be told apart from a copy.
            if !valid_id(&task.id) || ids.contains(&task.id) {
                task.id = new_id();
                while ids.contains(&task.id) {
                    task.id = new_id();
                }
            }
            ids.insert(task.id.clone());
            if task.priority.is_empty() {
                task.priority = DEFAULT_PRIORITY.to_string();
            }
            task.labels = clean_labels(task.labels);
            if task.created_at.is_empty() {
                task.created_at = time.clone();
            }
            if task.updated_at.is_empty() {
                task.updated_at = task.created_at.clone();
            }
            tasks.push(task);
        }
        let history = input
            .history
            .into_iter()
            .map(|mut deleted| {
                deleted.task.labels = clean_labels(deleted.task.labels);
                if deleted.deleted_at.is_empty() {
                    deleted.deleted_at = time.clone();
                }
                deleted
            })
            .collect();

        let board = {
            let _guard = self.writing()?;
            let mut id = new_id();
            while self.path(&id).exists() {
                id = new_id();
            }
            let mut board = Board {
                version: FILE_VERSION,
                id,
                title: input.title.trim().to_string(),
                issue_link: input.issue_link.trim().to_string(),
                columns,
                users: clean_names(input.users, "DUPLICATE_USER")?,
                labels: clean_label_defs(input.labels)?,
                created_at: time,
                tasks,
                history,
            };
            let task_labels: Vec<String> = board
                .tasks
                .iter()
                .flat_map(|task| task.labels.iter().cloned())
                .collect();
            super::sync_board_labels(&mut board, &task_labels);
            self.import_attachments(&board.id, &input.attachments)?;
            self.write(&board)?;
            board
        };
        self.announce("boards", Some(&board.id));
        Ok(BoardInfo::from(&board))
    }

    pub fn update_board(&self, id: &str, patch: BoardPatch) -> ApiResult<BoardInfo> {
        let info = self.update(id, |board| {
            if let Some(title) = patch.title {
                board.title = title.trim().to_string();
            }
            if let Some(issue_link) = patch.issue_link {
                board.issue_link = issue_link.trim().to_string();
            }

            // Every name is looked up once, so two columns can swap names.
            let mut renames = HashMap::new();
            for (from, to) in &patch.renames {
                let to = to.trim();
                if to.is_empty() {
                    return Err(ApiError::invalid(
                        "EMPTY_COLUMN_NAME",
                        format!("Column `{from}` can't be renamed to an empty name."),
                    ));
                }
                renames.insert(from.clone(), to.to_string());
            }
            let renamed =
                |name: &String| renames.get(name).cloned().unwrap_or_else(|| name.clone());
            for task in &mut board.tasks {
                task.column = renamed(&task.column);
            }

            let columns = match patch.columns {
                Some(columns) => columns,
                None => board.columns.iter().map(renamed).collect(),
            };
            let columns = clean_names(columns, "DUPLICATE_COLUMN")?;
            for column in board.tasks.iter().map(|task| &task.column) {
                if !columns.contains(column) {
                    let count = board
                        .tasks
                        .iter()
                        .filter(|task| &task.column == column)
                        .count();
                    return Err(ApiError::column_not_empty(column, count));
                }
            }
            board.columns = columns;

            if let Some(users) = patch.users {
                board.users = clean_names(users, "DUPLICATE_USER")?;
            }

            if !patch.label_renames.is_empty() {
                let mut label_renames = HashMap::new();
                for (from, to) in &patch.label_renames {
                    let to = to.replace(',', " ").trim().to_string();
                    if to.is_empty() {
                        return Err(ApiError::invalid(
                            "EMPTY_LABEL_NAME",
                            format!("Label `{from}` can't be renamed to an empty name."),
                        ));
                    }
                    label_renames.insert(from.trim().to_lowercase(), to);
                }
                for task in &mut board.tasks {
                    let updated: Vec<String> = task
                        .labels
                        .iter()
                        .map(|label| {
                            label_renames
                                .get(&label.to_lowercase())
                                .cloned()
                                .unwrap_or_else(|| label.clone())
                        })
                        .collect();
                    task.labels = clean_labels(updated);
                }
                if patch.labels.is_none() {
                    for def in &mut board.labels {
                        if let Some(new_name) = label_renames.get(&def.name.to_lowercase()) {
                            def.name = new_name.clone();
                        }
                    }
                    board.labels = clean_label_defs(std::mem::take(&mut board.labels))?;
                }
            }
            if let Some(labels) = patch.labels {
                let cleaned = clean_label_defs(labels)?;
                let allowed: HashSet<String> = cleaned
                    .iter()
                    .map(|def| def.name.trim().to_lowercase())
                    .collect();
                for task in &board.tasks {
                    for label in &task.labels {
                        let key = label.trim().to_lowercase();
                        if !allowed.contains(&key) {
                            let count = board
                                .tasks
                                .iter()
                                .filter(|t| {
                                    t.labels.iter().any(|l| l.trim().to_lowercase() == key)
                                })
                                .count();
                            return Err(ApiError::label_in_use(label, count));
                        }
                    }
                }
                board.labels = cleaned;
            }
            Ok(BoardInfo::from(&*board))
        })?;
        self.announce("boards", Some(id));
        Ok(info)
    }

    /// The file (and its attachments folder, if any) is moved to `<data dir>/trash/`
    /// instead of being deleted.
    pub fn delete_board(&self, id: &str) -> ApiResult<()> {
        {
            let _guard = self.writing()?;
            self.read(id)?;
            let trash = self.dir.join("trash");
            fs::create_dir_all(&trash).map_err(ApiError::storage)?;
            let stamp = now().replace(':', "-");
            fs::rename(self.path(id), trash.join(format!("{id}-{stamp}.json")))
                .map_err(ApiError::storage)?;
            self.trash_attachments(id, &stamp)?;
            self.remember(id);
        }
        self.announce("boards", Some(id));
        Ok(())
    }
}

/// A local board in `<data dir>/trash/`: deleted, but not gone.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeletedBoard {
    /// What `restore_board` takes: the trash file's name without `.json`,
    /// `<id>-<deletion time>`.
    pub entry: String,
    /// The id it had, and gets back unless another board has it by now.
    pub id: String,
    pub title: String,
    /// UTC, like `2026-11-29T10:30:00.123Z`.
    pub deleted_at: String,
    pub task_count: usize,
    pub has_attachments: bool,
}

/// A board brought back from the trash, and the id and name it had before.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoredBoard {
    pub board: BoardInfo,
    pub original_id: String,
    pub original_title: String,
}

/// Splits a trash entry, `<id>-<stamp>` where the stamp is the deletion time
/// with `:` written as `-` (`2026-11-29T10-30-00.123Z`), into the id and the
/// time as UTC.
fn split_trash_entry(entry: &str) -> Option<(&str, String)> {
    const STAMP: usize = "2026-11-29T10-30-00.123Z".len();
    if entry.len() <= STAMP + 1 || !entry.is_char_boundary(entry.len() - STAMP - 1) {
        return None;
    }
    let (id, rest) = entry.split_at(entry.len() - STAMP - 1);
    let stamp = rest.strip_prefix('-')?;
    let bytes = stamp.as_bytes();
    let digits = [0, 1, 2, 3, 5, 6, 8, 9, 11, 12, 14, 15, 17, 18, 20, 21, 22];
    let shaped = digits.iter().all(|&at| bytes[at].is_ascii_digit())
        && bytes[10] == b'T'
        && bytes[19] == b'.'
        && bytes[23] == b'Z'
        && [4, 7, 13, 16].iter().all(|&at| bytes[at] == b'-');
    if !shaped || !valid_id(id) {
        return None;
    }
    let mut time = stamp.to_string();
    time.replace_range(13..14, ":");
    time.replace_range(16..17, ":");
    Some((id, time))
}

/// Only names a trash entry could have: no way out of the trash folder.
fn valid_entry(entry: &str) -> bool {
    !entry.is_empty()
        && entry.len() <= 128
        && entry
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
        && split_trash_entry(entry).is_some()
}

impl Store {
    /// The local boards in the trash folder, most recently deleted first.
    /// Files that can't be read are skipped.
    pub fn list_deleted_boards(&self) -> ApiResult<Vec<DeletedBoard>> {
        let _guard = self.reading()?;
        let trash = self.dir.join("trash");
        let Ok(entries) = fs::read_dir(&trash) else {
            return Ok(Vec::new());
        };
        let mut boards = Vec::new();
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|ext| ext.to_str()) != Some("json") {
                continue;
            }
            let Some(stem) = path.file_stem().and_then(|stem| stem.to_str()) else {
                continue;
            };
            let Some((id, deleted_at)) = split_trash_entry(stem) else {
                continue;
            };
            let Ok(text) = fs::read_to_string(&path) else {
                continue;
            };
            let Ok(board) = serde_json::from_str::<Board>(&text) else {
                continue;
            };
            boards.push(DeletedBoard {
                entry: stem.to_string(),
                id: id.to_string(),
                title: board.title.clone(),
                deleted_at,
                task_count: board.tasks.len(),
                has_attachments: trash.join("attachments").join(stem).is_dir(),
            });
        }
        boards.sort_by(|a, b| b.deleted_at.cmp(&a.deleted_at).then(a.entry.cmp(&b.entry)));
        Ok(boards)
    }

    /// Brings a deleted local board back as it was, with its tasks, deleted
    /// tasks and attachments. It keeps its id unless another board has that
    /// id by now; then it gets a new one, and no board is ever replaced. When
    /// another board shows the same name, it is numbered like a new board:
    /// "Home" comes back as "Home (1)".
    pub fn restore_board(&self, entry: &str) -> ApiResult<RestoredBoard> {
        if !valid_entry(entry) {
            return Err(ApiError::deleted_board_not_found(entry));
        }
        let (original_id, _) =
            split_trash_entry(entry).ok_or_else(|| ApiError::deleted_board_not_found(entry))?;
        let original_id = original_id.to_string();
        let taken = self.board_titles()?;
        let restored = {
            let _guard = self.writing()?;
            let trash = self.dir.join("trash");
            let file = trash.join(format!("{entry}.json"));
            let text = match fs::read_to_string(&file) {
                Ok(text) => text,
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                    return Err(ApiError::deleted_board_not_found(entry))
                }
                Err(error) => return Err(ApiError::storage(error)),
            };
            let mut board: Board = serde_json::from_str(&text).map_err(ApiError::storage)?;
            if board.version > FILE_VERSION {
                return Err(ApiError::unsupported_file(&original_id));
            }
            let mut id = original_id.clone();
            while self.path(&id).exists() {
                id = new_id();
            }
            board.id = id.clone();
            let original_title = board.title.clone();
            board.title = unique_title(&board.title, &taken, "");
            self.write(&board)?;
            fs::remove_file(&file).map_err(ApiError::storage)?;

            // Its attachments go back too; a file already there is kept.
            let kept = trash.join("attachments").join(entry);
            if kept.is_dir() {
                let into = self.attachments_dir(&id);
                if !into.exists() {
                    if let Some(parent) = into.parent() {
                        fs::create_dir_all(parent).map_err(ApiError::storage)?;
                    }
                    fs::rename(&kept, &into).map_err(ApiError::storage)?;
                } else {
                    for each in fs::read_dir(&kept).map_err(ApiError::storage)?.flatten() {
                        let target = into.join(each.file_name());
                        if !target.exists() {
                            fs::rename(each.path(), target).map_err(ApiError::storage)?;
                        }
                    }
                    let _ = fs::remove_dir_all(&kept);
                }
            }
            RestoredBoard {
                board: BoardInfo::from(&board),
                original_id,
                original_title,
            }
        };
        self.announce("boards", Some(&restored.board.id));
        Ok(restored)
    }

    /// Removes a deleted local board for good: its file in the trash folder
    /// and the attachments kept with it.
    pub fn purge_deleted_board(&self, entry: &str) -> ApiResult<()> {
        if !valid_entry(entry) {
            return Err(ApiError::deleted_board_not_found(entry));
        }
        {
            let _guard = self.writing()?;
            let trash = self.dir.join("trash");
            match fs::remove_file(trash.join(format!("{entry}.json"))) {
                Ok(()) => {}
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                    return Err(ApiError::deleted_board_not_found(entry))
                }
                Err(error) => return Err(ApiError::storage(error)),
            }
            let kept = trash.join("attachments").join(entry);
            if kept.is_dir() {
                fs::remove_dir_all(&kept).map_err(ApiError::storage)?;
            }
        }
        self.announce("boards", None);
        Ok(())
    }

    /// The names the board menu shows: local, Google Sheet and GitHub boards.
    fn board_titles(&self) -> ApiResult<HashSet<String>> {
        let local = self.list_boards()?.into_iter().map(|board| board.title);
        let sheets = self.list_sheets()?.into_iter().map(|board| board.title);
        let github = self.list_github()?.into_iter().map(|board| board.title);
        Ok(local
            .chain(sheets)
            .chain(github)
            .map(|title| title.trim().to_string())
            .filter(|title| !title.is_empty())
            .collect())
    }
}

#[cfg(test)]
mod trash_tests {
    use super::split_trash_entry;

    #[test]
    fn trash_entries_are_split_into_the_id_and_the_time() {
        assert_eq!(
            split_trash_entry("3a368cfb-2026-11-29T10-30-00.123Z"),
            Some(("3a368cfb", "2026-11-29T10:30:00.123Z".to_string()))
        );
        // Ids may hold dashes themselves.
        assert_eq!(
            split_trash_entry("my-board-2026-11-29T10-30-00.123Z").map(|(id, _)| id),
            Some("my-board")
        );
        for bad in ["", "abc", "x-2026-11-29T10:30:00.123Z", "../x-2026-11-29T10-30-00.123Z", "-2026-11-29T10-30-00.123Z"] {
            assert_eq!(split_trash_entry(bad), None, "{bad}");
        }
    }
}
