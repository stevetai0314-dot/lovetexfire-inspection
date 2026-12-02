// ═══════════════════════════════════════════════════
//  Google Apps Script — 消防設備巡檢 v2
//  更新方式：「部署」→「管理部署」→ 編輯現有部署 → 版本選「新版本」→ 部署
//  （不要新增部署，網址才不會變）
//  部署設定：執行身分「我」、存取「所有人（含匿名）」
//  首次升級：先手動執行一次 migrateV2()（見檔案底部）
// ═══════════════════════════════════════════════════

const TZ = 'Asia/Ho_Chi_Minh';

// 各設備的記錄表設定。欄位順序 = 寫入順序，A 欄（時間）、C 欄（地點）不可移動。
const EQUIPMENT = {
  '滅火器': {
    sheet: '滅火器記錄',
    color: '#e53e3e',
    items: ['壓力表正常'],
    headers: ['時間', '巡檢人', '地點', '壓力表正常', '伺服器時間', 'NG 原因', '記錄ID'],
    idCol: 7  // G
  },
  '消防栓': {
    sheet: '消防栓記錄',
    color: '#2b6cb0',
    items: ['門可開/無障礙物', '有水帶/噴頭', '外箱清潔'],
    headers: ['時間', '巡檢人', '地點', '門可開/無障礙物', '有水帶/噴頭', '外箱清潔', '伺服器時間', 'NG 原因', '記錄ID'],
    idCol: 9  // I
  }
};

const ISSUE_SHEET = '異常處理';
const ISSUE_HEADERS = ['記錄ID', '發現時間', '設備', '地點', 'NG 項目', 'NG 原因', '巡檢人', '負責人', '處理內容', '處理日', '狀態'];
const INSPECTOR_SHEET = '巡檢人員';
const WHITELIST_SHEET = '白名單';
const WHITELIST_CACHE_KEY = 'whitelist_v2';

// ── GET ──
function doGet(e) {
  const action = (e && e.parameter) ? e.parameter.action : '';
  try {
    if (action === 'whitelist') {
      const list = readColumnA(WHITELIST_SHEET);
      if (list === null) return jsonOut({ status: 'error', message: '找不到白名單分頁' });
      return jsonOut({ status: 'ok', whitelist: list });
    }
    if (action === 'inspectors') {
      const list = readColumnA(INSPECTOR_SHEET, true);
      if (list === null) return jsonOut({ status: 'error', message: '找不到巡檢人員分頁' });
      return jsonOut({ status: 'ok', inspectors: list });
    }
  } catch (err) {
    return jsonOut({ status: 'error', message: err.toString() });
  }
  return jsonOut({ status: 'ok', message: '消防巡檢系統運行中' });
}

// ── POST ──
function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
  } catch (err) {
    return jsonOut({ status: 'error', message: '伺服器忙碌，請稍後再試' });
  }

  try {
    const data = JSON.parse(e.postData.contents);
    const cfg = EQUIPMENT[data.type];
    if (!cfg) return jsonOut({ status: 'rejected', message: '未知設備類型: ' + data.type });

    // ── 驗證 ──
    const location = String(data.location || '').trim();
    const inspector = String(data.inspector || '').trim();

    const whitelist = getWhitelistCached();
    if (whitelist === null) return jsonOut({ status: 'error', message: '找不到白名單分頁' });
    if (whitelist.indexOf(location) === -1) {
      return jsonOut({ status: 'rejected', message: '地點不在白名單: ' + location });
    }

    const inspectors = readColumnA(INSPECTOR_SHEET, true);
    if (inspectors === null) return jsonOut({ status: 'error', message: '找不到巡檢人員分頁，請先執行 migrateV2' });
    if (inspectors.indexOf(inspector) === -1) {
      return jsonOut({ status: 'rejected', message: '巡檢人不在名單: ' + inspector });
    }

    // 新格式用 answers；舊版只有 checklist
    const answers = Array.isArray(data.answers) ? data.answers
                  : Array.isArray(data.checklist) ? data.checklist
                  : null;
    if (!answers || answers.length !== cfg.items.length) {
      return jsonOut({ status: 'rejected', message: '檢查項目數量不符' });
    }
    const ngReason = String(data.ngReason || '').trim();

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = getOrCreateSheet(ss, cfg.sheet, cfg.headers, cfg.color);

    // ── 去重：記錄ID 已存在就不寫 ──
    const id = (data.id !== undefined && data.id !== null && data.id !== '') ? String(data.id) : '';
    if (id && sheet.getLastRow() > 1) {
      const found = sheet.getRange(2, cfg.idCol, sheet.getLastRow() - 1, 1)
        .createTextFinder(id).matchEntireCell(true).findNext();
      if (found) return jsonOut({ status: 'ok', dup: true });
    }

    // ── 寫入記錄表 ──
    const serverTime = Utilities.formatDate(new Date(), TZ, 'yyyy/MM/dd HH:mm:ss');
    const marks = answers.map(a => a ? '✓' : '✗');
    const row = [data.timestamp, inspector, location].concat(marks, [serverTime, ngReason, id]);

    const r = sheet.getLastRow() + 1;
    sheet.getRange(r, cfg.idCol).setNumberFormat('@');  // 記錄ID 存成文字，避免被轉科學記號
    sheet.getRange(r, 1, 1, row.length).setValues([row]);

    // ── NG → 異常處理 ──
    const ngItems = cfg.items.filter((_, i) => !answers[i]);
    if (ngItems.length > 0) {
      const issues = getOrCreateSheet(ss, ISSUE_SHEET, ISSUE_HEADERS, '#744210');
      const ir = issues.getLastRow() + 1;
      issues.getRange(ir, 1).setNumberFormat('@');
      issues.getRange(ir, 1, 1, ISSUE_HEADERS.length).setValues([[
        id, data.timestamp, data.type, location, ngItems.join('、'), ngReason, inspector,
        '', '', '', '未結案'
      ]]);
    }

    return jsonOut({ status: 'ok' });

  } catch (err) {
    return jsonOut({ status: 'error', message: err.toString() });
  } finally {
    lock.releaseLock();
  }
}

// ── 工具 ──

// 讀某分頁 A 欄。skipHeader=true 時略過第 1 列。分頁不存在回 null。
function readColumnA(name, skipHeader) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sheet) return null;
  const last = sheet.getLastRow();
  const start = skipHeader ? 2 : 1;
  if (last < start) return [];
  return sheet.getRange(start, 1, last - start + 1, 1).getDisplayValues()
    .map(r => String(r[0]).trim())
    .filter(v => v !== '');
}

function getWhitelistCached() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get(WHITELIST_CACHE_KEY);
  if (hit) return JSON.parse(hit);
  const list = readColumnA(WHITELIST_SHEET);
  if (list === null) return null;
  try { cache.put(WHITELIST_CACHE_KEY, JSON.stringify(list), 600); } catch (e) { /* 太大就不快取 */ }
  return list;
}

function getOrCreateSheet(ss, name, headers, color) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) sheet = ss.insertSheet(name);
  if (sheet.getLastRow() === 0) writeHeaders(sheet, headers, color);
  return sheet;
}

function writeHeaders(sheet, headers, color) {
  sheet.getRange(1, 1, 1, headers.length).setValues([headers])
    .setFontWeight('bold').setBackground(color).setFontColor('#ffffff');
}

function jsonOut(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// ═══════════════════════════════════════════════════
//  以下兩個函式「只執行一次」，在 Apps Script 編輯器手動執行。
//  請先在 Sheet 的測試副本上跑過，確認沒問題再對正式 Sheet 執行。
// ═══════════════════════════════════════════════════

function backupSpreadsheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const stamp = Utilities.formatDate(new Date(), TZ, 'yyyyMMdd-HHmm');
  const copy = ss.copy('LOVETEX滅火器 備份 ' + stamp);
  Logger.log('已建立備份：' + copy.getName() + '  ' + copy.getUrl());
}

// 只執行一次：清掉舊輔助欄、寫新標題、建立新分頁
function migrateV2() {
  backupSpreadsheet();
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const ext = ss.getSheetByName('滅火器記錄');
  if (ext) {
    ext.getRange('F:G').clearContent();
    writeHeaders(ext, EQUIPMENT['滅火器'].headers, EQUIPMENT['滅火器'].color);
    Logger.log('滅火器記錄：已清空 F:G，寫入新標題');
  } else {
    Logger.log('滅火器記錄：分頁不存在，略過（第一筆資料寫入時會自動建立）');
  }

  const hyd = ss.getSheetByName('消防栓記錄');
  if (hyd) {
    hyd.getRange('H:I').clearContent();
    writeHeaders(hyd, EQUIPMENT['消防栓'].headers, EQUIPMENT['消防栓'].color);
    Logger.log('消防栓記錄：已清空 H:I，寫入新標題');
  } else {
    Logger.log('消防栓記錄：分頁不存在，略過');
  }

  if (!ss.getSheetByName(ISSUE_SHEET)) {
    const s = ss.insertSheet(ISSUE_SHEET);
    writeHeaders(s, ISSUE_HEADERS, '#744210');
    Logger.log('已建立「異常處理」分頁');
  } else {
    Logger.log('「異常處理」已存在，略過');
  }

  if (!ss.getSheetByName(INSPECTOR_SHEET)) {
    const s = ss.insertSheet(INSPECTOR_SHEET);
    s.getRange(1, 1, 3, 1).setValues([['姓名'], ['吳浩'], ['Hạnh']]);
    s.getRange(1, 1).setFontWeight('bold');
    Logger.log('已建立「巡檢人員」分頁，預填：吳浩、Hạnh');
  } else {
    Logger.log('「巡檢人員」已存在，略過');
  }

  CacheService.getScriptCache().remove(WHITELIST_CACHE_KEY);
  Logger.log('migrateV2 完成');
}

// 只執行一次：刪除「A 時間 + B 巡檢人 + C 地點」完全相同的重複列，保留第一筆
function dedupeExisting() {
  backupSpreadsheet();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ['滅火器記錄', '消防栓記錄'].forEach(name => {
    const sheet = ss.getSheetByName(name);
    if (!sheet || sheet.getLastRow() < 2) { Logger.log(name + '：無資料'); return; }

    const values = sheet.getRange(2, 1, sheet.getLastRow() - 1, 3).getDisplayValues();
    const seen = {};
    const dupRows = [];  // 工作表列號，由小到大
    values.forEach((v, i) => {
      const key = v[0] + '|' + v[1] + '|' + v[2];
      if (seen[key]) dupRows.push(i + 2);
      else seen[key] = true;
    });

    // 由下往上刪，連續的列一次刪
    let i = dupRows.length - 1;
    while (i >= 0) {
      let end = dupRows[i];
      let start = end;
      while (i > 0 && dupRows[i - 1] === start - 1) { i--; start--; }
      sheet.deleteRows(start, end - start + 1);
      i--;
    }
    Logger.log(name + '：刪除 ' + dupRows.length + ' 列重複');
  });
  Logger.log('dedupeExisting 完成');
}
