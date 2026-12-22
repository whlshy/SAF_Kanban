<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/banner-dark.gif">
    <img src="docs/banner-light.gif" alt="SAF Kanban" width="100%">
  </picture>
</h1>

繁體中文 | [English](README.en.md)

[![Web 版本](https://img.shields.io/github/package-json/v/whlshy/SAF_Kanban?label=Web&color=2563eb)](CHANGELOG.md)
[![Desktop / CLI 版本](https://img.shields.io/github/v/release/whlshy/SAF_Kanban?filter=desktop-v*&label=Desktop%20%2F%20CLI&color=0f766e)](https://github.com/whlshy/SAF_Kanban/releases/latest)
[![Apps Script 版本](https://img.shields.io/badge/Apps%20Script-v7-16a34a)](#更新-apps-script)

**讓 AI Agent 記住待辦事項的看板。**
在對話裡和 AI 一起找出問題、討論做法，AI 會把問題、原因和解法寫成卡片，用欄位和標籤分類；下次開新對話，它就從看板接著做。你也可以在畫面上拖拉、編輯同一份看板。

適用於 Claude Code、Codex、Cursor、Antigravity 等 AI 工具。看板可以放在**自己的電腦**、**Google Sheet** 或 **GitHub Issues**，不用自架伺服器，資料都在你自己手上。

**[線上開啟 SAF Kanban](https://whlshy.github.io/SAF_Kanban/)** ｜ **[下載桌面版與純 CLI](https://github.com/whlshy/SAF_Kanban/releases)** ｜ **[版本紀錄](CHANGELOG.md)**

## 目錄

- [讓 AI Agent 管理看板](#讓-ai-agent-管理看板)
- [三種看板](#三種看板)
- [網頁版、桌面版與純 CLI](#網頁版桌面版與純-cli)
- [建立看板](#建立看板)
- [主要功能](#主要功能)
- [進階用法](#進階用法)
- [更新 Apps Script](#更新-apps-script)
- [常見問題](#常見問題)
- [資料與隱私](#資料與隱私)
- [開發](#開發)

---

## 讓 AI Agent 管理看板

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/agent-memory-dark.svg">
    <img src="docs/agent-memory-light.svg" alt="星期一和 AI 討論問題，AI 把原因和做法寫成卡片；星期二開新對話，AI 讀看板接著做" width="100%">
  </picture>
</p>

三個步驟就能開始，之後用一般對話就可以：

1. **安裝命令列**：Windows 桌面版已內建；只想給 AI 用的話，也可以一行指令安裝純 CLI。
   - Windows（PowerShell）：
     ```powershell
     irm https://whlshy.github.io/SAF_Kanban/install.ps1 | iex
     ```
   - macOS / Linux：
     ```bash
     curl -fsSL https://whlshy.github.io/SAF_Kanban/install.sh | sh
     ```
2. **安裝 skill**：執行 `saf-kanban-cli skill --install`，或在桌面版右上角「**AI / API 連線**」按一下安裝。Skill 是給 AI 看的說明書，裝在 Claude Code、Codex、Cursor、Antigravity、Gemini CLI、GitHub Copilot 等工具共用的位置。
3. **直接跟 AI 說**，例如：
   - 「第一次載入偶爾會 500，幫我找原因，記到『Stock』看板，標籤用 bug」
   - 「『Stock』看板還有哪些沒做？從優先順序最高的開始」
   - 「這張修好了，把做法補進描述，移到 Done」
   - 「我不小心刪了『舊專案』看板，幫我救回來」

AI 可以列出、新增、編輯、移動、刪除和復原任務，管理欄位、負責人與標籤，也能在本機看板附加圖片、救回刪除的本機看板。三種看板用的是同一組指令（Google Sheet 看板需 Apps Script v5 以上，標籤需 v6 以上）。

| 連線方式 | 適合 | 能操作的看板 | SAF Kanban 要開著嗎 | 需要權杖嗎 |
| --- | --- | --- | --- | --- |
| **Skill + 命令列（建議）** | 能執行指令的 AI 工具（Claude Code、Codex、Cursor、Antigravity 等） | 三種都可以 | 不用 | 不用 |
| **MCP**（桌面版） | 不能執行指令的 AI 工具（例如 Claude Desktop） | 本機看板 | stdio 不用；HTTP 要 | stdio 不用；HTTP 要 |
| **HTTP API**（桌面版） | 自己寫的程式 | 本機看板 | 要 | 要 |

- 桌面版開著時，AI 對本機看板做的變更約一秒內就會出現在畫面上；Google Sheet 和 GitHub 看板重新載入後就會看到。
- AI 刪錯了可以救：任務能從歷史紀錄復原，刪除的本機看板也能找回來。
- 命令列列出或修改看板時，不會印出 GitHub 權杖和 Apps Script 部署 ID。
- 完整指令、MCP 設定與 API 請見 **[桌面版與 CLI 說明](desktop/README.md)**。

---

## 三種看板

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/three-boards-dark.svg">
    <img src="docs/three-boards-light.svg" alt="同一個 saf-kanban-cli 指令可以寫入本機看板、Google Sheet 看板或 GitHub Issues 看板" width="100%">
  </picture>
</p>

| | 本機看板 | Google Sheet 看板 | GitHub Issues 看板 |
| --- | --- | --- | --- |
| 資料存在 | 你電腦裡的 JSON 檔案 | 你自己的 Google Sheet | GitHub Repository 的 Issues |
| 適合 | 個人待辦、離線使用、讓 AI 頻繁讀寫 | 用瀏覽器隨處開、和別人共用一份看板 | 開發專案：任務就是 Issue，和程式碼放在一起 |
| 需要準備 | 安裝桌面版或純 CLI | 複製範本並部署 Apps Script | Repo 網址；要編輯時再加 GitHub 權杖 |
| 可以在哪裡用 | 桌面版、純 CLI | 網頁版、桌面版、純 CLI | 網頁版、桌面版、純 CLI |
| 離線 | 完整讀寫 | 唯讀檢視上次載入的內容 | 唯讀檢視上次載入的內容 |
| 欄位 | 自訂 | 自訂 | 依狀態標籤與 Open／Closed 對應，可自訂 |
| 優先順序與標籤 | 優先順序＋標籤 | 優先順序＋標籤 | 直接用 GitHub Labels |
| 刪除的任務 | 原樣復原 | 畫面上重新建立；CLI 可原樣復原（Apps Script v5 以上） | 以「不計畫處理」關閉，可重新開啟 |
| 刪除看板 | 移到 `trash/`，可以救回 | 只移出清單，Sheet 不受影響 | 只移出清單，Repo 不受影響 |

三種看板可以混用：看板選單裡同時放本機、Sheet 和 GitHub 看板，網址帶 `?board=<ID>` 可加書籤或多分頁並開。

---

## 網頁版、桌面版與純 CLI

| | 網頁版 | Windows 桌面版 | 純 CLI（Windows / macOS / Linux） |
| --- | --- | --- | --- |
| 支援的看板 | Google Sheet、GitHub | 三種都可以 | 三種都可以 |
| 安裝 | 不用，開網頁即可（也可裝成 PWA） | 單一安裝檔，內含命令列，免管理員權限 | 一行指令安裝單一執行檔 |
| AI Agent | 搭配純 CLI | Skill、命令列、MCP、HTTP API | Skill、命令列 |
| 更新 | 網站更新後提示重新整理 | App 內一鍵更新 | `saf-kanban-cli update` |

- **網頁版**：直接開啟 [SAF Kanban](https://whlshy.github.io/SAF_Kanban/)。
- **Windows 桌面版**：到 [Releases](https://github.com/whlshy/SAF_Kanban/releases) 下載 `SAF-Kanban_<版本>_x64-setup.exe` 執行。安裝檔沒有程式碼簽章，出現「Windows 已保護您的電腦」時點「**其他資訊 → 仍要執行**」；安裝時可勾選把 `saf-kanban-cli` 加入使用者 `PATH`。
- **純 CLI**：見上方[讓 AI Agent 管理看板](#讓-ai-agent-管理看板)的安裝指令。之後執行 `saf-kanban-cli update` 更新，已安裝的 skill 會一起更新。

桌面版和純 CLI 共用同一個資料夾，兩邊看到的是同一份看板。完整說明請見 **[桌面版與 CLI 說明（desktop/README.md）](desktop/README.md)**。

---

## 建立看板

點左上角看板名稱 →「**新增看板**」，選擇看板類型。

### 本機看板

選「**存在這台電腦**」，填名稱即可（桌面版限定）。命令列：

```bash
saf-kanban-cli new-board 家裡
```

### Google Sheet 看板

用範本建立最快，不需手動建工作表或貼程式碼：

1. 開啟 [SAF Kanban 範本](https://docs.google.com/spreadsheets/d/1-gsXi8JZQrIwAiK6q2koaPp0resipV-G_0YFYOja7yc/copy)，按「**建立副本**」存到自己的 Google 雲端硬碟（已內含工作表與 Apps Script）。
2. 在副本右上角點「**共用**」，將「一般存取權」設為「**知道連結的任何人 → 檢視者**」。
3. 點上方選單「**擴充功能 → Apps Script**」，部署成網頁應用程式：
   - 點「**部署 → 新增部署作業**」→ 類型選「**網頁應用程式**」
   - 執行身分選「**我**」、存取權限選「**所有人**」→ 按「**部署**」並完成授權
   - 複製產生的網址（`https://script.google.com/macros/s/.../exec`）
4. 在 SAF Kanban 新增看板時選「**Google Sheet**」，貼上 **Sheet 網址**與**部署網址**，按「**建立**」。

> 網址會自動擷取成對應的 ID。建議建立後先新增、拖曳、刪除一張測試卡，確認讀寫正常。命令列：`saf-kanban-cli new-board 工作 --sheet <Sheet 網址> --script <部署網址>`（需 Apps Script v5 以上）。

<details>
<summary><strong>想自己從頭建立（或查看 Google Sheet 工作表的欄位規格）</strong></summary>

#### 1. 建立工作表

新建一份 Google Sheet，建立以下工作表（名稱大小寫必須完全一致，**不要加標題列，資料直接從第 1 列開始**）：

- `kanban`：儲存任務，欄位為 `A:J`（可先留空）

| 欄位 | 內容 | 範例 |
| --- | --- | --- |
| A | Task ID（系統自動產生） | `4836540b` |
| B | Title | `Implement login page` |
| C | Issue ID | `PROJECT-101` |
| D | Description | `Create login form` |
| E | Kanban Column（須與 `columns` A 欄完全一致） | `Todo` |
| F | Priority | `high`、`medium`、`low` |
| G | Assignee | `王小明` |
| H | 建立時間（Apps Script v3 起自動填入） | `2026-11-21 10:30:00` |
| I | 移至此欄時間（Apps Script v4 起自動填入，跨欄時更新） | `2026-11-24 14:20:00` |
| J | Labels（Apps Script v6 起，逗號分隔） | `Bug, Frontend` |

- `columns`：A 欄依序填寫看板欄位名稱（例如 `Todo`、`In Progress`、`Testing`、`Done`），數量不限。
- `users`：A 欄填寫可指派的負責人名稱（相容舊格式：若 B 欄有值會改取 B 欄）。
- `labels`（選填，Apps Script v7 起可由網頁設定或 CLI 直接編輯並自動同步任務新標籤）：A 欄填寫常用標籤名稱，B 欄填寫語意色名（`red`、`orange`、`amber`、`green`、`teal`、`blue`、`indigo`、`purple`、`pink`、`gray`）或 `#RRGGBB` 色碼（可留空，未建此工作表亦不影響使用）。
- `history`：保留已刪除的任務（沒建時第一次刪除會自動建立）。A～G 欄同 `kanban`，H 欄為刪除時間，I 欄為建立時間，J 欄為移至此欄時間（v4 起），K 欄為 Labels（v6 起）。

#### 2. 開放讀取權限並貼上 Apps Script

1. 將 Sheet 設為「**共用 → 知道連結的任何人 → 檢視者**」（不需開放編輯，寫入由 Apps Script 負責）。
2. 開啟「**擴充功能 → Apps Script**」，刪除預設程式碼，完整貼上 [`apps-script/Code.gs`](apps-script/Code.gs) 並儲存（頂部 `SPREADSHEET_ID` 留空即可）。
3. 依照上方第 3～4 步完成部署與連接。

#### 3. 設定欄位說明

| 設定 | 填入內容 |
| --- | --- |
| 看板名稱 | 顯示在左上角（可留空） |
| Sheet ID | Google Sheet 完整網址或 `SHEET_ID` |
| Apps Script 部署 ID | 部署後的網頁應用程式完整網址或 `DEPLOYMENT_ID`（不需申請 Google Cloud API Key） |
| Issue Link | Issue 基底網址，點擊任務 Issue ID 時會接在後面（例如 Jira `https://your-company.atlassian.net/browse/`、GitHub `https://github.com/OWNER/REPO/issues/`） |

> 附註：`User Name` 欄位目前保留未使用可留空；舊版名稱「Sheet API Key」「Jira Link」「Jira ID」對應新版的「Apps Script 部署 ID」「Issue Link」「Issue ID」，不影響既有資料。

</details>

### GitHub Issues 看板

1. 新增看板時選「**GitHub**」，貼上 `owner/repo` 或 Repo 網址。
2. 要新增、編輯或拖曳時，填入 [Fine-grained Personal Access Token](https://github.com/settings/personal-access-tokens/new)：只選這個 Repository，權限給 `Issues: Read and write` 與 `Metadata: Read-only`。不填權杖時，公開 Repo 以唯讀模式顯示。
3. 欄位預設對應：
   - `Todo`：沒有狀態標籤的 Open Issue
   - `In Progress`：標籤 `status:in-progress`
   - `In Review`：標籤 `status:review`
   - `Done`：已關閉的 Issue（「不計畫處理」的除外）

   在「設定」可以自訂欄位、狀態標籤、已關閉 Issue 的載入數量與排序方式。跨欄拖曳會自動換狀態標籤或關閉、重新開啟 Issue；Pull Request 不會出現在看板上。

命令列：`saf-kanban-cli new-board 專案 --repo owner/repo --token-env GITHUB_TOKEN`（權杖從環境變數讀取，不會出現在指令紀錄裡）。

---

## 主要功能

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/preview-dark.png">
    <img src="docs/preview-light.png" alt="SAF Kanban 看板畫面" width="900">
  </picture>
</p>

- **任務**：標題、Markdown 描述（含 Mermaid 流程圖、圖片燈箱）、優先順序、負責人（GitHub 看板可多選）、標籤、Issue 連結（Jira、GitHub `#123` 自動連結）；自動記錄建立時間與移入目前欄位的時間。
- **描述編輯器**：可切換編輯、預覽或左右並排，並排時兩邊同步捲動；沒儲存就關掉的內容會存成草稿，下次打開自動帶回。
- **看板**：欄位數量不限，同欄與跨欄拖曳排序（手機長按拖曳，直式單欄左右滑動）；即時搜尋與篩選（關鍵字、負責人、優先順序、標籤），篩選中仍可拖曳。
- **歷史與救回**：刪除的任務保留在歷史紀錄，可搜尋、重新建立或原樣復原；桌面版刪除的本機看板可從「已刪除的看板」救回。
- **備份與搬家**：匯出／匯入看板設定，可用密碼加密（AES-GCM）；未加密匯出會自動移除 GitHub 權杖。
- **介面**：繁體中文／English、淺色／深色主題，可裝成 PWA。
- **桌面版**：本機看板貼上、拖放或上傳圖片，系統匣常駐、開機自動啟動、App 內自動更新。

---

## 進階用法

### 匯出、匯入與密碼加密
點左上角看板名稱 →「**匯出設定**」可將勾選的看板匯出成 JSON 檔（在另一個瀏覽器、桌面版或 CLI `saf-kanban-cli import` 皆可還原）。
- 匯出檔內含 Apps Script 部署 ID，請勿公開分享。
- 匯出時可勾選「**用密碼加密**」（至少 8 字元，以 `PBKDF2-SHA256` 60 萬次 + `AES-GCM` 加密，密碼不會上傳也無法救回；瀏覽器端需透過 HTTPS 或 `localhost` 開啟）。

### 搜尋與篩選
點右上角放大鏡開啟搜尋列，可同時依關鍵字（比對標題、描述、Issue ID、負責人、標籤，空白分隔多詞且不分大小寫）、負責人（含「未指派」）、優先順序與標籤（含「無標籤」）篩選，也可直接點擊卡片上的標籤快速切換篩選。篩選期間欄位數字會顯示 `符合數 / 總數`，且仍可直接拖曳排序。

### 已刪除的任務與看板
- 點右上角時鐘圖示可瀏覽目前看板已刪除的任務（由新到舊、支援搜尋）。Google Sheet 看板可點「重新建立」帶入原內容另建新任務；本機看板可原樣復原到原欄位與原位置；GitHub 看板顯示已關閉的 Issue，可一鍵重新開啟。
- 要讓 Google Sheet 看板的任務保留原本的 ID 與時間，可用 `saf-kanban-cli restore` 復原（Apps Script v5 以上）。
- 桌面版刪除本機看板後，上方提示可直接按「**復原**」；之後也能從看板選單的「**已刪除的看板**」還原或永久刪除。

### 安裝成應用程式（PWA）與離線使用
- 支援 Chrome / Edge（電腦與 Android）從左上角選單點「安裝應用程式」，以及 iOS Safari 的「分享 → 加入主畫面」。
- 離線時仍可開啟檢視上次載入的看板內容（Google Sheet 與 GitHub 看板皆可；唯讀，恢復連線後即可編輯）；網站有新版時上方會出現提示，按「重新整理」或重開所有分頁即可套用。

---

## 更新 Apps Script

[`apps-script/Code.gs`](apps-script/Code.gs) 更新後，舊版 Script 仍可相容運作，但不會有新功能（各版差異見[版本紀錄](CHANGELOG.md#apps-script-版本)）。目前最新版（v7）提供：網頁設定與 CLI 編輯常用標籤／顏色與同步更名（`action=saveLabels`、禁止刪除使用中標籤）、任務新標籤自動同步至 `labels` 工作表，並包含既有 v6（任務標籤 `kanban` J 欄／`history` K 欄）、v5（CLI `doPost`、`action=read`、`action=restore`、`appendDes`）與 v4（刪除保留至 `history`、建立時間 H 欄、移入欄位時間 I 欄）等完整功能。

Script 版本較舊時，看板上方會提醒可以更新，並列出更新後多出的功能；在「設定」的部署 ID 下方也能看到目前的 Script 版本。

更新步驟（部署 ID 不會改變，SAF Kanban 設定不需修改）：

1. 打開 Google Sheet 的「**擴充功能 → Apps Script**」，用 [`apps-script/Code.gs`](apps-script/Code.gs) 完整覆蓋原本程式碼並儲存。
2. 執行：**部署 → 管理部署 → 編輯（鉛筆）→ 版本：新版本 → 部署**。

---

## 常見問題

以下大多是 Google Sheet 看板的問題：

- **畫面沒有顯示欄位或 Task**：確認工作表名稱為全小寫 `columns`、`kanban`，資料從第 1 列開始（沒有標題列），且 `kanban` E 欄的值與 `columns` A 欄完全相同。
- **顯示 403 或無法讀取資料**：確認 Google Sheet 已設為「知道連結的任何人 → 檢視者」。
- **新增／移動出現 CORS 錯誤或寫入失敗**：通常是 Apps Script 未回傳正常 JSON。請用**無痕視窗**開啟部署網址 `https://script.google.com/macros/s/DEPLOYMENT_ID/exec` 驗證：
  - 看到 `{"status":"error","code":"UNKNOWN_ACTION", ...}` 表示部署正常，請檢查設定裡的部署 ID 與 Script 的 `SPREADSHEET_ID`（留空或填同一份 Sheet ID）。
  - 看到 Google 登入頁或「需要存取權」，表示存取權限不是「所有人」（公司 Google Workspace 帳號可能限制無法開放「所有人」，需改用個人 Google 帳號）。
- **修改 Apps Script 後沒生效，或回傳 `undefined is not valid JSON`**：只按儲存不會更新線上版本，請到 **部署 → 管理部署 → 編輯 → 版本：新版本 → 部署** 重新發佈。
- **Issue 連結無法開啟**：確認 Issue Link 結尾路徑正確（例如 Jira 結尾需有 `/browse/`，GitHub 需有 `/issues/`）。

---

## 資料與隱私

- **本機看板**：資料完全保存在你電腦的資料夾裡，不會上傳到任何伺服器（詳見[桌面版安全說明](desktop/README.md#安全性)）。
- **Google Sheet 看板**：資料保存在你自己的 Google Sheet；因為瀏覽器需要讀取，Sheet 須設為知道連結可檢視，請勿存放密碼或機密。Apps Script 部署 ID 等同寫入權限，請妥善保管。
- **GitHub Issues 看板**：網頁版的權杖只存在目前瀏覽器；桌面版與 CLI 存在資料夾的 `github.json`（Unix 權限 `0600`）。命令列不會印出權杖，但能讀取這個資料夾或拿到 HTTP API 權杖的程式就讀得到，所以建議使用只授權單一 Repo 的 Fine-grained 權杖。
- 離線資料只存在目前裝置的瀏覽器或桌面版內，移除看板或清除網站資料即刪除。

---

## 開發

需要 Node.js 22；開發桌面版另需 Rust。

```bash
npm install
npm start            # 開發伺服器，http://localhost:1001
npm run lint         # 前端 ESLint 檢查
npm test             # 前端單元測試（Node 內建測試工具）
npm run build        # 建置網頁版到 dist/
```

桌面版程式碼在 [`desktop/`](desktop/README.md)（Rust + Tauri）：

```bash
npm run local        # 建置桌面版畫面並啟動本機伺服器
npm run test:server  # 執行 Rust 伺服器與 CLI 測試
cargo clippy --manifest-path desktop/Cargo.toml --all-targets -p saf-kanban-server -- -D warnings
npm run build:app    # 建置桌面版程式與安裝檔（正式安裝檔由 GitHub Actions 建置）
```

推送至 `main` 後，[GitHub Actions](.github/workflows/deploy.yml) 會自動執行 lint、測試、clippy、建置並發佈至 GitHub Pages（repo 的 Settings → Pages → Source 需設為「GitHub Actions」）。
