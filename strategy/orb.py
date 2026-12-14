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
def esc(s):
    return html.escape(str(s))


def num(v):
    return f"{v:,.0f}"


def signed(v):
    return f"{v:+,.0f}"


def today_card(r, now):
    if r is None or r["date"] != now.date():
        nxt = "下一個交易日" if now.time() > CLOSE_BAR or now.weekday() >= 5 else "今天"
        return f'<div class="card"><div class="ch"><h2>今天</h2><span class="state flat">還沒開盤</span></div><p class="sub">{nxt} 08:45 開盤後開始畫區間。</p></div>'
    side = r.get("side")
    badge = {"range": ("flat", "區間形成中"), "wait": ("flat", "等突破"), "none": ("flat", "今天不做"),
             "open": ("long" if side == 1 else "short", "持有多單" if side == 1 else "持有空單"),
             "closed": ("flat", "今天已出場")}[r["state"]]
    kv = []
    if "hi" in r:
        kv.append(("區間高點", num(r["hi"]), "往上突破做多"))
        kv.append(("區間低點", num(r["lo"]), "往下跌破放空"))
    if r.get("atr"):
        ratio = r["rng"] / r["atr"] if "rng" in r else None
        kv.append(("區間大小", f"{num(r['rng'])} 點" if "rng" in r else "—", f"{ratio:.2f} 倍 ATR" if ratio else ""))
        kv.append(("日盤 ATR", num(r["atr"]), "停損、停利各 1 倍"))
    msg = ""
    if r["state"] == "range":
        msg = "09:45 區間才定案，之前不進場。"
    elif r["state"] == "wait":
        allow = [s for s, ok in (("多單（突破高點）", r.get("long_ok")), ("空單（跌破低點）", r.get("short_ok"))) if ok]
        msg = ("今天可做：" + "、".join(allow) + "。" if allow else "區間大小兩邊都不合格，突破了也不做。") + \
              f"12:59 前先突破哪邊就做哪邊。多單要區間 {LONG_RANGE[0]}–{LONG_RANGE[1]} 倍 ATR，空單要 ≥ {SHORT_RANGE[0]} 倍。"
    elif r["state"] == "none":
        msg = r.get("why", "")
    if side:
        kv += [("進場", num(r["entry"]), f"{r['entry_t']:%H:%M}"), ("停損", num(r["stop"]), "碰到就出場"),
               ("停利", num(r["target"]), "碰到就出場")]
        if r["state"] == "closed":
            kv.append(("出場", num(r["exit"]), f"{r['exit_t']:%H:%M} {r['reason']}"))
        else:
            kv.append(("目前", num(r["last"]), "13:44 收盤一定平倉"))
        kv.append(("損益", f"{signed(r['pts'])} 點", f"1 口微台 {signed(r['twd'])} 元"))
    cells = "".join(f"<div><span>{esc(a)}</span><b>{esc(b)}</b><em>{esc(c)}</em></div>" for a, b, c in kv)
    return (f'<div class="card"><div class="ch"><h2>今天 {r["date"]:%m/%d}</h2><span class="state {badge[0]}">{badge[1]}</span></div>'
            f'{f"<p class=alert>{esc(msg)}</p>" if msg else ""}<div class="kv">{cells}</div></div>')


def table(rows):
    if not rows:
        return '<p class="sub">還沒有交易。</p>'
    body = "".join(
        f"<tr><td>{r['date']:%Y-%m-%d}</td><td class=\"{'up' if r['side'] > 0 else 'dn'}\">{'多' if r['side'] > 0 else '空'}</td>"
        f"<td>{r['entry_t']:%H:%M}</td><td>{num(r['entry'])}</td><td>{r['exit_t']:%H:%M}</td><td>{num(r['exit'])}</td>"
        f"<td>{esc(r['reason'])}</td><td class=\"{'up' if r['pts'] > 0 else 'dn'}\">{signed(r['pts'])}</td><td>{signed(r['twd'])}</td></tr>"
        for r in reversed(rows))
    return ('<div class="scroll"><table><tr><th>日期</th><th>方向</th><th>進場</th><th>價格</th><th>出場</th><th>價格</th>'
            f'<th>原因</th><th>點數</th><th>微台(元)</th></tr>{body}</table></div>')


def summary(rows):
    if not rows:
        return "0 筆"
    pts = sum(r["pts"] for r in rows); win = sum(r["pts"] > 0 for r in rows)
    eq = pk = dd = 0
    for r in rows:
        eq += r["pts"]; pk = max(pk, eq); dd = min(dd, eq - pk)
    return (f"{len(rows)} 筆、勝 {win} 筆（{win / len(rows):.0%}）、合計 {signed(pts)} 點"
            f"（1 口微台 {signed(sum(r['twd'] for r in rows))} 元）、最大回落 {num(dd)} 點")


def render(res, now):
    closed = [r for r in res if r["state"] == "closed"]
    fwd = [r for r in closed if r["date"] >= FORWARD_START]
    bt = [r for r in closed if r["date"] < FORWARD_START]
    today = res[-1] if res else None
    skipped = sum(1 for r in res if r["state"] == "none")
    return f"""<!DOCTYPE html><html lang="zh-Hant"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="tm-generated" content="{now:%Y-%m-%d %H:%M}">
<title>開盤區間突破（當沖）</title>
<style>
:root {{ --bg:#fff; --panel:#f7f8fa; --line:#dfe3e8; --text:#1f2328; --muted:#656d76; --accent:#0a66c2; --up:#c62828; --dn:#2e7d32;
  --warnbg:#fff4e5; --warn:#8a4b00; }}
@media (prefers-color-scheme: dark) {{ :root {{ --bg:#0f1216; --panel:#171b21; --line:#2b313a; --text:#e6e8eb; --muted:#9aa4af;
  --accent:#5aa9ff; --up:#ff6b6b; --dn:#5cd08a; --warnbg:#3a2a10; --warn:#ffcf8a; }} }}
body {{ margin:0; background:var(--bg); color:var(--text); font:15px/1.5 -apple-system,"Segoe UI","Noto Sans TC","Microsoft JhengHei",sans-serif; }}
main {{ max-width:860px; margin:0 auto; padding:16px; }}
h1 {{ font-size:22px; margin:0; }} h2 {{ font-size:17px; margin:0; }}
.sub, .note {{ color:var(--muted); font-size:12.5px; margin:4px 0; }}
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
<p class="sub">網頁產生於台北 {now:%Y-%m-%d %H:%M}・一天最多一筆、13:44 前一定平倉、不留倉・<a href="live.html">← v3 即時訊號</a></p>
{today_card(today, now)}
<div class="card"><h2>前測（{FORWARD_START:%Y-%m-%d} 起）</h2><p class="sub">{summary(fwd)}</p>{table(fwd)}</div>
<div class="card"><h2>台指期 1 分K 回測（{bt[0]['date'] if bt else '—'} 起）</h2>
<p class="sub">{summary(bt)}；另外有 {skipped} 天沒突破或區間不合格沒做。</p>{table(bt)}</div>
<div class="card"><h2>規則</h2><ol class="note">
<li>開盤區間：08:45–09:44 的最高、最低（台指期近月）。</li>
<li>09:45–12:59 之間，先突破高點做多、先跌破低點放空；同一分鐘兩邊都破就不做。進場價是區間高／低點（跳空就用開盤價）。</li>
<li>區間大小（ATR＝日盤 14 日 ATR）：多單要 {LONG_RANGE[0]}–{LONG_RANGE[1]} 倍 ATR，空單要 ≥ {SHORT_RANGE[0]} 倍 ATR。先突破的那邊不合格，當天就不做。</li>
<li>停損、停利都是進場價 ± 1 倍 ATR，同一分鐘兩個都碰到算停損；都沒碰到就 13:44 收盤平倉。</li>
</ol>
<p class="note">每筆扣 {COST} 點成本；微台試算每點 {MULT} 元、一進一出手續費 {2 * FEE} 元。
長期回測（加權指數 60 分K 2024/3–2026/12，成本 0.03%）：363 筆、勝率 57%、合計 +36.8%、最大回落 −5.7%。
獲利主要來自空單，多單只在區間不大不小的日子才做。這頁只是模擬，不要拿來當下單依據。</p></div>
</main></body></html>
"""


def update(m1, now, out_dir, repo_root):
    res = compute(m1, os.path.join(repo_root, "history", "tx_daily.csv"))
    open(os.path.join(out_dir, "orb.html"), "w", encoding="utf-8").write(render(res, now))
    today = res[-1] if res else None
    data = {"generated": f"{now:%Y-%m-%d %H:%M}",
            "today": {k: (f"{v:%Y-%m-%d %H:%M}" if isinstance(v, dt.datetime) else str(v) if isinstance(v, dt.date) else v)
                      for k, v in (today or {}).items()}}
    json.dump(data, open(os.path.join(out_dir, "orb.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    return res
