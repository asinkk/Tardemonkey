// 30 分K 突破版的卡片與紀錄。資料格式見 strategy/brk30.py 的 summary()；試算表 gsheet/brk30.gs 輸出同樣格式。
//   本機版：live.py 把 JSON 放在頁面的 #brk30-data；網路版：sheet.js 抓到試算表資料後呼叫 brk30Draw(d.brk30)
(function () {
  'use strict';
  var CAP = 200000;
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]; }); };
  var num = function (v) { return Math.round(v).toLocaleString('en-US'); };
  var sgn = function (v) { return (v < 0 ? '-' : '+') + num(Math.abs(v)); };
  var money = function (v) { return '<span class="' + (v > 0 ? 'up' : v < 0 ? 'dn' : '') + '">' + sgn(v) + '</span>'; };
  var rtxt = function (v, n) { return (v < 0 ? '-' : '+') + Math.abs(v).toFixed(n); };
  var put = function (id, html) { var el = document.getElementById(id); if (el) el.innerHTML = html; };

  function sideCheck(side, c) {
    var ok = c.items.every(function (x) { return x.ok; });
    return '<details class="side"' + (ok ? ' open' : '') + '><summary>做' + side + ' <span class="pill' + (ok ? ' go' : '') + '">' + (ok ? '條件全到' : '未成立') + '</span></summary><ul class="ck">' +
      c.items.map(function (x) {
        return '<li class="' + (x.ok ? 'ok' : 'no') + '"><span class="mk">' + (x.ok ? '✓' : '✗') + '</span><span>' + esc(x.name) + '</span><span class="dt">' + esc(x.detail) + '</span></li>';
      }).join('') + '</ul><p class="note">若現在進場，停損約 ' + num(c.stop) + '（' + num(c.R) + ' 點）、停利約 ' + num(c.target) + '</p></details>';
  }
  function card(d) {
    var p = d.pos, s = d.sig, h = '';
    if (d.events.length) h += '<p class="alert">上次更新之後：<br>' + d.events.map(esc).join('<br>') + '</p>';
    if (s) h += '<p class="alert sig">● ' + (d.forming ? '形成中：若以現價收K' : '訊號 ' + esc(s.at) + ' 成立' + (s.lag > 10 ? '（晚了 ' + s.lag + ' 分鐘才更新到）' : '')) +
      '，做' + s.side + ' → 下一根 30 分K 開盤進場，參考價 ' + num(s.entry) + '、停損 ' + num(s.stop) + '（' + num(s.R) + ' 點）、停利 ' + num(s.target) + '</p>';
    if (p) {
      if (p.pending) h += '<p class="alert">⚠ ' + esc(p.pending) + '：下一根 K 開盤出場' + (d.forming ? '（收K時再確認）' : '') + '</p>';
      h += '<div class="kv"><div><span>進場</span><b>' + num(p.entry) + '</b><em>' + esc(p.entry_t) + '</em></div>' +
        '<div><span>未實現</span><b>' + money(p.pts) + ' 點</b><em>' + money(p.twd) + ' 元（1 口微台）</em></div>' +
        '<div><span>目前停損</span><b>' + num(p.stop) + '</b><em>距現價 ' + num(p.to_stop) + ' 點・' + (p.be ? '已保本' : '風險 ' + num(p.R) + ' 點') + '</em></div>' +
        '<div><span>停利（3R）</span><b>' + num(p.target) + '</b><em>距現價 ' + num(p.to_target) + ' 點</em></div></div>' +
        '<p class="note">' + (p.be ? '' : '收盤到 ' + num(p.be_at) + ' 就把停損移到進場價（保本）。') + '已抱 ' + p.held + ' 根，再 ' + Math.max(0, p.left) + ' 根沒碰到停損停利就出場。</p>';
    }
    var chk = sideCheck('多', d.checks['多']) + sideCheck('空', d.checks['空']);
    return '<section class="card"><div class="ch"><div><h2>30 分K 突破</h2><p class="sub">抓 5–10 小時的趨勢：收盤突破前 16 根（8 小時）高低點進場，賺 3R 停利，最多抱 20 根（10 小時）。日盤 08:45–12:15、夜盤 ' + esc(d.night) +
      ' 開始的 K 才開新倉</p></div><span class="state ' + (p ? (p.side === '多' ? 'long' : 'short') : 'flat') + '">' + (p ? '持' + p.side + '單' : '空手') + '</span></div>' +
      '<p class="sub">最後一根 30 分K：' + esc(d.bar) + ' 起' + (d.forming ? '，形成中（' + esc(d.bar_end) + ' 收）' : '，已收完') + '</p>' + h +
      (d.chart && d.chart.t.length > 1 ? '<h3>近 ' + d.chart.t.length + ' 根 30 分K：收盤與前 16 根高低點' + (p ? '、停損、停利' : '') + '</h3><div id="brk30chart" style="position:relative"></div>' + legend(p && d.chart.on >= 0) : '') +
      '<p class="lv">前 16 根最高 ' + num(d.hi) + '・最低 ' + num(d.lo) + '・ATR ' + num(d.atr) + '</p>' +
      (p ? '<details><summary class="sub">進場條件明細（持倉中，不會再開新倉）</summary>' + chk + '</details>'
         : '<h3>進場條件（看最後一根 K' + (d.forming ? '，以現價計）' : '）') + '</h3>' + chk) + '</section>';
  }
  // 近 120 根 30 分K：收盤、前 16 根高低，持倉時加停損、停利（跟試算表「30分突破」的圖一樣）。照實際寬度畫，手機上字才不會縮小
  function legend(p) {
    var it = function (c, t, dash) { return '<span style="display:inline-flex;align-items:center;gap:5px"><svg width="18" height="8" aria-hidden="true"><line x1="0" x2="18" y1="4" y2="4" style="stroke:var(' + c + ')" stroke-width="2"' + (dash ? ' stroke-dasharray="5 3"' : '') + '/></svg>' + t + '</span>'; };
    return '<p class="sub" style="display:flex;flex-wrap:wrap;gap:2px 14px">' + it('--fg', '收盤') + it('--up', '前 16 根最高') + it('--dn', '前 16 根最低') + (p ? it('--warn', '停損', 1) + it('--accent', '停利', 1) : '') + '</p>';
  }
  function drawChart(el, d) {
    var q = d.chart, p = q.on >= 0 ? d.pos : null, n = q.t.length, W = Math.max(260, el.clientWidth), H = W < 480 ? 230 : 270;
    var all = q.c.concat(q.hi, q.lo, p ? [p.stop, p.target] : []), a = Math.min.apply(null, all), b = Math.max.apply(null, all);
    var step = [50, 100, 200, 250, 500, 1000, 2000, 5000].filter(function (s) { return (b - a) / s <= 6; })[0] || 10000;
    a = Math.floor(a / step) * step; b = Math.ceil(b / step) * step; if (a === b) b += step;
    var L = 46, R = W - 8, T = 8, B = H - 22, g = '', i, v;
    var x = function (k) { return L + (R - L) * k / Math.max(1, n - 1); }, y = function (z) { return B - (B - T) * (z - a) / (b - a); };
    var txt = function (X, Y, s, an) { return '<text x="' + X.toFixed(1) + '" y="' + Y.toFixed(1) + '" text-anchor="' + an + '" font-size="12" style="fill:var(--muted)">' + s + '</text>'; };
    for (v = a; v <= b; v += step) g += '<line x1="' + L + '" x2="' + R + '" y1="' + y(v).toFixed(1) + '" y2="' + y(v).toFixed(1) + '" style="stroke:var(--line)"/>' + txt(L - 6, y(v) + 4, num(v), 'end');
    // 時間軸標在每天第一根，太擠就跳過
    for (var last = -99, k = 1; k < n; k++) if (q.t[k].slice(0, 5) !== q.t[k - 1].slice(0, 5)) {
      g += '<line x1="' + x(k).toFixed(1) + '" x2="' + x(k).toFixed(1) + '" y1="' + B + '" y2="' + (B + 4) + '" style="stroke:var(--muted)"/>';
      if (x(k) - last >= 46 && x(k) < R - 16) { g += txt(x(k), H - 4, q.t[k].slice(0, 5).replace('-', '/').replace(/^0/, ''), 'middle'); last = x(k); }
    }
    var line = function (z, c, w) { return '<path d="M' + z.map(function (u, m) { return x(m).toFixed(1) + ',' + y(u).toFixed(1); }).join('L') + '" fill="none" style="stroke:var(' + c + ')" stroke-width="' + w + '" stroke-linejoin="round"/>'; };
    g += line(q.hi, '--up', 1.5) + line(q.lo, '--dn', 1.5) + line(q.c, '--fg', 2);
    if (p) [[p.stop, '--warn'], [p.target, '--accent']].forEach(function (z) {   // 剛進場時線太短，至少畫 24 px
      g += '<line x1="' + Math.min(x(q.on), R - 24).toFixed(1) + '" x2="' + R + '" y1="' + y(z[0]).toFixed(1) + '" y2="' + y(z[0]).toFixed(1) + '" style="stroke:var(' + z[1] + ')" stroke-width="2" stroke-dasharray="6 4"/>';
    });
    el.innerHTML = '<svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="近 ' + n + ' 根 30 分K 收盤與前 16 根高低點，最新 ' + num(q.c[n - 1]) + '" style="display:block;touch-action:pan-y">' + g +
      '<line class="cx" y1="' + T + '" y2="' + B + '" style="stroke:var(--muted)" visibility="hidden"/><circle class="cd" r="4" style="fill:var(--fg)" visibility="hidden"/></svg>' +
      '<div hidden style="position:absolute;top:6px;pointer-events:none;background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:6px 9px;font-size:12.5px;line-height:1.5;white-space:nowrap;font-variant-numeric:tabular-nums"></div>';
    var svg = el.firstChild, tip = el.lastChild, cx = svg.querySelector('.cx'), cd = svg.querySelector('.cd');
    var hide = function () { tip.hidden = true; cx.setAttribute('visibility', 'hidden'); cd.setAttribute('visibility', 'hidden'); };
    svg.onpointermove = svg.onpointerdown = function (e) {
      i = Math.max(0, Math.min(n - 1, Math.round((e.clientX - svg.getBoundingClientRect().left - L) / (R - L) * (n - 1))));
      cx.setAttribute('x1', x(i)); cx.setAttribute('x2', x(i)); cx.setAttribute('visibility', 'visible');
      cd.setAttribute('cx', x(i)); cd.setAttribute('cy', y(q.c[i])); cd.setAttribute('visibility', 'visible');
      tip.innerHTML = esc(q.t[i]) + '<br>收盤 <b>' + num(q.c[i]) + '</b><br>前 16 根最高 ' + num(q.hi[i]) + '<br>前 16 根最低 ' + num(q.lo[i]) + (p && i >= q.on ? '<br>停損 ' + num(p.stop) + '・停利 ' + num(p.target) : '');
      tip.hidden = false;
      tip.style.left = Math.max(0, x(i) > W / 2 ? x(i) - tip.offsetWidth - 12 : x(i) + 12) + 'px';
    };
    svg.onpointerleave = svg.onpointercancel = hide;
  }
  var now30 = null, wide = 0;
  function redraw() {
    var el = document.getElementById('brk30chart');
    if (el && now30 && el.clientWidth) { wide = el.clientWidth; drawChart(el, now30); }
  }
  window.addEventListener('resize', function () { var el = document.getElementById('brk30chart'); if (el && el.clientWidth !== wide) redraw(); });
  function sum(rows) {
    var o = {n: 0, win: 0, R: 0, twd: 0, un: 0};
    rows.forEach(function (x) { o.twd += x.twd; if (x.open) { o.un += x.twd; return; } o.n++; o.R += x.r; if (x.r > 0.1) o.win++; });
    return o;
  }
  function record(d) {
    var fw = d.trades.filter(function (x) { return x.phase === '前測'; }), bt = d.trades.filter(function (x) { return x.phase === '回測'; });
    var f = sum(fw), b = sum(bt), show = fw.length ? fw : bt.slice(-8);
    return '<section class="card"><h2>30 分K 突破 模擬交易紀錄</h2><p class="sub">前測（' + esc(d.forward_start.slice(0, 10).replace(/-/g, '/')) + ' 夜盤起）已出場 ' + f.n + ' 筆、賺 ' + f.win + ' 筆、合計 ' + rtxt(f.R, 1) + 'R、' + money(f.twd) + ' 元（含未實現）</p>' +
      (fw.length ? '' : '<p class="sub">前測還沒有交易，先列最近 ' + show.length + ' 筆回測：</p>') +
      '<div class="scroll"><table><thead><tr><th>進場</th><th>方向</th><th>進場價</th><th>出場</th><th>出場價</th><th>R</th><th>元</th></tr></thead><tbody>' +
      show.slice().reverse().map(function (x) {
        return '<tr><td>' + esc(x.entry_t.slice(5)) + '</td><td>' + x.side + '・' + esc(x.kind) + '</td><td>' + num(x.entry) + '</td><td>' + (x.open ? '持倉中' : esc(x.exit_t.slice(5))) + '</td><td>' + (x.open ? '' : num(x.exit)) +
          '</td><td>' + rtxt(x.r, 2) + '</td><td>' + money(x.twd) + '</td></tr>';
      }).join('') + '</tbody></table></div><p class="sub">前測開始前的回測（規則就是用這段挑的，會偏樂觀）：' + b.n + ' 筆 ' + rtxt(b.R, 1) + 'R、' + money(b.twd) + ' 元・<a href="trades.html">完整歷史成交紀錄 →</a></p></section>';
  }
  function ledger(d) {
    var eq = CAP, pk = CAP, dd = 0, s = sum(d.trades), body = [];
    d.trades.forEach(function (x) {
      eq += x.twd; pk = Math.max(pk, eq); dd = Math.min(dd, eq - pk);
      body.unshift('<tr class="' + (x.side === '多' ? 'long' : 'short') + (x.open ? ' open' : '') + '"><td><span class="ph' + (x.phase === '前測' ? ' fw' : '') + '">' + x.phase + '</span></td><td>' + esc(x.entry_t) + '</td><td>' + x.side + '・' + esc(x.kind) +
        '</td><td>' + num(x.entry) + '</td><td>' + num(x.stop0) + '</td><td>' + (x.open ? '持倉中' : esc(x.exit_t)) + '</td><td>' + (x.open ? '' : num(x.exit)) + '</td><td>' + (x.open ? '停損 ' + num(x.stop) : esc(x.why)) +
        '</td><td>' + sgn(x.pts) + '</td><td>' + rtxt(x.r, 2) + '</td><td>' + money(x.twd) + '</td><td>' + num(eq) + '</td></tr>');
    });
    return '<section class="card"><h2>30 分K 突破</h2><p class="note">收盤突破前 16 根 30 分K 高低點，下一根開盤進場；停損 2 ATR、賺 1R 保本、3R 停利、最多抱 20 根。「前測」從 2026/12/24 夜盤起算，之前的回測就是挑規則用的資料，會偏樂觀。</p>' +
      '<div class="tiles"><div><span>帳戶</span><b>' + num(eq) + '</b><em>' + money(eq - CAP) + ' 元（' + rtxt((eq - CAP) / CAP * 100, 1) + '%）</em></div>' +
      '<div><span>已出場</span><b>' + s.n + ' 筆</b><em>賺 ' + s.win + ' 筆・勝率 ' + (s.n ? Math.round(s.win / s.n * 100) : 0) + '%</em></div>' +
      '<div><span>合計</span><b>' + rtxt(s.R, 1) + 'R</b><em>' + (s.un ? '未實現 ' + sgn(s.un) + ' 元' : '沒有持倉') + '</em></div><div><span>最大回落</span><b>' + num(dd) + '</b><em>元</em></div></div>' +
      '<div class="scroll"><table><thead><tr>' + ['階段', '進場時間', '方向', '進場價', '初始停損', '出場時間', '出場價', '出場原因', '點數', 'R', '損益（元）', '帳戶'].map(function (h) { return '<th>' + h + '</th>'; }).join('') +
      '</tr></thead><tbody>' + body.join('') + '</tbody></table></div></section>';
  }
  window.brk30Draw = function (d, why) {
    if (!d) {
      var miss = '<section class="card"><h2>30 分K 突破</h2><p class="note">' + esc(why || '沒有資料') + '</p></section>';
      put('brk30card', miss); put('brk30rec', ''); put('tx-brk30', miss);
      return;
    }
    now30 = d; put('brk30card', card(d)); redraw(); put('brk30rec', record(d)); put('tx-brk30', ledger(d));
  };
  var el = document.getElementById('brk30-data');
  if (el) window.brk30Draw(JSON.parse(el.textContent), '這次計算失敗，請看更新紀錄');
})();
