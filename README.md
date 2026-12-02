# 消防設備巡檢系統 / Hệ thống Kiểm tra PCCC

工廠消防設備巡檢 Web App，支援手機掃描 QR Code 記錄巡檢結果，資料自動同步至 Google Sheets。介面以越文呈現，適合越籍員工操作。

---

## 功能特色

- **QR Code 掃描**：用手機鏡頭掃描貼於設備上的 QR Code
- **白名單驗證**：前端與後端都會檢查，只接受預先建立的合法 QR Code
- **雙設備類型**：消防栓（3 項核查）、滅火器（1 項核查）
- **OK / NG 明確作答**：每項都要選 OK 或 NG 才能送出；有 NG 時必填原因
- **異常追蹤**：NG 自動寫入「異常處理」分頁，主管填寫負責人、處理內容、處理日
- **離線支援**：無網路時自動存至本機，上線後補同步；重送不會產生重複資料
- **即時上雲**：巡檢完成後自動寫入 Google Sheets

---

## 系統架構

```
手機瀏覽器 (index.html)
    │
    ├─ 輸入巡檢人姓名
    ├─ 掃描 QR Code（html5-qrcode）→ 白名單檢查
    ├─ 核查表：每項 OK / NG，NG 必填原因
    ├─ 暫存至 localStorage（離線備援）
    │
    └─ HTTP POST ──► Google Apps Script (apps-script.js)
                          │
                          ├─ 驗證：白名單、項目數
                          ├─ 用記錄ID去重（LockService 鎖內處理）
                          └─ 寫入 Google Sheets
                               ├─ 消防栓記錄
                               ├─ 滅火器記錄
                               └─ 異常處理（有 NG 時）
```

---

## 檔案結構

```
├── index.html        # 前端 Web App（掃描介面、核查表、離線同步）
├── apps-script.js    # Google Apps Script 後端（驗證、去重、寫入 Sheets、一次性遷移函式）
├── flow.json         # 系統架構摘要
└── flow.html         # 流程圖
```

---

## 從 v1 升級到 v2（只做一次）

1. **先備份**：Google Sheets →「檔案」→「建立副本」（`migrateV2` 也會自動備份一份，這步是雙保險）。
2. 開啟 Sheets →「擴充功能」→「Apps Script」，把 `apps-script.js` 全部內容貼上、儲存。
3. 上方函式選單選 `migrateV2` → 執行。它會：
   - 建立備份副本
   - 清空「滅火器記錄」F:G、「消防栓記錄」H:I 的舊輔助欄（舊的「巡檢彙總表」會失效）
   - 寫入新標題列
   - 建立「異常處理」分頁
4. （選擇性）執行 `dedupeExisting` 刪除歷史重複列（A 時間 + B 巡檢人 + C 地點相同者，保留第一筆）。
5. 「部署」→「管理部署」→ 編輯現有部署（鉛筆圖示）→ 版本選「新版本」→ 部署。**不要新增部署**，網址才不會變。
6. 推送 `index.html` 到 GitHub Pages。
7. 請巡檢人員在手機上重新整理頁面。

> 建議先在 Sheet 副本上部署一個測試用 Apps Script，把 `index.html` 的 `SHEET_URL` 暫時指向它，全部測過再更新正式版。

---

## 全新部署

### 1. 建立 Google Sheets

建立一個 Google Sheets，名稱隨意。

### 2. 部署 Apps Script

1. 開啟 Google Sheets → 上方選單「擴充功能」→「Apps Script」
2. 將 `apps-script.js` 的內容貼入編輯器
3. 執行一次 `migrateV2`，建立「異常處理」分頁
4. 點選「部署」→「新增部署」
5. 設定：
   - 類型：**網頁應用程式**
   - 執行身分：**我**
   - 存取權限：**所有人（含匿名）**
6. 複製產生的部署網址（`SHEET_URL`）

### 3. 設定前端

開啟 `index.html`，找到以下這行並替換為你的部署網址：

```js
const SHEET_URL = 'https://script.google.com/macros/s/YOUR_DEPLOYMENT_URL/exec';
```

### 4. 建立白名單

新增分頁 `白名單`，A 欄填入所有合法的 QR Code 內容，每列一筆。
後端會快取白名單 10 分鐘，新增點位後最多 10 分鐘生效。

QR Code 命名規則：
- 消防栓：`消防栓-1F-走廊A`（開頭必須是 `消防栓`）
- 滅火器：`滅火器-2F-倉庫B`（開頭必須是 `滅火器`）

### 5. 部署前端

將 `index.html` 上傳至靜態主機（GitHub Pages）。

---

## 使用方式

1. 用手機開啟網頁
2. 輸入巡檢人員姓名
3. 對準設備上的 QR Code 掃描
4. 每一項選 OK ✓ 或 NG ✗；有 NG 時填寫原因
5. 按「Xác nhận」送出。右側圓點：綠＝已同步、橘＝等待同步、紅＝被拒絕（不會再重送，下方顯示原因）

若無網路，資料暫存於手機本機，上線後自動補傳，也可按「↑ 立即同步」。

---

## Google Sheets 欄位說明

**A 欄（時間）和 C 欄（地點）位置不可變動**，「巡檢覆蓋分析」分頁的公式讀取這兩欄。

### 滅火器記錄

| A | B | C | D | E | F | G |
|---|---|---|---|---|---|---|
| 時間 | 巡檢人 | 地點 | 壓力表正常 | 伺服器時間 | NG 原因 | 記錄ID |

### 消防栓記錄

| A | B | C | D | E | F | G | H | I |
|---|---|---|---|---|---|---|---|---|
| 時間 | 巡檢人 | 地點 | 門可開/無障礙物 | 有水帶/噴頭 | 外箱清潔 | 伺服器時間 | NG 原因 | 記錄ID |

### 異常處理

| A | B | C | D | E | F | G | H | I | J | K |
|---|---|---|---|---|---|---|---|---|---|---|
| 記錄ID | 發現時間 | 設備 | 地點 | NG 項目 | NG 原因 | 巡檢人 | 負責人 | 處理內容 | 處理日 | 狀態 |

- A–G 與 K（「未結案」）由系統寫入，H–J 由主管手動填寫，處理完把 K 改成「已結案」。

> 伺服器時間使用越南時區（Asia/Ho_Chi_Minh，UTC+7）

---

## POST 格式

```json
{
  "id": 1733150000000,
  "inspector": "吳浩",
  "location": "滅火器-1F-走廊A",
  "type": "滅火器",
  "timestamp": "2026/12/02 09:00:00",
  "answers": [false],
  "ngReason": "壓力表指針在紅區"
}
```

- `answers`：依檢查項目順序，`true`=OK、`false`=NG。
- 舊版手機尚未同步的記錄只有 `checklist: [bool]`，後端也接受。

回應：

| status | 意義 | 前端處理 |
|---|---|---|
| `ok` | 寫入成功（`dup:true` 表示這個記錄ID已經寫過） | 標記已同步 |
| `rejected` | 驗證不過（地點不在白名單、項目數不符） | 標記被拒絕，不再重送 |
| `error` | 暫時性錯誤 | 保留，之後重送 |

---

## 技術依賴

- [html5-qrcode](https://github.com/mebjas/html5-qrcode) v2.3.8 — QR Code 掃描
- Google Apps Script — 無伺服器後端
- Google Sheets — 資料儲存
- 原生 localStorage — 離線備援

無需 Node.js、無需框架、無需資料庫。
