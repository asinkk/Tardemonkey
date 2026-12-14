// ======================================================================
// 開盤區間突破（日盤當沖 A 版，2026-12-15 加）：規則跟 GitHub 的 strategy/orb.py 一樣。
//   區間＝08:45–09:44 高低；09:45–12:59 先破哪邊做哪邊（同一分鐘兩邊都破不做）；
//   多單區間 0.5–0.8 倍日盤 ATR(14)、空單 ≥ 0.3 倍，先破的那邊不合格當天不做；
//   停損、停利各 1 ATR（同一分鐘都碰到算停損），否則 13:44 收盤平倉。
// 不改主程式：在主程式畫完「成交紀錄」後接著算，畫「當沖」分頁，並把結果 JSON 存在隱藏的「資料_當沖」A1（web.gs 給網頁用）。
// 這個檔案要排在「程式碼.gs」後面（別按字母排序）。任何錯誤只記在紀錄，不影響原本更新。
// ======================================================================
var ORB = {SHEET: '當沖', DATA: '資料_當沖', RANGE_END: 585, LAST_ENTRY: 779, CLOSE: 824,   // 09:45、12:59、13:44（當天第幾分鐘）
  LONG: [0.5, 0.8], SHORT: [0.3, 99], STOP: 1, TGT: 1, N: 14, FWD: '2026-12-15', COST: 3, MULT: 10, FEE: 25};

var __orbOrigRenderTrades = renderTrades;
renderTrades = function (d, res, now) {
  var r = __orbOrigRenderTrades.apply(this, arguments);
  try { orbUpdate(res, now); } catch (e) { console.log('當沖失敗：' + e.message + '\n' + e.stack); }
  return r;
};

function orbHM(t) { var m = tHM(t); return p2(Math.floor(m / 60)) + ':' + p2(m % 60); }
function orbR2(x) { return Math.round(x * 100) / 100; }

// 一天的日盤 1 分K（[t,o,h,l,c,v]，換月已調整）→ 當天結果
function orbRunDay(bars, atr, fin) {
  var res = {date: dFmt(tDay(bars[0][0])), state: 'range'};
  var rb = bars.filter(function (b) { return tHM(b[0]) < ORB.RANGE_END; });
  if (!rb.length) return res;
  var hi = Math.max.apply(null, rb.map(function (b) { return b[2]; })), lo = Math.min.apply(null, rb.map(function (b) { return b[3]; }));
  res.hi = hi; res.lo = lo; res.rng = hi - lo;
  if (atr != null) res.atr = orbR2(atr);
  if (tHM(bars[bars.length - 1][0]) < ORB.RANGE_END || atr == null) return res;
  var ratio = (hi - lo) / atr;
  res.ratio = orbR2(ratio);
  res.long_ok = ratio >= ORB.LONG[0] && ratio <= ORB.LONG[1];
  res.short_ok = ratio >= ORB.SHORT[0] && ratio <= ORB.SHORT[1];
  res.state = 'wait';
  var after = bars.filter(function (b) { return tHM(b[0]) >= ORB.RANGE_END; });
  for (var j = 0; j < after.length; j++) {
    var b = after[j], t = b[0], o = b[1], h = b[2], l = b[3];
    if (tHM(t) > ORB.LAST_ENTRY) { res.state = 'none'; res.why = '12:59 前沒有突破區間'; return res; }
    var up = h > hi, dn = l < lo;
    if (!up && !dn) continue;
    if (up && dn) { res.state = 'none'; res.why = orbHM(t) + ' 同一分鐘上下都突破，當天不做'; return res; }
    var side = up ? 1 : -1;
    if (!(side > 0 ? res.long_ok : res.short_ok)) {
      var lim = side > 0 ? ORB.LONG : ORB.SHORT;
      res.state = 'none';
      res.why = orbHM(t) + ' 先' + (side > 0 ? '突破高點' : '跌破低點') + '，但區間 ' + ratio.toFixed(2) + ' 倍 ATR 不在' +
                (side > 0 ? '做多' : '放空') + '範圍（' + lim[0] + '–' + (lim[1] < 50 ? lim[1] : '∞') + '），當天不做';
      return res;
    }
    var lvl = side > 0 ? hi : lo, e = (o - lvl) * side > 0 ? o : lvl;
    var stop = e - side * ORB.STOP * atr, tgt = e + side * ORB.TGT * atr;
    res.state = 'open'; res.side = side; res.entry_t = orbHM(t); res.entry = e; res.stop = orbR2(stop); res.target = orbR2(tgt);
    for (var k = j; k < after.length; k++) {
      var q = after[k];
      if (((side > 0 ? q[3] : q[2]) - stop) * side <= 0) {
        res.state = 'closed'; res.exit_t = orbHM(q[0]); res.reason = '停損';
        res.exit = (q[1] - stop) * side <= 0 && k !== j ? q[1] : stop; break;
      }
      if (((side > 0 ? q[2] : q[3]) - tgt) * side >= 0) {
        res.state = 'closed'; res.exit_t = orbHM(q[0]); res.reason = '停利';
        res.exit = (q[1] - tgt) * side >= 0 && k !== j ? q[1] : tgt; break;
      }
    }
    if (res.state === 'open') {
      var last = after[after.length - 1];
      if (tHM(last[0]) >= ORB.CLOSE) { res.state = 'closed'; res.exit_t = orbHM(last[0]); res.exit = last[4]; res.reason = '13:44 收盤平倉'; }
      else if (fin) { res.state = 'closed'; res.exit_t = orbHM(last[0]); res.exit = last[4]; res.reason = orbHM(last[0]) + ' 收盤平倉（結算日）'; }
      else res.last = last[4];
    }
    res.pts = orbR2(((res.state === 'closed' ? res.exit : res.last) - e) * side - ORB.COST);
    res.twd = Math.round(res.pts * ORB.MULT - 2 * ORB.FEE);
    return res;
  }
  res.state = tHM(bars[bars.length - 1][0]) < ORB.CLOSE && !fin ? 'wait' : 'none';
  if (res.state === 'none') res.why = '12:59 前沒有突破區間';
  return res;
}

function orbCompute(res, now) {
  var B = res.sp.bars, T = B[0], H = B[2], L = B[3], C = B[4];
  // 日盤 14 日 ATR（Wilder），只用已收完的日子：key＝交易日
  var atr = [], a = null;
  for (var i = 0; i < T.length; i++) {
    var tr = i === 0 ? H[i] - L[i] : Math.max(H[i] - L[i], Math.abs(H[i] - C[i - 1]), Math.abs(L[i] - C[i - 1]));
    a = a === null ? tr : a + (tr - a) / ORB.N;
    atr.push([tDay(T[i]), a, i + 1]);
  }
  var days = new Map();
  res.sp.m.forEach(function (q) { var d = tDay(q[0]); if (!days.has(d)) days.set(d, []); days.get(d).push(q); });
  var keys = Array.from(days.keys()).sort(function (x, y) { return x - y; }), lastDay = keys[keys.length - 1];
  var out = keys.map(function (d) {
    var prev = null;
    for (var k = atr.length - 1; k >= 0; k--) if (atr[k][0] < d) { prev = atr[k]; break; }
    var bars = days.get(d).slice().sort(function (x, y) { return x[0] - y[0]; });
    return orbRunDay(bars, prev && prev[2] >= ORB.N ? prev[1] : null, d !== lastDay);
  });
  var closed = out.filter(function (r) { return r.state === 'closed'; }).map(function (r) {
    return {date: r.date, side: r.side, entry_t: r.entry_t, entry: r.entry, exit_t: r.exit_t, exit: r.exit, reason: r.reason, pts: r.pts, twd: r.twd};
  });
  return {generated: tFmt(now), now: tFmt(now), source: '試算表', forward_start: ORB.FWD, today: out.length ? out[out.length - 1] : null,
          trades: closed, skipped: out.filter(function (r) { return r.state === 'none'; }).length,
          rules: {long: ORB.LONG, short: [ORB.SHORT[0], null], stop: ORB.STOP, target: ORB.TGT, cost: ORB.COST, mult: ORB.MULT, fee: ORB.FEE}};
}

function orbUpdate(res, now) {
  var D = orbCompute(res, now);
  var sd = sheet(ORB.DATA, true);
  sd.getRange(1, 1).setValue(JSON.stringify(D));
  orbRender(D);
  return D;
}

// 「當沖」分頁：簡單表格（網頁版用 JSON 自己畫）
function orbRender(D) {
  var sh = sheet(ORB.SHEET), t = D.today, rows = [];
  var st = !t || t.date !== D.now.slice(0, 10) ? '還沒開盤' :
    {range: '區間形成中', wait: '等突破', none: '今天不做', closed: '今天已出場', open: t.side > 0 ? '持有多單' : '持有空單'}[t.state];
  rows.push(['開盤區間突破（日盤當沖）', '', '', '', '', '', '', '', '']);
  rows.push(['算於台北 ' + D.generated + '・一天最多一筆、13:44 前一定平倉、不留倉', '', '', '', '', '', '', '', '']);
  rows.push(['', '', '', '', '', '', '', '', '']);
  rows.push(['今天', st, '', '', '', '', '', '', '']);
  if (t && t.date === D.now.slice(0, 10)) {
    rows.push(['區間高點', t.hi != null ? Math.round(t.hi) : '', '區間低點', t.lo != null ? Math.round(t.lo) : '', '區間/ATR', t.ratio != null ? t.ratio : '', '日盤 ATR', t.atr != null ? Math.round(t.atr) : '', '']);
    if (t.side) rows.push(['方向', t.side > 0 ? '多' : '空', '進場', t.entry_t + ' ' + Math.round(t.entry), '停損', Math.round(t.stop), '停利', Math.round(t.target),
                           t.state === 'closed' ? t.exit_t + ' ' + t.reason + ' ' + Math.round(t.exit) + '，' + Math.round(t.pts) + ' 點' : '目前 ' + Math.round(t.last) + '，' + Math.round(t.pts) + ' 點']);
    if (t.why) rows.push([t.why, '', '', '', '', '', '', '', '']);
  }
  function block(title, list) {
    rows.push(['', '', '', '', '', '', '', '', '']);
    var p = 0, w = 0;
    list.forEach(function (r) { p += r.pts; if (r.pts > 0) w++; });
    rows.push([title + '：' + list.length + ' 筆、勝 ' + w + ' 筆、合計 ' + Math.round(p) + ' 點', '', '', '', '', '', '', '', '']);
    rows.push(['日期', '方向', '進場', '價格', '出場', '價格', '原因', '點數', '微台(元)']);
    list.slice().reverse().forEach(function (r) {
      rows.push([r.date, r.side > 0 ? '多' : '空', r.entry_t, Math.round(r.entry), r.exit_t, Math.round(r.exit), r.reason, Math.round(r.pts), r.twd]);
    });
  }
  block('前測（' + D.forward_start + ' 起）', D.trades.filter(function (r) { return r.date >= D.forward_start; }));
  block('1 分K 回測', D.trades.filter(function (r) { return r.date < D.forward_start; }));
  sh.clearContents();
  if (sh.getMaxRows() < rows.length) sh.insertRowsAfter(sh.getMaxRows(), rows.length - sh.getMaxRows());
  if (sh.getMaxColumns() < 9) sh.insertColumnsAfter(sh.getMaxColumns(), 9 - sh.getMaxColumns());
  sh.getRange(1, 1, rows.length, 9).setNumberFormat('@').setValues(rows.map(function (r) { return r.map(String); }));
  sh.getRange(1, 1).setFontSize(14).setFontWeight('bold');
}
