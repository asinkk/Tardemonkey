// 網頁資料出口：GitHub Pages 的網頁（live / trades / options）打開時來這裡抓最新資料，
// 這樣 GitHub 不用每半小時 commit。部署成「網頁應用程式」：執行身分＝我、存取權＝所有人。
// 只讀試算表、不改任何東西；回傳各分頁「顯示出來的文字」＋週選紀錄 JSON。
function doGet(e) {
  var cache = CacheService.getScriptCache(), body = webCacheGet_(cache);   // 很多人同時開時，1 分鐘內共用一份
  if (!body) { body = webBuild_(); try { webCachePut_(cache, body); } catch (err) { } }
  var cb = e && e.parameter && e.parameter.callback;
  if (cb && /^[A-Za-z_$][\w$.]{0,60}$/.test(cb))
    return ContentService.createTextOutput(cb + '(' + body + ');').setMimeType(ContentService.MimeType.JAVASCRIPT);
  return ContentService.createTextOutput(body).setMimeType(ContentService.MimeType.JSON);
}

// 快取一格上限 100KB（中文一個字 3 bytes），所以切成每段 30000 字分開存；缺任何一段就當沒有
function webCachePut_(cache, body) {
  var o = {}, n = 0;
  for (var k = 0; k < body.length; k += 30000) o['web_' + n++] = body.slice(k, k + 30000);
  o.web_n = n + '|' + body.length;
  cache.putAll(o, 60);
}
function webCacheGet_(cache) {
  var m = String(cache.get('web_n') || '').split('|'), s = '';
  if (m.length < 2) return null;
  for (var i = 0; i < +m[0]; i++) { var p = cache.get('web_' + i); if (p === null) return null; s += p; }
  return s.length === +m[1] ? s : null;
}

function webBuild_() {
  var ss = SpreadsheetApp.getActive();
  function rows(name) {
    var sh = ss.getSheetByName(name);
    if (!sh || sh.getLastRow() < 1) return [];
    return sh.getRange(1, 1, sh.getLastRow(), Math.min(sh.getLastColumn(), 14)).getDisplayValues().map(function (r) {
      var n = r.length; while (n > 0 && r[n - 1] === '') n--;   // 去掉每列後面的空格子
      return r.slice(0, n);
    });
  }
  var opts = [];
  try {
    var sh = ss.getSheetByName('資料_週選');
    if (sh && sh.getLastRow() > 1)
      opts = sh.getRange(2, 3, sh.getLastRow() - 1, 1).getValues().filter(function (r) { return r[0]; })
        .map(function (r) { return JSON.parse(r[0]); });
  } catch (err) { opts = []; }
  var orb = null;   // 2026-12-15 加：當沖（開盤區間突破）結果，orb.gs 存在「資料_當沖」A1
  try {
    var so = ss.getSheetByName('資料_當沖');
    if (so) orb = JSON.parse(so.getRange(1, 1).getValue() || 'null');
  } catch (err) { orb = null; }
  var brk = null;   // 2026-12-24 加：30 分K 突破結果，brk30.gs 存在「資料_30分」A 欄
  try { brk = brkLoad(); } catch (err) { brk = null; }
  var dash = null;  // 2026-12-31 加：儀表板（docs/live.html）用的 v3 狀態與各策略走勢，dash.gs 存在「資料_儀表板」A 欄
  try { dash = dashLoad(); } catch (err) { dash = null; }
  var live = rows('即時訊號');
  var m = String((live[1] || [])[5] || '').match(/\d{4}-\d\d-\d\d \d\d:\d\d/);
  return JSON.stringify({
    ok: true,
    updated: m ? m[0] : '',                                                       // 試算表上次算完的台北時間
    served: new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 16).replace('T', ' '),
    live: live, trades: rows('成交紀錄'), status: rows('說明與狀態'), options: opts, orb: orb, brk30: brk, dash: dash
  });
}
