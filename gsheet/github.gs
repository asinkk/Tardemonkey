// ======================================================================
// 上傳資料到 GitHub（2026-12-24 加）：把試算表收到的資料存回 asinkk/tardemonkey 的 main。
//   手動：上方選單「GitHub 上傳 → 立即上傳」。
//   自動：同一個選單選週期（每天一次／每 12、6、4 小時，一天最多 6 次）；資料沒變就不會產生 commit。
// 上傳內容：
//   history/tx_1min/Daily_*.csv   台指期 1 分K（倉庫沒有的日子，或試算表比較完整的日子）
//   history/tx_daily.csv          台指期每日行情（併進新的列，倉庫原有的舊資料都保留）
//   history/sheet/                試算表自己算的模擬交易紀錄（成交紀錄、週選、當沖、30 分K 突破）
// 沒有選擇權逐筆（txo_ticks）：原始檔一天約 170 MB，超過 Apps Script 能處理的大小。
// 權杖（token）只存在「指令碼屬性」，不寫進程式碼、試算表或倉庫。
// 選單由主程式 onOpen 呼叫 ghMenu()、狀態由主程式 renderInfo 呼叫 ghStatusText()；其他部分不改主程式。
// ======================================================================
var GH = {API: 'https://api.github.com/repos/asinkk/tardemonkey', BRANCH: 'main', TOKEN: 'GH_TOKEN',
  TOKEN_URL: 'https://github.com/settings/personal-access-tokens/new',
  MODES: {daily: '每天一次（早上 8:45 左右）', '12': '每 12 小時', '6': '每 6 小時', '4': '每 4 小時'},
  WHO: {name: 'txo-bot', email: 'txo-bot@users.noreply.github.com'}};

// ---------- 選單 ----------
function ghMenu() {
  SpreadsheetApp.getUi().createMenu('GitHub 上傳')
    .addItem('立即上傳', 'ghMenuUpload')
    .addItem('查看上傳狀態', 'ghMenuStatus')
    .addSeparator()
    .addItem('自動上傳：每天一次（早上 8:45 左右）', 'ghAutoDaily')
    .addItem('自動上傳：每 12 小時', 'ghAuto12')
    .addItem('自動上傳：每 6 小時', 'ghAuto6')
    .addItem('自動上傳：每 4 小時', 'ghAuto4')
    .addItem('停止自動上傳', 'ghAutoStop')
    .addSeparator()
    .addItem('設定 GitHub 權杖…', 'ghMenuToken')
    .addToUi();
}
function ghAutoDaily() { ghMenuAuto_('daily'); }
function ghAuto12() { ghMenuAuto_('12'); }
function ghAuto6() { ghMenuAuto_('6'); }
function ghAuto4() { ghMenuAuto_('4'); }
function ghAutoStop() { ghInstall_(''); toast('已停止自動上傳到 GitHub'); }
function ghMenuAuto_(mode) {
  if (!ghToken_() && !ghMenuToken(true)) return;
  ghInstall_(mode);
  toast('已開啟自動上傳到 GitHub：' + GH.MODES[mode] + '，資料有變才會上傳');
}
function ghMenuUpload() {
  if (!ghToken_() && !ghMenuToken(true)) return;
  toast('正在上傳到 GitHub…');
  var msg;
  try { msg = ghUpload('手動'); } catch (e) { msg = '上傳失敗：' + e.message; }
  SpreadsheetApp.getUi().alert('上傳到 GitHub', msg, SpreadsheetApp.getUi().ButtonSet.OK);
}
function ghMenuStatus() {
  SpreadsheetApp.getUi().alert('GitHub 上傳狀態',
    '權杖：' + (ghToken_() ? '已設定' : '還沒設定') + '\n自動上傳：' + (GH.MODES[getProp('ghAuto')] || '關閉') +
    '\n最近一次：' + (getProp('ghLast') || '還沒有上傳過'), SpreadsheetApp.getUi().ButtonSet.OK);
}
// 設定權杖：先確認真的能寫入才存。第一次設定完，自動上傳預設開每天一次。回傳有沒有設定成功
function ghMenuToken(needed) {
  var ui = SpreadsheetApp.getUi();
  var r = ui.prompt('設定 GitHub 權杖', (needed === true ? '還沒有設定 GitHub 權杖，要先設定才能上傳。\n\n' : '') +
    '到 ' + GH.TOKEN_URL + ' 建立一個：\n' +
    '1. Repository access 選「Only select repositories」→ tardemonkey\n' +
    '2. Permissions → Contents 選「Read and write」\n' +
    '3. 建立後把 github_pat_ 開頭的那串貼在下面（只存在這個腳本的設定裡）', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return false;
  var tok = r.getResponseText().trim();
  if (!/^(github_pat_|ghp_)\w+$/.test(tok)) { ui.alert('這看起來不是 GitHub 權杖（應該是 github_pat_ 開頭），沒有儲存。'); return false; }
  try { ghApi_('post', '/git/blobs', {content: 'token test', encoding: 'utf-8'}, tok); }   // 只建立一個沒被引用的物件，不會出現在倉庫裡
  catch (e) { ui.alert('這個權杖不能用，沒有儲存：' + e.message); return false; }
  var first = !ghToken_();
  PropertiesService.getScriptProperties().setProperty(GH.TOKEN, tok);
  if (first && !getProp('ghAuto')) ghInstall_('daily');
  toast('權杖可以用，已儲存。自動上傳：' + (GH.MODES[getProp('ghAuto')] || '關閉'));
  return true;
}
function ghToken_() { return PropertiesService.getScriptProperties().getProperty(GH.TOKEN) || ''; }

// ---------- 自動上傳 ----------
function ghInstall_(mode) {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'ghAutoTick') ScriptApp.deleteTrigger(t); });
  setProp('ghAuto', '');
  if (!mode) return;
  var b = ScriptApp.newTrigger('ghAutoTick').timeBased();
  // 每天一次排在早上：主程式 06:00 後才會補齊前一個交易日的完整資料
  if (mode === 'daily') b.inTimezone('Asia/Taipei').everyDays(1).atHour(8).nearMinute(45).create();
  else b.everyHours(+mode).create();
  setProp('ghAuto', mode);
}
function ghAutoTick() {
  try { Logger.log(ghUpload('自動')); }
  catch (e) {
    Logger.log(e.stack || e);          // 狀態已記在 ghLast；權杖失效時往外丟，Google 會寄失敗通知信
    if (e.ghAuth) throw e;
  }
}
function ghStatusText() {
  var a = GH.MODES[getProp('ghAuto')];
  return (a ? '自動：' + a : '自動上傳關閉') + '；最近：' + (getProp('ghLast') || '還沒有上傳過');
}

// ---------- 上傳 ----------
function ghUpload(how) {
  try {
    if (!ghToken_()) throw ghErr_('還沒有設定 GitHub 權杖（選單「GitHub 上傳 → 設定 GitHub 權杖」）', true);
    var local = ghCollect_(), msg = null;
    for (var k = 0; k < 3 && msg === null; k++) msg = ghPush_(local, how);   // 上傳途中 main 剛好有新 commit 就從最新的重來
    if (msg === null) throw ghErr_('倉庫一直有其他更新，請稍後再試');
    setProp('ghLast', tFmt(nowTpe()) + ' ' + how + '：' + msg);
    return msg;
  } catch (e) {
    setProp('ghLast', tFmt(nowTpe()) + ' ' + how + '失敗：' + String(e.message || e).slice(0, 200));
    throw e;
  }
}
// 不上傳，只在執行記錄列出會更新哪些檔案（倉庫是公開的，沒有權杖也能跑）
function ghDryRun() {
  var p = ghPlan_(ghCollect_(), ghHead_());
  Logger.log(p.files.length ? p.files.map(function (f) { return f.path + '（' + f.content.length + ' 字）'; }).join('\n') : '沒有新的資料');
  Logger.log(p.notes.join('\n') || '沒有略過的檔案');
}
function ghPush_(local, how) {
  var head = ghHead_(), p = ghPlan_(local, head);
  if (!p.files.length) return '沒有新的資料，GitHub 上已經是最新';
  var tree = ghApi_('post', '/git/trees', {base_tree: head.tree, tree: p.files.map(function (f) {
    return {path: f.path, mode: '100644', type: 'blob', content: f.content};
  })});
  var commit = ghApi_('post', '/git/commits', {message: '試算表資料 ' + tFmt(nowTpe()) + '（' + how + '上傳）',
    tree: tree.sha, parents: [head.commit], author: GH.WHO, committer: GH.WHO});
  try { ghApi_('patch', '/git/refs/heads/' + GH.BRANCH, {sha: commit.sha, force: false}); }
  catch (e) { if (e.ghCode === 409 || e.ghCode === 422) return null; throw e; }
  return '已更新 ' + p.files.length + ' 個檔案（' + p.files.map(function (f) { return f.path.replace(/^history\//, ''); }).slice(0, 6).join('、') +
         (p.files.length > 6 ? '…' : '') + '）';
}

// 從試算表讀出要上傳的內容。跟主程式共用同一把鎖，避免讀到寫一半的分頁；讀完就放開
function ghCollect_() {
  var lock = LockService.getDocumentLock();
  if (!lock.tryLock(150000)) throw ghErr_('試算表正在更新，請稍後再試');
  try {
    var pr = promotedTags();
    var min = loadHist().filter(function (f) { return pr.indexOf(f.name.slice(6)) < 0; });   // 用即時 1 分K 頂替的日子不完整，等期交所檔案補進來再傳
    var out = {min: min.map(function (f) { return {path: 'history/tx_1min/' + f.name + '.csv', lines: ghMinLines_(f.rows)}; }),
               daily: readTable(SH.daily, 8).map(ghDailyLine_), extra: []};
    var ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName(SH.trades);
    if (sh && sh.getLastRow() > 2) {
      var v = sh.getRange(1, 1, sh.getLastRow(), 12).getDisplayValues();
      v.splice(1, 1);                  // 第 2 列是產生時間，每次都不同，不存
      out.extra.push({path: 'history/sheet/trades.csv', content: v.map(ghCsv_).join('\n') + '\n'});
    }
    [['option_trades', function () { return optLoad(); }],
     ['orb_trades', function () { var s = ss.getSheetByName('資料_當沖'), o = s && JSON.parse(s.getRange(1, 1).getValue() || 'null'); return o && o.trades; }],
     ['brk30_trades', function () { var o = brkLoad(); return o && o.trades; }]].forEach(function (q) {
      var rows = null;
      try { rows = q[1](); } catch (e) { console.log(q[0] + ' 讀取失敗：' + e.message); }
      if (rows && rows.length) out.extra.push({path: 'history/sheet/' + q[0] + '.json',
        content: '[\n' + rows.map(function (r) { return JSON.stringify(r); }).join(',\n') + '\n]\n'});
    });
    return out;
  } finally { lock.releaseLock(); }
}
// 格式同 strategy/collect_ticks.py
function ghMinLines_(rows) {
  return ['date,time,contract,open,high,low,close,volume'].concat(rows.map(function (r) {
    var s = tFmt(r[0]);
    return [s.slice(0, 10).replace(/-/g, ''), s.slice(11, 13) + s.slice(14, 16)].concat(r.slice(1)).join(',');
  }));
}
function ghDailyLine_(r) {
  var d = String(r[0]);
  return [d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6, 8)].concat(r.slice(1)).join(',');
}
function ghCsv_(r) {
  return r.map(function (x) { return /[",\r\n]/.test(x) ? '"' + x.replace(/"/g, '""') + '"' : x; }).join(',').replace(/,+$/, '');
}

// 跟倉庫比對，挑出真的有變的檔案
function ghPlan_(local, head) {
  var files = [], notes = [];
  local.min.forEach(function (f) {
    var r = head.files[f.path], lf = f.lines.join('\n') + '\n', crlf = f.lines.join('\r\n') + '\r\n';
    if (!r) { files.push({path: f.path, content: crlf}); return; }
    if ((r.size === lf.length && r.sha === ghSha_(lf)) || (r.size === crlf.length && r.sha === ghSha_(crlf))) return;
    var old = ghBlob_(r.sha), n = old.trim().split('\n').length;
    if (f.lines.length > n) files.push({path: f.path, content: old.indexOf('\r\n') >= 0 ? crlf : lf});
    else notes.push(f.path + ' 倉庫的比較完整（' + n + ' 列，試算表 ' + f.lines.length + ' 列），保留倉庫的');
  });
  var dp = 'history/tx_daily.csv';
  if (head.files[dp] && local.daily.length) {
    var txt = ghBlob_(head.files[dp].sha), eol = txt.indexOf('\r\n') >= 0 ? '\r\n' : '\n', merged = ghMergeDaily_(txt.trim().split(/\r?\n/), local.daily);
    if (merged) files.push({path: dp, content: merged.join(eol) + eol});
  }
  local.extra.forEach(function (f) {
    var r = head.files[f.path];
    if (!r || r.sha !== ghSha_(f.content)) files.push(f);
  });
  return {files: files, notes: notes};
}
// 倉庫的每日行情＋試算表的列（同一天、同盤別、同契約以試算表為準）。沒有變動回傳 null
function ghMergeDaily_(lines, add) {
  var map = new Map(), changed = false;
  function key(l) { return l.split(',').slice(0, 3).join(','); }
  lines.slice(1).forEach(function (l) { map.set(key(l), l); });
  add.forEach(function (l) { var k = key(l); if (map.get(k) !== l) { map.set(k, l); changed = true; } });
  if (!changed) return null;
  var ks = Array.from(map.keys()).sort(function (a, b) { return a < b ? -1 : a > b ? 1 : 0; });
  return [lines[0]].concat(ks.map(function (k) { return map.get(k); }));
}

// ---------- GitHub API ----------
function ghHead_() {
  var commit = ghApi_('get', '/git/ref/heads/' + GH.BRANCH).object.sha, tree = ghApi_('get', '/git/commits/' + commit).tree.sha;
  var t = ghApi_('get', '/git/trees/' + tree + '?recursive=1'), files = {};
  if (t.truncated) throw ghErr_('倉庫檔案清單太長，沒有列完整，先不上傳');
  t.tree.forEach(function (x) { if (x.type === 'blob') files[x.path] = {sha: x.sha, size: x.size}; });
  return {commit: commit, tree: tree, files: files};
}
function ghBlob_(sha) {
  return Utilities.newBlob(Utilities.base64Decode(ghApi_('get', '/git/blobs/' + sha).content.replace(/\s/g, ''))).getDataAsString('UTF-8');
}
// git 的 blob 編號：sha1("blob <位元組數>\0<內容>")，跟倉庫的一樣就代表內容完全相同，不用下載
function ghSha_(s) {
  var body = Utilities.newBlob(s).getBytes(), head = Utilities.newBlob('blob ' + body.length).getBytes().concat([0]);
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_1, head.concat(body)).map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
}
function ghErr_(msg, auth, code) { var e = new Error(msg); e.ghAuth = !!auth; e.ghCode = code || 0; return e; }
function ghApi_(method, path, body, token) {
  var tok = token || ghToken_(), o = {method: method, muteHttpExceptions: true,
    headers: {Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28'}};
  if (tok) o.headers.Authorization = 'Bearer ' + tok;
  if (body) { o.contentType = 'application/json'; o.payload = JSON.stringify(body); }
  var code = 0, text = '';
  for (var k = 0; k < 3; k++) {
    try { var r = UrlFetchApp.fetch(GH.API + path, o); code = r.getResponseCode(); text = r.getContentText(); }
    catch (e) { code = 0; text = String(e.message || e); }
    if (code >= 200 && code < 300) return JSON.parse(text);
    if (code && code < 500) break;     // 網路斷線或 GitHub 忙線才重試
    if (k < 2) Utilities.sleep(2000 * (k + 1));
  }
  var why = text;
  try { why = JSON.parse(text).message || text; } catch (e) {}
  why = String(why).slice(0, 150);
  if (code === 401) throw ghErr_('GitHub 權杖無效或已過期，請重新設定（' + why + '）', true, code);
  if (code === 403 && /rate limit/i.test(why)) throw ghErr_('GitHub 暫時限制連線次數，晚點再試', false, code);
  if (code === 403 || code === 404) throw ghErr_('GitHub 權杖沒有 tardemonkey 的寫入權限（HTTP ' + code + '：' + why + '）', true, code);
  throw ghErr_(code ? 'GitHub 回應 HTTP ' + code + '：' + why : '連不上 GitHub：' + why, false, code);
}
