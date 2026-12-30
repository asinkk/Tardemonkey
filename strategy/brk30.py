"""台指期 30 分K 突破（2026-12-24 定案，跟 v3 並列前測）：專抓 5–10 小時的趨勢，多空都做、可留倉過盤。

規則（台指期近月，日盤＋夜盤 30 分K）：
  1. 進場：K 棒收盤突破前 16 根（約 8 小時）的最高點做多、跌破最低點放空；K 棒實體 ≥ 高低差一半，且 ≥ 前一根 ATR(14) 的 0.5 倍。
     訊號 K 收完後，下一根 30 分K 開盤進場。不看均線方向。
  2. 開倉時段跟 v3 限時段版一樣（v3 可開倉的那幾根 60 分K 裡面的 30 分K）。
  3. 停損 2 ATR（＝1R）。收盤賺到 1R 後，停損移到進場價＋成本（保本）。
  4. 停利 3R。同一根 K 停損、停利都碰到算停損。
  5. 進場後滿 20 根（10 小時交易時間）還沒出場，下一根開盤出場。
回測（2026-09-21～12-24 台指 30 分K）：69 筆、+25.8R。規則就是用這段資料挑的，所以 2026-12-24 夜盤起才算前測。
研究腳本在專案檔案 short-trend-study/。
"""
import bisect, datetime as dt

from backtest import tx_revised, us_dst, COST

N_BREAK, BODY_RNG, BODY_ATR = 16, 0.5, 0.5
STOP_ATR, BE_R, TARGET_R, MAX_BARS = 2.0, 1.0, 3.0, 20
N_CHART = 120                                      # 網頁走勢圖畫幾根
WARMUP = 130                                       # 前 130 根只用來暖指標
STEP = dt.timedelta(minutes=30)
FORWARD_START = dt.datetime(2026, 12, 24, 15, 0)   # 規則 12/24 下午定案，當天夜盤起算前測
MULT, FEE = 10, 25                                 # 試算 1 口微台（每點 10 元）、每次下單 25 元


def allowed(t):
    """v3 限時段版可開倉的 60 分K 拆成兩根 30 分K。"""
    return tx_revised(t) or tx_revised(t - STEP)


def signal(bars, atr, i):
    T, O, H, L, C = bars
    for s in (1, -1):
        body = (C[i] - O[i]) * s
        if body <= 0 or body < BODY_RNG * (H[i] - L[i]) or body < BODY_ATR * atr[i - 1]:
            continue
        if (C[i] - level(bars, i, s)) * s > 0:
            return s
    return 0


def level(bars, i, side):
    """第 i 根之前 16 根的最高（多）或最低（空）。"""
    return max(bars[2][i - N_BREAK:i]) if side > 0 else min(bars[3][i - N_BREAK:i])


def run(bars, ind):
    """回傳的交易欄位跟 v3.run 一樣，多了 target、why。"""
    T, O, H, L, C = bars
    atr, n = ind["ATR"], len(C)
    trades, i = [], WARMUP
    while i < n - 1:
        side = signal(bars, atr, i) if allowed(T[i]) else 0
        if not side:
            i += 1
            continue
        e, R = O[i + 1], STOP_ATR * atr[i]
        stop0 = stop = e - R * side
        target, be, still_open, j = e + TARGET_R * R * side, False, False, i + 1
        while True:
            worst, best = (L[j], H[j]) if side > 0 else (H[j], L[j])
            if (worst - stop) * side <= 0:
                gap = (O[j] - stop) * side <= 0
                px, why = (O[j] if gap else stop), ("保本停損" if be else "初始停損")
                why += "（跳空成交）" if round(px) != round(stop) else ""
                break
            if (best - target) * side >= 0:
                gap = (O[j] - target) * side > 0
                px, why = (O[j] if gap else target), "3R 停利"
                why += "（跳空成交）" if round(px) != round(target) else ""
                break
            if not be and (C[j] - e) * side >= BE_R * R:
                be, stop = True, e + COST * side
            if j + 1 >= n:
                px, why, still_open = C[j], "", True
                break
            if j - i >= MAX_BARS:
                j += 1
                px, why = O[j], f"滿 {MAX_BARS} 根出場"
                break
            j += 1
        trades.append(dict(t=T[i], side=side, kind="突破", R=R, r=((px - e) * side - COST) / R, bars=j - i, entry=e, entry_t=T[i + 1],
                           stop0=stop0, stop=stop, target=target, exit_t=T[j], exit=px, open=still_open, be=be, why=why))
        i = j
    return trades


def refine_times(trades, m1):
    """停損、停利的出場時間改成那根 30 分K 裡第一次碰到價格的那一分鐘。滿 20 根出場本來就是開盤那一刻。"""
    mT = [r[0] for r in m1]
    for x in trades:
        if x["open"] or x["why"].startswith("滿"):
            continue
        tgt = x["why"].startswith("3R")
        px, up = (x["target"] if tgt else x["stop"]), (x["side"] > 0) == tgt   # up：價格由下往上碰到
        k, end = bisect.bisect_left(mT, x["exit_t"]), x["exit_t"] + STEP
        while k < len(m1) and mT[k] < end:
            if (m1[k][2] >= px) if up else (m1[k][3] <= px):
                x["exit_t"] = mT[k]
                break
            k += 1
    return trades


def twd(x):
    return (x["r"] * x["R"] + COST) * MULT - (FEE if x["open"] else 2 * FEE)


def row(x, last_c):
    if x["open"]:
        x = dict(x, r=((last_c - x["entry"]) * x["side"] - COST) / x["R"])
    return {"side": "多" if x["side"] > 0 else "空", "kind": x["kind"], "entry_t": f"{x['entry_t']:%Y-%m-%d %H:%M}",
            "entry": round(x["entry"]), "stop0": round(x["stop0"]), "stop": round(x["stop"]), "target": round(x["target"]),
            "exit_t": "" if x["open"] else f"{x['exit_t']:%Y-%m-%d %H:%M}", "exit": "" if x["open"] else round(x["exit"]),
            "why": x["why"], "pts": round(x["r"] * x["R"] + COST), "r": round(x["r"], 2), "twd": round(twd(x)), "open": x["open"],
            "phase": "前測" if x["t"] >= FORWARD_START else "回測"}


def checks(bars, atr, i):
    T, O, H, L, C = bars
    out = {}
    for s, side in ((1, "多"), (-1, "空")):
        body, rng, lv, c = (C[i] - O[i]) * s, H[i] - L[i], level(bars, i, s), "紅" if s > 0 else "黑"
        out[side] = {
            "items": [{"name": n, "ok": bool(ok), "detail": d} for n, ok, d in (
                ("可進場時段", allowed(T[i]), f"{T[i]:%H:%M} 這根"),
                (f"收盤{'突破前 16 根最高' if s > 0 else '跌破前 16 根最低'}", (C[i] - lv) * s > 0, f"{lv:,.0f}"),
                (f"{c}K 實體 ≥ 高低差一半", body > 0 and body >= BODY_RNG * rng, f"實體 {C[i] - O[i]:+,.0f}、高低差 {rng:,.0f}"),
                ("實體 ≥ 0.5 ATR", body >= BODY_ATR * atr[i - 1], f"需 {BODY_ATR * atr[i - 1]:,.0f} 點"))],
            "stop": round(C[i] - STOP_ATR * atr[i] * s), "target": round(C[i] + TARGET_R * STOP_ATR * atr[i] * s), "R": round(STOP_ATR * atr[i])}
    return out


def chart(bars, pos):
    """網頁走勢圖：近 120 根的收盤、前 16 根高低；on＝持倉進場那根在圖上的位置（沒持倉或不在圖上是 -1）。"""
    T, C = bars[0], bars[4]
    ix = range(max(N_BREAK, len(T) - N_CHART), len(T))
    on = next((k for k, i in enumerate(ix) if pos and T[i] >= pos["entry_t"]), -1)
    return {"t": [f"{T[i]:%m-%d %H:%M}" for i in ix], "c": [round(C[i]) for i in ix],
            "hi": [round(level(bars, i, 1)) for i in ix], "lo": [round(level(bars, i, -1)) for i in ix], "on": on}


def summary(res, bars, m1, now, last_c, prev_gen=None, source="本機"):
    """res：live.evaluate(bars, run, STEP) 的結果 → 網頁 docs/brk30.js 要畫的 JSON（試算表 gsheet/brk30.gs 輸出同樣格式）。"""
    T, atr = bars[0], res["ind"]["ATR"]
    i, end = len(T) - 1, T[-1] + STEP
    trades = refine_times(res["trades"], m1)
    fmt = "%m-%d %H:%M"
    pos = sig = None
    x = res["pos"]
    if x:
        pts = (last_c - x["entry"]) * x["side"]
        held = x["bars"] - (now < end)            # 已收完的根數
        pos = {"side": "多" if x["side"] > 0 else "空", "entry_t": f"{x['entry_t']:{fmt}}", "entry": round(x["entry"]),
               "stop0": round(x["stop0"]), "stop": round(x["stop"]), "target": round(x["target"]), "R": round(x["R"]), "be": x["be"],
               "be_at": round(x["entry"] + BE_R * x["R"] * x["side"]), "pts": round(pts), "twd": round(pts * MULT - FEE),
               "to_stop": round((last_c - x["stop"]) * x["side"]), "to_target": round((x["target"] - last_c) * x["side"]),
               "held": held, "left": MAX_BARS - held,
               "pending": res["pending_exit"]["why"] if res["pending_exit"] else ""}
    x = res["sig"]
    if x:
        at = x["t"] + STEP
        sig = {"side": "多" if x["side"] > 0 else "空", "entry": round(x["entry"]), "stop": round(x["stop0"]), "target": round(x["target"]),
               "R": round(x["R"]), "at": f"{at:{fmt}}", "lag": max(0, round((now - at).total_seconds() / 60))}
    events = []
    for x in trades if prev_gen else []:
        side = "多" if x["side"] > 0 else "空"
        if x["entry_t"] > prev_gen:
            events.append(f"{x['entry_t']:{fmt}} {side}單進場 {x['entry']:,.0f}")
        if not x["open"] and x["exit_t"] > prev_gen:
            events.append(f"{x['exit_t']:{fmt}} {side}單出場 {x['exit']:,.0f}（{x['why']}）")
    return {"generated": f"{now:%Y-%m-%d %H:%M}", "source": source, "forward_start": f"{FORWARD_START:%Y-%m-%d %H:%M}",
            "night": "21:00–23:30" if us_dst(now) else "22:00–00:30", "bar": f"{T[-1]:{fmt}}", "bar_end": f"{end:%H:%M}", "forming": now < end,
            "atr": round(atr[i]), "hi": round(level(bars, i, 1)), "lo": round(level(bars, i, -1)),
            "pos": pos, "sig": sig, "checks": checks(bars, atr, i), "events": events, "chart": chart(bars, res["pos"]),
            "trades": [row(x, last_c) for x in trades]}
