// ======================================================================
// 視覺化儀表板（2027-01-01 加）：把網頁「即時訊號」的儀表板搬進試算表，分成
//   總覽／v3／30分K／當沖／週選 五個分頁，版面、顏色、用字跟 docs/dash.js 一致。
// 資料全部讀前面幾支程式存好的隱藏分頁（資料_儀表板、資料_30分、資料_當沖、資料_週選），不抓網路、不重算。
// 走勢圖的資料放在隱藏的「資料_圖表」，圖只在座標範圍變了才重建，平常更新只換數字。
// 圖的外框只有 Sheets API 能拿掉：專案加了「服務 → Google Sheets API」就會自動去框，沒加只是圖多一圈灰框（目前沒加）。
// 這個檔案要排在最後（dash.gs 後面）。任何錯誤只記在紀錄，不影響原本更新。
// ======================================================================
var BD = {DATA: '資料_圖表', VER: 1, W: 27, ROWS: 320,
  TABS: [['all', '總覽'], ['v3', 'v3'], ['brk', '30分K'], ['orb', '當沖'], ['opt', '週選']],
  // 每張圖在「資料_圖表」的起始欄
  COL: {v3: 1, brk: 15, orb: 29, opt: 43, eq: 57},
  HEAD: '#15171a', HMUT: '#a4aab2', BG: '#e9eaec', CARD: '#ffffff', INK: '#17191c', MUT: '#5b6068', LINE: '#dcdee2', TRACK: '#dfe2e6',
  UP: '#c2321f', DN: '#1c7a4f', HUP: '#ff7a66', HDN: '#4fc78d', SL: '#9a6200', WARN: '#fdf0d5', EDIT: '#fff6dd',
  S: [['v3', 'v3 限時段', '#257de0', '#a8cbf3'], ['v3all', 'v3 不限時段', '#f47230', '#fbc7ab'], ['brk', '30 分K 突破', '#00b894', '#94dfcf'], ['orb', '當沖', '#6a4ce2', '#c3b8f4']],
  SINCE: {v3: '11/9', v3all: '11/9', brk: '12/24', orb: '12/15'}};

// 這五個分頁取代了 pro.gs「總覽」、brk30.gs「30分突破」、orb.gs「當沖」的舊畫面（舊分頁改名「舊・…」後隱藏）。
// 那些檔案算資料的部分照舊，只有畫面不再畫。要看回舊畫面：刪掉下面這行，再把舊分頁的名稱改回來。
renderPro = brkRender = orbRender = function () {};

var __bdOrigRenderTrades = renderTrades;
renderTrades = function (d, res, now) {
  var r = __bdOrigRenderTrades.apply(this, arguments);
  try { boardRender(now); } catch (e) { console.log('儀表板分頁失敗：' + e.message + '\n' + e.stack); }
  return r;
};

// 手動重畫全部（版面壞掉、圖被刪掉時用）
function boardRedraw() {
  var lock = LockService.getDocumentLock();
  lock.waitLock(60000);          // 等自動更新跑完
  try {
    props().deleteProperty('bd_sig');
    BD.TABS.forEach(function (t) { var sh = bdSheet(t[0]); sh.getCharts().forEach(function (c) { sh.removeChart(c); }); });
    boardRender();
  } finally { lock.releaseLock(); }
}
function boardRender(now, only) {
  var M = bdModel(now), pages = {all: bdAll, v3: bdV3, brk: bdBrk, orb: bdOrb, opt: bdOpt}, sig = JSON.parse(getProp('bd_sig') || '{}');
  M.gid = {};
  BD.TABS.forEach(function (t) { M.gid[t[0]] = bdSheet(t[0]).getSheetId(); });
  bdData(M, only);
  BD.TABS.forEach(function (t) {
    if (only && t[0] !== only) return;
    try { pages[t[0]](M, bdPage(M, t[0])).flush(sig); } catch (e) { console.log('儀表板「' + t[1] + '」失敗：' + e.message + '\n' + e.stack); }
  });
  setProp('bd_sig', JSON.stringify(sig));
}
function bdSheet(k) {
  var i = BD.TABS.findIndex(function (t) { return t[0] === k; }), ss = SpreadsheetApp.getActive(), name = BD.TABS[i][1], sh = ss.getSheetByName(name);
  if (!sh) { sh = ss.insertSheet(name, i); sh.setTabColor(BD.HEAD); }
  return sh;
}

// ---------- 總覽「累計損益」的期間：黃色格子改了就馬上重算（手機也可以） ----------
function onEdit(e) {
  try {
    var sh = e.range.getSheet(), c = JSON.parse(getProp('bd_ctl') || 'null');
    if (!c || sh.getName() !== '總覽' || e.range.getRow() !== c.r) return;
    var v = sh.getRange(c.r, 1, 1, BD.W).getValues()[0], g = bdRange(), k = e.range.getColumn();
    var iso = function (x) { return x instanceof Date ? Utilities.formatDate(x, 'Asia/Taipei', 'yyyy-MM-dd') : ''; };
    if (k === c.mode) g.on = v[c.mode - 1] !== '當月';
    else if (k === c.a) { g.on = true; g.a = iso(v[c.a - 1]); }
    else if (k === c.b) { g.on = true; g.b = iso(v[c.b - 1]); }
    else return;
    if (g.b >= tFmt(nowTpe()).slice(0, 10)) g.b = '';      // 選到今天＝之後每天都算到最新
    setProp('bd_range', JSON.stringify(g));
    boardRender(null, 'all');
  } catch (err) { console.log('改期間失敗：' + err.message + '\n' + err.stack); }
}
function bdRange() { return JSON.parse(getProp('bd_range') || '{"on":false,"a":"","b":""}'); }

// ---------- 資料 ----------
function bdModel(now) {
  var ss = SpreadsheetApp.getActive(), D = dashLoad(), b = brkLoad(), so = ss.getSheetByName('資料_當沖'), P = proParams();
  var o = (so && JSON.parse(so.getRange(1, 1).getValue() || 'null')) || {trades: []};
  var up = now ? tFmt(now) : o.generated, M = {D: D, v3: D.v3, v3all: D.v3all, brk: b, orb: o, ch: D.charts || {}, price: D.last_price, up: up, tr: [], pos: {}};
  M.session = sessionState(tMk(+up.slice(0, 4), +up.slice(5, 7), +up.slice(8, 10), +up.slice(11, 13), +up.slice(14, 16)));
  function row(k) {
    return function (x) { return {k: k, fw: x.phase === '前測', t0: x.entry_t, t1: x.exit_t, side: x.side, entry: x.entry, exit: x.exit, R: x.r, twd: x.twd, pts: x.pts, why: x.why, open: x.open}; };
  }
  ['v3', 'v3all'].forEach(function (k) {
    if (!M[k]) return;
    M.tr = M.tr.concat(M[k].record.backtest.concat(M[k].record.forward).map(row(k)));
    if (M[k].pos) M.pos[k] = M[k].pos;
  });
  if (b) { M.tr = M.tr.concat(b.trades.map(row('brk'))); if (b.pos) M.pos.brk = b.pos; }
  M.tr = M.tr.concat(o.trades.map(function (x) {
    return {k: 'orb', fw: x.date >= o.forward_start, t0: x.date + ' ' + x.entry_t, t1: x.date + ' ' + x.exit_t, side: x.side > 0 ? '多' : '空', entry: x.entry, exit: x.exit, R: null, twd: x.twd, pts: x.pts, why: x.reason, open: false};
  }));
  var t = o.today;
  if (t && t.state === 'open') M.pos.orb = {side: t.side > 0 ? '多' : '空', entry: t.entry, stop: t.stop, target: t.target, pts: t.pts, twd: t.twd};
  M.day = t && t.date === up.slice(0, 10) ? '今天' : t ? bdMD(t.date) : '今天';
  // 週選：權利金照「參數」分頁
  M.prem = OPT.TARGETS.reduce(function (a, x) { return Math.abs(x - P.prem) < Math.abs(a - P.prem) ? x : a; }, OPT.TARGETS[0]);
  M.lots = P.lots;
  M.opts = (optLoad() || []).filter(function (x) { return (x.target || 30) === M.prem; });
  M.opt = M.opts[M.opts.length - 1];
  return M;
}
function bdMD(s) { return +s.slice(5, 7) + '/' + (+s.slice(8, 10)) + s.slice(10); }        // '2026-12-31 10:45' → '12/31 10:45'
function bdN(x) { return fnum(x, 0).replace('-', '−'); }
function bdSg(x) { return (x < 0 ? '−' : '+') + fnum(Math.abs(x), 0); }
function bdCol(x) { return x > 0 ? BD.UP : x < 0 ? BD.DN : BD.INK; }
function bdSide(s) { return s === '多' ? BD.UP : s === '空' ? BD.DN : BD.MUT; }
function bdNear(c) {          // 某一邊離進場最近的那條路
  if (c.items) return {list: c.items, name: ''};
  var f = ['突破', '拉回'].map(function (k) { var l = c.common.concat(c[k]); return {list: l, name: k, miss: l.filter(function (i) { return !i.ok; }).length}; });
  return f[0].miss < f[1].miss ? f[0] : f[1];
}
function bdWait(ch) {
  var o = null;
  ['多', '空'].forEach(function (s) {
    if (!ch[s]) return;
    var q = bdNear(ch[s]).list.filter(function (i) { return !i.ok; });
    if (!o || q.length < o.miss.length) o = {side: s, miss: q};
  });
  return !o ? '' : o.miss.length ? '離做' + o.side + '最近，還差 ' + o.miss.length + ' 個條件' + (o.miss.length === 1 ? '：' + o.miss[0].name : '') : '做' + o.side + '條件全到';
}
function bdOptName(o) { return fnum(o.strike, 0) + (o.cp === 'C' ? ' 買權' : ' 賣權'); }
// 每個策略一句話：side 方向、pill 狀態、h 標題（可分段上色）、s 說明
function bdInfo(M, k) {
  var p = M.pos[k], o = {side: p ? p.side : '', pill: p ? '抱' + p.side + '單' : '空手'};
  if (p) {
    o.h = [['抱' + p.side + '單，' + (p.pts < 0 ? '賠 ' : '賺 ')], [bdN(Math.abs(p.pts)) + ' 點', bdCol(p.pts)]];
    o.s = '離停損 ' + bdN(Math.abs(M.price - p.stop)) + ' 點' + (p.target ? '，離停利 ' + bdN(Math.abs(p.target - M.price)) + ' 點' : '');
    return o;
  }
  if (k === 'orb') {
    var t = M.orb.today || {}, r = t.rng / t.atr, both = r >= 0.5 && r <= 0.8, st = t.state;
    o.pill = {range: '畫區間中', wait: '等突破', none: '沒進場', closed: '已出場'}[st] || '還沒開盤';
    o.h = [[st === 'wait' ? (r >= 0.3 ? '等突破，' + (both ? '多空都可以' : '今天只做空') : '今天不做') : st === 'range' ? '開盤區間還在畫' : st === 'closed' ? M.day + ' 已出場' : st === 'none' ? M.day + ' 沒做' : '還沒開盤']];
    o.s = st === 'wait' ? (r >= 0.3 ? (both ? '離高點 ' + bdN(t.hi - M.price) + ' 點、離低點 ' + bdN(M.price - t.lo) + ' 點' : '離區間低點還有 ' + bdN(M.price - t.lo) + ' 點') : '區間太小，今天不做') :
      t.why || (st === 'closed' ? (t.side > 0 ? '做多 ' : '做空 ') + (t.reason || '') + '，' + bdSg(t.twd) + ' 元' : '09:45 定案後才會進場');
    return o;
  }
  if (k === 'opt') {
    var q = M.opt;
    if (!q) return {side: '', pill: '沒有部位', h: [['還沒有紀錄']], s: ''};
    o.pill = q.closed ? '沒有部位' : '持倉中'; o.side = q.closed ? '' : q.side > 0 ? '多' : '空';
    o.h = [[q.closed ? '沒有部位' : '持有 ' + bdOptName(q)]];
    o.s = (q.closed ? '上一筆 ' + bdOptName(q) + '，' : '') + '買 ' + q.entry + ' 點，最高到 ' + q.peak + ' 點（' + (q.peak / q.entry).toFixed(1) + ' 倍）';
    return o;
  }
  var z = M[k], g = z && z.sig;
  if (g) {
    o.side = z.forming ? '' : g.side; o.pill = z.forming ? '訊號形成中' : '有訊號';
    o.h = [['做' + g.side + (z.forming ? '訊號形成中' : '訊號成立')]];
    o.s = '參考價 ' + bdN(g.entry) + '，停損 ' + bdN(g.stop) + (g.target ? '，停利 ' + bdN(g.target) : '');
    return o;
  }
  o.h = [['空手']]; o.s = z && z.checks ? bdWait(z.checks) : '沒有資料';
  return o;
}
// 訊號、待出場、上次更新後的進出場
function bdAlerts(M, ks) {
  var out = [], v = [];
  function of(k) { var z = M[k]; return z ? JSON.stringify([z.sig, z.pos && z.pos.pending_exit, z.events]) : ''; }
  ks.forEach(function (k) {
    var z = M[k], nm = BD.S.filter(function (s) { return s[0] === k; })[0][1], w = k === 'brk' ? '30 分K' : '60 分K';
    if (!z) return;
    if (ks.indexOf('v3') >= 0 && ks.indexOf('v3all') >= 0 && of('v3') === of('v3all')) { if (k === 'v3all') return; if (k === 'v3') nm = 'v3（兩版）'; }
    var g = z.sig, pe = z.pos && (k === 'brk' ? z.pos.pending && z.pos.pending + '：下一根 K 開盤出場' : z.pos.pending_exit);
    if (g) out.push(nm + '：做' + g.side + (z.forming ? '訊號形成中，' + z.bar_end + ' 收 K 才算數' : '訊號 ' + g.at + ' 成立') + '。下一根 ' + w + ' 開盤進場，參考價 ' + bdN(g.entry) + '、停損 ' + bdN(g.stop) + (g.target ? '、停利 ' + bdN(g.target) : ''));
    if (pe) out.push(nm + '：' + pe + (z.forming ? '（收 K 時再確認）' : ''));
    (z.events || []).forEach(function (x) { out.push(nm + '，上次更新之後：' + x); });
  });
  return out;
}
function bdSum(M, k, r) {     // r＝[起日, 訖日]（依出場日）；沒給就只算前測
  var l = M.tr.filter(function (t) { var e = (t.t1 || M.up).slice(0, 10); return t.k === k && (r ? e >= r[0] && e <= r[1] : t.fw); })
    .sort(function (a, b) { return (a.t1 || '9') < (b.t1 || '9') ? -1 : 1; }), c = 0, pk = 0, dd = 0, w = 0, n = 0;
  l.forEach(function (t) { c += t.twd; pk = Math.max(pk, c); dd = Math.min(dd, c - pk); if (!t.open) { n++; if (k === 'orb' ? t.twd > 0 : t.R > 0.1) w++; } });
  return {l: l, c: c, dd: dd, w: w, n: n, bt: l.filter(function (t) { return !t.fw; }).length, open: l.some(function (t) { return t.open; })};
}
function bdSpan(M) {
  var g = bdRange(), z = M.up.slice(0, 10), f = M.tr.reduce(function (a, t) { var d = (t.t1 || M.up).slice(0, 10); return d < a ? d : a; }, z);
  if (!g.on) return [z.slice(0, 8) + '01', z, false];
  var a = g.a || '2026-11-09', b = g.b || z;
  if (a > b) { var t = a; a = b; b = t; }
  return [a < f ? f : a > z ? z : a, b > z ? z : b < f ? f : b, true];
}

function bdTicks(t) { var o = []; t.forEach(function (s, i) { if (i && s.slice(0, 10) !== t[i - 1].slice(0, 10)) o.push([i, bdMD(s.slice(0, 10))]); }); return o; }
// ---------- 走勢圖資料：全部寫進隱藏的「資料_圖表」，每張圖 14 欄 ----------
function bdData(M, only) {
  var sd = sheet(BD.DATA, true), q = M.ch.v3, b = M.brk && M.brk.chart, o = M.ch.orb, T = M.orb.today || {}, yr = +M.up.slice(0, 4), G = M.g = {};
  if (sd.getMaxColumns() < 72) sd.insertColumnsAfter(sd.getMaxColumns(), 72 - sd.getMaxColumns());
  if (!sd.isSheetHidden()) sd.hideSheet();
  // 第一欄是橫軸文字（滑到圖上會顯示）；W.days：標在圖下面的 [第幾格, 文字]
  function save(k, head, rows, W) {
    var n = rows.length, all = [head].concat(rows), e = head.map(function () { return ''; }), off = W.ax ? 2 * W.ax[0] - W.ax[1] : 0;
    // 整欄空白的線會被試算表略過，後面的線就全部套錯顏色，所以在第一格放一個落在圖外的數字
    for (var c = 1; c < head.length; c++) if (!rows.some(function (x) { return x[c] !== ''; })) rows[0][c] = off;
    while (all.length < BD.ROWS) all.push(e);
    sd.getRange(1, BD.COL[k], BD.ROWS, 1).setNumberFormat('@');
    sd.getRange(1, BD.COL[k], BD.ROWS, head.length).setValues(all);
    G[k] = Object.assign({n: n}, W);
  }
  function range(vs) {
    vs = vs.filter(function (v) { return typeof v === 'number'; });
    var lo = Math.min.apply(null, vs), hi = Math.max.apply(null, vs), st = [1, 2, 5, 10, 20, 50, 100, 200, 250, 500, 1000, 2000, 5000].filter(function (s) { return (hi - lo) / s <= 6; })[0] || 1e4;
    return [Math.floor(lo / st) * st, Math.ceil(hi / st) * st];
  }
  // 收盤線＋灰色範圍＋停損停利＋進出場。欄：時間、範圍下緣、範圍、收盤、停損、停利、做多、做空、現在｜（大圖才畫）線1、線2、出場
  var HEAD = ['時間', '下緣', '範圍', '收盤', '停損', '停利', '做多進場', '做空進場', '現在', 'EMA20', 'EMA60', '出場'];
  function price(k, t, c, lo, hi, l1, l2, p) {
    var n = t.length, days = bdTicks(t), rows = t.map(function (s, i) {
      return [bdMD(s), lo[i], hi[i] - lo[i], c[i], '', '', '', '', i === n - 1 ? c[i] : '', l1 ? l1[i] : '', l2 ? l2[i] : '', ''];
    }), vs = c.concat(lo, hi);
    function at(s) { var i = n - 1; while (i >= 0 && t[i] > s) i--; return i; }
    M.tr.filter(function (z) { return z.k === k && z.t0 >= t[0]; }).forEach(function (z) {
      rows[at(z.t0)][z.side === '多' ? 6 : 7] = z.entry;
      if (!z.open) rows[at(z.t1)][11] = z.exit;
    });
    if (p) {
      var tr = M.tr.filter(function (z) { return z.k === k && z.open; })[0], from = tr ? Math.max(0, at(tr.t0)) : 0;
      if (n - from < 6) from = Math.max(0, n - 6);          // 剛進場也看得到線
      for (var i = from; i < n; i++) if ((n - 1 - i) % 4 < 3) { rows[i][4] = p.stop; if (p.target) rows[i][5] = p.target; }     // 每 4 格空 1 格＝虛線
      vs = vs.concat([p.stop], p.target ? [p.target] : []);
    }
    for (var e = 0; e < 2; e++) rows.push(HEAD.map(function (_, c) { return c ? '' : ' '; }));     // 右邊留一點空
    save(k, HEAD, rows, {ax: range(vs), days: days});
  }
  if (!only) {
    if (q) price('v3', q.t, q.c, q.lo, q.hi, q.E20, q.E60, M.pos.v3 || M.pos.v3all);
    if (b) price('brk', b.t.map(function (s) { return (s > M.up.slice(5) ? yr - 1 : yr) + '-' + s; }), b.c, b.lo, b.hi, null, null, M.pos.brk);
    if (o && o.c.length && T.hi) {
      var at = function (s) { return o.t.indexOf(s); }, i0 = T.entry ? Math.max(0, at(T.entry_t)) : -1, j0 = T.exit_t ? at(T.exit_t) : -1, rows = [];
      for (var i = 0; i < 300; i++) {
        var on = T.state === 'open' && i >= i0 && i % 10 < 7, dash = i % 10 < 7;
        rows.push([Math.floor((525 + i) / 60) + ':' + p2((525 + i) % 60), T.lo, T.hi - T.lo, i < o.c.length ? o.c[i] : '', on ? T.stop : '', on ? T.target : '', i === i0 && T.side > 0 ? T.entry : '', i === i0 && T.side < 0 ? T.entry : '',
                   i === o.c.length - 1 ? o.c[i] : '', dash ? T.hi : '', dash ? T.lo : '', i === j0 ? T.exit : '']);
      }
      save('orb', HEAD.slice(0, 9).concat(['區間高', '區間低', '出場']), rows, {ax: range(o.c.concat([T.hi, T.lo], T.state === 'open' ? [T.stop, T.target] : [])), days: [9, 10, 11, 12, 13].map(function (h) { return [h * 60 - 525, h + ':00']; })});
    }
    var c = M.prem === 30 ? M.ch.opt : M.ch.optP, x = M.opt;
    if (c && x && c.id === x.id && c.k === x.strike + x.cp && c.c.length > 1) {
      var ms = [3, 5, 10].filter(function (m) { return m === 3 || x.peak >= x.entry * m * 0.6; });
      save('opt', ['時間', '權利金', '成本', '3 倍', '5 倍', '10 倍', '現在'], c.t.map(function (s, i) {
        var on = i % 4 < 3;
        return [bdMD(s), c.c[i], on ? x.entry : ''].concat([3, 5, 10].map(function (m) { return on && ms.indexOf(m) >= 0 ? x.entry * m : ''; }), [i === c.c.length - 1 ? c.c[i] : '']);
      }), {ax: [0, range([0, x.peak].concat(ms.map(function (m) { return x.entry * m; })))[1]], days: [[0, bdMD(c.t[0].slice(0, 10))]].concat(bdTicks(c.t))});
    }
  }
  // 累計損益：每天收盤後的累計，前測實線、回測虛線（兩組欄位）
  var r = M.span = bdSpan(M), d0 = dayFromIso(r[0]), d1 = dayFromIso(r[1]), step = Math.max(1, Math.ceil((d1 - d0 + 1) / 200)), days = [d0 - 1];
  M.Z = BD.S.map(function (s) { var z = bdSum(M, s[0], r); z.s = s; return z; });
  for (var d = d0; d <= d1; d += step) days.push(d);
  if (days[days.length - 1] !== d1) days.push(d1);
  var prevF = {}, lab = [], every = Math.max(1, Math.ceil((days.length - 1) / 8)), top = 0, low = 0;
  for (d = days.length - 1; d > 0; d -= every) lab.unshift([d, bdMD(dFmt(days[d]))]);
  save('eq', ['日期'].concat(BD.S.map(function (s) { return s[1]; }), BD.S.map(function (s) { return s[1] + '（回測）'; })), days.map(function (d, i) {
    var iso = dFmt(d), fw = [], bt = [];
    M.Z.forEach(function (z) {
      if (!z.l.length) { fw.push(''); bt.push(''); return; }
      var v = 0, f = z.l[0].fw, k = z.s[0];
      z.l.forEach(function (t) { if ((t.t1 || M.up).slice(0, 10) <= iso) { v += t.twd; f = t.fw; } });
      fw.push(f ? v : ''); bt.push(!f || (i && !prevF[k]) ? v : '');      // 換成前測的第一天兩條都有值，線才接得起來
      prevF[k] = f; top = Math.max(top, v); low = Math.min(low, v);
    });
    return [bdMD(iso)].concat(fw, bt);
  }), {days: lab, len: Math.max(String(Math.round(top)).length, String(Math.round(low)).length)});
}

// ---------- 排版：整頁先排成陣列再一次寫入；合併、列高、框線、圖只有變了才重設（平常更新畫面不會閃） ----------
// 欄：A 邊界｜左卡 B–M（B、M 是留白）｜N 間隔｜右卡 O–Z（O、Z 是留白）｜AA 邊界
function bdPage(M, key) {
  var W = BD.W, V = [], S = [], H = [], merges = [], rich = [], charts = [], boxes = [], X = {r: 0, key: key};
  X.L = [3, 12]; X.R = [16, 25]; X.F = [3, 25];          // 左卡、右卡、整寬的內容欄
  X.row = function (h, bg) {                              // 加一列，回傳列號
    V.push(new Array(W).fill('')); H.push(h);
    S.push(Array.from({length: W}, function () { return {bg: bg || BD.BG, color: BD.INK, size: 10, bold: 'normal', align: 'left', v: 'middle', fmt: '@', wrap: false}; }));
    return ++X.r;
  };
  X.fill = function (r, c1, c2, bg) { for (var c = c1; c <= c2; c++) S[r - 1][c - 1].bg = bg; };
  X.put = function (r, c1, c2, v, o) {                    // v：文字、公式，或 [[字, 顏色], …] 分段上色
    o = o || {};
    if (Array.isArray(v)) { rich.push([r, c1, v]); v = v.map(function (x) { return x[0]; }).join(''); }
    V[r - 1][c1 - 1] = v;
    for (var c = c1; c <= c2; c++) {
      var q = S[r - 1][c - 1];
      if (o.bg) q.bg = o.bg;
      if (o.color) q.color = o.color;
      if (o.size) q.size = o.size;
      if (o.bold) q.bold = 'bold';
      if (o.align) q.align = o.align;
      if (o.v) q.v = o.v;
      if (o.wrap) q.wrap = true;
      if (o.fmt || String(v)[0] === '=') q.fmt = o.fmt || '0';
    }
    if (c2 > c1) merges.push([r, c1, c2]);
  };
  // 卡片底色：side 'L' 左、'R' 右、'F' 整寬
  X.card = function (h, sides) {
    var r = X.row(h);
    (sides || 'F').split('').forEach(function (s) { if (s === 'F') X.fill(r, 2, 26, BD.CARD); else if (s === 'L') X.fill(r, 2, 13, BD.CARD); else X.fill(r, 15, 26, BD.CARD); });
    return r;
  };
  X.strip = function (r, k, color) { X.fill(r, k === 'R' ? 15 : 2, k === 'L' ? 13 : 26, color); };
  X.box = function (r, c1, c2) { boxes.push([r, c1, c2]); };
  X.chart = function (r, col, w, h, src, kind, dx) { charts.push({r: r, c: col, w: w, h: h, src: src, kind: kind, dx: dx || 0}); };
  X.ctl = null;

  // 頁首（三列固定）：價格、更新時間、分頁連結
  var r = X.row(44, BD.HEAD), q = M.ch.v3, i = q ? q.t.length - 2 : -1;
  while (i >= 0 && !/12:45$/.test(q.t[i])) i--;
  X.put(r, 3, 6, bdN(M.price), {size: 24, bold: true, color: '#ffffff'});
  if (i >= 0) {
    var ch = M.price - q.c[i];
    X.put(r, 7, 13, bdSg(ch) + '（' + (ch < 0 ? '−' : '+') + Math.abs(ch / q.c[i] * 100).toFixed(2) + '%）', {size: 13, bold: true, color: ch > 0 ? BD.HUP : ch < 0 ? BD.HDN : BD.HMUT});
  }
  X.put(r, 16, 25, '交易猩猩', {size: 13, bold: true, color: '#ffffff', align: 'right'});
  r = X.row(20, BD.HEAD);
  X.put(r, 3, 13, '台指期近月・' + M.session + '・更新於 ' + bdMD(M.up), {size: 9, color: BD.HMUT, v: 'top'});
  X.put(r, 16, 25, '模擬交易，不要拿來當下單依據', {size: 9, color: BD.HMUT, align: 'right', v: 'top'});
  r = X.row(32, BD.HEAD);
  BD.TABS.forEach(function (t, n) {
    var c = 2 + n * 5, on = t[0] === key, s = t[0] === 'all' ? '' : bdInfo(M, t[0]).side || (t[0] === 'v3' ? bdInfo(M, 'v3all').side : '');
    X.put(r, c, c + 4, on ? t[1] + (s ? ' ●' : '') : '=HYPERLINK("#gid=' + M.gid[t[0]] + '","' + t[1] + (s ? ' ●' : '') + '")',
      {bg: on ? BD.BG : BD.HEAD, color: on ? (s ? bdSide(s) : BD.INK) : s ? (s === '多' ? BD.HUP : BD.HDN) : BD.HMUT, bold: true, align: 'center', size: 11, fmt: on ? '@' : '0'});
  });

  X.flush = function (sig) {
    X.row(16);
    var sh = bdSheet(key), R = V.length, day = M.up.slice(0, 10), i, j;
    var lay = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, JSON.stringify([BD.VER, day, R, H, merges, boxes, X.ctl])));
    var fresh = sig[key] !== lay;
    if (fresh) {
      if (sh.getMaxColumns() < W) sh.insertColumnsAfter(sh.getMaxColumns(), W - sh.getMaxColumns());
      if (sh.getMaxRows() < R) sh.insertRowsAfter(sh.getMaxRows(), R - sh.getMaxRows());
      sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns()).breakApart().clear().clearDataValidations();
      if (sh.getMaxColumns() > W) sh.deleteColumns(W + 1, sh.getMaxColumns() - W);
      if (sh.getMaxRows() > R) sh.deleteRows(R + 1, sh.getMaxRows() - R);
      sh.setColumnWidths(1, W, 34);
      [[1, 14], [2, 12], [13, 12], [14, 14], [15, 12], [26, 12], [27, 14]].forEach(function (c) { sh.setColumnWidth(c[0], c[1]); });
      for (i = 0; i < R; i = j) { for (j = i + 1; j < R && H[j] === H[i];) j++; sh.setRowHeightsForced(i + 1, j - i, H[i]); }
      // 合併：上下連續、左右同寬的一起做
      var by = {};
      merges.forEach(function (m) { var k = m[1] + ',' + m[2]; (by[k] = by[k] || []).push(m[0]); });
      for (var k in by) {
        var c = k.split(',').map(Number), a = by[k].sort(function (x, y) { return x - y; });
        for (i = 0; i < a.length; i = j) { for (j = i + 1; j < a.length && a[j] === a[j - 1] + 1;) j++; sh.getRange(a[i], c[0], j - i, c[1] - c[0] + 1).mergeAcross(); }
      }
      boxes.forEach(function (b) { sh.getRange(b[0], b[1], 1, b[2] - b[1] + 1).setBorder(null, null, true, null, null, null, BD.LINE, SpreadsheetApp.BorderStyle.SOLID); });
      sh.setHiddenGridlines(true); sh.setFrozenRows(3);
    }
    function m(k) { return S.map(function (a) { return a.map(function (q) { return q[k]; }); }); }
    sh.getRange(1, 1, R, W).setNumberFormats(m('fmt')).setValues(V).setBackgrounds(m('bg')).setFontColors(m('color')).setFontSizes(m('size')).setFontWeights(m('bold'))
      .setHorizontalAlignments(m('align')).setVerticalAlignments(m('v')).setFontFamily(FONT).setWraps(m('wrap')).setFontLine('none');
    rich.forEach(function (x) {
      var b = SpreadsheetApp.newRichTextValue().setText(x[2].map(function (s) { return s[0]; }).join('')), p = 0;
      x[2].forEach(function (s) {
        if (s[1] && s[0]) b.setTextStyle(p, p + s[0].length, SpreadsheetApp.newTextStyle().setForegroundColor(s[1]).build());
        p += s[0].length;
      });
      sh.getRange(x[0], x[1]).setRichTextValue(b.build());
    });
    if (X.after) X.after(sh, fresh);
    bdCharts(M, sh, key, charts, sig);
    sig[key] = lay;
  };
  return X;
}

// ---------- 圖 ----------
// 圖的設定固定，資料變了自己會跟著動；只有縱軸範圍變了才刪掉重建（試算表的 modify 會弄丟線和外框設定）
function bdCharts(M, sh, key, list, sig) {
  var sd = sheet(BD.DATA, true), have = null, made = [];
  list.forEach(function (x, n) {
    var g = M.g && M.g[x.src] || null, name = 'c_' + key + n;
    if (!g) return;
    var now = JSON.stringify([BD.VER, x, g.ax]);
    if (sig[name] && sig[name][1] === now) return;
    delete sig[name];
    have = have || sh.getCharts();
    have.forEach(function (c) { var i = c.getContainerInfo(); if (i.getAnchorRow() === x.r && i.getAnchorColumn() === x.c) sh.removeChart(c); });
    var opt = bdOptions(x, g), rows = opt.n + 1, col = BD.COL[x.src];
    var b = sh.newChart().addRange(sd.getRange(1, col, rows, opt.s.length + 1)).setChartType(Charts.ChartType.COMBO).setNumHeaders(1)
      .setPosition(x.r, x.c, x.dx, 0).setOption('width', x.w).setOption('height', x.h);
    for (var k in opt.o) b = b.setOption(k, opt.o[k]);
    var ids = sh.getCharts().map(function (c) { return c.getChartId(); });
    sh.insertChart(b.build());
    SpreadsheetApp.flush();
    sh.getCharts().forEach(function (c) { if (ids.indexOf(c.getChartId()) < 0) { sig[name] = [c.getChartId(), now]; made.push(c.getChartId()); } });
  });
  if (made.length && typeof Sheets !== 'undefined') try {
    Sheets.Spreadsheets.batchUpdate({requests: made.map(function (id) { return {updateEmbeddedObjectBorder: {objectId: id, border: {colorStyle: {rgbColor: {red: 1, green: 1, blue: 1}}}, fields: 'colorStyle'}}; })}, SpreadsheetApp.getActive().getId());
  } catch (e) { console.log('圖的外框沒拿掉：' + e.message); }
}
function bdOptions(x, g) {
  var mini = x.kind === 'mini', all, blue = BD.S[0][2], n = {v3: 122, brk: 122, orb: 300}[x.src] || BD.ROWS - 1;      // 後面空白的列試算表會自己略過
  function line(c, w) { return {type: 'line', color: c, lineWidth: w, pointSize: 0}; }
  function dot(c, s, z) { return {type: 'line', color: c, lineWidth: 0, pointSize: z, pointShape: s}; }
  function band(c, o) { return {type: 'area', color: c, areaOpacity: o, lineWidth: 0}; }
  if (x.src === 'eq') all = BD.S.map(function (q) { return line(q[2], 3); }).concat(BD.S.map(function (q) { return line(q[3], 3); }));
  else if (x.src === 'opt') all = [line(BD.INK, 2), line(BD.MUT, 2), line(blue, 2), line(blue, 2), line(blue, 2), dot(BD.INK, 'circle', 8)];
  else {
    all = [band('#ffffff', 0), band('#c9cdd3', 0.45), line(BD.INK, 2), line(BD.SL, 2), line(blue, 2), dot(BD.UP, 'triangle', mini ? 9 : 12), dot(BD.DN, 'triangle', mini ? 9 : 12), dot(BD.INK, 'circle', 8)];
    if (!mini) all = all.concat(x.src === 'orb' ? [line(BD.UP, 2), line(BD.DN, 2)] : [line(blue, 2), line(BD.S[1][2], 2)], [dot(BD.MUT, 'circle', 7)]);
  }
  var tx = {color: BD.MUT, fontSize: 10, fontName: FONT}, ax = {format: '#,##0', textStyle: tx, gridlines: {color: mini ? '#ffffff' : BD.LINE}};
  if (g.ax) ax.viewWindow = {min: g.ax[0], max: g.ax[1]};
  if (mini) ax.textPosition = 'none';
  return {n: n, s: all, o: {isStacked: true, series: Object.assign({}, all), legend: {position: 'none'}, vAxes: {0: ax}, interpolateNulls: false, backgroundColor: BD.CARD,
    hAxis: {textPosition: 'none', gridlines: {color: BD.CARD}}}};
}
// 走勢圖的日期標在圖下面那一列（圖自己的標籤會變成直的）：算出那一天在圖上的位置，用空白對齊
function bdDays(M, X, r, src) {
  var g = M.g[src], len = g.ax ? String(g.ax[1]).length : g.len, left = 14 + 4 + 51 + (len - 5) * 6, right = 14 + 4 + 726, last = -99, mid = src === 'eq' || src === 'opt',      // 只有線的圖，點在每格正中間；有灰色範圍的圖，頭尾貼邊
    w = [14, 12].concat(new Array(10).fill(34), [12, 14, 12], new Array(10).fill(34), [12, 14]).map(function (v) { return v + 0.5; });      // 電腦版每欄會多畫 1 點，取中間
  g.days.forEach(function (d) {
    var x = left + (right - left) * (mid ? (d[0] + 0.5) / g.n : d[0] / (g.n - 1)) - d[1].length * 2.8, c = 0, at = 0;
    if (x - last < 50) return;
    while (c < w.length - 1 && at + w[c] <= x) at += w[c++];
    X.put(r, c + 1, c + 1, new Array(Math.max(0, Math.round((x - at - 3) / 3)) + 1).join(' ') + d[1], {size: 9, color: BD.MUT, v: 'top'});
    last = x;
  });
}

// ---------- 五個分頁 ----------
// 提醒與大標不管幾則都只佔一列（換行、調列高），下面的圖才不用跟著搬
function bdAlertRows(M, X, ks) {
  var a = bdAlerts(M, ks).map(function (t) { return '⚠ ' + t; }), n = a.reduce(function (c, t) { return c + Math.ceil(t.length / 54); }, 0), r = X.row(a.length ? 12 + n * 18 : 4);
  if (a.length) X.fill(r, 2, 26, BD.WARN);
  X.put(r, 3, 25, a.join('\n'), {color: BD.SL, bold: true, wrap: true});
  X.row(a.length ? 12 : 2);
}
function bdAll(M, X) {
  X.row(12);
  var hold = BD.S.filter(function (s) { return M.pos[s[0]]; });
  X.put(X.row(32 * Math.max(1, hold.length)), 3, 25, hold.length ? hold.reduce(function (a, s, i) { return a.concat([[(i ? '\n' : '') + s[1]]], bdInfo(M, s[0]).h); }, []) : '目前全部空手', {size: 17, bold: true, wrap: true});
  X.put(X.row(20), 3, 25, hold.length && hold.length < 4 ? '其他期貨策略都空手' : '', {size: 9, color: BD.MUT});
  X.row(8);
  bdAlertRows(M, X, ['v3', 'v3all', 'brk']);

  var a = bdInfo(M, 'v3'), b = bdInfo(M, 'v3all'), v = a.side || !b.side ? a : b;
  function cards(list) {
    var st = X.card(4, 'LR'), t = X.card(32, 'LR'), d = X.card(list.some(function (q) { return (q.s || q.i.s).length > 28; }) ? 32 : 20, 'LR'), c = X.card(156, 'LR');
    X.card(8, 'LR');
    list.forEach(function (q, i) {
      var z = i ? X.R : X.L, n = q.i;
      X.strip(st, i ? 'R' : 'L', n.side ? bdSide(n.side) : BD.TRACK);
      X.put(t, z[0], z[0] + 5, q.t, {size: 13, bold: true});
      X.put(t, z[0] + 6, z[1], (n.side ? '● ' : '') + n.pill, {size: 11, bold: true, align: 'right', color: n.side ? bdSide(n.side) : BD.MUT});
      X.put(d, z[0], z[1], q.s || n.s, {size: 9, color: BD.MUT, v: 'top', wrap: true});
      if (M.g[q.k]) X.chart(c, i ? 15 : 2, 360, 154, q.k, 'mini', 2);
      else X.put(c, z[0], z[1], '還沒有走勢資料', {size: 9, color: BD.MUT, align: 'center'});
    });
    X.row(14);
  }
  cards([{k: 'v3', t: 'v3・60 分K', i: v, s: (a.side || b.side) && a.side !== b.side ? '限時段' + a.pill + '、不限時段' + b.pill : v.s}, {k: 'brk', t: '30 分K 突破', i: bdInfo(M, 'brk')}]);
  cards([{k: 'orb', t: '當沖・' + M.day, i: bdInfo(M, 'orb')}, {k: 'opt', t: '週選・權利金 ' + M.prem + ' 點', i: bdInfo(M, 'opt')}]);

  // 累計損益
  X.card(8);
  var r = X.card(30), sp = M.span, Z = M.Z, md = function (s) { return new Date(s + 'T00:00:00+08:00'); };
  X.put(r, 3, 6, '累計損益', {size: 13, bold: true});
  X.put(r, 7, 9, '', {bg: BD.EDIT, align: 'center', bold: true, fmt: '@'});
  X.put(r, 10, 12, '', {bg: BD.EDIT, align: 'center', fmt: 'yyyy/m/d'});
  X.put(r, 13, 15, '到', {align: 'center', color: BD.MUT});
  X.put(r, 16, 18, '', {bg: BD.EDIT, align: 'center', fmt: 'yyyy/m/d'});
  X.ctl = {r: r, mode: 7, a: 10, b: 16};
  X.after = function (sh, fresh) {
    setProp('bd_ctl', JSON.stringify(X.ctl));
    if (fresh) {
      sh.getRange(r, 7).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['當月', '指定區間'], true).setAllowInvalid(false).build());
      [10, 16].forEach(function (c) { sh.getRange(r, c).setDataValidation(SpreadsheetApp.newDataValidation().requireDate().setAllowInvalid(false).setHelpText('請輸入日期，例如 2026/12/1').build()); });
      [[7, 3], [10, 3], [16, 3]].forEach(function (c) { sh.getRange(r, c[0], 1, c[1]).setBorder(true, true, true, true, false, false, '#c9b98a', SpreadsheetApp.BorderStyle.SOLID); });
    }
    sh.getRange(r, 7).setValue(sp[2] ? '指定區間' : '當月');
    sh.getRange(r, 10).setValue(md(sp[0])); sh.getRange(r, 16).setValue(md(sp[1]));
  };
  X.put(X.card(20), 3, 25, '黃色格子可以改：選「當月」或直接改日期，幾秒後自動重算。依出場日計算' + (Z.some(function (z) { return z.open; }) ? '，還抱著的算到現在' : '') + (Z.some(function (z) { return z.bt; }) ? '，淺色線是回測' : ''), {size: 9, color: BD.MUT});
  X.card(6);
  var s = X.card(4), n = X.card(22), w = X.card(30), k = X.card(18);
  Z.forEach(function (z, i) {
    var c = [3, 8, 16, 21][i];
    X.fill(s, c, c + 3, z.s[2]);
    X.put(n, c, c + 4, z.s[1], {size: 10, color: BD.MUT});
    X.put(w, c, c + 4, z.l.length ? bdSg(z.c) + ' 元' : '0 元', {size: 16, bold: true, color: bdCol(z.c)});
    X.put(k, c, c + 4, z.l.length ? z.l.length + ' 筆' + (z.bt === z.l.length ? '，都是回測' : z.bt ? '，' + z.bt + ' 筆回測' : '') : '沒有成交', {size: 9, color: BD.MUT});
  });
  X.card(6);
  X.chart(X.card(270), 2, 744, 268, 'eq', 'big', 4);
  bdDays(M, X, X.card(18), 'eq');
  X.card(8);
  X.row(10);
  X.put(X.row(20), 3, 25, '1 口微台、每點 10 元，金額已扣手續費。盤中約每 15 分鐘更新一次。', {size: 9, color: BD.MUT});
  return X;
}

// 大標：一張或左右兩張狀態卡
function bdSay(M, X, list) {
  X.row(12);
  var side = list.length > 1 ? 'LR' : 'F', st = X.card(4, side), nm = list[0][1] ? X.card(24, side) : 0, h = X.card(36, side), d = X.card(list.length > 1 && list.some(function (q) { return bdInfo(M, q[0]).s.length > 28; }) ? 34 : 20, side);
  X.card(8, side);
  list.forEach(function (q, i) {
    var z = side === 'F' ? X.F : i ? X.R : X.L, n = bdInfo(M, q[0]);
    X.strip(st, side === 'F' ? 'F' : i ? 'R' : 'L', n.side ? bdSide(n.side) : BD.TRACK);
    if (nm) X.put(nm, z[0], z[1], q[1], {size: 10, color: BD.MUT, v: 'bottom'});
    X.put(h, z[0], z[1], n.h, {size: 17, bold: true});
    X.put(d, z[0], z[1], n.s, {size: 9, color: BD.MUT, v: 'top', wrap: true});
  });
  X.row(14);
}
function bdBig(M, X, title, key, src) {
  X.card(6);
  X.put(X.card(26), 3, 25, title, {size: 13, bold: true});
  X.put(X.card(20), 3, 25, key.reduce(function (a, k) { return a.concat([[k[0] + ' ', k[2]], [k[1] + '　', BD.MUT]]); }, []), {size: 9});
  if (M.g[src]) {
    X.chart(X.card(330), 2, 744, 328, src, 'big', 4);
    bdDays(M, X, X.card(18), src);
  }
  else X.put(X.card(60), 3, 25, '還沒有走勢資料', {color: BD.MUT, align: 'center'});
  X.card(6);
  X.row(14);
}
function bdKey(k) {
  return {c: ['━', '收盤', BD.INK], e20: ['━', 'EMA20', BD.S[0][2]], e60: ['━', 'EMA60', BD.S[1][2]], io: ['▲', '做多進場', BD.UP], so: ['▲', '做空進場', BD.DN], x: ['●', '出場', BD.MUT],
          sl: ['┅', '停損', BD.SL], tp: ['┅', '停利', BD.S[0][2]]}[k];
}
// 左右兩欄內容：各自是一串 {h 高度, f(列, 欄範圍)}，短的那邊補空白
function bdTwo(X, L, R) {
  X.card(8, 'LR');
  for (var i = 0; i < Math.max(L.length, R.length); i++) {
    var r = X.card(24, 'LR');
    if (L[i]) L[i](r, X.L[0], X.L[1]);
    if (R[i]) R[i](r, X.R[0], X.R[1]);
  }
  X.card(8, 'LR');
  X.row(14);
}
function bdTitle(X, t) { return function (r, a, b) { X.put(r, a, b, t, {size: 13, bold: true}); }; }
function bdNote(X, t, color) { return function (r, a, b) { X.put(r, a, b, t, {size: 9, color: color || BD.MUT}); }; }
function bdNums(X, rows) {
  return rows.map(function (q) { return function (r, a, b) { X.put(r, a, a + 4, q[0], {color: BD.MUT}); X.put(r, a + 5, b, q[1], {bold: true, align: 'right', color: q[2]}); X.box(r, a, b); }; });
}
function bdBlocks(n, all, color) { return [[new Array(n + 1).join('■') || '', color], [new Array(all - n + 1).join('■'), BD.TRACK]]; }
function bdMeter(X, side, c, pad) {        // 進場條件：達成幾項
  var x = bdNear(c), ok = x.list.filter(function (i) { return i.ok; }).length, all = x.list.length, out = [];
  out.push(function (r, a, b) { X.put(r, a, a + 6, '做' + side + (x.name ? '（' + x.name + '）' : ''), {size: 12, bold: true}); X.put(r, a + 7, b, ok + ' / ' + all, {size: 12, bold: true, align: 'right', color: ok === all ? bdSide(side) : BD.INK}); });
  out.push(function (r, a, b) { X.put(r, a, b, bdBlocks(ok, all, bdSide(side)), {size: 16}); });
  x.list.forEach(function (i) {
    out.push(function (r, a, b) {
      X.put(r, a, a, i.ok ? '✓' : '✗', {bold: true, align: 'center', color: i.ok ? bdSide(side) : '#a3a8af'});
      X.put(r, a + 1, a + 5, i.name, {size: 9, color: i.ok ? BD.INK : BD.MUT});
      X.put(r, a + 6, b, i.detail, {size: 8, color: BD.MUT, align: 'right'});
      X.box(r, a, b);
    });
  });
  while (out.length < (pad || 0) + 2) out.push(null);
  var st = c.stop && typeof c.stop === 'object' ? c.stop.stop : c.stop;
  out.push(bdNote(X, '現在進場的話，停損約 ' + bdN(st) + (c.target ? '、停利約 ' + bdN(c.target) : '')));
  return out;
}
function bdRecord(M, X, k, title, max) {   // 前測成績＋最近幾筆的左右長條
  var z = bdSum(M, k), l = z.l.slice().sort(function (a, b) { return a.t0 < b.t0 ? 1 : -1; }).slice(0, max), top = Math.max.apply(null, [1].concat(l.map(function (t) { return Math.abs(t.twd); }))), out = [bdTitle(X, title)];
  function pair(a1, v1, c1, a2, v2, c2) {
    out.push(function (r, a) { X.put(r, a, a + 4, a1, {size: 9, color: BD.MUT, v: 'bottom'}); X.put(r, a + 5, a + 9, a2, {size: 9, color: BD.MUT, v: 'bottom'}); });
    out.push(function (r, a) { X.put(r, a, a + 4, v1, {size: 14, bold: true, color: c1}); X.put(r, a + 5, a + 9, v2, {size: 14, bold: true, color: c2}); });
  }
  pair('損益', z.l.length ? bdSg(z.c) + ' 元' : '0 元', bdCol(z.c), '賺的筆數', z.w + ' / ' + z.n, BD.INK);
  pair('最大回落', (z.dd ? '−' + bdN(-z.dd) : '0') + ' 元', BD.INK, '平均一筆', z.l.length ? bdSg(z.c / z.l.length) + ' 元' : '0 元', z.l.length ? bdCol(z.c) : BD.INK);
  out.push(bdNote(X, l.length ? '最近 ' + l.length + ' 筆（元）' : '前測還沒有交易'));
  l.forEach(function (t) {
    out.push(function (r, a, b) {
      X.put(r, a, a + 2, bdMD(t.t0), {size: 9});
      X.put(r, a + 3, a + 3, t.open ? '抱' + t.side : '做' + t.side, {size: 9, color: bdSide(t.side), align: 'center'});
      if (t.twd < 0) X.put(r, a + 4, a + 5, '=SPARKLINE(' + -t.twd + ',{"charttype","bar";"max",' + top + ';"color1","' + BD.DN + '";"rtl",TRUE})');
      else if (t.twd > 0) X.put(r, a + 6, a + 7, '=SPARKLINE(' + t.twd + ',{"charttype","bar";"max",' + top + ';"color1","' + BD.UP + '"})');
      X.put(r, a + 8, b, bdSg(t.twd), {size: 9, bold: true, align: 'right', color: bdCol(t.twd)});
      X.box(r, a, b);
    });
  });
  return out;
}
// 全部紀錄（新的在上面）
function bdLedger(M, X, k) {
  var l = M.tr.filter(function (t) { return t.k === k; }).sort(function (a, b) { return a.t0 < b.t0 ? 1 : -1; });
  X.card(8);
  X.put(X.card(26), 3, 25, '全部紀錄（' + l.length + ' 筆）', {size: 13, bold: true});
  var C = [[3, 5, '進場', 'left'], [6, 6, '方向', 'center'], [7, 8, '進場價', 'right'], [9, 12, '出場', 'center'], [13, 16, '出場價', 'right'], [17, 20, '原因', 'center'], [21, 23, '損益', 'right'], [24, 25, '階段', 'right']];
  function line(v, st) { var r = X.card(24); C.forEach(function (c, i) { X.put(r, c[0], c[1], v[i], Object.assign({size: 9, align: c[3]}, st[i] || st.all || {})); }); X.box(r, 3, 25); }
  line(C.map(function (c) { return c[2]; }), {all: {color: BD.MUT}});
  l.forEach(function (t) {
    line([bdMD(t.t0), t.side, bdN(t.entry), t.open ? '抱著' : bdMD(t.t1), t.open ? '' : bdN(t.exit), t.why || '', bdSg(t.twd), t.fw ? '前測' : '回測'],
         {1: {color: bdSide(t.side), bold: true}, 5: {size: 8, color: BD.MUT}, 6: {color: bdCol(t.twd), bold: true}, 7: {color: t.fw ? BD.INK : BD.MUT}});
  });
  X.card(8);
}

function bdV3(M, X) {
  bdSay(M, X, [['v3', '限時段'], ['v3all', '不限時段']]);
  bdAlertRows(M, X, ['v3', 'v3all']);
  bdBig(M, X, '60 分K 走勢', [bdKey('c'), bdKey('e20'), bdKey('e60'), ['▒', '布林通道', '#a3a8af'], bdKey('io'), bdKey('so'), bdKey('x')].concat(M.pos.v3 || M.pos.v3all ? [bdKey('sl')] : []), 'v3');
  function left(k) {
    var p = M.pos[k];
    return [bdTitle(X, '這筆部位')].concat(bdNums(X, [['進場', bdN(p.entry)], ['停損', bdN(p.stop) + (p.be ? '（已保本）' : '')], ['未實現', bdSg(p.twd) + ' 元', bdCol(p.twd)]]));
  }
  if (M.pos.v3 || M.pos.v3all) bdTwo(X, M.pos.v3 ? left('v3') : [bdTitle(X, '限時段沒有部位')], M.pos.v3all ? left('v3all') : [bdTitle(X, '不限時段沒有部位')]);
  var c = M.v3.checks, t = '看 ' + M.v3.bar.slice(-5) + ' 開始的 K' + (M.v3.forming ? '，' + M.v3.bar_end + ' 才收完' : '，已收完') + '（不限時段版不看第一項）';
  bdTwo(X, [bdTitle(X, '進場條件'), bdNote(X, t)].concat(bdMeter(X, '多', c['多'], 7)), [null, null].concat(bdMeter(X, '空', c['空'], 7)));
  bdTwo(X, bdRecord(M, X, 'v3', '限時段成績（前測 ' + BD.SINCE.v3 + ' 起）', 8), bdRecord(M, X, 'v3all', '不限時段成績（前測 ' + BD.SINCE.v3all + ' 起）', 8));
  X.put(X.row(20), 3, 25, '每一筆完整紀錄在「成交紀錄」分頁。', {size: 9, color: BD.MUT});
  return X;
}
function bdBrk(M, X) {
  var b = M.brk, p = b.pos, L;
  bdSay(M, X, [['brk']]);
  bdAlertRows(M, X, ['brk']);
  bdBig(M, X, '30 分K 走勢', [bdKey('c'), ['▒', '前 8 小時高低範圍', '#a3a8af'], bdKey('io'), bdKey('so'), bdKey('x')].concat(p ? [bdKey('sl'), bdKey('tp')] : []), 'brk');
  if (p) {
    var held = Math.max(0, Math.min(20, p.held));
    L = [bdTitle(X, '這筆部位')].concat(bdNums(X, [['進場', bdMD('2026-' + p.entry_t) + '　' + bdN(p.entry)], ['停損', bdN(p.stop) + (p.be ? '（已保本）' : '')], ['停利', bdN(p.target)], ['未實現', bdSg(p.twd) + ' 元', bdCol(p.twd)]]),
      bdGauge(M, X, p), [null, function (r, a, e) { X.put(r, a, a + 5, '抱單時間', {bold: true}); X.put(r, a + 6, e, p.held + ' / 20 根', {bold: true, align: 'right'}); },
      function (r, a, e) { X.put(r, a, e, bdBlocks(held, 20, BD.INK), {size: 12}); }, bdNote(X, '滿 20 根（10 小時）還沒碰到停損停利就出場'),
      bdNote(X, p.be ? '已經把停損移到保本' : '收盤到 ' + bdN(p.be_at) + ' 就把停損移到保本')]);
  } else L = [bdTitle(X, '進場條件')].concat(bdMeter(X, '多', b.checks['多']), [null], bdMeter(X, '空', b.checks['空']));
  bdTwo(X, L, bdRecord(M, X, 'brk', '模擬成績（前測 ' + BD.SINCE.brk + ' 起）', 8));
  bdLedger(M, X, 'brk');
  return X;
}
// 現價在停損與停利之間的哪裡
function bdGauge(M, X, p) {
  var all = Math.abs(p.target - p.stop), x = Math.max(0, Math.min(all, (M.price - p.stop) * (p.side === '多' ? 1 : -1)));
  return [null, function (r, a, b) { X.put(r, a, a + 4, '停損 ' + bdN(p.stop), {size: 9, color: BD.SL, v: 'bottom'}); X.put(r, a + 5, b, '停利 ' + bdN(p.target), {size: 9, color: BD.S[0][2], align: 'right', v: 'bottom'}); },
    function (r, a, b) { X.put(r, a, b, '=SPARKLINE({' + x + ',' + (all - x) + '},{"charttype","bar";"max",' + all + ';"color1","' + (p.pts < 0 ? BD.DN : BD.UP) + '";"color2","' + BD.TRACK + '"})'); },
    bdNote(X, '現價走到停損與停利之間的 ' + Math.round(x / all * 100) + '%')];
}
function bdOrb(M, X) {
  var t = M.orb.today || {}, p = M.pos.orb;
  bdSay(M, X, [['orb']]);
  bdBig(M, X, M.day + ' 的走勢', [['━', '1 分K 收盤', BD.INK], ['┅', '區間高', BD.UP], ['┅', '區間低', BD.DN]].concat(t.entry ? [bdKey('io'), bdKey('so'), bdKey('x')] : [], p ? [bdKey('sl'), bdKey('tp')] : []), 'orb');
  var L = p ? [bdTitle(X, '這筆部位')].concat(bdNums(X, [['進場', bdN(p.entry)], ['停損', bdN(p.stop)], ['停利', bdN(p.target)], ['未實現', bdSg(p.twd) + ' 元', bdCol(p.twd)]]), bdGauge(M, X, p), [null]) : [];
  L = L.concat([bdTitle(X, '開盤區間（08:45–09:44）')], t.rng ? bdNums(X, [['高點', bdN(t.hi), BD.UP], ['低點', bdN(t.lo), BD.DN], ['大小', bdN(t.rng) + ' 點'], ['日 ATR 的倍數', (t.rng / t.atr).toFixed(2) + ' 倍']]) : [bdNote(X, '還沒有資料')],
    [null, bdNote(X, '區間 0.3 倍日 ATR 以上才做空，0.5–0.8 倍才做多。'), bdNote(X, '先突破不能做的那邊，當天就不做。'), bdNote(X, '停損、停利各 1 倍日 ATR，13:44 一定平倉。')]);
  bdTwo(X, L, bdRecord(M, X, 'orb', '模擬成績（前測 ' + BD.SINCE.orb + ' 起）', 8));
  bdLedger(M, X, 'orb');
  return X;
}
function bdOpt(M, X) {
  var o = M.opt;
  bdSay(M, X, [['opt']]);
  if (!o) return X;
  bdBig(M, X, (o.closed ? '上一筆：' : '') + optName(o) + ' 的權利金', [['━', '權利金', BD.INK], ['┅', '成本', BD.MUT], ['┅', '停利價位', BD.S[0][2]]], 'opt');
  var g = optLegs(o, M.lots), sum = function (l) { return l.reduce(function (a, q) { return a + optLegs(q, M.lots).total * OPT.POINT; }, 0); }, fw = M.opts.filter(function (q) { return q.phase === '前測'; });
  var L = [bdTitle(X, '停利價位')].concat(bdNums(X, [['成本', o.entry + ' 點']].concat(OPT.MULTS.map(function (m) { return [m + ' 倍', o.targets[m] + ' 點' + (o.fills[m] ? '　✓ 已賣' : ''), o.fills[m] ? BD.UP : null]; }),
    [['最高到過', o.peak + ' 點'], [o.closed ? '最後' : '現在', o.last + ' 點'], ['到期', bdMD(o.exp_t).slice(0, -3)], ['這筆損益（' + M.lots + ' 口）', bdSg(g.total * OPT.POINT) + ' 元', bdCol(g.total)]])),
    [null, bdNote(X, '不設停損，最多賠掉權利金。'), bdNote(X, '權利金與口數在「參數」分頁改。')]);
  var l = M.opts.slice(-10).reverse(), R = [bdTitle(X, '每次買進後，最高漲到幾倍'), bdNote(X, '前測 ' + fw.length + ' 筆，' + M.lots + ' 口合計 ' + bdSg(sum(fw)) + ' 元；紅色是到過 3 倍')];
  l.forEach(function (q) {
    R.push(function (r, a, b) {
      var x = q.peak / q.entry, t = optLegs(q, M.lots).total * OPT.POINT;
      X.put(r, a, a + 2, bdMD(q.id), {size: 9});
      X.put(r, a + 3, a + 3, q.cp === 'C' ? '買權' : '賣權', {size: 9, align: 'center', color: q.cp === 'C' ? BD.UP : BD.DN});
      X.put(r, a + 4, a + 6, '=SPARKLINE(' + Math.min(10, x).toFixed(2) + ',{"charttype","bar";"max",10;"color1","' + (x >= 3 ? BD.UP : '#a3a8af') + '"})');
      X.put(r, a + 7, a + 7, x.toFixed(1) + '×', {size: 9, bold: true, align: 'right'});
      X.put(r, a + 8, b, bdSg(t), {size: 9, align: 'right', color: bdCol(t)});
      X.box(r, a, b);
    });
  });
  bdTwo(X, L, R);
  X.put(X.row(20), 3, 25, '右邊的金額是分批停利後的損益。每一筆完整紀錄在「週選紀錄」分頁。', {size: 9, color: BD.MUT});
  return X;
}
