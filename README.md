# SPORE-BANKS-REGRESSION

Interactive linear regression channel charts for **DBS (D05)**, **OCBC (O39)**, **UOB (U11)** and **SGX (S68)**, hosted free on GitHub Pages.

## `index.html` — Log regression channels (10Y, 5Y, 2Y, 6M)
- Log price axis. **50%** = least-squares regression of log(close) vs time (straight on the log axis).
- **100%** = parallel line touching the highest high; **0%** = parallel line touching the lowest low.
- **75%** / **25%** = halfway between 50% and 100% / 0% and 50%.
- Per chart: trend %/yr, R², where the latest close sits in the channel, distance to the 0/50/100% lines. A table compares all banks and periods.

## `swing.html` — Swing channel & signals

- Rolling 100-day (daily) / 52-week (weekly) regression midline with ±1σ and ±2σ bands, plus the current straight channel.
- Long-only swing rules: buy when price reclaims the −1σ band in a rising channel (slope ≥ 5%/yr, Pearson R ≥ 0.5, weekly trend up); take profit at +1σ; exit below −2σ or when the slope turns down.
- Side panel: current status, backtest (win rate, drawdown, vs buy & hold) and trade list. All settings are editable on the page.
- Scroll to zoom, drag to pan, double-click to reset. `?s=O39&tf=W` opens OCBC weekly.

## Files
| File | Purpose |
|---|---|
| `index.html` | Log regression channels page (no external libraries) |
| `swing.html` | Swing channel with signals and backtest |
| `data/*.json` | Daily prices, ~10 years, refreshed by the Action |
| `scripts/fetch_data.py` | Pulls prices from Yahoo Finance (chart API, yfinance fallback) |
| `refresh.js` | **⟳ Update data** button (both pages) and auto pick-up of new prices while a page is open |
| `.github/workflows/update-data.yml` | Runs the update every weekday at 17:35 SGT, and on demand |
| `pine/` | TradingView Pine Script indicator + backtest of the same rules |

## Updating prices
- **Scheduled:** the GitHub Action runs every weekday at **5:35 PM Singapore time**. Open pages check for new prices every 5 minutes and redraw by themselves.
- **On demand:** click **⟳ Update data** at the top of either page. The first time, click ⚙ and paste a fine-grained GitHub token (only this repo, *Actions: Read and write*). It is saved only in your browser. The button then starts the Action, waits ~1 minute and redraws every chart and table. Without a token, *Just reload latest data* redraws from the newest prices already in the repo.
- GitHub can start scheduled runs 5–30 minutes late at busy times.

## One-time setup
1. **Settings → Actions → General → Workflow permissions**: *Read and write permissions* → Save.
2. **Settings → Pages**: Source *Deploy from a branch*, Branch `main`, folder `/ (root)` → Save.
3. **Actions → Update price data → Run workflow** to download prices the first time.
4. Open `https://lscai-dev.github.io/SPORE-BANKS-REGRESSION/`.

Not financial advice.
