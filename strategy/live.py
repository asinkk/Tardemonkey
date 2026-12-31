"""即時策略看板：台指期 v3（60 分K）目前的訊號、部位、停損與進場條件，兩組並列：
  - 限時段：只在日盤 08:45–11:45、夜盤 21:00–23:00（美國冬令 22:00–00:00）開始的 60 分K 開新倉
  - 不限時段：任何時間收完的 60 分K 都能開新倉（2026-12-11 加）
下面另外並列「30 分K 突破」（strategy/brk30.py，2026-12-24 加），規則獨立，不影響 v3。

資料：
  - history/tx_1min/：每天台北 06:32 存的期交所每筆成交（轉成 1 分K）
  - 期交所 MIS 即時 1 分K（getChartData1M）：補上目前或最近一個日盤、夜盤還沒存進 history 的部分
訊號、部位、停損全部只用台指期近月的日盤＋夜盤 60 分K。
策略規則完全沿用 v3.run（V3），這裡只負責接資料、判斷最後一根 K 是否已收完、
把結果整理成 docs/live.json，由固定版面的儀表板 docs/live.html＋docs/dash.js 讀來畫。條件明細（✓/✗）是顯示用的重算，判斷進出場以 run() 的結果為準。

用法：python strategy/live.py [--src history/tx_1min] [--out docs] [--offline]
"""
import argparse, bisect, csv, datetime as dt, glob, json, os, shutil, sys, tempfile, urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build_bars import build
from backtest import indicators, tx_revised, COST
import v3
import trades_page
import option_signal
import options_page
import collect_ticks
import orb
import brk30

MIS = "https://mis.taifex.com.tw/futures/api/"
MONTHS = "ABCDEFGHIJKL"
FORWARD_START = dt.datetime(2026, 11, 9, 8, 45)   # v3 規則 11/7 定案，11/9 起算前測（之前都算回測）
CAP, MULT, FEE = 200000, 10, 25                   # 本金 20 萬、1 口微台（每點 10 元）、每次下單 25 元
# 規則是 v3.V3，只在日盤 08:45–11:45、夜盤 21:00–23:00（美國冬令 22:00–00:00）開始的 K 開新倉（backtest.tx_revised）。
# 2026-12-11 Monkey 要求再加一組「不限時段」（任何時間收完的 60 分K 都能開新倉，其他規則完全一樣），跟限時段版並列比對。
STRATS = (("v3", tx_revised), ("v3all", None))
NAMES = {"v3": "v3（限時段）", "v3all": "v3（不限時段）"}
TRADES_START = dt.datetime(2026, 9, 21)           # 歷史成交紀錄頁只列這天起（有完整日夜盤 1 分K）的交易


def now_tpe():
    return dt.datetime.now(dt.timezone.utc).replace(tzinfo=None, microsecond=0) + dt.timedelta(hours=8)


# ---------- 即時 1 分K ----------
def post(ep, body):
    req = urllib.request.Request(MIS + ep, json.dumps(body).encode(),
                                 {"Content-Type": "application/json", "User-Agent": "Mozilla/5.0 (tardemonkey)"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read().decode("utf-8"))


def contract_code(sym, year_now):
    """TXFK6-F → 202611（月份字母 A–L，年份個位數）。"""
    y = year_now // 10 * 10 + int(sym[4])
    if y < year_now - 1:
        y += 10
    return f"{y}{MONTHS.index(sym[3]) + 1:02d}"


def fetch_live(now):
    """回傳 (sessions, info)。sessions：[(開始時間, {契約: {datetime: [o,h,l,c,v]}})]，每個盤別一筆；
    每個盤別抓成交量前兩大的契約，換月時 build_bars 才算得出新舊月價差。"""
    sessions, info = [], {}
    for mt, name in (("0", "日盤"), ("1", "夜盤")):
        try:
            q = post("getQuoteList", {"MarketType": mt, "SymbolType": "F", "KindID": "1", "CID": "TXF", "ExpireMonth": "",
                                      "RowSize": "全部", "PageNo": "", "SortColumn": "", "AscDesc": "A"})["RtData"]["QuoteList"]
        except Exception as e:
            info[name] = {"error": f"報價清單抓取失敗：{e}"}
            continue
        futs = [x for x in q if x.get("SymbolID", "").startswith("TXF") and len(x["SymbolID"]) > 4 and x["SymbolID"][3] in MONTHS]
        futs.sort(key=lambda x: -int(float(x.get("CTotalVolume") or 0)))
        by_contract, start = {}, None
        for k, f in enumerate(futs[:2]):
            try:
                d = post("getChartData1M", {"SymbolID": f["SymbolID"]})["RtData"]
            except Exception as e:
                info.setdefault(name, {"error": f"1 分K 抓取失敗：{e}"})
                continue
            base = dt.datetime.strptime(d["Quote"]["CDate"], "%Y%m%d")
            bars = {}
            for t, o, h, l, c, v in d.get("Ticks") or []:
                hh, mm = int(t[:2]), int(t[2:4])
                day = base + dt.timedelta(days=1) if mt == "1" and hh < 15 else base
                ts = day + dt.timedelta(minutes=hh * 60 + mm - 1)   # MIS 標的是這分鐘的結束時間
                o, h, l, c, v = float(o), float(h), float(l), float(c), int(float(v))
                b = bars.get(ts)
                if b is None:
                    bars[ts] = [o, h, l, c, v]
                else:
                    b[1] = max(b[1], h); b[2] = min(b[2], l); b[3] = c; b[4] += v
            if not bars:
                continue
            by_contract[contract_code(f["SymbolID"], now.year)] = bars
            if k == 0:
                start = min(bars)
                info[name] = {"symbol": f["SymbolID"], "name": f.get("DispCName"), "last": float(d["Quote"]["CLastPrice"] or 0),
                              "ref": float(d["Quote"]["CRefPrice"] or 0), "date": d["Quote"]["CDate"],
                              "last_minute": f"{max(bars):%Y-%m-%d %H:%M}", "minutes": len(bars)}
        if by_contract and start:
            sessions.append((start, by_contract))
    sessions.sort(key=lambda s: s[0])
    return sessions, info


def merged_dir(src, sessions):
    """把 history 的檔案連到暫存資料夾，再把 history 還沒有的即時分K 依盤別各寫成一個檔案，接在最後。"""
    files = sorted(glob.glob(os.path.join(src, "Daily_*.csv")))
    if not files:
        sys.exit(f"{src} 沒有 Daily_*.csv")
    last = None
    for f in files[-2:]:
        for r in csv.DictReader(open(f, encoding="utf-8")):
            t = dt.datetime.strptime(r["date"] + r["time"], "%Y%m%d%H%M")
            last = t if last is None or t > last else last
    tmp = tempfile.mkdtemp(prefix="txlive_")
    for f in files:
        shutil.copy(f, tmp)
    added, stem = 0, os.path.basename(files[-1])[:-4]
    for k, (_, by_contract) in enumerate(sessions, 1):
        rows = [(c, t, b) for c, bars in by_contract.items() for t, b in bars.items() if t > last]
        if not rows:
            continue
        rows.sort(key=lambda x: (x[0], x[1]))
        with open(os.path.join(tmp, f"{stem}_live{k}.csv"), "w", newline="", encoding="utf-8") as fh:
            w = csv.writer(fh)
            w.writerow(["date", "time", "contract", "open", "high", "low", "close", "volume"])
            for c, t, (o, h, l, cl, v) in rows:
                w.writerow([f"{t:%Y%m%d}", f"{t:%H%M}", c, f"{o:g}", f"{h:g}", f"{l:g}", f"{cl:g}", v])
        front = max(by_contract, key=lambda x: len(by_contract[x]))
        added += sum(1 for c, *_ in rows if c == front)
    return tmp, last, added


def fmt_lag(m):
    m = max(0, round(m))
    return f"{m} 分鐘" if m < 120 else f"{m // 60} 小時 {m % 60} 分" if m < 2880 else f"{m // 1440} 天"


# ---------- 資料缺口 ----------
def history_last(src):
    files = sorted(glob.glob(os.path.join(src, "Daily_*.csv")))
    last = None
    for f in files[-2:]:
        for r in csv.DictReader(open(f, encoding="utf-8")):
            t = dt.datetime.strptime(r["date"] + r["time"], "%Y%m%d%H%M")
            last = t if last is None or t > last else last
    return last


def find_gap(hist_last, sessions, now):
    """應該開盤卻沒有資料的盤別開始時間：history 最後一分鐘到即時資料第一分鐘之間，以及即時資料最後一分鐘到現在之間。
    只看平日 08:45 日盤、15:00 夜盤，不知道國定假日，所以假日會被當成缺口（補抓時期交所沒有檔案，只會留下提示）。"""
    def expected(a, b):
        out, d = [], a.date()
        while d <= b.date():
            if d.weekday() < 5:
                for hm in (dt.time(8, 45), dt.time(15, 0)):
                    st = dt.datetime.combine(d, hm)
                    if a < st <= b - dt.timedelta(minutes=5):
                        out.append(st)
            d += dt.timedelta(days=1)
        return out
    new = [t for _, bc in sessions for bars in bc.values() for t in bars if t > hist_last]
    if not new:
        return expected(hist_last, now)
    return expected(hist_last, min(new)) + expected(max(new), now)   # 中間缺的盤＋現在這盤即時資料沒出來


# ---------- K 棒 ----------
def with_dummy(bars, step):
    """在最後面多接一根「開高低收都等於最後收盤」的假 K，讓 run() 也會檢查最後一根 K 的訊號與出場。"""
    T, O, H, L, C = bars
    c = C[-1]
    return (T + [T[-1] + step], O + [c], H + [c], L + [c], C + [c])


def evaluate(bars, runner, step):
    ind = indicators(*bars)
    trades = runner(bars, ind)
    b2 = with_dummy(bars, step)
    trades2 = runner(b2, indicators(*b2))
    pos = next((x for x in trades if x["open"]), None)
    sig = next((x for x in trades2 if x["t"] == bars[0][-1]), None)
    pending_exit = None
    if pos:
        y = next((x for x in trades2 if x["t"] == pos["t"]), None)
        if y and not y["open"]:
            pending_exit = y
    return dict(ind=ind, trades=trades, pos=pos, sig=sig, pending_exit=pending_exit)


# ---------- 進出場時間（精確到分鐘） ----------
def exit_reason_v3(x):
    why = "移動停利" if (x["stop"] - x["entry"]) * x["side"] > COST else "保本停損" if x["be"] else "初始停損"
    return why + ("（跳空成交）" if round(x["exit"]) != round(x["stop"]) else "")


def first_touch(mT, m, start, end, stop, side):
    """[start, end) 之間第一根碰到停損的 1 分K 時間。"""
    i = bisect.bisect_left(mT, start)
    while i < len(m) and mT[i] < end:
        if (((m[i][3] if side > 0 else m[i][2]) - stop) * side) <= 0:
            return mT[i]
        i += 1
    return None


def refine_times(trades, m):
    """run() 的時間是 60 分K 的開始時間。停損出場改成 1 分K 第一次碰到停損的那一分鐘（m 是換月調整後的 1 分K）。"""
    mT = [r[0] for r in m]
    for x in trades:
        x.setdefault("why", "" if x["open"] else exit_reason_v3(x))
        if x["open"]:
            continue
        t = first_touch(mT, m, x["exit_t"], x["exit_t"] + dt.timedelta(minutes=60), x["stop"], x["side"])
        if t:
            x["exit_t"] = t
    return trades


# ---------- 條件明細（顯示用） ----------
def ck(name, ok, detail=""):
    return {"name": name, "ok": bool(ok), "detail": detail}


def proj_stop(e, ext, atr, side, stop_atr, max_atr):
    raw = abs(e - (ext - 0.1 * atr * side))
    stop = e - max(min(raw, stop_atr * atr), 0.5 * atr) * side
    return raw <= max_atr * atr, stop, raw


def v3_checks(bars, ind, i, allowed=tx_revised):
    """allowed=None 表示不限建立新倉時間（不列「可進場時段」這一項）。"""
    T, O, H, L, C = bars
    E20, E60, hist, MID, SD, ATR = (ind[k] for k in ("E20", "E60", "hist", "MID", "SD", "ATR"))
    p, out = v3.V3, {}
    for s, side in ((1, "多"), (-1, "空")):
        body, rng = (C[i] - O[i]) * s, H[i] - L[i]
        strong = body > 0 and body >= 0.5 * rng
        bb = MID[i] + 2 * SD[i] * s
        prev = H[i - 1] if s > 0 else L[i - 1]
        gt = ">" if s > 0 else "<"
        ok_stop, stop, raw = proj_stop(C[i], L[i] if s > 0 else H[i], ATR[i], s, p["stop_atr"], p["stop_atr"] + 0.5)
        out[side] = {
            "common": ([ck("可進場時段", allowed(T[i]), f"{T[i]:%H:%M} 這根")] if allowed else []) +
                      [ck(f"趨勢 EMA20 {gt} EMA60", (E20[i] - E60[i]) * s > 0, f"{E20[i]:,.0f} / {E60[i]:,.0f}")],
            "突破": [ck(f"{'紅' if s > 0 else '黑'}K 實體 ≥ 高低差一半", strong, f"實體 {(C[i] - O[i]):+,.0f}、高低差 {rng:,.0f}"),
                     ck("實體 ≥ 0.8 ATR", body >= p["body_atr"] * ATR[i - 1], f"需 {p['body_atr'] * ATR[i - 1]:,.0f} 點"),
                     ck(f"收盤{'站上布林上軌' if s > 0 else '跌破布林下軌'}", (C[i] - bb) * s > 0, f"{'上' if s > 0 else '下'}軌 {bb:,.0f}"),
                     ck(f"MACD 柱{'翻正' if s > 0 else '翻負'}", hist[i] * s > 0, f"{hist[i]:+,.1f}")],
            "拉回": [ck(f"{'紅' if s > 0 else '黑'}K 實體 ≥ 高低差一半", strong, ""),
                     ck(f"{'低點碰到' if s > 0 else '高點碰到'} EMA20", ((L[i] if s > 0 else H[i]) - E20[i]) * s <= 0, f"EMA20 {E20[i]:,.0f}"),
                     ck(f"收盤{'站回' if s > 0 else '壓回'} EMA20", (C[i] - E20[i]) * s > 0, ""),
                     ck(f"收盤{'過前一根高點' if s > 0 else '破前一根低點'}", (C[i] - prev) * s > 0, f"{prev:,.0f}"),
                     ck(f"EMA60 比 5 根前{'高' if s > 0 else '低'}", (E60[i] - E60[i - 5]) * s > 0, f"{E60[i] - E60[i - 5]:+,.0f}")],
            "stop": {"ok": ok_stop, "stop": stop, "raw": raw},
        }
    return out


# ---------- 輸出 ----------
def twd(x):
    return (x["r"] * x["R"] + COST) * MULT - (FEE if x["open"] else 2 * FEE)


def why_text(x):
    return x.get("why", "")


def trade_row(x, last_c=None):
    """last_c：持倉中的交易用這個價格算未實現損益（台指期用現價；None 表示用 run() 最後一根收盤）。"""
    if x["open"] and last_c is not None:
        pts = (last_c - x["entry"]) * x["side"]
        x = dict(x, r=(pts - COST) / x["R"])
    return {"signal": f"{x['t']:%Y-%m-%d %H:%M}", "kind": x["kind"], "side": "多" if x["side"] > 0 else "空",
            "entry_t": f"{x['entry_t']:%Y-%m-%d %H:%M}", "entry": round(x["entry"]), "stop0": round(x["stop0"]),
            "stop": round(x["stop"]), "exit_t": "" if x["open"] else f"{x['exit_t']:%Y-%m-%d %H:%M}",
            "exit": "" if x["open"] else round(x["exit"]), "r": round(x["r"], 2), "pts": round(x["r"] * x["R"] + COST),
            "twd": round(twd(x)), "open": x["open"], "be": x["be"], "why": why_text(x),
            "phase": "前測" if x["t"] >= FORWARD_START.replace(hour=0, minute=0) else "回測"}


def main():
    ap = argparse.ArgumentParser()
    here = os.path.dirname(os.path.abspath(__file__))
    ap.add_argument("--src", default=os.path.join(here, "..", "history", "tx_1min"))
    ap.add_argument("--out", default=os.path.join(here, "..", "docs"))
    ap.add_argument("--offline", action="store_true", help="不抓即時分K，只用 history")
    ap.add_argument("--now", help="測試用：假裝現在是台北時間 YYYY-mm-ddTHH:MM")
    a = ap.parse_args()

    now = dt.datetime.strptime(a.now, "%Y-%m-%dT%H:%M") if a.now else now_tpe()
    sessions, info = ([], {}) if a.offline else fetch_live(now)
    # 06:32 的存檔漏跑時，期交所即時 1 分K 只留最近一個日盤、一個夜盤，中間會缺。這時先去期交所補抓每日成交檔。
    gap = find_gap(history_last(a.src), sessions, now)
    if gap and not a.offline:
        print("資料缺口", [f"{g:%m-%d %H:%M}" for g in gap], "→ 補抓期交所每日成交")
        try:
            collect_ticks.collect(a.src, refresh=0)
        except Exception as e:
            print("補抓失敗", e)
        gap = find_gap(history_last(a.src), sessions, now)
    prev_gen = None
    try:
        prev_gen = dt.datetime.strptime(json.load(open(os.path.join(a.out, "live.json"), encoding="utf-8"))["generated"], "%Y-%m-%d %H:%M")
    except Exception:
        pass
    tmp, hist_last, added = merged_dir(a.src, sessions)
    try:
        rows = build(tmp, verbose=False)
        rows30 = build(tmp, 30, verbose=False)
        m1 = build(tmp, 1, verbose=False)   # 換月調整後的 1 分K，找停損觸價時間用
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    T = [r[0] for r in rows]
    hb = (T, *([r[k] for r in rows] for k in range(1, 5)))
    last_c = hb[4][-1]

    # 最後一根 60 分K 收完了沒
    v3_end = T[-1] + dt.timedelta(minutes=60)
    v3_forming = now < v3_end
    res = {}
    for key, allowed in STRATS:
        r = evaluate(hb, lambda b, ind: v3.run(b, ind, allowed, "12:45", v3.V3), dt.timedelta(minutes=60))
        r["checks"] = v3_checks(hb, r["ind"], len(T) - 1, allowed)
        refine_times(r["trades"], m1)
        res[key] = r

    # 30 分K 突破：獨立策略，出錯不擋 v3
    b30 = tuple([r[k] for r in rows30] for k in range(5))
    try:
        d30 = brk30.summary(evaluate(b30, brk30.run, brk30.STEP), b30, m1, now, last_c, prev_gen)
    except Exception as e:
        print("30 分K 突破計算失敗：", repr(e))
        d30 = None

    def pos_info(r):
        x = r["pos"]
        if not x:
            return None
        pts = (last_c - x["entry"]) * x["side"]
        R = x["R"]
        d = {"side": "多" if x["side"] > 0 else "空", "kind": x["kind"], "entry_t": f"{x['entry_t']:%Y-%m-%d %H:%M}",
             "entry": round(x["entry"]), "stop0": round(x["stop0"]), "stop": round(x["stop"]), "be": x["be"], "R": round(R),
             "pts": round(pts), "twd": round(pts * MULT - FEE), "to_stop": round((last_c - x["stop"]) * x["side"]),
             "be_at": round(x["entry"] + 1.0 * R * x["side"]),
             "trail_note": (f"保本後停損改成「進場後{'最高收盤 − 5 ATR' if x['side'] > 0 else '最低收盤 + 5 ATR'}」，只往有利方向移動；"
                            f"目前 ATR {r['ind']['ATR'][-1]:,.0f}")}
        if r["pending_exit"]:
            d["pending_exit"] = f"{why_text(r['pending_exit']) or '出場條件成立'}：下一根 K 開盤出場"
        return d

    def sig_time(x):
        """訊號確認（K 棒收完）的時間 = 訊號 60 分K 的結束。"""
        return x["t"] + dt.timedelta(minutes=60)

    def sig_info(r):
        x = r["sig"]
        if not x:
            return None
        return {"side": "多" if x["side"] > 0 else "空", "kind": x["kind"], "entry": round(x["entry"]),
                "stop": round(x["stop0"]), "R": round(x["R"]), "at": f"{sig_time(x):%m-%d %H:%M}",
                "lag": max(0, round((now - sig_time(x)).total_seconds() / 60))}

    def events(r):
        """上一次網頁更新之後發生的進出場（排程延誤或漏跑時，中間發生的事會在這裡補講）。"""
        if not prev_gen:
            return []
        out = []
        for x in r["trades"]:
            side = "多" if x["side"] > 0 else "空"
            if x["entry_t"] > prev_gen:
                st = sig_time(x)
                out.append(f"{x['entry_t']:%m-%d %H:%M} {side}單進場 {x['entry']:,.0f}（訊號 {st:%m-%d %H:%M} 成立，"
                           f"網頁 {now:%m-%d %H:%M} 才更新到，晚了 {fmt_lag((now - st).total_seconds() / 60)}）")
            if not x["open"] and x["exit_t"] > prev_gen:
                out.append(f"{x['exit_t']:%m-%d %H:%M} {side}單出場 {x['exit']:,.0f}（{why_text(x)}）")
        return out

    def rec(r):
        tr = [trade_row(x, last_c) for x in r["trades"]]
        fwd = [x for x in tr if x["phase"] == "前測"]
        bt = [x for x in tr if x["phase"] == "回測"]
        def summ(rs):
            closed = [x for x in rs if not x["open"]]
            return {"n": len(closed), "win": sum(x["r"] > 0.1 for x in closed), "R": round(sum(x["r"] for x in closed), 1),
                    "twd": sum(x["twd"] for x in rs)}
        return {"forward": fwd, "backtest": bt, "fsum": summ(fwd), "bsum": summ(bt)}

    ind = res["v3"]["ind"]
    levels = {k: round(ind[k][-1]) for k in ("E20", "E60", "ATR")} | \
             {"BBU": round(ind["MID"][-1] + 2 * ind["SD"][-1]), "BBL": round(ind["MID"][-1] - 2 * ind["SD"][-1])}
    data = {
        "generated": f"{now:%Y-%m-%d %H:%M}", "prev_generated": f"{prev_gen:%Y-%m-%d %H:%M}" if prev_gen else "",
        "gap": [f"{g:%m-%d %H:%M}" for g in gap],
        "last_price": last_c, "history_last": f"{hist_last:%Y-%m-%d %H:%M}", "live_minutes_added": added, "live": info,
    }
    for key, _ in STRATS:
        r = res[key]
        data[key] = {"bar": f"{T[-1]:%Y-%m-%d %H:%M}", "bar_end": f"{v3_end:%H:%M}", "forming": v3_forming,
                     "pos": pos_info(r), "sig": sig_info(r), "checks": r["checks"], "record": rec(r), "events": events(r),
                     "levels": levels}
    data["brk30"] = d30
    data["session"] = session_state(now)
    data["charts"] = {"v3": v3_chart(hb, ind)}
    os.makedirs(a.out, exist_ok=True)
    tx = [trade_row(x, last_c) for x in res["v3"]["trades"] if x["entry_t"] >= TRADES_START]
    tx_all = [trade_row(x, last_c) for x in res["v3all"]["trades"] if x["entry_t"] >= TRADES_START]
    open(os.path.join(a.out, "trades.html"), "w", encoding="utf-8").write(
        trades_page.render(tx, now, last_c, f"{max(T[0], TRADES_START):%Y-%m-%d}", (CAP, MULT, FEE, COST), tx_all, d30))
    # 開盤區間突破（日盤當沖）頁：只用日盤 1 分K，出錯不擋 v3
    try:
        od = orb.to_json(orb.update(m1, now, a.out, os.path.join(here, "..")), now)
        data["orb"] = od
        if od["today"]:       # 儀表板的當沖走勢：最近一個日盤的 1 分K
            day = [r for r in m1 if f"{r[0]:%Y-%m-%d}" == od["today"]["date"] and dt.time(8, 45) <= r[0].time() <= dt.time(13, 45)]
            data["charts"]["orb"] = {"t": [f"{r[0]:%H:%M}" for r in day], "c": [round(r[4]) for r in day]}
    except Exception as e:
        print("開盤區間突破頁更新失敗：", repr(e))
    # 週選即時訊號頁：v3 每筆進場（加上剛收完 K、下一根才進場的訊號）對應要買的週選與分批停利
    try:
        r = res["v3"]
        sigs = [{"entry_t": x["entry_t"], "side": x["side"], "kind": x["kind"]} for x in r["trades"]]
        if r["sig"] and not v3_forming and all(x["entry_t"] != r["sig"]["entry_t"] for x in sigs):
            sigs.append({"entry_t": r["sig"]["entry_t"], "side": r["sig"]["side"], "kind": r["sig"]["kind"]})
        od = option_signal.update(sigs, now, os.path.join(here, ".."), None if a.offline else post)
        od["v3"] = {"pos": ("多" if r["pos"]["side"] > 0 else "空") if r["pos"] else ""}
        od["forward_start"] = f"{option_signal.FORWARD_START:%Y-%m-%d}"
        data["charts"]["opt"] = od.pop("chart")
        keep = ("id", "target", "side", "strike", "cp", "entry", "peak", "last", "fills", "closed")
        data["options"] = [{k: x.get(k) for k in keep} for x in od["trades"] if x["target"] == option_signal.TARGET]
        open(os.path.join(a.out, "options.html"), "w", encoding="utf-8").write(options_page.render(od, now))
    except Exception as e:   # 週選頁出錯不擋期貨訊號頁
        print("週選即時訊號頁更新失敗：", repr(e))
    # 儀表板（docs/live.html，版面固定，不在這裡產生）的資料。最後才寫，當沖與週選出錯時其他部分照樣更新
    json.dump(data, open(os.path.join(a.out, "live.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1, default=str)
    print(f"現價 {last_c:,.0f}；history 到 {hist_last}，補上即時 {added} 分鐘；" + "；".join(
        f"{NAMES[k]} {'持倉' if res[k]['pos'] else '空手'}{'、訊號' if res[k]['sig'] else ''}" for k, _ in STRATS))


def v3_chart(hb, ind, n=120):
    """儀表板 60 分K 走勢圖：近 n 根收盤、EMA20、EMA60、布林通道。格式同 gsheet/dash.gs。"""
    f = lambda z: [round(x) for x in z[-n:]]
    band = [(m, s) for m, s in zip(ind["MID"], ind["SD"])][-n:]
    return {"t": [f"{t:%Y-%m-%d %H:%M}" for t in hb[0][-n:]], "c": f(hb[4]), "E20": f(ind["E20"]), "E60": f(ind["E60"]),
            "hi": [round(m + 2 * s) for m, s in band], "lo": [round(m - 2 * s) for m, s in band]}


def session_state(now):
    wd, t = now.weekday(), now.time()
    if wd < 5 and dt.time(8, 45) <= t < dt.time(13, 45):
        return "日盤交易中"
    if (wd < 5 and t >= dt.time(15, 0)) or (1 <= wd <= 5 and t < dt.time(5, 0)):
        return "夜盤交易中"
    return "休市"


if __name__ == "__main__":
    main()
