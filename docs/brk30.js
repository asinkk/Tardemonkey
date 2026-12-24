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
      '<p class="lv">前 16 根最高 ' + num(d.hi) + '・最低 ' + num(d.lo) + '・ATR ' + num(d.atr) + '</p>' +
      (p ? '<details><summary class="sub">進場條件明細（持倉中，不會再開新倉）</summary>' + chk + '</details>'
         : '<h3>進場條件（看最後一根 K' + (d.forming ? '，以現價計）' : '）') + '</h3>' + chk) + '</section>';
  }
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
    put('brk30card', card(d)); put('brk30rec', record(d)); put('tx-brk30', ledger(d));
  };
  var el = document.getElementById('brk30-data');
  if (el) window.brk30Draw(JSON.parse(el.textContent), '這次計算失敗，請看更新紀錄');
})();
