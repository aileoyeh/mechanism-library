# 自動化機構動態圖解庫

網站：https://aileoyeh.github.io/pneumatic-tool/

教學影片 : 

自動化設備常用機構的原創 2D 動態圖解。每一項有動畫、一句話說明、設計重點、典型應用、動作流程、關鍵計算與常見問題，依製程大類分類。

**內容的來源是 Notion 資料庫「自動化機構動態圖解庫」**。網站不用改程式：在 Notion 新增或修改項目，GitHub 每天會自動同步並重新發布。

## 運作方式

```
Notion 資料庫 ──(GitHub Actions 每天 03:00 / 手動)──▶ data/items.js + svg/*.svg ──▶ GitHub Pages 網站
```

- `scripts/sync-notion.mjs` 用 Notion API 讀資料庫，產生 `data/items.js`（文字資料）並下載每項的圖解到 `svg/`。只會重新下載有改過的項目。
- `.github/workflows/sync-deploy.yml` 執行同步、把變更存回倉庫，再發布到 GitHub Pages。
- Notion 金鑰只存在倉庫的 Secrets，不會出現在網站上。

## 第一次設定

1. 到 <https://www.notion.so/profile/integrations> 建立一個 **Internal integration**，權限只要 **Read content**，複製金鑰（`ntn_` 或 `secret_` 開頭）。
2. 打開 Notion 的「自動化機構動態圖解庫」資料庫 → 右上角 **⋯** → **Connections**（連線）→ 加入剛建立的 integration。
3. GitHub 倉庫 → **Settings → Secrets and variables → Actions → New repository secret**，名稱 `NOTION_TOKEN`，值貼上金鑰。
4. **Settings → Pages → Source** 選 **GitHub Actions**（免費帳號的倉庫要是 Public 才能用 Pages）。
5. **Actions → 同步 Notion 並發布 → Run workflow**。第一次要下載全部項目，大約 10～20 分鐘。

## 在 Notion 新增一項

| 欄位 | 用途 |
| --- | --- |
| 名稱 | 標題 |
| 編號 | 例如 `M1770`，網站依編號排序，網址 `#M1770` 可直接打開這項 |
| 製程大類 | 左側分類 |
| 一句話說明、設計重點、典型應用、英文關鍵字 | 顯示在詳細頁；設計重點用「；」分條 |
| 圖解 | 上傳動態 SVG（也可以是 GIF、PNG） |
| 影片查詢 | 「找實機影片」按鈕的連結 |
| 狀態 | 「待製作」的項目不會發布 |

頁面內文的標題、段落、條列、表格（例如動作流程、關鍵計算、常見問題）也會顯示在詳細頁。以「▶」開頭的段落會略過。

含有 Garmin 等公司字眼的項目會自動略過不發布，可在工作流程的 `SENSITIVE_WORDS` 環境變數調整。

## 網站功能

- 分類、搜尋（按 `/`）、依編號／名稱／最近更新排序
- 詳細頁：動畫暫停、重播、0.25×～2× 變速；← → 換項目，空白鍵暫停，Esc 關閉
- 匯出：影片（MP4 或 WebM）、SVG 動畫、設計重點 Markdown／Word、列印存 PDF、清單 CSV

## 離線使用

下載整個倉庫（Code → Download ZIP），解壓後雙擊 `index.html` 就能瀏覽。離線開啟時瀏覽器會限制部分功能，影片匯出與動畫暫停請用線上版。
