<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/banner-dark.gif">
    <img src="docs/banner-light.gif" alt="SAF Kanban" width="100%">
  </picture>
</h1>

[繁體中文](README.md) | English

[![Web version](https://img.shields.io/github/package-json/v/whlshy/SAF_Kanban?label=Web&color=2563eb)](CHANGELOG.en.md)
[![Desktop / CLI version](https://img.shields.io/github/v/release/whlshy/SAF_Kanban?filter=desktop-v*&label=Desktop%20%2F%20CLI&color=0f766e)](https://github.com/whlshy/SAF_Kanban/releases/latest)
[![Apps Script version](https://img.shields.io/badge/Apps%20Script-v7-16a34a)](#update-the-apps-script)

**A kanban board that remembers the to-dos for your AI agents.**
You and your agent find a problem and talk it through; the agent writes the problem, the cause and the fix down as a card, sorted by column and label. In the next conversation it picks up from the board. You can drag and edit the same cards on screen.

Works with Claude Code, Codex, Cursor, Antigravity and other AI tools. Boards live **on your own computer**, in **Google Sheets** or in **GitHub Issues** — no server to host, and the data stays in your hands.

**[Open SAF Kanban](https://whlshy.github.io/SAF_Kanban/)** ｜ **[Download the desktop app & CLI](https://github.com/whlshy/SAF_Kanban/releases)** ｜ **[Changelog](CHANGELOG.en.md)**

## Table of Contents

- [Let AI agents manage your boards](#let-ai-agents-manage-your-boards)
- [Three kinds of boards](#three-kinds-of-boards)
- [Web, desktop app and standalone CLI](#web-desktop-app-and-standalone-cli)
- [Create a board](#create-a-board)
- [Features](#features)
- [More ways to use it](#more-ways-to-use-it)
- [Update the Apps Script](#update-the-apps-script)
- [FAQ](#faq)
- [Data and privacy](#data-and-privacy)
- [Development](#development)

---

## Let AI agents manage your boards

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/agent-memory-dark.svg">
    <img src="docs/agent-memory-light.svg" alt="On Monday you talk a problem through and the agent files a card with the cause and plan; on Tuesday a new conversation reads the board and carries on" width="100%">
  </picture>
</p>

Three steps to set up, then just talk to your agent:

1. **Install the command line.** The Windows desktop app already includes it. If you only want it for your agents, install the standalone CLI with one line:
   - Windows (PowerShell):
     ```powershell
     irm https://whlshy.github.io/SAF_Kanban/install.ps1 | iex
     ```
   - macOS / Linux:
     ```bash
     curl -fsSL https://whlshy.github.io/SAF_Kanban/install.sh | sh
     ```
2. **Install the skill.** Run `saf-kanban-cli skill --install`, or click install under **AI / API connection** at the top right of the desktop app. The skill is the manual your agent reads; it goes where Claude Code, Codex, Cursor, Antigravity, Gemini CLI, GitHub Copilot and others look for skills.
3. **Tell your agent**, for example:
   - "The first load sometimes returns 500. Find out why and file it on the Stock board, labeled bug."
   - "What's left on the Stock board? Start with the highest priority."
   - "This one is fixed. Add how to the description and move it to Done."
   - "I deleted the Old project board by mistake. Bring it back."

Agents can list, add, edit, move, delete and restore tasks, and manage columns, assignees and labels. On local boards they can also attach images and bring back a deleted board. The commands are the same for all three kinds of boards (Google Sheet boards need Apps Script v5+, or v6+ for labels).

| Connection | For | Boards it can use | Must SAF Kanban be open? | Token needed? |
| --- | --- | --- | --- | --- |
| **Skill + command line (recommended)** | AI tools that can run commands (Claude Code, Codex, Cursor, Antigravity, etc.) | All three | No | No |
| **MCP** (desktop app) | AI tools that can't run commands (such as Claude Desktop) | Local boards | stdio no; HTTP yes | stdio no; HTTP yes |
| **HTTP API** (desktop app) | Your own programs | Local boards | Yes | Yes |

- While the desktop app is open, changes an agent makes to a local board show up within about a second. Google Sheet and GitHub boards show them after the board is reloaded.
- Mistakes can be undone: deleted tasks can be restored from history, and deleted local boards can be brought back.
- The command line never prints GitHub tokens or Apps Script deployment IDs when it lists or changes boards.
- For every command, MCP setup and the API, see the **[Desktop App & CLI Guide](desktop/README.en.md)**.

---

## Three kinds of boards

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/three-boards-dark.svg">
    <img src="docs/three-boards-light.svg" alt="The same saf-kanban-cli command can write to a local board, a Google Sheet board or a GitHub Issues board" width="100%">
  </picture>
</p>

| | Local board | Google Sheet board | GitHub Issues board |
| --- | --- | --- | --- |
| Data lives in | JSON files on your computer | Your own Google Sheet | The issues of one GitHub repository |
| Good for | Personal to-dos, offline work, agents that read and write a lot | Opening from any browser, sharing a board with others | Software projects: tasks are issues, next to the code |
| What you need | The desktop app or the standalone CLI | A copy of the template and an Apps Script deployment | The repository URL; a GitHub token if you want to edit |
| Works in | Desktop app, CLI | Web, desktop app, CLI | Web, desktop app, CLI |
| Offline | Full read and write | Read-only view of what was last loaded | Read-only view of what was last loaded |
| Columns | Your own | Your own | Mapped from status labels and open / closed; customizable |
| Priority and labels | Priority + labels | Priority + labels | GitHub labels |
| Deleted tasks | Restored in place | Recreated on screen; the CLI can restore in place (Apps Script v5+) | Closed as not planned; can be reopened |
| Deleting the board | Moved to `trash/`; can be brought back | Only leaves the list; the Sheet is untouched | Only leaves the list; the repository is untouched |

You can mix them: local, Sheet and GitHub boards share one board menu, and each has its own `?board=<ID>` URL for bookmarks or separate tabs.

---

## Web, desktop app and standalone CLI

| | Web | Windows desktop app | Standalone CLI (Windows / macOS / Linux) |
| --- | --- | --- | --- |
| Boards | Google Sheet, GitHub | All three | All three |
| Install | Nothing to install (can be added as a PWA) | One installer with the command line included; no admin rights | One line installs a single binary |
| AI agents | Together with the standalone CLI | Skill, command line, MCP, HTTP API | Skill, command line |
| Updates | Prompts you to reload | One click inside the app | `saf-kanban-cli update` |

- **Web**: just open [SAF Kanban](https://whlshy.github.io/SAF_Kanban/).
- **Windows desktop app**: download `SAF-Kanban_<version>_x64-setup.exe` from [Releases](https://github.com/whlshy/SAF_Kanban/releases) and run it. The installer isn't code-signed, so when Windows shows "Windows protected your PC", choose **More info → Run anyway**. During setup you can choose to add `saf-kanban-cli` to your user `PATH`.
- **Standalone CLI**: use the install command under [Let AI agents manage your boards](#let-ai-agents-manage-your-boards). Later, `saf-kanban-cli update` upgrades it and refreshes the skills you installed.

The desktop app and the CLI use the same data folder, so both show the same boards. See the **[Desktop App & CLI Guide (desktop/README.en.md)](desktop/README.en.md)** for details.

---

## Create a board

Click the board name at the top left → **New board**, then pick a type.

### Local board

Choose **On this computer** and give it a name (desktop app only). From the command line:

```bash
saf-kanban-cli new-board Home
```

### Google Sheet board

Starting from the template is the fastest way — no sheets to create and no code to paste:

1. Open the [SAF Kanban template](https://docs.google.com/spreadsheets/d/1-gsXi8JZQrIwAiK6q2koaPp0resipV-G_0YFYOja7yc/copy) and click **Make a copy** to save it to your Google Drive (the sheets and Apps Script are included).
2. In your copy, click **Share** at the top right and set **General access** to **Anyone with the link → Viewer**.
3. Open **Extensions → Apps Script** and deploy it as a web app:
   - Click **Deploy → New deployment** → select type **Web app**
   - Set **Execute as** to **Me** and **Who has access** to **Anyone** → click **Deploy** and authorize
   - Copy the generated URL (`https://script.google.com/macros/s/.../exec`)
4. In SAF Kanban, choose **Google Sheet** when adding the board, paste the **Sheet URL** and the **deployment URL**, and click **Create**.

> Full URLs are turned into IDs for you. After creating the board, add, drag and delete a test task to check that reading and writing work. From the command line: `saf-kanban-cli new-board Work --sheet <Sheet URL> --script <deployment URL>` (needs Apps Script v5+).

<details>
<summary><strong>Manual setup from scratch (and Google Sheet column specifications)</strong></summary>

#### 1. Create the sheets

Create a new Google Sheet with the sheets named exactly as below (case-sensitive, **no header rows — data starts on row 1**):

- `kanban`: stores tasks in columns `A:J` (can start empty)

| Column | Content | Example |
| --- | --- | --- |
| A | Task ID (generated automatically) | `4836540b` |
| B | Title | `Implement login page` |
| C | Issue ID | `PROJECT-101` |
| D | Description | `Create login form` |
| E | Kanban Column (must match `columns` column A exactly) | `Todo` |
| F | Priority | `high`, `medium`, `low` |
| G | Assignee | `Alice` |
| H | Creation time (filled by Apps Script v3+) | `2026-11-21 10:30:00` |
| I | Last moved into current column (Apps Script v4+, updated on cross-column moves) | `2026-11-24 14:20:00` |
| J | Labels (Apps Script v6+, comma-separated) | `Bug, Frontend` |

- `columns`: list column names in order in column A (e.g. `Todo`, `In Progress`, `Testing`, `Done`).
- `users`: list assignee names in column A (legacy format with user ID in A and name in B still works).
- `labels` (optional; Apps Script v7+ supports editing from Web Settings or CLI and auto-syncs new task labels): list preset label names in column A and semantic color names (`red`, `orange`, `amber`, `green`, `teal`, `blue`, `indigo`, `purple`, `pink`, `gray`) or `#RRGGBB` hex in column B (leave empty or omit the tab completely if not needed).
- `history`: keeps deleted tasks (created automatically on first deletion if absent). Columns A–G match `kanban`; H is deletion time, I is creation time, J is column move time (v4+), and K is labels (v6+).

#### 2. Share and paste Apps Script

1. Set **Share → General access → Anyone with the link → Viewer** (nobody needs edit access; writes go through Apps Script).
2. Open **Extensions → Apps Script**, replace the default code with [`apps-script/Code.gs`](apps-script/Code.gs), and save (leave `SPREADSHEET_ID` empty).
3. Follow steps 3–4 of Quick Setup above to deploy and connect.

#### 3. Board settings reference

| Setting | Value |
| --- | --- |
| Title | Shown at the top left (optional) |
| Sheet ID | Full Google Sheet URL or `SHEET_ID` |
| Apps Script Deployment ID | Full deployed web app URL or `DEPLOYMENT_ID` (no Google Cloud API key needed) |
| Issue Link | Base URL prepended to a task's Issue ID (e.g. Jira `https://your-company.atlassian.net/browse/`, GitHub `https://github.com/OWNER/REPO/issues/`) |

> Note: `User Name` is currently unused and can be left empty. Older versions named these fields "Sheet API Key", "Jira Link", and "Jira ID" — renaming does not affect existing settings or data.

</details>

### GitHub Issues board

1. Choose **GitHub** when adding the board and paste `owner/repo` or the repository URL.
2. To add, edit or drag tasks, enter a [fine-grained personal access token](https://github.com/settings/personal-access-tokens/new) limited to this repository, with `Issues: Read and write` and `Metadata: Read-only`. Without a token, public repositories open read-only.
3. Columns are mapped like this by default:
   - `Todo`: open issues without a status label
   - `In Progress`: label `status:in-progress`
   - `In Review`: label `status:review`
   - `Done`: closed issues (except those closed as not planned)

   In **Settings** you can change the columns, status labels, how many closed issues to load and the sort order. Dragging to another column changes the status label, or closes or reopens the issue. Pull requests never appear on the board.

From the command line: `saf-kanban-cli new-board Project --repo owner/repo --token-env GITHUB_TOKEN` (the token is read from the environment variable, so it doesn't end up in your shell history).

---

## Features

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/preview-dark.png">
    <img src="docs/preview-light.png" alt="A SAF Kanban board" width="900">
  </picture>
</p>

- **Tasks**: title, Markdown description (with Mermaid diagrams and an image lightbox), priority, assignee (several on GitHub boards), labels and issue links (Jira; GitHub `#123` links itself). Creation time and the time a task entered its column are recorded for you.
- **Description editor**: write, preview, or both side by side with synced scrolling. What you typed but didn't save is kept as a draft and comes back the next time you open the task.
- **Boards**: any number of columns, drag and drop within and across them (long-press on phones; swipe between columns in portrait). Search and filter by keyword, assignee, priority and label, and keep dragging while filtered.
- **History**: deleted tasks are kept and can be searched, recreated or restored in place; the desktop app brings deleted local boards back from **Deleted boards**.
- **Backup and moving**: export and import board settings, optionally encrypted with a password (AES-GCM). Plain exports leave out GitHub tokens.
- **Interface**: Traditional Chinese and English, light and dark themes, installable as a PWA.
- **Desktop app**: paste, drop or upload images on local boards; system tray, start at sign-in, in-app updates.

---

## More ways to use it

### Export, import & password encryption
Click the board name → **Export settings** to save selected boards as a JSON file, and restore them in another browser, the desktop app, or the CLI (`saf-kanban-cli import`).
- Exported files contain your Apps Script Deployment IDs — keep them private.
- Check **Protect with a password** (at least 8 characters) to encrypt with `PBKDF2-SHA256` (600,000 iterations) + `AES-GCM`. Passwords never leave your device and cannot be recovered; browser encryption requires HTTPS or `localhost`.

### Search & filter
Click the magnifier at the top right to filter by keyword (matches title, description, Issue ID, assignee, and labels; space-separated words must all match, case-insensitive), assignee (including Unassigned), priority, and label (including Unlabeled) — or click a label pill directly on any card to toggle it. Column counts switch to `matching / total`, and drag-and-drop continues to work.

### Deleted tasks and boards
- Click the clock icon at the top right to browse and search this board's deleted tasks (newest first). Google Sheet boards let you **Recreate** a task from its old content; local boards **Restore** it to the same column and position; GitHub boards show closed issues, which you can reopen with one click.
- To restore a Google Sheet task with its original ID and times, use `saf-kanban-cli restore` (Apps Script v5+).
- After deleting a local board in the desktop app, click **Undo** in the notice at the top. Later, open **Deleted boards** in the board menu to restore it or delete it for good.

### Install as an app (PWA) & offline viewing
- Install via **Install app** in the top-left board menu on Chrome/Edge (desktop & Android), or **Share → Add to Home Screen** on iOS Safari.
- Offline, the app still opens and displays the last loaded data for Google Sheet and GitHub boards (read-only until back online). When a new site version ships, click **Reload** on the top banner or reopen all tabs.

---

## Update the Apps Script

When [`apps-script/Code.gs`](apps-script/Code.gs) is updated, older scripts keep working without new features (see [Apps Script versions](CHANGELOG.en.md#apps-script-versions)). The current version (v7) adds editing preset labels/colors & rename propagation from Settings/CLI (`action=saveLabels`, blocking removal of in-use labels) and auto-syncing new task labels to the `labels` tab, on top of v6 (task labels in `kanban` col J / `history` col K), v5 (`doPost`, `action=read`, `action=restore`, `appendDes`), and v4 (`history` archiving, Sheet ID verification, localized errors, and creation/move timestamps in columns H and I).

When your script is out of date, a notice above the board says so and lists what updating adds; Settings also shows the script's version under the deployment ID.

How to update (your deployment ID stays the same, so SAF Kanban settings need no changes):

1. Open your Sheet's **Extensions → Apps Script**, replace all code with [`apps-script/Code.gs`](apps-script/Code.gs), and save.
2. Go to **Deploy → Manage deployments → Edit (pencil) → Version: New version → Deploy**.

---

## FAQ

Most of these are about Google Sheet boards:

- **Columns or tasks don't show up**: Check that sheets are named lowercase `columns` and `kanban`, data starts on row 1 (no header row), and `kanban` column E matches `columns` column A exactly.
- **403 errors or can't read data**: Verify the Sheet is shared as **Anyone with the link → Viewer**.
- **CORS error or write failures when adding/moving tasks**: Usually means the Apps Script didn't return JSON. Open `https://script.google.com/macros/s/DEPLOYMENT_ID/exec` in an **incognito window**:
  - Seeing `{"status":"error","code":"UNKNOWN_ACTION", ...}` means the deployment works — double-check the Deployment ID in settings and `SPREADSHEET_ID` in the script (leave empty or match the same Sheet).
  - Seeing a Google sign-in or "You need access" page means access isn't set to **Anyone** (some corporate Google Workspace accounts block "Anyone"; use a personal Google account instead).
- **Script changes don't take effect, or `undefined is not valid JSON`**: Saving alone doesn't update the live web app — publish a new version via **Deploy → Manage deployments → Edit → Version: New version → Deploy**.
- **Issue links don't open**: Make sure Issue Link includes the trailing path (e.g. `/browse/` for Jira, `/issues/` for GitHub).

---

## Data and privacy

- **Local boards**: everything stays in a folder on your computer and is never uploaded to any server (see [Desktop security](desktop/README.en.md#security)).
- **Google Sheet boards**: data lives in your own Google Sheet. The browser reads it directly, so the Sheet must be viewable by anyone with the link — don't keep passwords or secrets in it. The Apps Script deployment ID gives write access, so keep it private.
- **GitHub Issues boards**: on the web, the token is kept only in this browser; the desktop app and CLI keep it in `github.json` in the data folder (`0600` on Unix). The command line never prints it, but any program that can read that folder or has the HTTP API token can, so use a fine-grained token limited to one repository.
- Offline copies stay in this device's browser or desktop app, and are deleted when you remove the board or clear the site data.

---

## Development

Requires Node.js 22; building the desktop app also requires Rust.

```bash
npm install
npm start            # dev server at http://localhost:1001
npm run lint         # ESLint check on src/
npm test             # frontend unit tests (Node's built-in test runner)
npm run build        # production web build into dist/
```

The desktop app lives in [`desktop/`](desktop/README.en.md) (Rust + Tauri):

```bash
npm run local        # build desktop UI and run local server
npm run test:server  # Rust server and CLI tests
cargo clippy --manifest-path desktop/Cargo.toml --all-targets -p saf-kanban-server -- -D warnings
npm run build:app    # build desktop app and installer (Windows release builds run on GitHub Actions)
```

Pushing to `main` triggers [GitHub Actions](.github/workflows/deploy.yml) to run lint, tests, clippy, build, and deploy to GitHub Pages (set repository **Settings → Pages → Source** to **GitHub Actions**).
