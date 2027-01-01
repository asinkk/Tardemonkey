# Tardemonkey

## 台指期 v3 60 分K 即時訊號

從交易猴（txo-dashboard）複製過來的 v3 60 分K 策略，只用 Python 標準函式庫。
訊號、部位、停損只用台指期近月（TX）日盤＋夜盤 60 分K，只留 v3 限時段版。

| 檔案 | 用途 |
| --- | --- |
| `strategy/v3.py` | v3 規則（拉回進場、5 ATR 移動停利、日線濾網選項） |
| `strategy/backtest.py` | 指標、開倉時段（`tx_revised`）、手續費等共用函式 |
| `strategy/build_bars.py` | 1 分K 合成近月連續 60 分K（日盤 08:45 起、夜盤 15:00 起，換月回溯調整） |
| `strategy/collect_ticks.py` | 下載期交所前 30 個交易日每筆成交，轉成 1 分K 存到 `history/tx_1min/` |
| `strategy/collect_option_ticks.py` | 下載期交所前 30 個交易日選擇權每筆成交，只留台指選擇權 TXO（月選＋週三/週五週選，含夜盤），xz 壓縮存到 `history/txo_ticks/`（一天約 0.5–1.4 MB） |
| `strategy/live.py` | 即時訊號頁：history＋期交所即時 1 分K，算 v3 目前的部位、停損與進場條件，連同 30 分K、當沖、週選的狀態與走勢存成 `docs/live.json`，另外輸出 `docs/trades.html` |
| `docs/live.html`＋`docs/dash.js` | 即時訊號儀表板（總覽／v3／30 分K／當沖／週選五個分頁）。版面固定，不由程式產生；網路版讀試算表（`docs/sheet.js`），本機版讀 `docs/live.json`，格式相同 |
| `gsheet/dash.gs` | 試算表每次更新後，把儀表板要的 v3 狀態與各策略走勢存進隱藏的「資料_儀表板」，由 `gsheet/web.gs` 回傳。要排在 `github.gs` 後面、`board.gs` 前面 |
| `gsheet/board.gs` | 把同一份儀表板畫成試算表的五個分頁（總覽／v3／30分K／當沖／週選），走勢圖資料放在隱藏的「資料_圖表」。每次自動更新後重畫，走勢圖只在縱軸範圍變了才重建；總覽的黃色格子可選累計損益的期間。版面跑掉時手動執行 `boardRedraw`。要排在 Apps Script 檔案的最後一個 |
| `strategy/trades_page.py` | 歷史成交紀錄頁 `docs/trades.html`，只列 2026-09-21 起有完整日夜盤資料的成交（由 `live.py` 產生） |
| `strategy/orb.py` | 開盤區間突破（日盤當沖，A 版）：08:45–09:44 區間，09:45–12:59 先破哪邊做哪邊，多單區間 0.5–0.8 倍日 ATR、空單 ≥ 0.3 倍，停損停利各 1 ATR，13:44 平倉；由 `live.py` 每次一起算，輸出 `docs/orb.html`、`docs/orb.json`（前測 2026-12-15 起）。網頁版資料來自試算表的 `gsheet/orb.gs`（同樣規則，結果存「資料_當沖」A1，`web.gs` 一起回傳） |
| `strategy/brk30.py` | 30 分K 突破（跟 v3 並列、抓 5–10 小時的趨勢）：收盤突破前 16 根高低點進場，停損 2 ATR、賺 1R 保本、3R 停利、最多抱 20 根；由 `live.py` 每次一起算，放在 `docs/live.json` 的 `brk30`，`docs/dash.js` 畫在即時訊號頁、`docs/brk30.js` 畫在成交紀錄頁（前測 2026-12-24 夜盤起）。網頁版資料來自試算表的 `gsheet/brk30.gs`（同樣規則） |
| `gsheet/github.gs` | 試算表的「GitHub 上傳」選單：把 1 分K（`history/tx_1min/`）、每日行情（`history/tx_daily.csv`）和試算表算的模擬交易紀錄（`history/sheet/`）存回 main，手動或固定週期（每天一次／每 12、6、4 小時），資料沒變就不 commit。需要在選單貼上只限本倉庫 Contents 讀寫的 fine-grained token（存在指令碼屬性）。不含選擇權逐筆（檔案太大，仍由本機版收） |
| `strategy/forward.py` | v3 前測（2026/11/9 起算），輸出 `docs/strategy.html`、`history/forward_trades.csv` |

```
python strategy/live.py --out docs              # 抓即時資料
python strategy/live.py --out /tmp/x --offline  # 只用 history
```

網頁：https://asinkk.github.io/Tardemonkey/live.html（Settings → Pages 設 main 分支的 /docs）

排程：
- 即時訊號頁：在 Windows 電腦用工作排程器跑 `windows/run_live.ps1`，日盤每半小時（台北 :20/:50）、夜盤每小時（:06），
  訊號或部位有變、或收盤那次才推回 GitHub（一天大約 3 次 commit）。安裝見 `windows/README.md`。`strategy-live.yml` 只留手動觸發當備用。
- 每天收資料：同一台電腦週一到週六台北 06:32 跑 `windows/run_live.ps1 -Daily`，存期交所 1 分K 與台指選擇權逐筆（期交所只留 30 個交易日）、跑前測與即時訊號頁。
  `tx-ticks.yml` 只留手動觸發當備用。GitHub Actions 上已經沒有任何排程。
- 原本的排程鬧鐘 `clock.yml`（長時間 job 一路交棒）已移除：原版 txo-dashboard 用同樣做法被 GitHub 以違反 ToS 停用。
