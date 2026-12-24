// ======================================================================
// 30 分K 突破（2026-12-24 加）：規則跟 GitHub 的 strategy/brk30.py 一樣，跟 v3 並列前測。
//   收盤突破前 16 根高低點（實體 ≥ 高低差一半且 ≥ 0.5 ATR）→ 下一根 30 分K 開盤進場；時段同 v3 限時段；
//   停損 2 ATR、收盤賺 1R 保本、3R 停利（同根都碰到算停損）、滿 20 根下一根開盤出場。
// 不改主程式：computeAll 算完後多算一份，畫完「成交紀錄」後畫「30分突破」分頁，JSON 存隱藏的「資料_30分」A 欄（web.gs 給網頁用）。
// 這個檔案要排在最後（orb.gs 後面）。任何錯誤只記在紀錄，不影響原本更新。
// ======================================================================
var BRK = {SHEET: '30分突破', DATA: '資料_30分', N: 16, BODY_RNG: 0.5, BODY_ATR: 0.5, STOP: 2, BE: 1, TGT: 3, MAX: 20, WARMUP: 130, STEP: 30,
  FWD: '2026-12-24 15:00', COST: 3, MULT: 10, FEE: 25, CHUNK: 40000};   // 一格最多 5 萬字，JSON 太長就往下分格存

var __brkOrigComputeAll = computeAll;
computeAll = function (input) {
  var res = __brkOrigComputeAll.apply(this, arguments);
  try {
    var p = getProp('prevGen');
    res.brk30 = brkSummary(buildBars(input.files, 30), buildBars(input.files, 1), input.now, res.lastC, p ? +p : null);
  } catch (e) { console.log('30 分K 突破計算失敗：' + e.message + '\n' + e.stack); }
  return res;
};
var __brkOrigRenderTrades = renderTrades;
renderTrades = function (d, res, now) {
  var r = __brkOrigRenderTrades.apply(this, arguments);
  try { if (res.brk30) brkSave(res.brk30); } catch (e) { console.log('30 分K 突破存檔失敗：' + e.message + '\n' + e.stack); }
  return r;
};

function brkAllowed(t) { return txRevised(t) || txRevised(t - BRK.STEP); }
function brkLevel(b, i, side) {
  var w = (side > 0 ? b[2] : b[3]).slice(i - BRK.N, i);
  return side > 0 ? Math.max.apply(null, w) : Math.min.apply(null, w);
}
function brkSignal(b, atr, i) {
  for (var q = 0; q < 2; q++) {
    var s = q ? -1 : 1, body = (b[4][i] - b[1][i]) * s;
    if (body <= 0 || body < BRK.BODY_RNG * (b[2][i] - b[3][i]) || body < BRK.BODY_ATR * atr[i - 1]) continue;
    if ((b[4][i] - brkLevel(b, i, s)) * s > 0) return s;
  }
  return 0;
}
function brkRun(b, ind) {
  var T = b[0], O = b[1], H = b[2], L = b[3], C = b[4], atr = ind.ATR, n = C.length, out = [], i = BRK.WARMUP;
  while (i < n - 1) {
    var side = brkAllowed(T[i]) ? brkSignal(b, atr, i) : 0;
    if (!side) { i++; continue; }
    var e = O[i + 1], R = BRK.STOP * atr[i], stop0 = e - R * side, stop = stop0, target = e + BRK.TGT * R * side;
    var be = false, open = false, j = i + 1, px, why, gap;
    while (true) {
      var worst = side > 0 ? L[j] : H[j], best = side > 0 ? H[j] : L[j];
      if ((worst - stop) * side <= 0) {
        gap = (O[j] - stop) * side <= 0; px = gap ? O[j] : stop;
        why = (be ? '保本停損' : '初始停損') + (pyRound(px) !== pyRound(stop) ? '（跳空成交）' : ''); break;
      }
      if ((best - target) * side >= 0) {
        gap = (O[j] - target) * side > 0; px = gap ? O[j] : target;
        why = '3R 停利' + (pyRound(px) !== pyRound(target) ? '（跳空成交）' : ''); break;
      }
      if (!be && (C[j] - e) * side >= BRK.BE * R) { be = true; stop = e + BRK.COST * side; }
      if (j + 1 >= n) { px = C[j]; why = ''; open = true; break; }
      if (j - i >= BRK.MAX) { j++; px = O[j]; why = '滿 ' + BRK.MAX + ' 根出場'; break; }
      j++;
    }
    out.push({t: T[i], side: side, kind: '突破', R: R, r: ((px - e) * side - BRK.COST) / R, bars: j - i, entry: e, entry_t: T[i + 1],
              stop0: stop0, stop: stop, target: target, exit_t: T[j], exit: px, open: open, be: be, why: why});
    i = j;
  }
  return out;
}
function brkRefine(trades, m) {
  var mT = m.map(function (r) { return r[0]; });
  trades.forEach(function (x) {
    if (x.open || x.why.indexOf('滿') === 0) return;
    var tgt = x.why.indexOf('3R') === 0, px = tgt ? x.target : x.stop, up = (x.side > 0) === tgt, end = x.exit_t + BRK.STEP;
    for (var k = lowerBound(mT, x.exit_t); k < m.length && mT[k] < end; k++)
      if (up ? m[k][2] >= px : m[k][3] <= px) { x.exit_t = mT[k]; break; }
  });
  return trades;
}
function brkRow(x, lastC) {
  if (x.open) x = Object.assign({}, x, {r: ((lastC - x.entry) * x.side - BRK.COST) / x.R});
  return {side: x.side > 0 ? '多' : '空', kind: x.kind, entry_t: tFmt(x.entry_t), entry: pyRound(x.entry), stop0: pyRound(x.stop0),
          stop: pyRound(x.stop), target: pyRound(x.target), exit_t: x.open ? '' : tFmt(x.exit_t), exit: x.open ? '' : pyRound(x.exit),
          why: x.why, pts: pyRound(x.r * x.R + BRK.COST), r: pyRoundN(x.r, 2),
          twd: pyRound((x.r * x.R + BRK.COST) * BRK.MULT - (x.open ? BRK.FEE : 2 * BRK.FEE)), open: x.open,
          phase: tFmt(x.t) >= BRK.FWD ? '前測' : '回測'};
}
function brkChecks(b, atr, i) {
  var T = b[0], O = b[1], H = b[2], L = b[3], C = b[4], out = {};
  [[1, '多'], [-1, '空']].forEach(function (q) {
    var s = q[0], body = (C[i] - O[i]) * s, rng = H[i] - L[i], lv = brkLevel(b, i, s), R = BRK.STOP * atr[i];
    out[q[1]] = {items: [
      ck('可進場時段', brkAllowed(T[i]), tFmt(T[i]).slice(11) + ' 這根'),
      ck('收盤' + (s > 0 ? '突破前 16 根最高' : '跌破前 16 根最低'), (C[i] - lv) * s > 0, fnum(lv, 0)),
      ck((s > 0 ? '紅' : '黑') + 'K 實體 ≥ 高低差一半', body > 0 && body >= BRK.BODY_RNG * rng, '實體 ' + fnum(C[i] - O[i], 0, true) + '、高低差 ' + fnum(rng, 0)),
      ck('實體 ≥ 0.5 ATR', body >= BRK.BODY_ATR * atr[i - 1], '需 ' + fnum(BRK.BODY_ATR * atr[i - 1], 0) + ' 點')],
      stop: pyRound(C[i] - R * s), target: pyRound(C[i] + BRK.TGT * R * s), R: pyRound(R)};
  });
  return out;
}
// rows、m1：buildBars 的 30 分K、1 分K
function brkSummary(rows, m1, now, lastC, prevGen) {
  var b = [0, 1, 2, 3, 4].map(function (k) { return rows.map(function (r) { return r[k]; }); });
  var res = evaluate(b, brkRun, BRK.STEP), atr = res.ind.ATR, i = b[0].length - 1, end = b[0][i] + BRK.STEP;
  var trades = brkRefine(res.trades, m1), x = res.pos, pos = null, sig = null, events = [];
  function md(t) { return tFmt(t).slice(5); }
  if (x) {
    var pts = (lastC - x.entry) * x.side, held = x.bars - (now < end ? 1 : 0);
    pos = {side: x.side > 0 ? '多' : '空', entry_t: md(x.entry_t), entry: pyRound(x.entry), stop0: pyRound(x.stop0), stop: pyRound(x.stop),
           target: pyRound(x.target), R: pyRound(x.R), be: x.be, be_at: pyRound(x.entry + BRK.BE * x.R * x.side), pts: pyRound(pts),
           twd: pyRound(pts * BRK.MULT - BRK.FEE), to_stop: pyRound((lastC - x.stop) * x.side), to_target: pyRound((x.target - lastC) * x.side),
           held: held, left: BRK.MAX - held, pending: res.pending_exit ? res.pending_exit.why : ''};
  }
  x = res.sig;
  if (x) {
    var at = x.t + BRK.STEP;
    sig = {side: x.side > 0 ? '多' : '空', entry: pyRound(x.entry), stop: pyRound(x.stop0), target: pyRound(x.target), R: pyRound(x.R),
           at: md(at), lag: Math.max(0, now - at)};
  }
  if (prevGen !== null) trades.forEach(function (y) {
    var side = y.side > 0 ? '多' : '空';
    if (y.entry_t > prevGen) events.push(md(y.entry_t) + ' ' + side + '單進場 ' + fnum(y.entry, 0));
    if (!y.open && y.exit_t > prevGen) events.push(md(y.exit_t) + ' ' + side + '單出場 ' + fnum(y.exit, 0) + '（' + y.why + '）');
  });
  return {generated: tFmt(now), source: '試算表', forward_start: BRK.FWD, night: usDst(now) ? '21:00–23:30' : '22:00–00:30',
          bar: md(b[0][i]), bar_end: tFmt(end).slice(11), forming: now < end, atr: pyRound(atr[i]), hi: pyRound(brkLevel(b, i, 1)), lo: pyRound(brkLevel(b, i, -1)),
          pos: pos, sig: sig, checks: brkChecks(b, atr, i), events: events, trades: trades.map(function (y) { return brkRow(y, lastC); })};
}

function brkSave(D) {
  var s = JSON.stringify(D), parts = [];
  for (var k = 0; k < s.length; k += BRK.CHUNK) parts.push(["'" + s.slice(k, k + BRK.CHUNK)]);   // 前面的 ' 讓試算表一律當文字
  var sd = sheet(BRK.DATA, true);
  sd.clearContents();
  sd.getRange(1, 1, parts.length, 1).setValues(parts);
  if (!sd.isSheetHidden()) sd.hideSheet();
  brkRender(D);
}
// web.gs 用：把分格的 JSON 接回來
function brkLoad() {
  var sd = SpreadsheetApp.getActive().getSheetByName(BRK.DATA);
  if (!sd || sd.getLastRow() < 1) return null;
  return JSON.parse(sd.getRange(1, 1, sd.getLastRow(), 1).getValues().map(function (r) { return r[0]; }).join('') || 'null');
}

// 「30分突破」分頁：簡單表格（網頁版用 JSON 自己畫）
function brkRender(D) {
  var W = 9, rows = [], p = D.pos, s = D.sig;
  function add(a) { while (a.length < W) a.push(''); rows.push(a); }
  add(['30 分K 突破', p ? '持' + p.side + '單' : '空手']);
  add(['算於台北 ' + D.generated + '・最後一根 30 分K ' + D.bar + (D.forming ? ' 形成中（' + D.bar_end + ' 收）' : ' 已收完')]);
  add(['日盤 08:45–12:15、夜盤 ' + D.night + ' 開始的 K 才開新倉；停損 2 ATR、賺 1R 保本、3R 停利、最多抱 20 根']);
  D.events.forEach(function (e) { add(['上次更新之後：' + e]); });
  if (s) add([(D.forming ? '形成中：若以現價收K' : '訊號 ' + s.at + ' 成立') + '，做' + s.side + ' → 下一根開盤進場', '', '', '參考價', s.entry, '停損', s.stop, '停利', s.target]);
  if (p) {
    if (p.pending) add(['⚠ ' + p.pending + '：下一根 K 開盤出場' + (D.forming ? '（收K時再確認）' : '')]);
    add(['進場', p.entry_t, p.entry, '目前停損', p.stop, '停利', p.target, '未實現點', p.pts]);
    add([(p.be ? '已保本' : '收盤到 ' + p.be_at + ' 就保本') + '；已抱 ' + p.held + ' 根，再 ' + Math.max(0, p.left) + ' 根沒碰到停損停利就出場']);
  }
  add(['前 16 根最高', D.hi, '最低', D.lo, 'ATR', D.atr]);
  [['前測（' + D.forward_start.slice(0, 10) + ' 夜盤起）', '前測'], ['前測開始前的回測（規則就是用這段挑的，會偏樂觀）', '回測']].forEach(function (g) {
    var list = D.trades.filter(function (x) { return x.phase === g[1]; }), closed = list.filter(function (x) { return !x.open; });
    add([]);
    add([g[0] + '：已出場 ' + closed.length + ' 筆、賺 ' + closed.filter(function (x) { return x.r > 0.1; }).length + ' 筆、合計 ' +
         fnum(pySum(closed.map(function (x) { return x.r; })), 1, true) + 'R']);
    add(['進場', '方向', '進場價', '初始停損', '出場', '出場價', '原因', 'R', '微台(元)']);
    list.slice().reverse().forEach(function (x) {
      add([x.entry_t, x.side, x.entry, x.stop0, x.open ? '持倉中' : x.exit_t, x.exit, x.why, x.r, x.twd]);
    });
  });
  var sh = sheet(BRK.SHEET);
  sh.clearContents();
  if (sh.getMaxRows() < rows.length) sh.insertRowsAfter(sh.getMaxRows(), rows.length - sh.getMaxRows());
  if (sh.getMaxColumns() < W) sh.insertColumnsAfter(sh.getMaxColumns(), W - sh.getMaxColumns());
  sh.getRange(1, 1, rows.length, W).setValues(rows);
}
