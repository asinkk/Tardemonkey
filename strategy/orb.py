"""台指期日盤「開盤區間突破」當沖策略（A 版，2026-12-14 定案）：一天最多一筆、不留倉、多空都做。

規則（台指期近月，日盤 1 分K）：
  1. 開盤區間＝08:45–09:44 這 60 根 1 分K 的最高、最低。
  2. 09:45–12:59 之間，先往上突破區間高點就做多、先往下跌破低點就放空（同一分鐘兩邊都破就當天不做）。
     進場價＝區間高／低點（開盤就跳過去的話用那根 1 分K 的開盤價）。
  3. 區間大小要合格才做（ATR＝日盤 14 日 ATR，用前一天收完的值）：
       多單：區間介於 0.5–0.8 倍 ATR；空單：區間 ≥ 0.3 倍 ATR。先突破的那邊不合格，當天就不做。
  4. 停損＝進場價反向 1 倍 ATR，停利＝順向 1 倍 ATR；同一分鐘兩個都碰到算停損。都沒碰到就 13:44 那根收盤平倉。
回測（加權指數 60 分K 2024/3–2026/12）：363 筆、勝率 57%、合計 +36.8%、最大回落 −5.7%（成本 0.03%）。
研究腳本在專案檔案 one-a-day-study/。
"""
import csv, collections, datetime as dt, html, json, os

RANGE_END = dt.time(9, 45)      # 區間 08:45–09:44
LAST_ENTRY = dt.time(12, 59)    # 這分鐘之後不再進場
CLOSE_BAR = dt.time(13, 44)     # 13:44 那根收盤平倉
LONG_RANGE = (0.5, 0.8)
SHORT_RANGE = (0.3, 99.0)
STOP_ATR, TARGET_ATR = 1.0, 1.0
ATR_N = 14
FORWARD_START = dt.date(2026, 12, 15)   # 之前是用 1 分K 歷史回測，這天起算前測
COST, MULT, FEE = 3, 10, 25             # 每筆扣 3 點；試算 1 口微台（每點 10 元）、每次下單 25 元（一進一出 50）


def day_sessions(m1):
    """m1：build(…, 1) 的 [(開始時間, 開, 高, 低, 收, 量)]（換月已回溯調整）。回傳 {日期: [(時間, o, h, l, c)]}，只留日盤。"""
    out = collections.OrderedDict()
    for t, o, h, l, c, *_ in m1:
        if dt.time(8, 45) <= t.time() <= CLOSE_BAR:
            out.setdefault(t.date(), []).append((t, o, h, l, c))
    return out


def daily_from_csv(path):
    """history/tx_daily.csv 的日盤（成交量最大契約）→ {日期: (高, 低, 收)}。"""
    best = {}
    try:
        for r in csv.DictReader(open(path, encoding="utf-8")):
            if r["session"] != "日盤" or len(r["contract"]) != 6:
                continue
            d = dt.date.fromisoformat(r["date"]); v = float(r["volume"])
            if d not in best or v > best[d][0]:
                best[d] = (v, float(r["high"]), float(r["low"]), float(r["close"]))
    except FileNotFoundError:
        pass
    return {d: x[1:] for d, x in best.items()}


def atr_by_day(days, daily_csv):
    """日盤 14 日 ATR（Wilder），回傳 {日期: 該日收盤後的 ATR}。
    1 分K 還沒涵蓋的日子用 tx_daily.csv；兩邊接起來那天只用當天高低差（價格基準可能不同）。"""
    hist = daily_from_csv(daily_csv)
    first_m1 = min(days) if days else None
    seq = [(d, *hist[d], "csv") for d in sorted(hist) if first_m1 is None or d < first_m1]
    for d, b in days.items():
        if b[-1][0].time() < dt.time(13, 0):   # 還沒收盤的今天不算
            continue
        seq.append((d, max(x[2] for x in b), min(x[3] for x in b), b[-1][4], "m1"))
    out, a, prev = {}, None, None
    for d, h, l, c, src in seq:
        tr = h - l if prev is None or prev[1] != src else max(h - l, abs(h - prev[0]), abs(l - prev[0]))
        a = tr if a is None else a + (tr - a) / ATR_N
        out[d] = a
        prev = (c, src)
    return out


def run_day(bars, atr, final=False):
    """一天的日盤 1 分K → 當天結果 dict（含進行中的狀態）。final＝這天已經結束（不是最新一天）。"""
    rb = [b for b in bars if b[0].time() < RANGE_END]
    res = {"date": bars[0][0].date(), "atr": atr, "state": "range"}
    if not rb:
        return res
    hi, lo = max(b[2] for b in rb), min(b[3] for b in rb)
    res.update(hi=hi, lo=lo, rng=hi - lo)
    if bars[-1][0].time() < RANGE_END or atr is None:
        return res                                   # 區間還在形成
    ratio = (hi - lo) / atr
    res["ratio"] = ratio
    res["long_ok"] = LONG_RANGE[0] <= ratio <= LONG_RANGE[1]
    res["short_ok"] = SHORT_RANGE[0] <= ratio <= SHORT_RANGE[1]
    res["state"] = "wait"
    after = [b for b in bars if b[0].time() >= RANGE_END]
    for j, (t, o, h, l, c) in enumerate(after):
        if t.time() > LAST_ENTRY:
            res["state"] = "none"; res["why"] = "12:59 前沒有突破區間"
            return res
        up, dn = h > hi, l < lo
        if not (up or dn):
            continue
        if up and dn:
            res["state"] = "none"; res["why"] = f"{t:%H:%M} 同一分鐘上下都突破，當天不做"
            return res
        side = 1 if up else -1
        if not (res["long_ok"] if side > 0 else res["short_ok"]):
            lim = LONG_RANGE if side > 0 else SHORT_RANGE
            res["state"] = "none"
            res["why"] = (f"{t:%H:%M} 先{'突破高點' if side > 0 else '跌破低點'}，但區間 {ratio:.2f} 倍 ATR 不在"
                          f"{'做多' if side > 0 else '放空'}範圍（{lim[0]}–{lim[1] if lim[1] < 50 else '∞'}），當天不做")
            return res
        lvl = hi if side > 0 else lo
        e = o if (o - lvl) * side > 0 else lvl
        stop, tgt = e - side * STOP_ATR * atr, e + side * TARGET_ATR * atr
        res.update(state="open", side=side, entry_t=t, entry=e, stop=stop, target=tgt)
        for t2, o2, h2, l2, c2 in after[j:]:
            if ((l2 if side > 0 else h2) - stop) * side <= 0:
                px = o2 if (o2 - stop) * side <= 0 and t2 != t else stop
                res.update(state="closed", exit_t=t2, exit=px, reason="停損")
                break
            if ((h2 if side > 0 else l2) - tgt) * side >= 0:
                px = o2 if (o2 - tgt) * side >= 0 and t2 != t else tgt
                res.update(state="closed", exit_t=t2, exit=px, reason="停利")
                break
        else:
            last = after[-1]
            if last[0].time() >= CLOSE_BAR:
                res.update(state="closed", exit_t=last[0], exit=last[4], reason="13:44 收盤平倉")
            elif final:   # 結算日舊月 13:30 就收，或資料不完整：用最後一根收盤
                res.update(state="closed", exit_t=last[0], exit=last[4], reason=f"{last[0]:%H:%M} 收盤平倉（結算日）")
            else:
                res["last"] = last[4]
        if res["state"] == "closed":
            res["pts"] = (res["exit"] - e) * side - COST
        else:
            res["pts"] = (res["last"] - e) * side - COST
        res["twd"] = round(res["pts"] * MULT - 2 * FEE)
        return res
    res["state"] = "wait" if bars[-1][0].time() < CLOSE_BAR and not final else "none"
    if res["state"] == "none":
        res["why"] = "12:59 前沒有突破區間"
    return res


def compute(m1, daily_csv):
    days = day_sessions(m1)
    atr = atr_by_day(days, daily_csv)
    keys = sorted(atr)
    out = []
    last_day = max(days) if days else None
    for d, bars in days.items():
        prev = [k for k in keys if k < d]
        out.append(run_day(bars, atr[prev[-1]] if len(prev) >= ATR_N else None, final=d != last_day))
    return out


# ---------- 網頁 ----------
# ---------- 網頁 ----------
# 頁面本身只有版面＋一段 JS（orbDraw）；資料是 to_json() 的 JSON。
# 本機版把 JSON 直接嵌進頁面；GitHub 網頁版由 sheet.js 去 Google 試算表抓同樣格式的 JSON（試算表 orb.gs 算的）再呼叫 orbDraw。
def _hm(t):
    return f"{t:%H:%M}" if t else ""


def to_json(res, now):
    def row(r):
        o = {"date": f"{r['date']:%Y-%m-%d}", "state": r["state"]}
        for k in ("hi", "lo", "rng", "atr", "ratio", "entry", "stop", "target", "last", "exit", "pts"):
            if r.get(k) is not None:
                o[k] = round(r[k], 2)
        for k in ("long_ok", "short_ok", "side", "reason", "why", "twd"):
            if r.get(k) is not None:
                o[k] = r[k]
        for k in ("entry_t", "exit_t"):
            if r.get(k):
                o[k] = _hm(r[k])
        return o
    closed = [row(r) for r in res if r["state"] == "closed"]
    return {"generated": f"{now:%Y-%m-%d %H:%M}", "now": f"{now:%Y-%m-%d %H:%M}", "source": "本機",
            "forward_start": f"{FORWARD_START:%Y-%m-%d}", "today": row(res[-1]) if res else None,
            "trades": closed, "skipped": sum(1 for r in res if r["state"] == "none"),
            "rules": {"long": list(LONG_RANGE), "short": [SHORT_RANGE[0], None], "stop": STOP_ATR, "target": TARGET_ATR,
                      "cost": COST, "mult": MULT, "fee": FEE}}


DRAW_JS = r"""
function orbDraw(D) {
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]; }); };
  var num = function (v) { return Math.round(v).toLocaleString('en-US'); };
  var sg = function (v) { v = Math.round(v); return (v > 0 ? '+' : '') + v.toLocaleString('en-US'); };
  var R = D.rules, t = D.today, today = D.now.slice(0, 10);
  // 今天
  var h = '';
  if (!t || t.date !== today) {
    h = '<div class="ch"><h2>今天</h2><span class="state flat">還沒開盤</span></div><p class="sub">開盤 08:45 後開始畫區間。</p>';
  } else {
    var lab = {range: ['flat', '區間形成中'], wait: ['flat', '等突破'], none: ['flat', '今天不做'], closed: ['flat', '今天已出場'],
               open: [t.side > 0 ? 'long' : 'short', t.side > 0 ? '持有多單' : '持有空單']}[t.state];
    var kv = [], msg = '';
    if (t.hi != null) { kv.push(['區間高點', num(t.hi), '往上突破做多']); kv.push(['區間低點', num(t.lo), '往下跌破放空']); }
    if (t.atr) { kv.push(['區間大小', t.rng != null ? num(t.rng) + ' 點' : '—', t.rng != null ? (t.rng / t.atr).toFixed(2) + ' 倍 ATR' : '']);
                 kv.push(['日盤 ATR', num(t.atr), '停損、停利各 1 倍']); }
    if (t.state === 'range') msg = '09:45 區間才定案，之前不進場。';
    else if (t.state === 'wait') {
      var allow = [];
      if (t.long_ok) allow.push('多單（突破高點）');
      if (t.short_ok) allow.push('空單（跌破低點）');
      msg = (allow.length ? '今天可做：' + allow.join('、') + '。' : '區間大小兩邊都不合格，突破了也不做。') +
            '12:59 前先突破哪邊就做哪邊。多單要區間 ' + R.long[0] + '–' + R.long[1] + ' 倍 ATR，空單要 ≥ ' + R.short[0] + ' 倍。';
    } else if (t.state === 'none') msg = t.why || '';
    if (t.side) {
      kv.push(['進場', num(t.entry), t.entry_t]); kv.push(['停損', num(t.stop), '碰到就出場']); kv.push(['停利', num(t.target), '碰到就出場']);
      if (t.state === 'closed') kv.push(['出場', num(t.exit), t.reason.indexOf(t.exit_t) === 0 ? t.reason : t.exit_t + ' ' + t.reason]);
      else kv.push(['目前', num(t.last), '13:44 收盤一定平倉']);
      kv.push(['損益', sg(t.pts) + ' 點', '1 口微台 ' + sg(t.twd) + ' 元']);
    }
    h = '<div class="ch"><h2>今天 ' + t.date.slice(5).replace('-', '/') + '</h2><span class="state ' + lab[0] + '">' + lab[1] + '</span></div>' +
        (msg ? '<p class="alert">' + esc(msg) + '</p>' : '') + '<div class="kv">' +
        kv.map(function (x) { return '<div><span>' + esc(x[0]) + '</span><b>' + esc(x[1]) + '</b><em>' + esc(x[2]) + '</em></div>'; }).join('') + '</div>';
  }
  document.getElementById('orb-today').innerHTML = h;
  function summary(rows) {
    if (!rows.length) return '0 筆';
    var p = 0, w = 0, tw = 0, eq = 0, pk = 0, dd = 0;
    rows.forEach(function (r) { p += r.pts; tw += r.twd; if (r.pts > 0) w++; eq += r.pts; pk = Math.max(pk, eq); dd = Math.min(dd, eq - pk); });
    return rows.length + ' 筆、勝 ' + w + ' 筆（' + Math.round(w / rows.length * 100) + '%）、合計 ' + sg(p) + ' 點（1 口微台 ' + sg(tw) + ' 元）、最大回落 ' + num(dd) + ' 點';
  }
  function table(rows) {
    if (!rows.length) return '<p class="sub">還沒有交易。</p>';
    return '<div class="scroll"><table><tr><th>日期</th><th>方向</th><th>進場</th><th>價格</th><th>出場</th><th>價格</th><th>原因</th><th>點數</th><th>微台(元)</th></tr>' +
      rows.slice().reverse().map(function (r) {
        return '<tr><td>' + r.date + '</td><td class="' + (r.side > 0 ? 'up' : 'dn') + '">' + (r.side > 0 ? '多' : '空') + '</td><td>' + r.entry_t + '</td><td>' + num(r.entry) +
          '</td><td>' + r.exit_t + '</td><td>' + num(r.exit) + '</td><td>' + esc(r.reason) + '</td><td class="' + (r.pts > 0 ? 'up' : 'dn') + '">' + sg(r.pts) + '</td><td>' + sg(r.twd) + '</td></tr>';
      }).join('') + '</table></div>';
  }
  var fwd = D.trades.filter(function (r) { return r.date >= D.forward_start; }), bt = D.trades.filter(function (r) { return r.date < D.forward_start; });
  document.getElementById('orb-fwd').innerHTML = '<h2>前測（' + D.forward_start + ' 起）</h2><p class="sub">' + summary(fwd) + '</p>' + table(fwd);
  document.getElementById('orb-bt').innerHTML = '<h2>台指期 1 分K 回測（' + (bt.length ? bt[0].date : '—') + ' 起）</h2><p class="sub">' + summary(bt) +
    '；另外有 ' + D.skipped + ' 天沒突破或區間不合格沒做。</p>' + table(bt);
  document.getElementById('hdr-asof').textContent = (D.source === '本機' ? '網頁產生於' : 'Google 試算表算於') + '台北 ' + D.generated +
    '・一天最多一筆、13:44 前一定平倉、不留倉';
}
"""


def render(res, now):
    data = json.dumps(to_json(res, now), ensure_ascii=False).replace("</", "<\\/")
    return f"""<!DOCTYPE html><html lang="zh-Hant"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="tm-page" content="orb"><meta name="tm-generated" content="{now:%Y-%m-%d %H:%M}">
<title>開盤區間突破（當沖）</title>
<style>
:root {{ --bg:#fff; --panel:#f7f8fa; --line:#dfe3e8; --text:#1f2328; --muted:#656d76; --accent:#0a66c2; --up:#c62828; --dn:#2e7d32;
  --warnbg:#fff4e5; --warn:#8a4b00; }}
@media (prefers-color-scheme: dark) {{ :root {{ --bg:#0f1216; --panel:#171b21; --line:#2b313a; --text:#e6e8eb; --muted:#9aa4af;
  --accent:#5aa9ff; --up:#ff6b6b; --dn:#5cd08a; --warnbg:#3a2a10; --warn:#ffcf8a; }} }}
body {{ margin:0; background:var(--bg); color:var(--text); font:15px/1.5 -apple-system,"Segoe UI","Noto Sans TC","Microsoft JhengHei",sans-serif; }}
main {{ max-width:860px; margin:0 auto; padding:16px; }}
h1 {{ font-size:22px; margin:0; }} h2 {{ font-size:17px; margin:0; }}
.sub, .note, .asof {{ color:var(--muted); font-size:12.5px; margin:4px 0; }}
.card {{ background:var(--panel); border:1px solid var(--line); border-radius:10px; padding:14px; margin-top:12px; }}
.ch {{ display:flex; justify-content:space-between; align-items:center; gap:8px; }}
.state {{ font-weight:600; padding:4px 10px; border-radius:999px; font-size:14px; border:1px solid var(--line); }}
.state.long {{ color:#fff; background:var(--up); border-color:var(--up); }}
.state.short {{ color:#fff; background:var(--dn); border-color:var(--dn); }}
.state.flat {{ color:var(--muted); }}
.kv {{ display:grid; grid-template-columns:repeat(auto-fill,minmax(150px,1fr)); gap:8px; margin-top:10px; }}
.kv div {{ border:1px solid var(--line); border-radius:8px; padding:8px; }}
.kv span {{ display:block; font-size:12px; color:var(--muted); }}
.kv b {{ display:block; font-size:19px; font-weight:600; font-variant-numeric:tabular-nums; }}
.kv em {{ display:block; font-style:normal; font-size:12px; color:var(--muted); }}
.alert {{ background:var(--warnbg); color:var(--warn); border-radius:8px; padding:8px 10px; margin:10px 0 0; font-size:14px; }}
.scroll {{ overflow-x:auto; margin-top:8px; }}
table {{ border-collapse:collapse; width:100%; font-variant-numeric:tabular-nums; font-size:13px; }}
th, td {{ padding:5px 6px; text-align:right; border-bottom:1px solid var(--line); white-space:nowrap; }}
th {{ color:var(--muted); font-weight:500; }} th:nth-child(-n+2), td:nth-child(-n+2) {{ text-align:left; }}
.up {{ color:var(--up); }} .dn {{ color:var(--dn); }} a {{ color:var(--accent); }}
</style></head><body><main>
<h1>開盤區間突破（日盤當沖）</h1>
<p class="asof" id="hdr-asof">網頁產生於台北 {now:%Y-%m-%d %H:%M}</p>
<p class="sub"><a href="live.html">← v3 即時訊號</a></p>
<p class="alert" id="stale" hidden></p>
<div class="card" id="orb-today"></div>
<div class="card" id="orb-fwd"></div>
<div class="card" id="orb-bt"></div>
<div class="card"><h2>規則</h2><ol class="note">
<li>開盤區間：08:45–09:44 的最高、最低（台指期近月）。</li>
<li>09:45–12:59 之間，先突破高點做多、先跌破低點放空；同一分鐘兩邊都破就不做。進場價是區間高／低點（跳空就用開盤價）。</li>
<li>區間大小（ATR＝日盤 14 日 ATR）：多單要 {LONG_RANGE[0]}–{LONG_RANGE[1]} 倍 ATR，空單要 ≥ {SHORT_RANGE[0]} 倍 ATR。先突破的那邊不合格，當天就不做。</li>
<li>停損、停利都是進場價 ± 1 倍 ATR，同一分鐘兩個都碰到算停損；都沒碰到就 13:44 收盤平倉。</li>
</ol>
<p class="note">每筆扣 {COST} 點成本；微台試算每點 {MULT} 元、一進一出手續費 {2 * FEE} 元。
長期回測（加權指數 60 分K 2024/3–2026/12，成本 0.03%）：363 筆、勝率 57%、合計 +36.8%、最大回落 −5.7%。
獲利主要來自空單，多單只在區間不大不小的日子才做。這頁只是模擬，不要拿來當下單依據。</p>
<p class="note">網頁版資料來自 Google 試算表（試算表的 Apps Script 定時跟期交所抓 1 分K、照同樣規則算）；本機版是本機剛算好的結果。</p></div>
</main>
<script>{DRAW_JS}
orbDraw({data});
</script>
<script src="sheet.js"></script>
</body></html>
"""


def update(m1, now, out_dir, repo_root):
    res = compute(m1, os.path.join(repo_root, "history", "tx_daily.csv"))
    open(os.path.join(out_dir, "orb.html"), "w", encoding="utf-8").write(render(res, now))
    json.dump(to_json(res, now), open(os.path.join(out_dir, "orb.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    return res
