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
    res.brkBars = buildBars(input.files, 30);   // 走勢圖用
    res.brk30 = brkSummary(res.brkBars, buildBars(input.files, 1), input.now, res.lastC, p ? +p : null);
  } catch (e) { console.log('30 分K 突破計算失敗：' + e.message + '\n' + e.stack); }
  return res;
};
var __brkOrigRenderTrades = renderTrades;
renderTrades = function (d, res, now) {
  var r = __brkOrigRenderTrades.apply(this, arguments);
  try { if (res.brk30) brkSave(res.brk30, res.brkBars); } catch (e) { console.log('30 分K 突破存檔失敗：' + e.message + '\n' + e.stack); }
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
// 網頁走勢圖：近 120 根的收盤、前 16 根高低；on＝持倉進場那根在圖上的位置（沒持倉或不在圖上是 -1）
function brkChart(b, pos) {
  var o = {t: [], c: [], hi: [], lo: [], on: -1}, n = b[0].length;
  for (var i = Math.max(BRK.N, n - 120); i < n; i++) {
    if (pos && o.on < 0 && b[0][i] >= pos.entry_t) o.on = o.t.length;
    o.t.push(tFmt(b[0][i]).slice(5)); o.c.push(pyRound(b[4][i])); o.hi.push(pyRound(brkLevel(b, i, 1))); o.lo.push(pyRound(brkLevel(b, i, -1)));
  }
  return o;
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
          pos: pos, sig: sig, checks: brkChecks(b, atr, i), events: events, chart: brkChart(b, res.pos),
          trades: trades.map(function (y) { return brkRow(y, lastC); })};
}

function brkSave(D, bars) {
  var s = JSON.stringify(D), parts = [];
  for (var k = 0; k < s.length; k += BRK.CHUNK) parts.push(["'" + s.slice(k, k + BRK.CHUNK)]);   // 前面的 ' 讓試算表一律當文字
  var sd = sheet(BRK.DATA, true);
  sd.clearContents();
  sd.getRange(1, 1, parts.length, 1).setValues(parts);
  if (!sd.isSheetHidden()) sd.hideSheet();
  brkRender(D, bars);
}
// web.gs 用：把分格的 JSON 接回來
function brkLoad() {
  var sd = SpreadsheetApp.getActive().getSheetByName(BRK.DATA);
  if (!sd || sd.getLastRow() < 1) return null;
  return JSON.parse(sd.getRange(1, 1, sd.getLastRow(), 1).getValues().map(function (r) { return r[0]; }).join('') || 'null');
}

// 「30分突破」分頁：版面、顏色跟「總覽」一致（pro.gs 的 PRO）。整頁先排成陣列再一次寫入，更新才不會慢。
// 欄位：A、N 是邊界，B～M 十二欄；走勢圖資料放在隱藏的 T～Y 欄。
function brkRender(D, bars) {
  var W = 14, NB = 120, p = D.pos, s = D.sig, last = bars[bars.length - 1][4];
  var side = p ? (p.side === '多' ? 1 : -1) : 0, V = [], S = [], merges = [], across = [], boxes = [], lines = [], heights = {};
  function col(x) { return x > 0 ? PRO.RED : x < 0 ? PRO.GRN : PRO.NAVY; }
  function n0(x, plus) { return fnum(x, 0, plus); }
  function row(r) {
    while (V.length < r) {
      V.push(new Array(W).fill(''));
      S.push(Array.from({length: W}, function () { return {bg: '#ffffff', color: PRO.NAVY, size: 9, bold: 'normal', align: 'left', fmt: '@'}; }));
    }
  }
  // 寫一格（c1～c2 合併）：字串一律當文字，才不會被試算表猜成日期
  function put(r, c1, c2, v, o) {
    o = o || {}; row(r);
    V[r - 1][c1 - 1] = v;
    for (var c = c1; c <= c2; c++) {
      var q = S[r - 1][c - 1];
      if (o.bg) q.bg = o.bg;
      if (o.color) q.color = o.color;
      if (o.size) q.size = o.size;
      if (o.bold) q.bold = 'bold';
      if (o.align) q.align = o.align;
      if (typeof v === 'number') q.fmt = o.fmt || '#,##0';
    }
    if (c2 > c1 && !o.across) merges.push([r, c1, o.rows || 1, c2 - c1 + 1]);
  }
  function fill(r1, r2, c1, c2, bg) { row(r2); for (var r = r1; r <= r2; r++) for (var c = c1; c <= c2; c++) S[r - 1][c - 1].bg = bg; }
  function section(r, c1, c2, t) { fill(r, r, c1, c2, PRO.NAVY2); put(r, c1, c2, '  ' + t, {color: '#ffffff', bold: true, size: 10}); }

  // ---- 標題
  fill(2, 3, 2, 13, PRO.NAVY);
  put(2, 2, 9, '台指期　30 分K 突破', {size: 16, bold: true, color: '#ffffff'});
  put(2, 10, 13, '抓 5～10 小時的趨勢', {color: PRO.SUB, align: 'right'});
  put(3, 2, 13, '資料更新 ' + D.generated + '　｜　最後一根 ' + D.bar + (D.forming ? '（形成中，' + D.bar_end + ' 收）' : '（已收完）'), {color: PRO.SUB});
  heights[2] = 34; heights[3] = 22;

  // ---- 重點卡片
  function card(k, title, big, small, o) {
    var a = 2 + k * 3, b = a + 2, w = o && o.fill;
    fill(5, 8, a, b, w || PRO.BG); boxes.push([5, a, 4, 3]);
    put(5, a, b, title, {color: w ? '#ffffff' : PRO.GREY});
    put(6, a, b, big, {size: 22, bold: true, color: w ? '#ffffff' : (o && o.color), rows: 2});
    put(8, a, b, small, {color: w ? '#ffffff' : PRO.GREY});
  }
  row(8); heights[6] = 24; heights[7] = 24;
  if (p) {
    card(0, '目前部位', side > 0 ? '多單' : '空單', p.entry_t + ' @ ' + n0(p.entry), {fill: side > 0 ? PRO.RED : PRO.GRN});
    card(1, '浮動損益', n0(p.pts, true) + ' 點', '現價 ' + n0(last) + '　每口 ' + n0(p.twd, true) + ' 元', {color: col(p.pts)});
    card(2, p.be ? '停損（已保本）' : '停損', n0(p.stop), '距離 ' + n0(p.to_stop) + ' 點');
    card(3, '停利（3R）', n0(p.target), '距離 ' + n0(p.to_target) + ' 點');
  } else {
    card(0, '目前部位', '空手', s ? '有新訊號' : '等待突破');
    card(1, '最新價', n0(last), 'ATR ' + n0(D.atr) + ' 點');
    card(2, '做多：收盤突破', n0(D.hi), last > D.hi ? '現價已突破 ' + n0(last - D.hi) + ' 點' : '還差 ' + n0(D.hi - last) + ' 點', {color: PRO.RED});
    card(3, '做空：收盤跌破', n0(D.lo), last < D.lo ? '現價已跌破 ' + n0(D.lo - last) + ' 點' : '還差 ' + n0(last - D.lo) + ' 點', {color: PRO.GRN});
  }

  // ---- 左：訊號／部位　右：條件
  section(10, 2, 7, p ? '持倉狀況' : '進場訊號'); section(10, 8, 13, '進場條件（最後一根 K）');
  row(16); boxes.push([11, 2, 6, 6], [11, 8, 6, 6]); heights[11] = 26;
  var L = [], ev = D.events.length ? '上次更新後：' + D.events[D.events.length - 1] : '';
  if (p) {
    var held = Math.max(0, Math.min(BRK.MAX, p.held)), bar = new Array(held + 1).join('■') + new Array(BRK.MAX - held + 1).join('□');
    L.push(p.pending ? ['⚠ 下一根開盤出場' + (D.forming ? '（收K再確認）' : ''), PRO.ACC] : [(side > 0 ? '▲ 多單' : '▼ 空單') + '續抱', col(side)]);
    L.push([p.pending ? '原因：' + p.pending : (p.be ? '已保本，停損在 ' + n0(p.stop) : '收盤到 ' + n0(p.be_at) + ' 就把停損移到保本')]);
    L.push(['初始停損 ' + n0(p.stop0) + '　風險 1R ＝ ' + n0(p.R) + ' 點']);
    L.push([bar, PRO.NAVY2, 12]);
    L.push(['已抱 ' + p.held + ' / ' + BRK.MAX + ' 根，再 ' + Math.max(0, p.left) + ' 根沒碰到就出場']);
  } else if (s) {
    var g = s.side === '多' ? 1 : -1;
    L.push([(g > 0 ? '▲ 做多' : '▼ 做空') + '　' + (D.forming ? '訊號形成中' : '下一根開盤進場'), col(g)]);
    L.push(['進場約 ' + n0(s.entry) + '　停損 ' + n0(s.stop) + '　停利 ' + n0(s.target)]);
    L.push(['風險 1R ＝ ' + n0(s.R) + ' 點，1 口微台約 ' + n0(s.R * BRK.MULT) + ' 元']);
    L.push([D.forming ? '⚠ K 棒還沒收完，' + D.bar_end + ' 收盤才算數' : '訊號 ' + s.at + ' 成立', PRO.ACC]);
  } else {
    L.push(['目前無訊號']);
    L.push([D.forming ? '這根 ' + D.bar_end + ' 收完才判斷' : '等下一根 K']);
    L.push(['可開新倉（K 棒開始時間）：']);
    L.push(['日盤 08:45–12:15、夜盤 ' + D.night]);
  }
  while (L.length < 5) L.push(['']);
  L.push([ev]);
  L.forEach(function (x, i) { put(11 + i, 2, 7, x[0], i ? {color: x[1] || PRO.GREY, size: x[2] || 9} : {size: 13, bold: true, color: x[1]}); });
  put(11, 8, 11, '條件', {bold: true, color: PRO.GREY, bg: PRO.BG});
  put(11, 12, 12, '多', {bold: true, color: PRO.RED, bg: PRO.BG, align: 'center'});
  put(11, 13, 13, '空', {bold: true, color: PRO.GRN, bg: PRO.BG, align: 'center'});
  ['可進場時段', '收盤突破／跌破前 16 根', 'K 棒實體 ≥ 高低差一半', '實體 ≥ 0.5 ATR'].forEach(function (t, i) {
    put(12 + i, 8, 11, t);
    [['多', 12], ['空', 13]].forEach(function (q) {
      var ok = D.checks[q[0]].items[i].ok;
      put(12 + i, q[1], q[1], ok ? '✔' : '✘', {align: 'center', bold: ok, color: ok ? PRO.GRN : '#c0c4cc'});
    });
  });
  lines.push([12, 8, 4, 6]);
  put(16, 8, 13, '四項都打勾才進場；停損 ' + n0(D.checks['多'].R) + ' 點、停利 ' + n0(D.checks['多'].R * BRK.TGT) + ' 點', {color: PRO.GREY});

  // ---- 走勢圖（18～35 列）
  section(18, 2, 13, '近 ' + NB + ' 根 30 分K：收盤與前 ' + BRK.N + ' 根高低點' + (p ? '、停損、停利' : '')); row(36);

  // ---- 績效
  var G = ['前測', '回測'].map(function (k) {
    var a = D.trades.filter(function (x) { return x.phase === k; }), c = a.filter(function (x) { return !x.open; }), eq = 0, pk = 0, dd = 0;
    c.forEach(function (x) { eq += x.twd; pk = Math.max(pk, eq); dd = Math.min(dd, eq - pk); });
    var t = c.map(function (x) { return x.twd; });
    return {all: a, n: c.length, win: c.filter(function (x) { return x.r > 0.1; }).length, r: pySum(c.map(function (x) { return x.r; })), twd: eq, dd: dd,
            best: c.length ? Math.max.apply(null, t) : 0, worst: c.length ? Math.min.apply(null, t) : 0};
  });
  section(37, 2, 13, '績效（1 口微台，已出場）');
  put(38, 2, 5, '項目', {bold: true, color: PRO.GREY, bg: PRO.BG});
  put(38, 6, 9, '前測（' + D.forward_start.slice(5, 10) + ' 夜盤起）', {bold: true, color: PRO.GREY, bg: PRO.BG, align: 'right'});
  put(38, 10, 13, '回測（偏樂觀，僅供參考）', {bold: true, color: PRO.GREY, bg: PRO.BG, align: 'right'});
  [['筆數', function (g) { return [g.n + ' 筆']; }],
   ['勝率', function (g) { return [g.n ? Math.round(g.win / g.n * 100) + '%（賺 ' + g.win + ' 筆）' : '—']; }],
   ['合計 R', function (g) { return g.n ? [fnum(g.r, 1, true) + ' R', g.r] : ['—']; }],
   ['合計損益', function (g) { return g.n ? [n0(g.twd, true) + ' 元', g.twd] : ['—']; }],
   ['最大回落', function (g) { return [g.n ? n0(g.dd) + ' 元' : '—']; }],
   ['單筆最好／最差', function (g) { return [g.n ? n0(g.best, true) + ' ／ ' + n0(g.worst, true) + ' 元' : '—']; }]].forEach(function (q, i) {
    put(39 + i, 2, 5, q[0]);
    G.forEach(function (g, k) { var v = q[1](g); put(39 + i, 6 + k * 4, 9 + k * 4, v[0], {bold: true, align: 'right', color: v.length > 1 ? col(v[1]) : PRO.NAVY}); });
  });
  lines.push([39, 2, 6, 12]);

  // ---- 交易紀錄（新的在上面）
  var r = 46;
  function table(title, list) {
    section(r, 2, 13, title); r++;
    [[2, 3, '進場', 'left'], [4, 4, '方向', 'center'], [5, 5, '進場價', 'right'], [6, 6, '停損', 'right'], [7, 8, '出場', 'center'], [9, 9, '出場價', 'right'],
     [10, 11, '原因', 'center'], [12, 12, 'R', 'right'], [13, 13, '損益(元)', 'right']].forEach(function (h) {
      put(r, h[0], h[1], h[2], {bold: true, color: PRO.GREY, bg: PRO.BG, align: h[3], across: true});
    });
    var r0 = r; r++;
    list.slice().reverse().forEach(function (x, i) {
      var c = x.side === '多' ? PRO.RED : PRO.GRN, u = {across: true, color: x.open ? PRO.ACC : PRO.NAVY}, num = {align: 'right'};
      fill(r, r, 2, 13, x.open ? '#fff6dd' : i % 2 ? '#fafbfd' : '#ffffff');
      put(r, 2, 3, x.entry_t, u);
      put(r, 4, 4, x.side, {bold: true, color: c, align: 'center'});
      put(r, 5, 5, x.entry, num); put(r, 6, 6, x.open ? x.stop : x.stop0, num);
      put(r, 7, 8, x.open ? '持倉中' : x.exit_t, {across: true, color: u.color, align: 'center'});
      put(r, 9, 9, x.open ? '' : x.exit, num);
      put(r, 10, 11, x.why, {across: true, color: PRO.GREY, align: 'center'});
      put(r, 12, 12, x.r, {align: 'right', bold: true, color: col(x.twd), fmt: '+0.00;-0.00;0.00'});
      put(r, 13, 13, x.twd, {align: 'right', bold: true, color: col(x.twd), fmt: '+#,##0;-#,##0;0'});
      r++;
    });
    if (!list.length) { put(r, 2, 13, '還沒有交易', {color: PRO.GREY}); r++; }
    else [2, 7, 10].forEach(function (c) { across.push([r0, c, r - r0, 2]); });
    lines.push([r0, 2, r - r0, 12]);
    r++;
  }
  table('前測紀錄（' + D.forward_start.slice(0, 10) + ' 夜盤起）', G[0].all);
  table('回測紀錄（規則就是用這段挑的，數字會偏樂觀）', G[1].all);
  put(r, 2, 13, '規則：30 分K 收盤突破前 16 根高低點、實體夠大，下一根開盤進場；停損 2 ATR，收盤賺 1R 移到保本，賺 3R 停利，最多抱 20 根（10 小時）。金額已扣手續費，未扣滑價。',
      {size: 8, color: '#a0a7b4', rows: 2});
  row(r + 1);

  // ---- 寫進試算表
  var sh = sheet(BRK.SHEET), R = V.length, i, bd = SpreadsheetApp.BorderStyle;
  if (sh.getMaxRows() < R) sh.insertRowsAfter(sh.getMaxRows(), R - sh.getMaxRows());
  if (sh.getMaxColumns() < 25) sh.insertColumnsAfter(sh.getMaxColumns(), 25 - sh.getMaxColumns());
  sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns()).breakApart().clear();
  function m(k) { return S.map(function (a) { return a.map(function (q) { return q[k]; }); }); }
  sh.getRange(1, 1, R, W).setNumberFormats(m('fmt')).setValues(V).setBackgrounds(m('bg')).setFontColors(m('color')).setFontSizes(m('size'))
    .setFontWeights(m('bold')).setHorizontalAlignments(m('align')).setVerticalAlignment('middle').setFontFamily(FONT);
  merges.forEach(function (q) { sh.getRange(q[0], q[1], q[2], q[3]).merge(); });
  across.forEach(function (q) { sh.getRange(q[0], q[1], q[2], q[3]).mergeAcross(); });
  boxes.forEach(function (q) { sh.getRange(q[0], q[1], q[2], q[3]).setBorder(true, true, true, true, false, false, PRO.BD, bd.SOLID); });
  lines.forEach(function (q) { sh.getRange(q[0], q[1], q[2], q[3]).setBorder(null, null, true, null, null, true, PRO.BD, bd.DOTTED); });
  sh.getRange(r, 2).setWrap(true).setVerticalAlignment('top');
  for (i in heights) sh.setRowHeight(+i, heights[i]);
  sh.setColumnWidth(1, 16); sh.setColumnWidths(2, 12, 74); sh.setColumnWidth(W, 16);
  sh.setHiddenGridlines(true); sh.setFrozenRows(3); sh.setTabColor(PRO.ACC);

  // ---- 走勢圖
  var from = Math.max(BRK.N, bars.length - NB), X = [['時間', '收盤', '前16根高', '前16根低'].concat(p ? ['停損', '停利'] : [])], vals = [], on = false;
  for (i = from; i < bars.length; i++) {   // 時間只標每 20 根一次，其餘留空，不然試算表會把標籤擠成直的
    var hi = -Infinity, lo = Infinity;
    for (var k = i - BRK.N; k < i; k++) { hi = Math.max(hi, bars[k][2]); lo = Math.min(lo, bars[k][3]); }
    if (p && tFmt(bars[i][0]).slice(5) === p.entry_t) on = true;
    X.push([(i - from) % 20 ? '' : tFmt(bars[i][0]).slice(5), bars[i][4], hi, lo].concat(p ? [on ? p.stop : '', on ? p.target : ''] : []));
    vals.push(bars[i][4], hi, lo); if (on) vals.push(p.stop, p.target);
  }
  sh.getRange(1, 20, X.length, 1).setNumberFormat('@');
  var data = sh.getRange(1, 20, X.length, X[0].length).setValues(X), ch = sh.getCharts(), b;
  sh.hideColumns(20, 6);
  b = (ch.length ? ch[0].modify() : sh.newChart()).clearRanges().addRange(data)
    .setChartType(Charts.ChartType.LINE).setNumHeaders(1).setPosition(19, 2, 0, 4)
    .setOption('width', 898).setOption('height', 350).setOption('legend', {position: 'bottom'})
    .setOption('vAxes', {0: {viewWindow: {min: Math.floor(Math.min.apply(null, vals) / 200) * 200 - 200, max: Math.ceil(Math.max.apply(null, vals) / 200) * 200 + 200},
                             format: '#,##0', gridlines: {color: '#e5e8ee'}}})
    .setOption('hAxis', {showTextEvery: 20, slantedText: false})
    .setOption('series', {0: {color: PRO.NAVY, lineWidth: 2}, 1: {color: '#e8a39a', lineWidth: 1.5}, 2: {color: '#93c9b0', lineWidth: 1.5},
                          3: {color: PRO.ACC, lineWidth: 2, lineDashStyle: [6, 4]}, 4: {color: '#2f5fd0', lineWidth: 2, lineDashStyle: [6, 4]}})
    .setOption('interpolateNulls', false);
  if (ch.length) sh.updateChart(b.build()); else sh.insertChart(b.build());
}
