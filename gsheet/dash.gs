// ======================================================================
// 儀表板資料（2026-12-31 加）：網頁 docs/live.html 用。每次更新算完後，把 v3 兩版的狀態與各策略的走勢圖資料
// 存成 JSON（隱藏的「資料_儀表板」A 欄，太長就往下分格），web.gs 一起回傳。格式跟本機版 docs/live.json 一樣。
//   v3 ：近 120 根 60 分K 收盤、EMA20、EMA60、布林通道
//   orb：最近一個日盤的 1 分K 收盤
//   opt：最近一筆週選（權利金約 30 點）進場後的權利金，每 10 分鐘一點，逐次累加
// 不改主程式、不畫分頁。這個檔案要排在最後（github.gs 後面）。任何錯誤只記在紀錄，不影響原本更新。
// ======================================================================
var DASH = {DATA: '資料_儀表板', N: 120, TARGET: 30, CHUNK: 40000};

var __dashOrigRenderTrades = renderTrades;
renderTrades = function (d, res, now) {
  var r = __dashOrigRenderTrades.apply(this, arguments);
  try { dashSave(dashBuild(d, res)); } catch (e) { console.log('儀表板資料失敗：' + e.message + '\n' + e.stack); }
  return r;
};

function dashBuild(d, res) {
  var old = null, opt = null, optP = null, P = 30;
  try { old = dashLoad(); } catch (e) { }
  try { opt = dashOpt(old && old.charts && old.charts.opt); }
  catch (e) { opt = old && old.charts ? old.charts.opt : null; console.log('儀表板週選走勢失敗：' + e.message); }
  // 試算表的「週選」分頁照「參數」設定的權利金（60、100）另外存一份；30 點就共用上面那份
  try { var w = proParams().prem; P = OPT.TARGETS.reduce(function (a, x) { return Math.abs(x - w) < Math.abs(a - w) ? x : a; }, 30); if (P !== DASH.TARGET) optP = dashOpt(old && old.charts && old.charts.optP, P); }
  catch (e) { optP = old && old.charts ? old.charts.optP : null; console.log('儀表板週選走勢失敗：' + e.message); }
  function strat(s) {      // record.all 跟 forward＋backtest 重複，不存
    return Object.assign({}, s, {record: {forward: s.record.forward, backtest: s.record.backtest, fsum: s.record.fsum, bsum: s.record.bsum}});
  }
  return {last_price: d.last_price, v3: strat(d.v3), v3all: strat(d.v3all), charts: {v3: dashV3(res), orb: dashOrb(res), opt: opt, optP: optP}};
}
function dashV3(res) {
  var T = res.hb[0], C = res.hb[4], ind = res.hv.ind, o = {t: [], c: [], E20: [], E60: [], hi: [], lo: []};
  for (var i = Math.max(20, T.length - DASH.N); i < T.length; i++) {
    o.t.push(tFmt(T[i])); o.c.push(pyRound(C[i])); o.E20.push(pyRound(ind.E20[i])); o.E60.push(pyRound(ind.E60[i]));
    o.hi.push(pyRound(ind.MID[i] + 2 * ind.SD[i])); o.lo.push(pyRound(ind.MID[i] - 2 * ind.SD[i]));
  }
  return o;
}
function dashOrb(res) {
  var m = res.sp.m, last = null, o = {t: [], c: []};
  m.forEach(function (q) { var k = tDay(q[0]); if (last === null || k > last) last = k; });
  m.filter(function (q) { return tDay(q[0]) === last; }).sort(function (a, b) { return a[0] - b[0]; })
    .forEach(function (q) { o.t.push(tFmt(q[0]).slice(11)); o.c.push(pyRound(q[4])); });
  return o;
}
// prev：上次存的走勢。同一筆就接著累加；換新的一筆就重新開始
function dashOpt(prev, target) {
  var recs = (optLoad() || []).filter(function (r) { return (r.target || 30) === (target || DASH.TARGET); });
  if (!recs.length) return null;
  var r = recs[recs.length - 1], key = r.strike + r.cp, map = {}, now = optNowStr();
  if (prev && prev.id === r.id && prev.k === key) {
    if (prev.done) return prev;
    prev.t.forEach(function (t, i) { map[t] = prev.c[i]; });
  } else map[dashSlot(r.entry_at)] = r.entry;
  if (r.symbol && now < optAdd(r.exp_t, 60)) new OptMis(now).bars(r.symbol).forEach(function (b) {   // b[0] 是那一分鐘的結束時間
    if (b[0] > r.entry_at && b[0] <= r.exp_t) map[dashSlot(optAdd(b[0], -1))] = b[4];
  });
  var ks = Object.keys(map).sort();
  return {id: r.id, k: key, t: ks, c: ks.map(function (k) { return map[k]; }), done: now >= optAdd(r.exp_t, 60)};
}
function dashSlot(s) { return s.slice(0, 15) + '0'; }   // 'YYYY-MM-DD HH:MM:SS' → 那 10 分鐘的開頭

function dashSave(D) {
  var s = JSON.stringify(D), parts = [], sd = sheet(DASH.DATA, true);
  for (var k = 0; k < s.length; k += DASH.CHUNK) parts.push(["'" + s.slice(k, k + DASH.CHUNK)]);   // 前面的 ' 讓試算表一律當文字
  sd.clearContents();
  sd.getRange(1, 1, parts.length, 1).setValues(parts);
  if (!sd.isSheetHidden()) sd.hideSheet();
}
// web.gs 用：把分格的 JSON 接回來
function dashLoad() {
  var sd = SpreadsheetApp.getActive().getSheetByName(DASH.DATA);
  if (!sd || sd.getLastRow() < 1) return null;
  return JSON.parse(sd.getRange(1, 1, sd.getLastRow(), 1).getValues().map(function (r) { return r[0]; }).join('') || 'null');
}
