//! The API as a client sees it: requests in, status and JSON out.

mod common;

use std::path::PathBuf;

use axum::body::Body;
use axum::http::{header, Method, Request, StatusCode};
use common::{app, app_in, code, App, PORT, TOKEN};
use saf_kanban_server::store::Store;
use serde_json::{json, Value};
use tower::ServiceExt;

#[tokio::test]
async fn requests_need_the_token_and_a_local_host_name() {
    let app = app();
    let request = |host: &str, auth: Option<&str>| {
        let mut builder = Request::builder()
            .uri("/api/boards")
            .header(header::HOST, host);
        if let Some(auth) = auth {
            builder = builder.header(header::AUTHORIZATION, auth);
        }
        builder.body(Body::empty()).unwrap()
    };
    let local = format!("127.0.0.1:{PORT}");
    let bearer = format!("Bearer {TOKEN}");

    assert_eq!(
        app.send(request(&local, None)).await.0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        app.send(request(&local, Some("Bearer wrong"))).await.0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        app.send(request(&local, Some(&bearer))).await.0,
        StatusCode::OK
    );
    assert_eq!(
        app.send(request(&format!("localhost:{PORT}"), Some(&bearer)))
            .await
            .0,
        StatusCode::OK
    );
    // Another site's name pointed at this computer (DNS rebinding), or another port.
    assert_eq!(
        app.send(request("evil.example:41952", Some(&bearer)))
            .await
            .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        app.send(request("127.0.0.1:8080", Some(&bearer))).await.0,
        StatusCode::FORBIDDEN
    );

    // The token in the address is only accepted for the event stream.
    let query = |path: &str| {
        Request::builder()
            .uri(format!("{path}?token={TOKEN}"))
            .header(header::HOST, &local)
            .body(Body::empty())
            .unwrap()
    };
    assert_eq!(
        app.send(query("/api/boards")).await.0,
        StatusCode::UNAUTHORIZED
    );
    let events = app
        .router
        .clone()
        .oneshot(query("/api/events"))
        .await
        .unwrap();
    assert_eq!(events.status(), StatusCode::OK);
    assert_eq!(events.headers()[header::CONTENT_TYPE], "text/event-stream");
}

#[tokio::test]
async fn a_board_can_be_created_changed_and_removed() {
    let app = app();
    let (status, board) = app
        .call(
            Method::POST,
            "/api/boards",
            json!({ "title": "  Work  ", "issueLink": "https://example.com/issues/" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(board["title"], "Work");
    assert_eq!(board["columns"], json!(["Todo", "Doing", "Done"]));
    let id = board["id"].as_str().unwrap();
    let path = format!("/api/boards/{id}");

    tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    let (_, other) = app
        .call(
            Method::POST,
            "/api/boards",
            json!({ "title": "Home", "columns": ["待辦", "完成"], "users": ["Amy", " Ben "] }),
        )
        .await;
    assert_eq!(other["columns"], json!(["待辦", "完成"]));
    assert_eq!(other["users"], json!(["Amy", "Ben"]));
    let listed = app.get("/api/boards").await;
    assert_eq!(
        listed
            .as_array()
            .unwrap()
            .iter()
            .map(|b| b["title"].as_str().unwrap())
            .collect::<Vec<_>>(),
        ["Work", "Home"]
    );

    // Renaming a column takes its tasks along; the new list sets the order.
    app.task(id, json!({ "title": "A", "column": "Doing" }))
        .await;
    let (status, board) = app
        .call(Method::PATCH, &path, json!({ "title": "Work 2", "columns": ["Backlog", "In progress", "Done"], "renames": { "Todo": "Backlog", "Doing": "In progress" }, "users": ["Amy"] }))
        .await;
    assert_eq!(status, StatusCode::OK, "{board}");
    assert_eq!(board["title"], "Work 2");
    assert_eq!(board["columns"], json!(["Backlog", "In progress", "Done"]));
    assert_eq!(board["taskCount"], 1);
    assert_eq!(
        app.get(&format!("{path}/tasks")).await[0]["column"],
        "In progress"
    );

    // A column that still has tasks can't be dropped.
    let (status, body) = app
        .call(
            Method::PATCH,
            &path,
            json!({ "columns": ["Backlog", "Done"] }),
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(code(&body), "COLUMN_NOT_EMPTY");
    assert_eq!(
        body["error"]["params"],
        json!({ "column": "In progress", "count": 1 })
    );
    let (status, body) = app
        .call(
            Method::PATCH,
            &path,
            json!({ "columns": ["Backlog", "In progress", "Backlog"] }),
        )
        .await;
    assert_eq!(
        (status, code(&body)),
        (StatusCode::BAD_REQUEST, "DUPLICATE_COLUMN")
    );
    assert_eq!(
        app.get(&path).await["columns"],
        json!(["Backlog", "In progress", "Done"])
    );

    // Deleting moves the file to the trash folder.
    let (status, _) = app.call(Method::DELETE, &path, Value::Null).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, body) = app.call(Method::GET, &path, Value::Null).await;
    assert_eq!(
        (status, code(&body)),
        (StatusCode::NOT_FOUND, "BOARD_NOT_FOUND")
    );
    assert_eq!(app.get("/api/boards").await.as_array().unwrap().len(), 1);
    let trashed: Vec<_> = std::fs::read_dir(app.dir.join("trash")).unwrap().collect();
    assert_eq!(trashed.len(), 1);
}

#[tokio::test]
async fn a_deleted_board_can_be_brought_back_or_removed_for_good() {
    let app = app();
    assert_eq!(app.get("/api/deleted-boards").await, json!([]));

    let (_, home) = app
        .call(Method::POST, "/api/boards", json!({ "title": "Home" }))
        .await;
    let home_id = home["id"].as_str().unwrap().to_string();
    app.task(&home_id, json!({ "title": "Milk" })).await;
    let (status, _) = app
        .call(Method::DELETE, &format!("/api/boards/{home_id}"), Value::Null)
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    let deleted = app.get("/api/deleted-boards").await;
    assert_eq!(deleted.as_array().unwrap().len(), 1);
    assert_eq!(deleted[0]["id"], home_id.as_str());
    assert_eq!(deleted[0]["title"], "Home");
    assert_eq!(deleted[0]["taskCount"], 1);
    assert_eq!(deleted[0]["hasAttachments"], false);
    let entry = deleted[0]["entry"].as_str().unwrap().to_string();

    // Another board took its name meanwhile: it comes back numbered.
    app.call(Method::POST, "/api/boards", json!({ "title": "Home" }))
        .await;
    let (status, restored) = app
        .call(
            Method::POST,
            &format!("/api/deleted-boards/{entry}/restore"),
            Value::Null,
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{restored}");
    assert_eq!(restored["board"]["id"], home_id.as_str());
    assert_eq!(restored["board"]["title"], "Home (1)");
    assert_eq!(restored["originalTitle"], "Home");
    assert_eq!(app.titles(&home_id, "").await, ["Milk"]);
    assert_eq!(app.get("/api/deleted-boards").await, json!([]));

    // Removed for good: gone from the trash folder, and can't come back.
    app.call(Method::DELETE, &format!("/api/boards/{home_id}"), Value::Null)
        .await;
    let entry = app.get("/api/deleted-boards").await[0]["entry"]
        .as_str()
        .unwrap()
        .to_string();
    let (status, _) = app
        .call(Method::DELETE, &format!("/api/deleted-boards/{entry}"), Value::Null)
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert_eq!(app.get("/api/deleted-boards").await, json!([]));
    assert!(!app.dir.join("trash").join(format!("{entry}.json")).exists());
    for (method, path) in [
        (Method::POST, format!("/api/deleted-boards/{entry}/restore")),
        (Method::DELETE, format!("/api/deleted-boards/{entry}")),
        (Method::DELETE, "/api/deleted-boards/..%2Fboards%2Fx".to_string()),
    ] {
        let (status, body) = app.call(method, &path, Value::Null).await;
        assert_eq!(
            (status, code(&body)),
            (StatusCode::NOT_FOUND, "DELETED_BOARD_NOT_FOUND"),
            "{path}"
        );
    }
}

#[tokio::test]
async fn tasks_can_be_created_edited_and_deleted() {
    let app = app();
    let board = app.board().await;
    let tasks = format!("/api/boards/{board}/tasks");

    // Defaults: first column, medium priority.
    let task = app.task(&board, json!({ "title": "Write docs" })).await;
    assert_eq!(task["column"], "Todo");
    assert_eq!(task["priority"], "medium");
    assert_eq!(task["assignee"], "");
    assert_eq!(task["createdAt"], task["updatedAt"]);
    let id = task["id"].as_str().unwrap();
    assert_eq!(id.len(), 8);
    let path = format!("{tasks}/{id}");

    let (status, body) = app
        .call(
            Method::POST,
            &tasks,
            json!({ "title": "X", "column": "Nope" }),
        )
        .await;
    assert_eq!(
        (status, code(&body)),
        (StatusCode::BAD_REQUEST, "UNKNOWN_COLUMN")
    );

    // PATCH changes only what is sent.
    let (status, task) = app
        .call(
            Method::PATCH,
            &path,
            json!({ "des": "line 1\nline 2", "assignee": "Amy" }),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        (
            task["title"].as_str(),
            task["des"].as_str(),
            task["assignee"].as_str()
        ),
        (Some("Write docs"), Some("line 1\nline 2"), Some("Amy"))
    );

    // PUT replaces the task (what the web UI sends when a task is saved)...
    let (status, task) = app.call(Method::PUT, &path, json!({ "id": id, "title": "Write the docs", "issueId": "SAF-1", "column": "Todo", "priority": "high" })).await;
    assert_eq!(status, StatusCode::OK, "{task}");
    assert_eq!(
        (
            task["title"].as_str(),
            task["issueId"].as_str(),
            task["des"].as_str(),
            task["assignee"].as_str()
        ),
        (Some("Write the docs"), Some("SAF-1"), Some(""), Some(""))
    );
    // ...or creates it under the id the client chose.
    let (status, task) = app
        .call(
            Method::PUT,
            &format!("{tasks}/ab12cd34"),
            json!({ "title": "From the UI", "column": "Done", "priority": "low" }),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        (task["id"].as_str(), task["column"].as_str()),
        (Some("ab12cd34"), Some("Done"))
    );
    let (status, body) = app
        .call(
            Method::PUT,
            &format!("{tasks}/bad%20id"),
            json!({ "title": "X" }),
        )
        .await;
    assert_eq!(
        (status, code(&body)),
        (StatusCode::BAD_REQUEST, "INVALID_TASK_ID")
    );

    assert_eq!(app.get(&path).await["title"], "Write the docs");
    let (status, body) = app
        .call(Method::GET, &format!("{tasks}/missing"), Value::Null)
        .await;
    assert_eq!(
        (status, code(&body)),
        (StatusCode::NOT_FOUND, "TASK_NOT_FOUND")
    );

    // Deleted tasks stay in the history, newest first.
    assert_eq!(
        app.call(Method::DELETE, &path, Value::Null).await.0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        app.call(Method::DELETE, &format!("{tasks}/ab12cd34"), Value::Null)
            .await
            .0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        app.call(Method::DELETE, &path, Value::Null).await.0,
        StatusCode::NOT_FOUND
    );
    assert!(app.titles(&board, "").await.is_empty());
    let history = app.get(&format!("/api/boards/{board}/history")).await;
    assert_eq!(
        history
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t["title"].as_str().unwrap())
            .collect::<Vec<_>>(),
        ["From the UI", "Write the docs"]
    );
    assert_eq!(history[1]["issueId"], "SAF-1");
    assert!(history[0]["deletedAt"].as_str().unwrap().ends_with('Z'));
}

#[tokio::test]
async fn a_board_can_be_exported_and_made_again_from_the_export() {
    let app = app();
    let board = app.board().await;
    app.call(
        Method::PATCH,
        &format!("/api/boards/{board}"),
        json!({ "title": "Work", "users": ["Amy"] }),
    )
    .await;
    let first = app
        .task(
            &board,
            json!({ "title": "First", "column": "Doing", "assignee": "Amy" }),
        )
        .await;
    let gone = app.task(&board, json!({ "title": "Gone" })).await;
    app.task(&board, json!({ "title": "Second" })).await;
    app.call(
        Method::DELETE,
        &format!("/api/boards/{board}/tasks/{}", gone["id"].as_str().unwrap()),
        Value::Null,
    )
    .await;

    let exported = app.get(&format!("/api/boards/{board}/export")).await;
    assert_eq!(exported["title"], "Work");
    assert_eq!(exported["tasks"].as_array().unwrap().len(), 2);
    assert_eq!(exported["history"].as_array().unwrap().len(), 1);

    let (status, copy) = app
        .call(Method::POST, "/api/boards", exported.clone())
        .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_ne!(copy["id"], exported["id"]);
    assert_eq!(copy["taskCount"], 2);
    let copy = app
        .get(&format!(
            "/api/boards/{}/export",
            copy["id"].as_str().unwrap()
        ))
        .await;
    // Same content, tasks with their ids and times, in a board of its own.
    assert_eq!(copy["tasks"], exported["tasks"]);
    assert_eq!(copy["history"], exported["history"]);
    assert_eq!(copy["columns"], exported["columns"]);
    assert_eq!(copy["users"], exported["users"]);
    assert_eq!(copy["tasks"][0]["id"], first["id"]);

    // Tasks from somewhere else: columns come from the tasks, ids that can't
    // be kept are replaced, and what is missing is filled in.
    let (_, copied) = app
        .call(
            Method::POST,
            "/api/boards",
            json!({
                "title": "From a sheet",
                "columns": ["Todo"],
                "tasks": [
                    { "id": "a", "title": "One", "column": "Todo" },
                    { "id": "a", "title": "Two", "column": " Review " },
                    { "id": "not an id!", "title": "Three" },
                ],
            }),
        )
        .await;
    assert_eq!(copied["columns"], json!(["Todo", "Review"]));
    let tasks = app
        .get(&format!(
            "/api/boards/{}/tasks",
            copied["id"].as_str().unwrap()
        ))
        .await;
    let tasks = tasks.as_array().unwrap();
    assert_eq!(tasks.len(), 3);
    assert_eq!(tasks[0]["id"], "a");
    assert_ne!(tasks[1]["id"], "a");
    assert_eq!(tasks[1]["column"], "Review");
    assert_eq!(tasks[2]["column"], "Todo");
    assert_eq!(tasks[2]["priority"], "medium");
    assert!(!tasks[2]["createdAt"].as_str().unwrap().is_empty());
}

async fn delete(app: &App, board: &str, task: &Value) {
    let (status, _) = app
        .call(
            Method::DELETE,
            &format!("/api/boards/{board}/tasks/{}", task["id"].as_str().unwrap()),
            Value::Null,
        )
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
}

async fn restore(app: &App, board: &str, task: &Value, body: Value) -> (StatusCode, Value) {
    app.call(
        Method::POST,
        &format!(
            "/api/boards/{board}/history/{}/restore",
            task["id"].as_str().unwrap()
        ),
        body,
    )
    .await
}

#[tokio::test]
async fn a_deleted_task_comes_back_as_it_was() {
    let app = app();
    let board = app.board().await;
    let a = app.task(&board, json!({ "title": "A" })).await;
    let b = app
        .task(
            &board,
            json!({ "title": "B", "des": "details", "priority": "high", "issueId": "7" }),
        )
        .await;
    let c = app.task(&board, json!({ "title": "C" })).await;
    let d = app
        .task(&board, json!({ "title": "D", "column": "Doing" }))
        .await;
    let todo = || app.titles(&board, "?column=Todo");

    // Back in its place, with its id, contents and creation time.
    delete(&app, &board, &b).await;
    assert_eq!(todo().await, ["A", "C"]);
    tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    let (status, restored) = restore(&app, &board, &b, Value::Null).await;
    assert_eq!(status, StatusCode::OK, "{restored}");
    assert_eq!(todo().await, ["A", "B", "C"]);
    for field in [
        "id",
        "title",
        "des",
        "priority",
        "issueId",
        "column",
        "createdAt",
    ] {
        assert_eq!(restored[field], b[field], "{field}");
    }
    assert_ne!(restored["updatedAt"], b["updatedAt"]);
    assert!(app
        .get(&format!("/api/boards/{board}/history"))
        .await
        .as_array()
        .unwrap()
        .is_empty());

    // Only once: it isn't a deleted task any more.
    let (status, answer) = restore(&app, &board, &b, Value::Null).await;
    assert_eq!(
        (status, code(&answer)),
        (StatusCode::NOT_FOUND, "DELETED_TASK_NOT_FOUND")
    );

    // First and last in the column go back first and last.
    delete(&app, &board, &c).await;
    delete(&app, &board, &a).await;
    restore(&app, &board, &a, Value::Null).await;
    restore(&app, &board, &c, Value::Null).await;
    assert_eq!(todo().await, ["A", "B", "C"]);

    // Somewhere else, if asked.
    delete(&app, &board, &b).await;
    let (status, _) = restore(&app, &board, &b, json!({ "beforeId": a["id"] })).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(todo().await, ["B", "A", "C"]);

    // Its column is gone: it has to be told where to go.
    delete(&app, &board, &d).await;
    app.call(
        Method::PATCH,
        &format!("/api/boards/{board}"),
        json!({ "columns": ["Todo", "Done"] }),
    )
    .await;
    let (status, answer) = restore(&app, &board, &d, Value::Null).await;
    assert_eq!(
        (status, code(&answer)),
        (StatusCode::CONFLICT, "COLUMN_GONE")
    );
    assert!(
        answer["error"]["message"]
            .as_str()
            .unwrap()
            .contains("Todo, Done"),
        "{answer}"
    );
    let (status, restored) = restore(&app, &board, &d, json!({ "column": "Done" })).await;
    assert_eq!(
        (status, restored["column"].clone()),
        (StatusCode::OK, json!("Done"))
    );

    // Its id has been given to another task meanwhile.
    delete(&app, &board, &c).await;
    let path = format!("/api/boards/{board}/tasks/{}", c["id"].as_str().unwrap());
    app.call(Method::PUT, &path, json!({ "title": "C again" }))
        .await;
    let (status, answer) = restore(&app, &board, &c, Value::Null).await;
    assert_eq!(
        (status, code(&answer)),
        (StatusCode::CONFLICT, "TASK_EXISTS")
    );
    // Deleted twice under one id: the latest one comes back.
    app.call(Method::DELETE, &path, Value::Null).await;
    let (_, restored) = restore(&app, &board, &c, Value::Null).await;
    assert_eq!(restored["title"], "C again");
    assert_eq!(
        app.get(&format!("/api/boards/{board}/history")).await[0]["title"],
        "C"
    );
}

#[tokio::test]
async fn a_task_deleted_before_places_were_kept_goes_to_the_end_of_its_column() {
    let app = app();
    let (_, board) = app
        .call(
            Method::POST,
            "/api/boards",
            json!({
                "title": "Old",
                "tasks": [{ "id": "x", "title": "X" }, { "id": "y", "title": "Y" }],
                "history": [{ "id": "old", "title": "Old one", "column": "Todo", "deletedAt": "2026-01-01T00:00:00.000Z" }],
            }),
        )
        .await;
    let board = board["id"].as_str().unwrap();
    let (status, _) = restore(&app, board, &json!({ "id": "old" }), Value::Null).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(app.titles(board, "").await, ["X", "Y", "Old one"]);
}

#[tokio::test]
async fn moving_puts_a_task_next_to_a_neighbour() {
    let app = app();
    let board = app.board().await;
    let mut ids = std::collections::HashMap::new();
    for title in ["A", "B", "C", "D"] {
        let task = app.task(&board, json!({ "title": title })).await;
        ids.insert(title, task["id"].as_str().unwrap().to_string());
    }
    let move_task = |title: &'static str, body: Value| {
        let path = format!("/api/boards/{board}/tasks/{}/move", ids[title]);
        let app = &app;
        async move { app.call(Method::POST, &path, body).await }
    };

    // Before a neighbour.
    let (status, task) = move_task("D", json!({ "column": "Todo", "beforeId": ids["B"] })).await;
    assert_eq!(
        (status, task["column"].as_str()),
        (StatusCode::OK, Some("Todo"))
    );
    assert_eq!(app.titles(&board, "").await, ["A", "D", "B", "C"]);
    // After a neighbour, into another column.
    move_task("A", json!({ "column": "Doing", "afterId": ids["C"] })).await;
    assert_eq!(app.titles(&board, "").await, ["D", "B", "C", "A"]);
    assert_eq!(app.titles(&board, "?column=Doing").await, ["A"]);
    // `beforeId` wins when both are sent.
    move_task(
        "C",
        json!({ "column": "Doing", "beforeId": ids["A"], "afterId": ids["D"] }),
    )
    .await;
    assert_eq!(app.titles(&board, "?column=Doing").await, ["C", "A"]);
    // No neighbour: only the column changes, the place in the board order stays.
    move_task("D", json!({ "column": "Done" })).await;
    assert_eq!(app.titles(&board, "").await, ["D", "B", "C", "A"]);
    assert_eq!(app.titles(&board, "?column=Done").await, ["D"]);
    // A neighbour that no longer exists is ignored.
    let (status, _) = move_task("B", json!({ "column": "Done", "beforeId": "gone" })).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(app.titles(&board, "").await, ["D", "B", "C", "A"]);

    let (status, body) = move_task("B", json!({ "column": "Nope" })).await;
    assert_eq!(
        (status, code(&body)),
        (StatusCode::BAD_REQUEST, "UNKNOWN_COLUMN")
    );
}

#[tokio::test]
async fn tasks_can_be_filtered() {
    let app = app();
    let board = app.board().await;
    app.task(&board, json!({ "title": "Fix login page", "des": "Safari only", "issueId": "SAF-12", "priority": "high", "assignee": "Amy" })).await;
    app.task(
        &board,
        json!({ "title": "Update docs", "column": "Doing", "priority": "low" }),
    )
    .await;
    app.task(
        &board,
        json!({ "title": "Login rate limit", "column": "Done", "assignee": "Ben" }),
    )
    .await;

    assert_eq!(
        app.titles(&board, "?q=login").await,
        ["Fix login page", "Login rate limit"]
    );
    assert_eq!(
        app.titles(&board, "?q=LOGIN%20safari").await,
        ["Fix login page"]
    );
    assert_eq!(app.titles(&board, "?q=saf-12").await, ["Fix login page"]);
    assert_eq!(
        app.titles(&board, "?assignee=Ben").await,
        ["Login rate limit"]
    );
    assert_eq!(app.titles(&board, "?assignee=").await, ["Update docs"]);
    assert_eq!(
        app.titles(&board, "?priority=medium").await,
        ["Login rate limit"]
    );
    assert_eq!(
        app.titles(&board, "?column=Done&q=login").await,
        ["Login rate limit"]
    );
    let (status, body) = app
        .call(
            Method::GET,
            &format!("/api/boards/{board}/tasks?column=Nope"),
            Value::Null,
        )
        .await;
    assert_eq!(
        (status, code(&body)),
        (StatusCode::BAD_REQUEST, "UNKNOWN_COLUMN")
    );

    // PATCH with appendDes appends after a blank line, and limit returns the newest movedAt first.
    let first = app.get(&format!("/api/boards/{board}/tasks")).await[0]["id"]
        .as_str()
        .unwrap()
        .to_string();
    let (status, patched) = app
        .call(
            Method::PATCH,
            &format!("/api/boards/{board}/tasks/{first}"),
            json!({ "appendDes": "Reproduced on iOS" }),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(patched["des"], "Safari only\n\nReproduced on iOS");
    assert_eq!(app.titles(&board, "?limit=1").await.len(), 1);
    let (status, body) = app
        .call(
            Method::GET,
            &format!("/api/boards/{board}/tasks?since=not-a-date"),
            Value::Null,
        )
        .await;
    assert_eq!(
        (status, code(&body)),
        (StatusCode::BAD_REQUEST, "INVALID_TIME")
    );
}

#[tokio::test]
async fn boards_are_plain_files_that_survive_a_restart() {
    let app = app();
    let board = app.board().await;
    app.task(&board, json!({ "title": "Keep me", "issueId": "SAF-1" }))
        .await;

    let file = app.dir.join("boards").join(format!("{board}.json"));
    let saved: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
    assert_eq!(saved["version"], 1);
    assert_eq!(saved["tasks"][0]["issueId"], "SAF-1");
    assert!(!app
        .dir
        .join("boards")
        .join(format!("{board}.json.tmp"))
        .exists());

    // A new server on the same folder, and a file changed by another program.
    let mut edited = saved.clone();
    edited["tasks"][0]["title"] = json!("Edited outside");
    std::fs::write(&file, edited.to_string()).unwrap();
    let again = App {
        router: app_in(app.dir.clone(), None),
        dir: PathBuf::new(),
    };
    assert_eq!(again.titles(&board, "").await, ["Edited outside"]);
    assert_eq!(app.titles(&board, "").await, ["Edited outside"]);

    // A file from a newer version is refused instead of being overwritten, and
    // board ids can't reach outside the boards folder.
    edited["version"] = json!(99);
    std::fs::write(&file, edited.to_string()).unwrap();
    let (status, body) = app
        .call(Method::GET, &format!("/api/boards/{board}"), Value::Null)
        .await;
    assert_eq!(
        (status, code(&body)),
        (StatusCode::CONFLICT, "UNSUPPORTED_BOARD_FILE")
    );
    assert!(app.get("/api/boards").await.as_array().unwrap().is_empty());
    std::fs::write(app.dir.join("config.json"), "{}").unwrap();
    let (status, _) = app
        .call(Method::GET, "/api/boards/..%2Fconfig", Value::Null)
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn every_change_is_announced() {
    let dir =
        std::env::temp_dir().join(format!("saf-kanban-test-{}", uuid::Uuid::new_v4().simple()));
    let store = Store::open(&dir).unwrap();
    let mut changes = store.subscribe();
    let board = store.create_board(Default::default()).unwrap();
    let change = changes.recv().await.unwrap();
    assert_eq!(
        (change.kind, change.board_id.as_deref()),
        ("boards", Some(board.id.as_str()))
    );
    store.create_task(&board.id, Default::default()).unwrap();
    let change = changes.recv().await.unwrap();
    assert_eq!(
        (change.kind, change.board_id.as_deref()),
        ("board", Some(board.id.as_str()))
    );
    assert_eq!(
        serde_json::to_value(&change).unwrap(),
        json!({ "kind": "board", "boardId": board.id })
    );
    let _ = std::fs::remove_dir_all(dir);
}

#[tokio::test]
async fn the_page_carries_a_content_security_policy_with_a_fresh_nonce() {
    let dir =
        std::env::temp_dir().join(format!("saf-kanban-test-{}", uuid::Uuid::new_v4().simple()));
    let ui = dir.join("ui");
    std::fs::create_dir_all(&ui).unwrap();
    std::fs::write(
        ui.join("index.html"),
        "<html><head><script>var theme = 1;</script><script type=\"module\" src=\"/assets/app.js\"></script></head><body></body></html>",
    )
    .unwrap();
    let app = App {
        router: app_in(dir.join("data"), Some(ui)),
        dir,
    };
    let load = || async {
        let request = Request::builder()
            .uri("/")
            .header(header::HOST, format!("127.0.0.1:{PORT}"))
            .body(Body::empty())
            .unwrap();
        let response = app.router.clone().oneshot(request).await.unwrap();
        let headers = response.headers().clone();
        let body = http_body_util::BodyExt::collect(response.into_body())
            .await
            .unwrap()
            .to_bytes();
        (headers, String::from_utf8(body.to_vec()).unwrap())
    };

    let (headers, html) = load().await;
    let policy = headers[header::CONTENT_SECURITY_POLICY]
        .to_str()
        .unwrap()
        .to_string();
    let nonce = policy
        .split("'nonce-")
        .nth(1)
        .and_then(|rest| rest.split('\'').next())
        .unwrap()
        .to_string();
    assert!(nonce.len() >= 32, "{policy}");
    // Both inline scripts carry it; the module script loads from this server.
    assert_eq!(
        html.matches(&format!("<script nonce=\"{nonce}\">")).count(),
        2,
        "{html}"
    );
    assert!(
        html.contains("<script type=\"module\" src=\"/assets/app.js\">"),
        "{html}"
    );
    for part in [
        "default-src 'self'",
        "object-src 'none'",
        "frame-ancestors 'none'",
        "connect-src 'self' https://sheets.googleapis.com https://script.google.com https://script.googleusercontent.com https://api.github.com",
    ] {
        assert!(policy.contains(part), "{part} missing from {policy}");
    }
    assert_eq!(headers[header::X_FRAME_OPTIONS], "DENY");

    // A new page, a new nonce.
    let (again, _) = load().await;
    assert_ne!(
        again[header::CONTENT_SECURITY_POLICY],
        headers[header::CONTENT_SECURITY_POLICY]
    );
}

#[tokio::test]
async fn the_web_ui_is_served_with_the_token_written_into_the_page() {
    let dir =
        std::env::temp_dir().join(format!("saf-kanban-test-{}", uuid::Uuid::new_v4().simple()));
    let ui = dir.join("ui");
    std::fs::create_dir_all(ui.join("assets")).unwrap();
    std::fs::write(
        ui.join("index.html"),
        "<html><head><title>SAF</title></head><body></body></html>",
    )
    .unwrap();
    std::fs::write(ui.join("assets").join("app.js"), "console.log(1)").unwrap();
    std::fs::write(dir.join("secret.txt"), "secret").unwrap();
    let app = App {
        router: app_in(dir.join("data"), Some(ui)),
        dir,
    };

    let page = |path: &'static str| {
        let app = &app;
        async move {
            let request = Request::builder()
                .uri(path)
                .header(header::HOST, format!("127.0.0.1:{PORT}"))
                .body(Body::empty())
                .unwrap();
            let (status, bytes) = app.send(request).await;
            (status, String::from_utf8(bytes).unwrap())
        }
    };

    let (status, html) = page("/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        html.contains(&format!(
            "window.__SAF_KANBAN_LOCAL__={{\"canUpdate\":false,\"serverVersion\":\"{}\",\"token\":\"{TOKEN}\"}}",
            env!("CARGO_PKG_VERSION")
        )),
        "{html}"
    );
    assert_eq!(
        page("/assets/app.js").await,
        (StatusCode::OK, "console.log(1)".to_string())
    );
    // The UI does its own routing, so unknown paths get the page too.
    assert!(page("/some/route").await.1.contains("__SAF_KANBAN_LOCAL__"));
    assert!(page("/index.html").await.1.contains("__SAF_KANBAN_LOCAL__"));
    // Nothing outside the UI folder is served.
    assert!(!page("/../secret.txt").await.1.contains("secret"));
    assert!(!page("/assets/../../secret.txt").await.1.contains("secret"));
    // API paths never fall through to the page.
    let (status, body) = app.call(Method::GET, "/api/nope", Value::Null).await;
    assert_eq!(
        (status, code(&body)),
        (StatusCode::NOT_FOUND, "UNKNOWN_ENDPOINT")
    );
}

#[tokio::test]
async fn in_app_updater_endpoints_work_when_attached() {
    use saf_kanban_server::updater::{UpdateBackend, UpdateHandle, UpdateState};
    use std::sync::Arc;

    // Standalone server has no updater attached.
    let plain = app();
    assert_eq!(plain.get("/api/info").await["canUpdate"], false);
    let (status, body) = plain.call(Method::GET, "/api/update", Value::Null).await;
    assert_eq!(
        (status, code(&body)),
        (StatusCode::BAD_REQUEST, "UPDATER_UNAVAILABLE")
    );

    // Installed desktop app attaches a backend.
    struct FakeUpdater {
        handle: Arc<UpdateHandle>,
    }

    impl UpdateBackend for FakeUpdater {
        fn check(&self, _silent: bool) {
            self.handle.set_state(UpdateState {
                status: "available",
                current_version: "0.4.0".into(),
                version: Some("0.5.0".into()),
                notes: Some("Bug fixes".into()),
                release_url: Some(
                    "https://github.com/whlshy/SAF_Kanban/releases/tag/desktop-v0.5.0".into(),
                ),
                downloaded: None,
                total: None,
                error: None,
            });
        }

        fn install(&self) -> Result<(), (&'static str, String)> {
            if self.handle.state().status != "available" {
                return Err(("NO_UPDATE_AVAILABLE", "No update ready.".into()));
            }
            self.handle.set_state(UpdateState {
                status: "downloading",
                current_version: "0.4.0".into(),
                version: Some("0.5.0".into()),
                notes: None,
                release_url: None,
                downloaded: Some(50),
                total: Some(100),
                error: None,
            });
            Ok(())
        }
    }

    let handle = Arc::new(UpdateHandle::new("0.4.0"));
    handle.set_backend(Arc::new(FakeUpdater {
        handle: handle.clone(),
    }));
    let dir =
        std::env::temp_dir().join(format!("saf-kanban-test-{}", uuid::Uuid::new_v4().simple()));
    let desktop = App {
        router: common::app_with_updater(dir.clone(), None, Some(handle)),
        dir,
    };

    assert_eq!(desktop.get("/api/info").await["canUpdate"], true);
    assert_eq!(desktop.get("/api/update").await["status"], "idle");

    let (status, body) = desktop
        .call(Method::POST, "/api/update/install", Value::Null)
        .await;
    assert_eq!(
        (status, code(&body)),
        (StatusCode::BAD_REQUEST, "NO_UPDATE_AVAILABLE")
    );

    let (status, checked) = desktop
        .call(
            Method::POST,
            "/api/update/check",
            json!({ "silent": false }),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(checked["status"], "available");
    assert_eq!(checked["version"], "0.5.0");

    let (status, installing) = desktop
        .call(Method::POST, "/api/update/install", Value::Null)
        .await;
    assert_eq!(status, StatusCode::ACCEPTED);
    assert_eq!(installing["status"], "downloading");
    assert_eq!(installing["downloaded"], 50);
    assert_eq!(installing["total"], 100);
}

#[tokio::test]
async fn labels_on_boards_and_tasks_work_through_the_api() {
    let app = app();

    let (status, board) = app
        .call(
            Method::POST,
            "/api/boards",
            json!({
                "title": "Labeled Board",
                "labels": [
                    { "name": "Bug", "color": "red" },
                    { "name": "Feature", "color": "green" }
                ]
            }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let board_id = board["id"].as_str().unwrap().to_string();
    assert_eq!(
        board["labels"],
        json!([
            { "name": "Bug", "color": "red" },
            { "name": "Feature", "color": "green" }
        ])
    );

    let (status, task1) = app
        .call(
            Method::POST,
            &format!("/api/boards/{board_id}/tasks"),
            json!({
                "title": "Fix login",
                "labels": ["Bug", "bug", "API"]
            }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let task1_id = task1["id"].as_str().unwrap().to_string();
    assert_eq!(task1["labels"], json!(["Bug", "API"]));

    let (status, task2) = app
        .call(
            Method::POST,
            &format!("/api/boards/{board_id}/tasks"),
            json!({ "title": "Plain task" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let task2_id = task2["id"].as_str().unwrap().to_string();
    assert!(task2.get("labels").is_none());

    // Atomic addLabels / removeLabels on PATCH.
    let (status, patched) = app
        .call(
            Method::PATCH,
            &format!("/api/boards/{board_id}/tasks/{task1_id}"),
            json!({
                "addLabels": ["Urgent", "bug"],
                "removeLabels": ["api"]
            }),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(patched["labels"], json!(["Bug", "Urgent"]));

    // Filter by label, unlabeled, and keyword search on labels.
    let by_label = app
        .get(&format!("/api/boards/{board_id}/tasks?label=urgent"))
        .await;
    assert_eq!(by_label.as_array().unwrap().len(), 1);
    assert_eq!(by_label[0]["id"], task1_id);

    let unlabeled = app
        .get(&format!("/api/boards/{board_id}/tasks?label=__unlabeled__"))
        .await;
    assert_eq!(unlabeled.as_array().unwrap().len(), 1);
    assert_eq!(unlabeled[0]["id"], task2_id);

    let searched = app
        .get(&format!("/api/boards/{board_id}/tasks?q=urgent"))
        .await;
    assert_eq!(searched.as_array().unwrap().len(), 1);
    assert_eq!(searched[0]["id"], task1_id);

    // Freeform task labels are automatically synced into board.labels.
    let board_after_tasks = app.get(&format!("/api/boards/{board_id}")).await;
    let board_label_names: Vec<&str> = board_after_tasks["labels"]
        .as_array()
        .unwrap()
        .iter()
        .map(|l| l["name"].as_str().unwrap())
        .collect();
    assert!(board_label_names.contains(&"Urgent"), "{board_label_names:?}");

    // Removing a label still used by a task is rejected with LABEL_IN_USE.
    let (status, in_use_err) = app
        .call(
            Method::PATCH,
            &format!("/api/boards/{board_id}"),
            json!({
                "labels": [
                    { "name": "Bug", "color": "red" },
                    { "name": "Feature", "color": "green" }
                ]
            }),
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(code(&in_use_err), "LABEL_IN_USE");

    // Rename a board label (keeping Urgent) and confirm existing tasks follow.
    let (status, updated_board) = app
        .call(
            Method::PATCH,
            &format!("/api/boards/{board_id}"),
            json!({
                "labels": [
                    { "name": "Defect", "color": "red" },
                    { "name": "Feature", "color": "green" },
                    { "name": "Urgent", "color": "orange" }
                ],
                "labelRenames": { "Bug": "Defect" }
            }),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(updated_board["labels"][0]["name"], "Defect");

    let renamed_task = app
        .get(&format!("/api/boards/{board_id}/tasks/{task1_id}"))
        .await;
    assert_eq!(renamed_task["labels"], json!(["Defect", "Urgent"]));

    // Delete and restore preserves labels.
    assert_eq!(
        app.call(
            Method::DELETE,
            &format!("/api/boards/{board_id}/tasks/{task1_id}"),
            Value::Null
        )
        .await
        .0,
        StatusCode::NO_CONTENT
    );
    let history = app.get(&format!("/api/boards/{board_id}/history")).await;
    assert_eq!(history[0]["labels"], json!(["Defect", "Urgent"]));

    let (status, restored) = app
        .call(
            Method::POST,
            &format!("/api/boards/{board_id}/history/{task1_id}/restore"),
            json!({}),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(restored["labels"], json!(["Defect", "Urgent"]));
}

#[tokio::test]
async fn attachments_upload_download_export_import_and_trash() {
    let app = app();
    let board = app.board().await;

    // Minimal valid 1x1 PNG bytes.
    let png: &[u8] = &[
        0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, b'I', b'H', b'D',
        b'R', 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f,
        0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0a, b'I', b'D', b'A', b'T', 0x78, 0x9c, 0x63, 0x00,
        0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, b'I',
        b'E', b'N', b'D', 0xae, 0x42, 0x60, 0x82,
    ];

    let upload = |bytes: Vec<u8>, filename: &str| {
        let req = Request::builder()
            .method(Method::POST)
            .uri(format!("/api/boards/{board}/attachments"))
            .header(header::HOST, format!("127.0.0.1:{PORT}"))
            .header(header::AUTHORIZATION, format!("Bearer {TOKEN}"))
            .header("x-filename", filename)
            .body(Body::from(bytes))
            .unwrap();
        app.send(req)
    };

    // 1. Valid PNG upload returns 201 + markdown snippet + deterministic hash name.
    let (status, raw) = upload(png.to_vec(), "screen%20shot.png").await;
    assert_eq!(status, StatusCode::CREATED);
    let saved: Value = serde_json::from_slice(&raw).unwrap();
    let filename = saved["filename"].as_str().unwrap().to_string();
    assert!(filename.ends_with(".png"), "{saved}");
    assert_eq!(saved["mime"], "image/png");
    assert_eq!(saved["markdown"], format!("![screen shot.png](attachment:{filename})"));

    // 2. Identical upload deduplicates to the exact same filename.
    let (status2, raw2) = upload(png.to_vec(), "dup.png").await;
    assert_eq!(status2, StatusCode::CREATED);
    let saved2: Value = serde_json::from_slice(&raw2).unwrap();
    assert_eq!(saved2["filename"], filename);

    // 3. Rejects SVG / non-image bytes and oversized payloads.
    let (bad_status, bad_raw) = upload(b"<svg><script>alert(1)</script></svg>".to_vec(), "x.svg").await;
    let bad_json: Value = serde_json::from_slice(&bad_raw).unwrap();
    assert_eq!((bad_status, code(&bad_json)), (StatusCode::BAD_REQUEST, "UNSUPPORTED_IMAGE_TYPE"));

    let mut huge = png.to_vec();
    huge.resize(10 * 1024 * 1024 + 1, 0);
    let (big_status, big_raw) = upload(huge, "huge.png").await;
    let big_json: Value = serde_json::from_slice(&big_raw).unwrap();
    assert_eq!((big_status, code(&big_json)), (StatusCode::BAD_REQUEST, "ATTACHMENT_TOO_LARGE"));

    // 4. GET requires token, serves exact bytes, and blocks traversal.
    let req_no_auth = Request::builder()
        .uri(format!("/api/boards/{board}/attachments/{filename}"))
        .header(header::HOST, format!("127.0.0.1:{PORT}"))
        .body(Body::empty())
        .unwrap();
    assert_eq!(app.send(req_no_auth).await.0, StatusCode::UNAUTHORIZED);

    let req_ok = Request::builder()
        .uri(format!("/api/boards/{board}/attachments/{filename}"))
        .header(header::HOST, format!("127.0.0.1:{PORT}"))
        .header(header::AUTHORIZATION, format!("Bearer {TOKEN}"))
        .body(Body::empty())
        .unwrap();
    let (get_status, get_bytes) = app.send(req_ok).await;
    assert_eq!(get_status, StatusCode::OK);
    assert_eq!(get_bytes, png);

    let req_bad = Request::builder()
        .uri(format!("/api/boards/{board}/attachments/..%2Fsecret.png"))
        .header(header::HOST, format!("127.0.0.1:{PORT}"))
        .header(header::AUTHORIZATION, format!("Bearer {TOKEN}"))
        .body(Body::empty())
        .unwrap();
    assert_eq!(app.send(req_bad).await.0, StatusCode::NOT_FOUND);

    // 5. Export embeds referenced attachment, and POST /api/boards restores it under the new board ID.
    app.task(
        &board,
        json!({
            "title": "Has screenshot",
            "des": format!("Look:\n![shot](attachment:{filename})")
        }),
    )
    .await;
    let exported = app.get(&format!("/api/boards/{board}/export")).await;
    assert!(
        exported["attachments"][&filename].is_string(),
        "expected attachment in export: {exported}"
    );

    let (imp_status, imported_board) = app.call(Method::POST, "/api/boards", exported).await;
    assert_eq!(imp_status, StatusCode::CREATED);
    let new_board_id = imported_board["id"].as_str().unwrap();
    let req_imported = Request::builder()
        .uri(format!("/api/boards/{new_board_id}/attachments/{filename}"))
        .header(header::HOST, format!("127.0.0.1:{PORT}"))
        .header(header::AUTHORIZATION, format!("Bearer {TOKEN}"))
        .body(Body::empty())
        .unwrap();
    let (imp_get_status, imp_bytes) = app.send(req_imported).await;
    assert_eq!(imp_get_status, StatusCode::OK);
    assert_eq!(imp_bytes, png);

    // 6. Deleting the original board moves its attachment directory into trash/attachments/.
    let (del_status, _) = app
        .call(Method::DELETE, &format!("/api/boards/{board}"), Value::Null)
        .await;
    assert_eq!(del_status, StatusCode::NO_CONTENT);
    assert!(!app.dir.join("attachments").join(&board).exists());
    let trashed_entries: Vec<_> = std::fs::read_dir(app.dir.join("trash").join("attachments"))
        .unwrap()
        .collect();
    assert_eq!(trashed_entries.len(), 1);
}

#[tokio::test]
async fn github_boards_api_normalizes_persists_broadcasts_and_strips_untrusted_fields() {
    use http_body_util::BodyExt;

    let app = app();

    // Initial GET returns an empty array when github.json does not exist yet.
    assert_eq!(app.get("/api/github").await, json!([]));

    // Subscribe to SSE before mutating so the broadcast frame is captured.
    let events_req = Request::builder()
        .uri(format!("/api/events?token={TOKEN}"))
        .header(header::HOST, format!("127.0.0.1:{PORT}"))
        .body(Body::empty())
        .unwrap();
    let mut events = app.router.clone().oneshot(events_req).await.unwrap();
    assert_eq!(events.status(), StatusCode::OK);

    // PUT /api/github with dirty fields, duplicate IDs, out-of-range limits, and untrusted apiBase.
    let (status, saved) = app
        .call(
            Method::PUT,
            "/api/github",
            json!([
                {
                    "id": "gh-custom",
                    "title": "  SAF Kanban  ",
                    "owner": " whlshy ",
                    "repo": " SAF_Kanban.git ",
                    "token": "github_pat_secret",
                    "closedLimit": 999,
                    "sortBy": "bogus",
                    "apiBase": "https://evil.example/api"
                },
                {
                    "id": "gh-custom",
                    "owner": "https://github.com/org/proj",
                    "repo": "",
                    "sortBy": "created"
                },
                {
                    "id": "",
                    "owner": "org",
                    "repo": "low",
                    "closedLimit": 0
                }
            ]),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{saved}");
    let arr = saved.as_array().unwrap();
    assert_eq!(arr.len(), 3);

    assert_eq!(arr[0]["id"], "gh-custom");
    assert_eq!(arr[0]["type"], "github");
    assert_eq!(arr[0]["title"], "SAF Kanban");
    assert_eq!(arr[0]["owner"], "whlshy");
    assert_eq!(arr[0]["repo"], "SAF_Kanban");
    assert_eq!(arr[0]["token"], "github_pat_secret");
    assert_eq!(arr[0]["closedLimit"], 200);
    assert_eq!(arr[0]["sortBy"], "updated");
    assert!(arr[0].get("apiBase").is_none());

    assert_ne!(arr[1]["id"], "gh-custom");
    assert!(arr[1]["id"].as_str().unwrap().starts_with("gh-"));
    assert_eq!(arr[1]["type"], "github");
    assert_eq!(arr[1]["owner"], "org");
    assert_eq!(arr[1]["repo"], "proj");
    assert_eq!(arr[1]["closedLimit"], 50);
    assert_eq!(arr[1]["sortBy"], "created");
    assert_eq!(arr[1]["columns"].as_array().unwrap().len(), 4);

    assert!(arr[2]["id"].as_str().unwrap().starts_with("gh-"));
    assert_eq!(arr[2]["closedLimit"], 1);

    // Assert SSE change frame emitted by PUT.
    let chunk = tokio::time::timeout(std::time::Duration::from_secs(2), async {
        loop {
            let frame = events
                .body_mut()
                .frame()
                .await
                .expect("sse stream ended")
                .unwrap();
            if let Ok(data) = frame.into_data() {
                let text = String::from_utf8_lossy(&data).into_owned();
                if text.contains("data:") {
                    break text;
                }
            }
        }
    })
    .await
    .expect("timed out waiting for SSE boards event");
    assert!(chunk.contains("event: change"), "{chunk}");
    assert!(chunk.contains(r#"data: {"kind":"boards"}"#), "{chunk}");

    // Verify on-disk github.json schema, permissions (0600 on Unix), no tmp leftovers, no apiBase.
    let file = app.dir.join("github.json");
    let raw = std::fs::read_to_string(&file).unwrap();
    assert!(!raw.contains("apiBase"), "{raw}");
    assert!(!raw.contains("evil.example"), "{raw}");
    let disk: Value = serde_json::from_str(&raw).unwrap();
    assert_eq!(disk["version"], 1);
    assert_eq!(disk["boards"].as_array().unwrap().len(), 3);
    for entry in std::fs::read_dir(&app.dir).unwrap() {
        let name = entry.unwrap().file_name().to_string_lossy().into_owned();
        assert!(
            !(name.starts_with("github.json.") && name.ends_with(".tmp")),
            "leftover temp file {name}"
        );
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(&file).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600, "expected 0600, got {mode:o}");
    }

    // Verify persistence across server reload.
    let again = App {
        router: app_in(app.dir.clone(), None),
        dir: PathBuf::new(),
    };
    assert_eq!(again.get("/api/github").await, saved);

    // Empty array replaces list cleanly.
    let (empty_status, empty_body) = app.call(Method::PUT, "/api/github", json!([])).await;
    assert_eq!(empty_status, StatusCode::OK);
    assert_eq!(empty_body, json!([]));
    assert_eq!(app.get("/api/github").await, json!([]));

    // Malformed JSON and wrong-type body rejections.
    let bad_syntax = Request::builder()
        .method(Method::PUT)
        .uri("/api/github")
        .header(header::HOST, format!("127.0.0.1:{PORT}"))
        .header(header::AUTHORIZATION, format!("Bearer {TOKEN}"))
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from("[not valid json"))
        .unwrap();
    assert_eq!(app.send(bad_syntax).await.0, StatusCode::BAD_REQUEST);

    let (wrong_type_status, _) = app
        .call(Method::PUT, "/api/github", json!({ "not": "an array" }))
        .await;
    assert_eq!(wrong_type_status, StatusCode::UNPROCESSABLE_ENTITY);

    // Disk errors: unsupported version and damaged JSON.
    std::fs::write(&file, r#"{"version": 99, "boards": []}"#).unwrap();
    let (ver_status, ver_body) = app.call(Method::GET, "/api/github", Value::Null).await;
    assert_eq!(
        (ver_status, code(&ver_body)),
        (StatusCode::BAD_REQUEST, "UNSUPPORTED_VERSION")
    );

    std::fs::write(&file, "{broken").unwrap();
    let (dmg_status, dmg_body) = app.call(Method::GET, "/api/github", Value::Null).await;
    assert_eq!(
        (dmg_status, code(&dmg_body)),
        (StatusCode::INTERNAL_SERVER_ERROR, "STORAGE_ERROR")
    );
}

#[tokio::test]
async fn github_endpoint_enforces_token_host_and_origin_guards() {
    let app = app();
    let local = format!("127.0.0.1:{PORT}");
    let bearer = format!("Bearer {TOKEN}");

    let req = |method: Method, uri: &str, host: &str, origin: Option<&str>, auth: Option<&str>| {
        let mut builder = Request::builder()
            .method(method)
            .uri(uri)
            .header(header::HOST, host);
        if let Some(origin) = origin {
            builder = builder.header(header::ORIGIN, origin);
        }
        if let Some(auth) = auth {
            builder = builder.header(header::AUTHORIZATION, auth);
        }
        builder.body(Body::empty()).unwrap()
    };

    // Missing or wrong Bearer token -> 401 UNAUTHORIZED
    let (st, raw) = app
        .send(req(Method::GET, "/api/github", &local, None, None))
        .await;
    let body: Value = serde_json::from_slice(&raw).unwrap();
    assert_eq!((st, code(&body)), (StatusCode::UNAUTHORIZED, "UNAUTHORIZED"));

    let (st, raw) = app
        .send(req(Method::PUT, "/api/github", &local, None, None))
        .await;
    let body: Value = serde_json::from_slice(&raw).unwrap();
    assert_eq!((st, code(&body)), (StatusCode::UNAUTHORIZED, "UNAUTHORIZED"));

    let (st, raw) = app
        .send(req(
            Method::GET,
            "/api/github",
            &local,
            None,
            Some("Bearer wrong"),
        ))
        .await;
    let body: Value = serde_json::from_slice(&raw).unwrap();
    assert_eq!((st, code(&body)), (StatusCode::UNAUTHORIZED, "UNAUTHORIZED"));

    // ?token=... query param is only permitted on /api/events -> 401 UNAUTHORIZED
    let (st, raw) = app
        .send(req(
            Method::GET,
            &format!("/api/github?token={TOKEN}"),
            &local,
            None,
            None,
        ))
        .await;
    let body: Value = serde_json::from_slice(&raw).unwrap();
    assert_eq!((st, code(&body)), (StatusCode::UNAUTHORIZED, "UNAUTHORIZED"));

    // Bad Host or wrong port -> 403 FORBIDDEN_HOST
    let (st, raw) = app
        .send(req(
            Method::GET,
            "/api/github",
            "evil.example:41952",
            None,
            Some(&bearer),
        ))
        .await;
    let body: Value = serde_json::from_slice(&raw).unwrap();
    assert_eq!((st, code(&body)), (StatusCode::FORBIDDEN, "FORBIDDEN_HOST"));

    let (st, raw) = app
        .send(req(
            Method::GET,
            "/api/github",
            "127.0.0.1:8080",
            None,
            Some(&bearer),
        ))
        .await;
    let body: Value = serde_json::from_slice(&raw).unwrap();
    assert_eq!((st, code(&body)), (StatusCode::FORBIDDEN, "FORBIDDEN_HOST"));

    // Bad Origin -> 403 FORBIDDEN_HOST
    let (st, raw) = app
        .send(req(
            Method::PUT,
            "/api/github",
            &local,
            Some("https://evil.example"),
            Some(&bearer),
        ))
        .await;
    let body: Value = serde_json::from_slice(&raw).unwrap();
    assert_eq!((st, code(&body)), (StatusCode::FORBIDDEN, "FORBIDDEN_HOST"));

    // Valid localhost Host + Origin + Bearer -> 200 OK
    let localhost = format!("localhost:{PORT}");
    let localhost_origin = format!("http://localhost:{PORT}");
    let (st, _) = app
        .send(req(
            Method::GET,
            "/api/github",
            &localhost,
            Some(&localhost_origin),
            Some(&bearer),
        ))
        .await;
    assert_eq!(st, StatusCode::OK);
}
