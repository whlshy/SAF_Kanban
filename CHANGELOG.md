# 版本紀錄

繁體中文 | [English](CHANGELOG.en.md)

網站更新後會直接生效。Apps Script 需要自己更新，方法請見 README 的[更新 Apps Script](README.md#更新-apps-script)；標示「需要新版 Apps Script」的功能，更新 Script 後才會有作用。

## Apps Script 版本

| 版本 | 隨網站版本推出 | 內容 |
| --- | --- | --- |
| v7 | 1.22.1 | 新增 `action=saveLabels` 支援於網頁設定／CLI 直接編輯 `labels` 工作表顏色、排序與同步更名任務標籤，並禁止刪除仍有任務使用中的標籤；`upsert`／`restore` 自動將任務上的新標籤同步至 `labels` 工作表並自動擴充缺少的欄位 |
| v6 | 1.22.0 | 支援任務標籤：`kanban` J 欄記錄標籤（逗號分隔）、`history` K 欄於刪除時保留標籤、選填 `labels` 工作表（`A:B`）設定常用標籤與顏色；`upsert` 新增 `addLabels`／`removeLabels` 原子加減標籤，並完整向下相容舊版 Sheet |
| v5 | 1.21.0 | 新增 `doPost` JSON 介面、`action=read`（一次讀取欄位、任務、負責人與歷史紀錄）、`action=restore` 原樣復原，以及 `upsert` 內原子追加描述（`appendDes`），供 CLI 操作 Google Sheet 看板使用 |
| v4 | 1.19.0 | 在 `kanban` 的 I 欄記錄任務最後一次移進目前欄位的時間（新增與跨欄移動時更新）；刪除時一併存到 `history` 的 J 欄 |
| v3 | 1.18.0 | 新增的 Task 在 `kanban` 的 H 欄記錄建立時間；刪除時把建立時間存到 `history` 的 I 欄 |
| v2 | 1.5.0 | 刪除的 Task 保存到 `history` 工作表；寫入前確認連到的是看板設定的 Sheet；回傳錯誤代碼與版本號；新增 `action=info` |
| v1 | 1.0.0 | 1.5.0 以前寫在 README 裡的版本 |

## 桌面版／CLI 0.13.0 — 2026-12-21

桌面版 0.5.0 以上可直接於應用程式內更新，或到 [Releases](https://github.com/whlshy/SAF_Kanban/releases) 下載。純 CLI 版請最後一次重跑一鍵安裝腳本升級到 0.13.0，之後即可用 `saf-kanban-cli update` 更新。網站沒有變更。

### 新增

- **`saf-kanban-cli update`：CLI 自我更新**：
  - 透過 `releases/latest` 找到最新版（不受 GitHub API 次數限制），下載對應平台的壓縮檔並以 Release 的 `SHA256SUMS.txt` 驗證；不符時不做任何變更。驗證後原地替換（Windows 會先把執行中的舊檔改名，下次執行時清除）。
  - 更新後由新版重寫先前已安裝過的 AI skill（新增 `skill --refresh`：只更新已安裝過的位置，不會新建）。
  - `--check` 只檢查有沒有新版，`--force` 重新安裝，並支援 `--json`。
  - 與桌面版一起安裝的 CLI 不會自行更新，會提示改用 App 內更新，確保 App 與 CLI 版本一致。
  - 內建 AI `SKILL.md` 同步說明 `update` 指令。

## 1.27.0 與桌面版／CLI 0.12.0 — 2026-12-20

桌面版 0.5.0 以上可直接於應用程式內更新，或到 [Releases](https://github.com/whlshy/SAF_Kanban/releases) 下載；純 CLI 版可透過一鍵安裝腳本升級。資料格式完全向下相容，**不需更新 Apps Script**。

### 新增

- **任務描述左右並排編輯（網頁版與桌面版）**：
  - 描述右上角改為「編輯／預覽／並排」三種模式；並排時左邊輸入、右邊即時顯示 Markdown（表格、程式碼、勾選清單、圖片、Mermaid）。
  - **同步捲動**：捲動任一邊，另一邊會對齊到同一段；依原始碼行數對齊，中間有大圖、長表格或流程圖也不會越捲越偏，打字時預覽也會跟著游標位置。
  - 螢幕寬度 768px 以上預設並排，選過的模式會記住；手機與窄螢幕維持「編輯／預覽」。並排時一樣可以貼上、拖曳或上傳圖片。
- **編輯中的內容不會因誤關而遺失（網頁版與桌面版）**：
  - **關閉前確認**：有未儲存的修改時，按 Esc 或 ✕ 會先詢問「放棄這次的修改？」，預設為「繼續編輯」；沒有修改則照常直接關閉。
  - **自動暫存草稿**：每次修改都會存成草稿（只存在這台電腦／瀏覽器，不會寫進看板，AI 讀不到寫一半的內容），重新整理、瀏覽器當掉、桌面版結束或更新重開後，再開同一張卡（或「新增任務」）會自動還原，並顯示還原時間與「捨棄草稿」。儲存成功、放棄或捨棄後清除，30 天後自動過期。
  - **只套用改過的欄位**：草稿只覆蓋你改過的欄位，例如 AI 在這期間把卡片移到別的欄位，移動會保留；若同一欄位在草稿之後也被改過（例如描述），會以黃色提示列出並提供「改用最新內容」。
  - **網頁版離開頁面提醒**：有未儲存的修改時，重新整理或關閉分頁會先由瀏覽器確認。

## 1.26.0 與桌面版／CLI 0.11.0 — 2026-11-30

桌面版 0.5.0 以上可直接於應用程式內更新，或到 [Releases](https://github.com/whlshy/SAF_Kanban/releases) 下載；純 CLI 版可透過一鍵安裝腳本升級。資料格式完全向下相容，**不需更新 Apps Script**。

### 新增

- **救回刪除的本機看板（桌面版與 CLI）**：
  - **刪除後立即復原**：刪除本機看板後，上方提示「已刪除「家裡」」會附「**復原**」按鈕，停留 10 秒（滑鼠移上去會暫停），按下即救回並切換過去。
  - **「已刪除的看板」清單**：trash 裡有看板時，左上角看板選單會多出「**已刪除的看板**」，列出名稱、任務數、有無附件與刪除時間，可逐一「**還原**」或「**永久刪除**」（會再確認一次）；不會自動清除。
  - **同名自動編號**：還原時若已有同名看板，會照新增看板的規則改名為「家裡 (1)」並提示；原 ID 已被使用時改用新 ID，不會覆蓋任何看板。
  - **CLI、HTTP API 與 AI Skill**：新增 `saf-kanban-cli deleted-boards`、`saf-kanban-cli restore-board <看板>`（可用原 ID、名稱或清單項目指定，支援 `--json`），以及 `GET /api/deleted-boards`、`POST /api/deleted-boards/{項目}/restore`、`DELETE /api/deleted-boards/{項目}`；Skill 會教 AI 誤刪時用 `restore-board` 救回，而不是重建。
  - Google Sheet 與 GitHub 看板刪除只是移出清單、雲端資料不受影響，需要時重新加入即可。
- **主動提醒更新 Apps Script（網頁版與桌面版）**：Google Sheet 看板的 Apps Script 版本較舊時，看板上方會提醒可以更新，列出更新後多出的功能並附「如何更新」連結，可選「不再提醒」；「設定」的部署 ID 下方也會顯示目前的 Script 版本。使用 Script 既有的版本查詢，每天最多檢查一次，不需要新版 Script。
- **GitHub 看板離線檢視（網頁版與桌面版）**：斷線時顯示上次載入的任務、負責人、標籤與已關閉的 Issue（唯讀，最多保留 30 天）；刪除看板時一併清除它的離線資料。
- **桌面版 Google Sheet 看板離線檢視**：桌面版的 Google Sheet 看板斷線時也能檢視上次載入的欄位、任務、負責人、標籤與已刪除的任務。

### 改善

- **桌面版「AI / API 連線」視窗精簡**：打開只顯示 Skill 安裝；看板資料夾、命令列路徑，以及 MCP、HTTP API 位址、權杖、三種 MCP 設定與「重新產生權杖」收進預設收合的「**進階**」。
- **桌面版頁面加上 Content-Security-Policy**：只執行 App 自己的程式（內嵌程式以每次不同的 nonce 放行），資料只送往本機與看板用到的服務（Google Sheets、Apps Script、GitHub API），並禁止其他網頁用 iframe 嵌入。

### 修正

- Google Sheet 看板讀取標籤或已刪除任務失敗時，不再把空白結果存成離線資料、蓋掉先前正常的內容。

## 1.25.0 與桌面版／CLI 0.10.0 — 2026-11-29

桌面版 0.5.0 以上可直接於應用程式內更新，或到 [Releases](https://github.com/whlshy/SAF_Kanban/releases) 下載；純 CLI 版可透過一鍵安裝腳本升級。資料格式完全向下相容，**不需更新 Apps Script**。

### 新增

- **獨立 GitHub Issues 看板（網頁版、桌面版與純 CLI 同步支援）**：
  - **直接串接 GitHub REST API v3**：建立獨立的 GitHub 看板（輸入 `owner/repo` 或貼上 Repo 網址即可自動解析），使用 Fine-grained Personal Access Token（權限：`Issues: Read & write`、`Metadata: Read-only`）支援完整讀寫與 ETag / `304` 快取；留空 Token 則以**唯讀模式**檢視公開 Repo Issues（顯示唯讀橫幅並鎖定新增、編輯與拖曳操作）。
  - **以狀態標籤對應看板欄位**：預設提供 `Todo`（無狀態標籤的 Open Issue）、`In Progress`（`status:in-progress`）、`In Review`（`status:review`）、`Done`（已關閉且非 `not_planned` 的 Issue），並可在設定自訂欄位與狀態標籤對應、已關閉 Issue 載入上限（1–200，預設 50）與同欄排序方式（更新時間 / 建立時間 / Issue 編號）；自動過濾 Pull Request，跨欄拖曳即時同步狀態標籤與開關狀態（停用同欄手動重排）。
  - **隱藏優先級並深度整合原生 Labels 與多位負責人**：GitHub 看板全面隱藏 `Priority` 欄位，直接以 GitHub 原生 Labels 表示並同步 Repo 標籤與 `#RRGGBB` 十六進位色彩（卡片與標籤選擇器自動隱藏欄位狀態標籤，設定頁支援原生 Labels 增刪改、防狀態標籤衝突與使用中刪除保護）；支援多選 Assignee，並可點擊 `#123` 直接開啟 GitHub Issue。
  - **刪除與已關閉歷史紀錄**：刪除任務會將 Issue 以 `state_reason: "not_planned"` 關閉並移出看板；歷史紀錄對話框顯示所有已關閉 Issues（區分「已完成」與「不計畫處理」徽章）並支援一鍵重新開啟（`reopened`）。
  - **桌面版 `github.json` 共用設定與 `saf-kanban-cli` 完整讀寫**：桌面版將 GitHub 看板清單存於 `<資料夾>/github.json`（Unix 權限 `0600`，API 端點 `GET/PUT /api/github`）並與 CLI 即時同步；CLI 完整支援 `boards`、`board`、`tasks`、`task`、`add`、`edit`、`move`、`delete`（別名 `close`）、`deleted`、`restore`（別名 `reopen`）、`new-board --repo --token/--token-env`、`edit-board`、`delete-board`、`import`、`export --github`，支援多選 `--assignees` / `--add-assignee` / `--remove-assignee`。
  - **嚴格憑證保護與安全匯出入**：CLI 任何一般或 `--json` 輸出皆絕不印出 PAT；網頁版、桌面版與 CLI 明文匯出皆會自動移除 PAT 並提示，使用密碼 AES-GCM 加密匯出才會保留 PAT。同步更新內建 AI `SKILL.md` 與中英文說明文件。

## 1.24.0 與桌面版／CLI 0.9.0 — 2026-11-28

桌面版 0.5.0 以上可直接於應用程式內更新，或到 [Releases](https://github.com/whlshy/SAF_Kanban/releases) 下載；純 CLI 版可透過一鍵安裝腳本升級。資料格式完全向下相容，**不需更新 Apps Script**。

### 新增

- **桌面版本機看板圖片附件（貼上、拖放、上傳）**：
  - **三種快速插圖方式**：在本機看板的編輯任務視窗中，支援直接 `Ctrl+V` 貼上剪貼簿截圖、拖放圖片檔進描述區，或點擊「插入圖片」按鈕批次上傳（僅本機看板啟用；Google Sheet 看板維持外部圖片網址）。
  - **本機雜湊去重與安全防護**：以魔術位元組嚴格驗證 **PNG / JPEG / WebP / GIF**（單檔上限 10 MB，擋掉 SVG 與路徑穿越），依 SHA-256 前 16 碼去重儲存於 `<資料夾>/attachments/<看板 ID>/`，Markdown 寫入可攜式語法 `![名稱](attachment:<16hex>.<ext>)`，不綁定連接埠、看板 ID 或權杖。
  - **刪除保留策略**：單張圖片不自動回收，避免復原已刪除任務時破圖；刪除整個本機看板時一併將其附件資料夾移至 `trash/attachments/`。
  - **單一看板 JSON 匯出／匯入自動內嵌圖片**：匯出單一本機看板 JSON（畫面與 CLI）時自動將任務與歷史紀錄引用的圖片以 Base64 內嵌至 `attachments` 欄位，匯入時驗證並還原至磁碟，完整向下相容舊版匯出檔。
  - **CLI、HTTP API 與 AI Skill 支援**：新增 `saf-kanban-cli attach <看板> <圖片檔>` 指令，以及 `POST /api/boards/{看板}/attachments`、`GET /api/boards/{看板}/attachments/{檔名}` 端點，並同步更新內建 `SKILL.md` 與桌面版文件。
- **全螢幕圖片燈箱檢視（Lightbox）**：網頁版與桌面版皆支援點擊任務描述或編輯預覽中的任何圖片（本機附件或外部 `http`/`https` 圖片）開啟全螢幕放大燈箱，附圖片說明文字與關閉按鈕；按 `Esc` 僅關閉燈箱、不影響底層任務視窗。

## 1.23.0 與桌面版／CLI 0.8.0 — 2026-11-28

桌面版 0.5.0 以上可直接於應用程式內更新，或到 [Releases](https://github.com/whlshy/SAF_Kanban/releases) 下載；純 CLI 版可透過一鍵安裝腳本升級。資料格式完全向下相容，**不需更新 Apps Script**。

### 新增

- **任務描述支援 GitHub 風格 Markdown（GFM）**：
  - **完整描述視窗排版**：支援標題、粗斜體、刪除線、有序／無序清單、高對比唯讀核取清單（`- [ ]`／`- [x]`）、表格（寬表自動橫向捲動）、引用、行內程式碼、程式碼區塊（含右上角一鍵複製按鈕）、自動連結（另開分頁，桌面版由預設瀏覽器開啟）與 `http`/`https` 圖片；保留單一換行相容既有純文字描述，完整適配淺色與深色主題。
  - **Mermaid 流程圖與各類圖表**：在描述中使用 ```` ```mermaid ```` 區塊即可直接渲染流程圖、時序圖、狀態圖、ER 圖等（啟用 `securityLevel: 'strict'` 嚴格安全模式、跟隨淺／深色主題自動重繪、右上角可切換原始碼／圖表與一鍵複製；語法錯誤時顯示提示與原始碼不中斷預覽）。
  - **編輯任務「編輯 / 預覽」分頁**：編輯任務對話框的描述輸入框加高（4–12 行）並新增即時「編輯／預覽」切換分頁。
  - **卡片與歷史紀錄純文字摘要**：看板卡片與已刪除任務列表的 2 行預覽會自動剝除 Markdown 符號並將 Mermaid 區塊濃縮為 `[Mermaid]`，維持版面整潔與拖曳穩定；搜尋與 CLI `task` 仍保留原始文字。
  - **按需延遲載入與 PWA 效能優化**：Markdown 與 Mermaid 各圖表引擎皆採動態延遲載入（看板首頁載入 **+0 KB**，Mermaid 引擎改於首次使用時按圖表類型下載並由 Service Worker 快取供離線使用，不膨脹初始 PWA precache）。
  - **AI Skill 與 MCP 同步說明**：更新內建 `SKILL.md` 與 MCP 說明，告知 AI 任務描述支援 GFM Markdown 與 ```` ```mermaid ```` 圖表。

## 1.22.1 與桌面版／CLI 0.7.1 — 2026-11-27

桌面版 0.5.0 以上可直接於應用程式內更新，或到 [Releases](https://github.com/whlshy/SAF_Kanban/releases) 下載；純 CLI 版可透過一鍵安裝腳本升級。Google Sheet 看板若要在網頁設定／CLI 編輯標籤顏色並自動同步新標籤，需更新至 **Apps Script v7**。

### 新增與改善

- **Google Sheet 看板於網頁設定編輯常用標籤與顏色（Apps Script v7）**：網頁版與桌面版的 Google Sheet 看板設定對話框現皆內建常用標籤編輯器（10 色調色盤、拖曳排序、更名同步更新所有任務），CLI `edit-board --labels`／`--rename-label` 亦同步支援 Google Sheet 看板。
- **任務新標籤自動同步至全域常用標籤**：不論本機看板或 Google Sheet 看板（v7+），在任務新增尚未登錄的標籤時會自動寫入全域常用標籤清單（本機 `board.labels`／Sheet `labels` 工作表），並以跨端一致的雜湊色保持顏色不跳變。
- **保護使用中的全域標籤不可刪除**：前端設定頁會停用仍有任務使用中標籤的刪除按鈕並顯示使用數提示；本機後端（`409 LABEL_IN_USE`）與 Apps Script v7 同步阻擋移除使用中的標籤。
- **補齊 AI Skill 與 MCP 標籤文件與 Schema**：更新內建 `SKILL.md`、MCP tool 說明與參數描述（含 10 個合法調色盤名稱、`__unlabeled__` 篩選與 v6/v7 說明）及桌面版 README。

### 修正

- **修正舊版 Apps Script（< v6）儲存標籤時誤報成功並殘留假標籤**：當後端 Apps Script 版本低於 v6 時，不再顯示綠色成功或讓未寫入的標籤留在卡片上（並修正 React Query structural sharing 造成重整前不還原的問題），改以清楚的警告提示引導更新至 v6 以上；Apps Script 亦新增自動補齊欄位保護，避免工作表曾刪減空欄時寫入失敗。

## 1.22.0 與桌面版／CLI 0.7.0 — 2026-11-27

桌面版 0.5.0 以上可直接於應用程式內更新，或到 [Releases](https://github.com/whlshy/SAF_Kanban/releases) 下載；純 CLI 版可透過一鍵安裝腳本升級。Google Sheet 看板若要使用標籤功能，需更新至 **Apps Script v6**。

### 新增

- **任務標籤（Task Labels，混合模式）**：
  - **卡片動態寬度單行顯示**：標籤顯示於卡片標題與描述之間，會依卡片實際寬度動態決定顯示數量，再加一個會超出時自動改以 `+N` 摺疊（滑鼠移上顯示隱藏標籤 Tooltip）；點選卡片上的標籤可直接開啟篩選並切換該標籤。完整描述視窗會展開顯示所有標籤。
  - **看板常用標籤與自由輸入**：本機看板可在「設定 → 常用標籤」新增、拖曳排序、點色點挑選 10 色調色盤與改名（改名會自動同步更新既有任務上的標籤）；編輯任務時可點選常用標籤，也能直接輸入自由標籤（`Enter` 或 `,` 新增、`Backspace` 刪除，未定義顏色者會以穩定雜湊配對調色盤，淺色／深色模式皆自動調整對比）。
  - **篩選與搜尋整合**：搜尋與篩選列新增單選「所有標籤／無標籤／標籤清單」下拉選單；關鍵字搜尋與已刪除任務搜尋皆涵蓋標籤，已刪除紀錄亦顯示標籤並於復原／重新建立時完整保留。
  - **Google Sheet 與 Apps Script v6**：支援 `kanban` J 欄儲存標籤、`history` K 欄保留已刪除任務標籤，以及選填的 `labels` 工作表（A 欄名稱、B 欄語意色名或 `#RRGGBB` 色碼）；未建立 `labels` 工作表或舊資料皆完全相容，從 Google Sheet 複製為本機看板時亦會一併複製標籤。
  - **CLI、MCP、HTTP API、Skill 與匯出／匯入完整支援**：`tasks` 新增 `--label`（支援 `__unlabeled__`），`add`／`edit` 新增 `--labels`、`--add-label`、`--remove-label`，`new-board`／`edit-board` 新增 `--labels` 與 `--rename-label`；MCP 工具、HTTP API、AI Skill 與本機看板匯出／匯入皆完整保留標籤。

## 桌面版 0.6.3 — 2026-11-27

桌面版 0.5.0 以上可直接於應用程式內更新，或到 [Releases](https://github.com/whlshy/SAF_Kanban/releases) 下載。網站沒有變更。

### 新增

- **記住視窗大小、位置與最大化狀態**：桌面版會在 `<data dir>/window.json` 自動記錄主視窗最後一次的位置、尺寸與最大化狀態，完整結束或更新重啟後自動還原；支援 Windows HiDPI 物理像素、多螢幕配置（拔除外接螢幕時自動移回主螢幕置中）、最大化還原保留原本尺寸，以及 `--hidden` 開機靜默啟動不搶焦點。

## 1.21.2 與桌面版 0.6.2 — 2026-11-26

桌面版 0.5.0 以上可直接於應用程式內更新，或到 [Releases](https://github.com/whlshy/SAF_Kanban/releases) 下載。

### 改善

- **通知 Toast 進場與退場動畫**：新增柔和的上方滑入淡入動畫（`220ms`）與淡出收合動畫（`180ms`），多則通知堆疊關閉時會平滑補位而不跳動；同 `key` 原地更新不會重播進場動畫，並支援系統「減少動態效果」（`prefers-reduced-motion`）設定。

## 1.21.1 與桌面版 0.6.1 — 2026-11-25

桌面版 0.5.0 以上可直接於應用程式內更新，或到 [Releases](https://github.com/whlshy/SAF_Kanban/releases) 下載。

### 改善

- **通知 Toast 滑鼠停留暫停**：滑鼠移至通知卡片上方時會暫停自動關閉倒數，移開後至少保留 1 秒緩衝再關閉，方便閱讀較長訊息或點擊操作按鈕。
- **「檢查更新」移至左上角看板選單**：將桌面版手動「檢查更新」從頁尾移至左上角看板切換選單底部（與網頁版「安裝應用程式」相同位置），讓頁尾維持精簡。
- **全站 MUI 元件深色主題**：整合 MUI `ThemeProvider` 與深色模式狀態，所有對話框（編輯任務、任務描述閱讀視窗、看板設定、AI / API 連線、確認視窗）、下拉選單、下拉選擇器與提示區塊在深色模式下皆套用一致的深色外觀。

## 1.21.0 與桌面版／CLI 0.6.0 — 2026-11-25

桌面版 0.5.0 以上可直接於應用程式內更新，或到 [Releases](https://github.com/whlshy/SAF_Kanban/releases) 下載；純 CLI 版可透過一鍵安裝腳本直接安裝或升級。

### 新增

- **獨立純 CLI 版與跨平台一鍵安裝**：同步釋出 Windows x64、macOS（Apple Silicon / Intel）與 Linux x64 獨立執行檔與 `SHA256SUMS.txt` 校驗檔，無需安裝桌面版即可直接以一行指令安裝／升級（PowerShell `irm https://whlshy.github.io/SAF_Kanban/install.ps1 | iex`、macOS/Linux `curl -fsSL https://whlshy.github.io/SAF_Kanban/install.sh | sh`）。
- **CLI 支援操作 Google Sheet 看板（需要新版 Apps Script v5）**：
  - `boards`、`board`、`tasks`、`task`、`add`、`edit`（支援 `--append-description` 原子追加）、`move`、`delete`、`deleted`、`restore` 全面透明支援 Google Sheet 看板。
  - `new-board <名稱> --script <網址或ID> [--sheet <網址或ID>]`、`edit-board`、`delete-board`、`import`、`export` 指令邏輯完全對齊桌面版與網頁版，並完整相容明文與 PBKDF2-SHA256 + AES-GCM 密碼加密的匯出檔。
  - 補齊 `--version` / `-V` 與 `skill --install --target <agents|claude|antigravity>`。
- **桌面版與 CLI 共用 Google Sheet 看板清單**：桌面版將 Google Sheet 看板清單同步存放於 `<data dir>/sheets.json`（並於升級首次啟動自動從 `localStorage` 無感遷移），兩邊新增、修改、匯入或刪除皆於 1 秒內雙向即時同步。
- **Windows 桌面版安裝精靈新增可勾選選項**：互動安裝時可勾選是否將 `saf-kanban-cli` 加入使用者 `PATH`，解除安裝時會自動清除（靜默安裝與 App 內自動更新不中斷）。
- **Apps Script v5**：新增 `doPost`、`action=read`、`action=restore` 與 `appendDes`，完整向後相容舊版網頁端 `doGet` 呼叫。

## 桌面版 0.5.2 — 2026-11-25

桌面版 0.5.0 以上可直接於應用程式內更新，或到 [Releases](https://github.com/whlshy/SAF_Kanban/releases) 下載。網站沒有變更。

### 新增

- AI Skill 安裝新增 **Google Antigravity** 全域位置（`~/.gemini/config/skills/saf-kanban/SKILL.md`，支援 Antigravity App、IDE 與 CLI，啟動時也會自動同步更新）。
- 「AI / API 連線」→「Skill（建議）」改為各目標獨立按鈕（`Codex、Cursor、Gemini CLI、GitHub Copilot 等`、`Claude Code`、`Antigravity`），可只安裝需要的工具，並保留下方「全部安裝／全部更新」按鈕；`POST /api/skill` 同步支援可選的 `{"agents": "..."}` 參數。

## 1.20.1 與桌面版 0.5.1 — 2026-11-25

桌面版 0.5.0 可直接在應用程式內更新，或到 [Releases](https://github.com/whlshy/SAF_Kanban/releases) 下載。

### 變更

- 前端架構瘦身：以自製零依賴的 Jotai 通知元件（支援深／淺色主題、多則堆疊與同 key 原地更新，浮層顯示於對話框之上）取代 `antd`，並移除 `zustand`、`axios`、`stylus` 與未使用的舊元件，打包體積縮小約 18%。
- 修正確認對話框按「取消」時未觸發取消回呼的小問題。
- 整理程式碼模組結構（拆分看板主頁、匯入匯出、桌面端 `store` 與 `cli`），並於 CI 加入前端 ESLint、Rust `cargo clippy` 與新版 GitHub Actions。

## 1.20.0 與桌面版 0.5.0 — 2026-11-25

桌面版到 [Releases](https://github.com/whlshy/SAF_Kanban/releases) 下載。安裝 0.5.0 之後，未來新版可以直接在應用程式內更新。

### 新增

- 桌面版應用程式內自動更新（Windows 安裝版）：啟動後與每 6 小時會自動檢查新版本，有新版時於畫面顯示通知，可直接點選「立即更新」下載、驗證簽章並以 Windows NSIS `passive` 模式自動覆寫安裝與重啟；頁尾與系統匣選單也提供手動「檢查更新」。
- 桌面版啟動時自動更新已安裝的 AI Skill：若先前已在 `~/.agents/skills/saf-kanban/SKILL.md` 或 `~/.claude/skills/saf-kanban/SKILL.md` 安裝過 skill，更新桌面版並啟動時會自動同步為最新版（未安裝過的位置不會自動建立）。
- 編輯任務視窗顯示建立時間與移入目前欄位的時間（唯讀資訊，與點開描述視窗一致）。

### 修正

- 任務卡滑鼠停駐提示框（tooltip）空值防呆：當標題、建立時間與移入欄位時間皆為空時不再跳出空白提示框；沒有時間資料的舊任務也不會顯示空白行。

## 1.19.0 與桌面版 0.4.0 — 2026-11-24

桌面版到 [Releases](https://github.com/whlshy/SAF_Kanban/releases) 下載。

### 新增

- 任務移進目前欄位的時間（`movedAt`）：新增或跨欄移動時會記錄當下時間（同欄拖曳、編輯內容或欄位改名不會改變）。滑鼠停在任務上或點開描述時，若任務曾移過欄位，會多顯示一行「移至此欄於 …」。
  - Google Sheet 看板：存在 `kanban` 工作表的 I 欄（純文字，依 Sheet 設定的時區），刪除時保留到 `history` 的 J 欄。需要新版 Apps Script（v4）；舊版 Script 或更新前的任務不受影響，只是在下次跨欄移動前不顯示這筆時間。
  - 桌面版存在電腦上的看板：新增與跨欄移動都會記錄；把 Google Sheet 看板複製成本機看板時也會保留。
- 桌面版「已刪除的任務」視窗新增「復原」按鈕：只針對存在電腦上的看板，可將誤刪的任務原樣放回原本的欄位與位置（保留原 ID 與建立時間）；原本的欄位已移除時會自動放回第一個欄位並提示。
- 命令列（`saf-kanban-cli`）與 MCP 改進：
  - `edit` 新增 `--append-description`（支援文字或 `-` 標準輸入）與 `--append-description-file`，在檔案鎖內空一行接在原本的描述後面；MCP 的 `update_task` 同步支援 `appendDescription`，HTTP API 的 `PATCH` 支援 `appendDes`。
  - `add`／`edit` 新增 `--description-file`，讀取檔案與標準輸入時自動去除 UTF-8 BOM 並辨識 UTF-16（解決 PowerShell 編碼與 BOM 問題）；skill 已註明在 PowerShell 改用讀檔。
  - `move` 支援一次移動多張任務：`move <看板> <任務...> <欄位>`，任一 ID 不存在就整批不動，一次寫入。
  - `board` 新增 `--column` 與 `--limit N`（超過時顯示「… and N more」，預設輸出不變）。
  - `task` 顯示 `moved` 時間；`tasks` 與 MCP 的 `list_tasks` 支援 `--since`、`--until`（`YYYY-MM-DD` 或 ISO 時間）與 `--limit N`（依 `movedAt` 列出最近移入的 N 張）。

### 變更

- 桌面版更新後，請到「AI / API 連線」→「Skill（建議）」按「更新 skill」，AI 才會知道新的命令列參數與 PowerShell 讀檔提示。

## 1.18.0 與桌面版 0.3.0 — 2026-11-24

桌面版到 [Releases](https://github.com/whlshy/SAF_Kanban/releases) 下載。

### 新增

- 任務的建立時間：滑鼠停在任務上一下，會出現完整標題和「建立於 2026-11-21 10:30」；點開描述時資訊列也會顯示；「已刪除的任務」清單同樣會顯示。卡片上不另外顯示。
  - Google Sheet 看板：新增的 Task 會在 `kanban` 工作表的 H 欄記錄建立時間（依 Sheet 設定的時區），刪除時一併存到 `history` 的 I 欄。需要新版 Apps Script（v3）。更新前建立的 Task 沒有紀錄，不會顯示建立時間。
  - 桌面版存在電腦上的看板：原本就有記錄建立時間，現在會顯示出來，包含既有的任務，依這台電腦的時區。
- 桌面版把 Google Sheet 看板複製成本機看板時，會保留 Task 的建立時間。

### 變更

- 滑鼠停在任務上的提示框，從只有標題改成標題加建立時間，並且停留約半秒才出現；按住或拖曳時不會出現，手機上也不會因為長按而出現。

## 桌面版 0.2.0 — 2026-11-18

到 [Releases](https://github.com/whlshy/SAF_Kanban/releases) 下載。網站沒有變更。

### 新增

- 復原已刪除的任務：AI 誤刪任務時，可以用命令列的 `restore` 或 MCP 的 `restore_task` 原樣救回，不是重新建立。ID、內容、建立時間都不變，並放回原本的欄位和位置；原本的欄位已經移除時，可以指定要放回哪個欄位。HTTP API 也有對應的 `POST /api/boards/{看板}/history/{任務}/restore`。
- 用命令列刪除任務時，訊息會附上復原的指令；skill 和 MCP 的說明也會告訴 AI：誤刪時用復原，不要重新新增。

### 變更

- 刪除任務時會記下它在欄位裡的位置，供復原使用。這個版本之前刪除的任務，復原時會放到原欄位的最後面。
- 更新後，請到「AI / API 連線」→「Skill（建議）」按「更新 skill」，AI 才會知道新的復原指令。

## 1.17.0 — 2026-11-17

### 新增

- Windows 桌面版 0.1.0：到 [Releases](https://github.com/whlshy/SAF_Kanban/releases) 下載安裝。看板存成自己電腦上的檔案，不需要 Google Sheet 和網路；也能照常連接 Google Sheet 看板。說明見[桌面版](desktop/README.md)。
  - 存在電腦上的看板，欄位和負責人直接在「設定」裡編輯，拖曳調整順序。
  - 可以把整個看板（含任務和已刪除的任務）匯出成檔案再匯入；Google Sheet 看板可以複製成存在電腦上的看板。
  - 關閉視窗後會留在通知區域，可以設定開機時自動啟動。
- 讓 AI agent 操作桌面版的看板：
  - Skill 加命令列：Claude Code、Codex、Gemini CLI、GitHub Copilot、Cursor 等 AI 工具都能用，SAF Kanban 不用開著，也不需要權杖。在「AI / API 連線」按一下就能安裝 skill。
  - MCP 和 HTTP API：給可以設定 MCP 或自己寫程式的工具。
  - AI 做的修改會在一秒內出現在畫面上。

### 變更

- 網站使用上沒有差別。匯入桌面版匯出的看板檔時，會說明這種檔案只能在桌面版匯入。

## 1.16.0 — 2026-11-16

### 新增

- 搜尋與篩選：點右上角的放大鏡，可以用關鍵字（標題、描述、Issue ID、負責人）、負責人、優先順序篩選看板上的 Task。篩選中，欄位的數字顯示「符合數 / 總數」，也可以照常拖曳；再點一次放大鏡會清除篩選。
- 可以安裝成應用程式：Android 和電腦的 Chrome 可以從左上角看板名稱的選單選「安裝應用程式」；iPhone 用 Safari 的「加入主畫面」。安裝後有自己的圖示和視窗。
- 離線可用：沒有網路時也能打開網站，查看每個看板上次載入的內容。離線時畫面上方會有提示，不能新增、修改、移動或刪除 Task。
- 網站更新時，畫面上方會出現「有新版本可以使用」，按「重新整理」即可換成新版；不按的話，關掉所有分頁再開也會更新。
- 瀏覽器的標題列顏色（手機 Chrome 的網址列、安裝後的視窗）會跟著淺色或深色主題。

### 變更

- 讀寫資料的程式整理成獨立的一層，Google Sheet 是其中一種資料來源，為之後支援其他儲存方式做準備。使用上沒有差別，Apps Script 不需要更新。
- 讀取 Google Sheet 失敗時（例如網路中斷），看板會保留原本顯示的內容，不會變成空白。
- 加入自動化測試，並改由 GitHub Actions 在推送到 `main` 後自動測試、建置與發布（需要先把 repo 的 Pages 來源改成「GitHub Actions」，說明見 README 的「開發」）。

## 1.15.1 — 2026-11-15

### 變更

- 手機和平板上，手指放在欄位上也能上下捲動整頁（例如看 footer），不用再找欄位旁的空白處。欄位裡的 Task 多到可以捲動時，會先捲欄位；捲到最上面或最下面後再滑一次，才會捲動整頁；同一次滑動中途不會突然換成整頁。電腦用滑鼠滾輪時維持原本的方式。

### 修正

- 拖曳 Task 到畫面底部時，頁面會先往 footer 捲一段。現在拖曳時只會自動捲動欄位和看板，頁面不會動。

## 1.15.0 — 2026-11-15

### 新增

- 頁尾顯示目前的版本號，例如 `v1.15.0`；點版本號會開啟版本紀錄（依介面語言開中文或英文版）。

## 1.14.0 — 2026-11-10

### 新增

- 匯出設定時可以選擇用密碼加密：勾選「用密碼加密」並設定密碼（至少 8 個字元，輸入兩次），檔案內容會加密成亂碼。匯入加密的檔案時，會先要求輸入同一組密碼。加密和解密都在瀏覽器裡完成，密碼不會上傳或儲存；忘記密碼就無法匯入。預設不加密，沒加密的檔案跟以前一樣。

## 1.13.0 — 2026-11-09

### 新增

- 網站圖示：一張卡片正從一欄拖到另一欄。瀏覽器分頁上是透明背景，顏色會跟著瀏覽器的深淺色切換；加到 iPhone 主畫面時是深色底的圖示。設計原始檔放在 `design/icons/`。
- 標題列的看板名稱左邊也加上同樣的圖示，顏色跟著網站的淺色／深色主題；手機寬度（640px 以下）時隱藏，把空間留給看板名稱和按鈕。
- README 的標題也加上圖示，會跟著 GitHub 的淺色／深色主題換色。

### 變更

- 標題列的語言按鈕縮小，文字改為 11px；可以點的範圍維持跟旁邊的圖示按鈕一樣高，手機上一樣好點。

### 移除

- 專案範本留下、沒有用到的圖片 `blackwke.png`。

## 1.12.0 — 2026-11-09

### 新增

- 匯出設定時可以選擇要匯出哪些看板：選「匯出設定」會先列出所有看板（預設全部勾選），可以全選或個別取消，按「匯出」才下載。

### 變更

- 設定視窗改成按「確認」才儲存，在欄位裡按 Enter 也可以確認。按右上角 ✕ 或 Esc 會放棄修改；點視窗外面不會關閉，避免誤點弄丟打好的內容。
- 描述的唯讀視窗加寬，最寬 900px。
- 所有視窗的按鈕都統一放在最下方固定的一列：左邊是刪除或數量，右邊是主要按鈕（確定、確認、建立、匯入、匯出）。內容很長要捲動時（例如很多看板），按鈕也一直看得到；手機上固定在螢幕最下方。
- 編輯任務的視窗改成跟其他視窗一樣的樣式：標題列右上角有 ✕，「刪除」改為紅字按鈕，「確定」改為藍色按鈕。
- 拿掉視窗裡的「取消」按鈕，改用右上角的 ✕ 或 Esc 關閉。刪除前的確認視窗仍保留「取消」。

### 修正

- 打開彈跳視窗（例如描述、已刪除的任務、設定）時，後面的看板內容會消失，關掉才又出現。現在看板會留在後面。視窗打開期間一樣不會讀取 Sheet，關掉後才重新整理。
- 視窗標題太長時不會換行，會超出視窗，連右上角的關閉按鈕都被擠出去。現在標題會換行，關閉按鈕固定在右上角。
- 彈跳視窗的寬度等設定會沿用上一個打開的視窗，例如先開過描述視窗再開設定，設定視窗會變得跟描述一樣寬。

## 1.11.0 — 2026-11-05

### 新增

- 新增看板時，名稱如果和其他看板重複，會自動加上編號，例如 `Kanban (1)`、`Kanban (2)`，取還沒用過的最小號碼。輸入名稱時就會提示建立後的名稱。沒填名稱的看板也一樣，會變成「未命名看板 (1)」。

## 1.10.1 — 2026-11-05

### 修正

- 往下捲到頁尾時，頁尾那一段落在網頁外框外面，沒有主題的背景色（深色主題時會露出白色）。現在網頁外框會跟著看板和頁尾一起長高；看板一樣佔滿畫面，頁尾一樣要往下捲才看得到。

## 1.10.0 — 2026-11-05

### 新增

- 點卡片上的描述可以打開唯讀視窗查看完整內容（保留換行），上方像文章的資訊列一樣列出欄位、優先順序、負責人與 Issue ID；滑鼠移上去會出現底線。
- 任務描述可以換行：編輯視窗的描述改為多行輸入框，按 Enter 換行，最多顯示 6 行後在框內捲動。

### 變更

- 卡片上的描述最多顯示兩行，超過的部分以「…」截斷（換行在卡片上會顯示成空白）。
- 手機寬度（640px 以下）的視窗改為滿版，例如編輯任務、已刪除的任務、設定；語言選單與確認視窗維持小視窗。

### 修正

- 手機上的深色主題，捲到看板下方時會出現一段白色背景。
- 手機上「已刪除的任務」的標題被優先順序與刪除時間擠成很窄的一欄。現在標題獨佔一行，優先順序與時間排在下一行。

## 1.9.2 — 2026-11-05

### 修正

- 手機上欄位裡的 Task 多到需要上下捲動時，在欄位裡左右滑動無法切換欄位。現在欄位只攔住上下方向的捲動，左右滑動會交給看板。

## 1.9.1 — 2026-11-05

### 修正

- 手機上在 Task 卡片上左右滑動時，看板無法捲動；也無法拖曳 Task。現在快速滑動會捲動看板，長按 Task 約 0.25 秒後即可拖曳到其他欄位，拖到畫面邊緣會自動捲動。電腦版的拖曳方式不變。

## 1.9.0 — 2026-11-05

### 新增

- 手機直式畫面每個欄位佔滿寬度，左右滑動會對齊到整欄，不會再只看到半個欄位。
- 負責人可以選「未指派」清空，例如任務回到 Todo、還在等人接手時。編輯任務時，沒有負責人會顯示「未指派」。
- 已刪除的任務可以重新建立：按右側的重新建立圖示，會打開新增任務的視窗並填好原本的內容，修改後按「確定」，會在看板的第一個欄位建立新的 Task。`history` 的紀錄保留不動，不需要更新 Apps Script。

### 變更

- 標題列的設定與新增按鈕改為與其他圖示相同的小尺寸。
- 淺色主題改回白色背景與淺灰欄位，標題列改用柔和陰影與內容區隔，頁尾改為跟深色一樣有層次的淡灰漸層。

### 修正

- 窄螢幕的手機上，標題列會換行、被撐高。現在看板名稱固定一行，放不下時顯示「…」，按鈕與語言標籤不再被擠壓。

## 1.8.0 — 2026-11-05

### 新增

- 查看已刪除的任務：點語言標籤右邊的時鐘圖示，依刪除時間由新到舊列出 `history` 工作表的紀錄，可以搜尋標題、描述、Issue ID、欄位與負責人，一次顯示 50 筆。只讀取 Sheet，不需要更新 Apps Script。

### 變更

- 淺色主題加強層次：標題列白色、看板背景淺灰、欄位灰色、卡片白色，不再整片純白。

## 1.7.0 — 2026-11-05

### 新增

- 淺色與深色主題切換，按鈕在語言切換的左邊。已有設定的使用者維持深色；新使用者依作業系統的設定，之後會記住選擇。

### 變更

- 設定裡的「User Key」改名為「User Name」。只改名稱，已填的值不受影響。

## 1.6.0 — 2026-11-05

### 新增

- 英文版 README（`README.en.md`）與版本紀錄。

### 變更

- 「Jira Link」、「Jira ID」改名為「Issue Link」、「Issue ID」，也適用於 GitHub 等其他 Issue 系統。只改名稱，設定與資料不受影響。
- README 的工作表清單加入 `history`，並補上欄位說明。

### 移除

- 移除專案範本留下、與看板無關的程式與套件，例如 P2P 檔案傳輸、登入、側邊欄。網站檔案從 996 KB 減為 848 KB。

## 1.5.0 — 2026-11-05

[#9](https://github.com/whlshy/SAF_Kanban/pull/9)

### 新增

- 範本 Sheet：建立副本、開放共用、部署、貼上網址，4 步完成設定。
- 刪除的 Task 保存到 `history` 工作表，並記錄刪除時間。需要新版 Apps Script。
- 寫入前確認 Apps Script 連到的就是看板設定的 Sheet，避免寫到別份 Sheet。需要新版 Apps Script。
- Sheet ID 與 Apps Script 部署 ID 欄位可以直接貼上網址，會自動取出 ID。
- 新增看板時，如果這份 Sheet 已被其他看板使用，會顯示提示。
- 沒有看板時，畫面上有用範本建立 Google Sheet 的連結。

### 變更

- Apps Script 程式移到 `apps-script/Code.gs`，`SPREADSHEET_ID` 可以留空。
- 「Sheet API Key」改名為「Apps Script 部署 ID」。只改名稱，設定不受影響。
- `users` 工作表可以只填名稱；舊的 ID、名稱兩欄格式仍然可以使用。
- Apps Script 的錯誤訊息會依介面語言顯示。

## 1.4.0 — 2026-11-04

[#7](https://github.com/whlshy/SAF_Kanban/pull/7)、[#8](https://github.com/whlshy/SAF_Kanban/pull/8)

### 新增

- footer 的「SAF Kanban」連到 GitHub 專案。
- 寫入失敗時說明原因：沒設定部署 ID、連不到 Apps Script，或 Apps Script 回傳錯誤。

### 修正

- 看板讀不到欄位時，新增 Task 按確定沒有反應。現在看板上會顯示可能的原因。
- `columns` 工作表的空白列不再變成沒有名稱的欄位。

## 1.3.0 — 2026-11-03

[#5](https://github.com/whlshy/SAF_Kanban/pull/5)、[#6](https://github.com/whlshy/SAF_Kanban/pull/6)

### 新增

- 匯出、匯入看板設定。匯入前會用看板名稱比對，名稱重複的要先改名，也可以取消不想匯入的看板。
- 沒有看板時，畫面中間顯示「設定」與「匯入」按鈕。
- 介面語言切換：繁體中文、English。

### 變更

- 優先順序在兩種語言都顯示 High / Medium / Low。

## 1.2.0 — 2026-11-02

[#3](https://github.com/whlshy/SAF_Kanban/pull/3)、[#4](https://github.com/whlshy/SAF_Kanban/pull/4)

### 新增

- 多個看板：從標題的下拉選單切換與新增。網址帶有 `?board=`，可以開多個分頁各看一個看板。原本的設定會自動成為第一個看板。
- 欄位數依 `columns` 工作表自動調整，欄位太多時看板可以左右捲動。

### 修正

- 在 Edge 這類捲軸會佔空間的瀏覽器中，頁面出現多餘的左右捲軸。

## 1.1.0 — 2026-10-30

[#2](https://github.com/whlshy/SAF_Kanban/pull/2)

### 新增

- 自訂看板標題。

### 修正

- 移動 Task 時偶爾出現「目的地索引不得位於遭到移動的維度範圍中」錯誤。

## 1.0.1 — 2026-10-07

[#1](https://github.com/whlshy/SAF_Kanban/pull/1)

### 修正

- 跨欄拖曳到最下方時，Task 會落在倒數第二個位置。

## 1.0.0 — 2026-01-26

- 首次發布：使用 Google Sheet 儲存的看板，可以新增、編輯、刪除 Task，拖曳排序，並連結 Jira Issue。
