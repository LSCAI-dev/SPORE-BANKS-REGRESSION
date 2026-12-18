"""Download daily OHLC for DBS, OCBC, UOB and SGX into data/<CODE>.json and data/meta.json.

Yahoo's daily (1d) bars for SGX stocks lag: the day's bar often appears only the next day,
and until then the newest row is missing or frozen at a mid-session snapshot. So:
  1. 10-year + 5-day daily bars give the history (freshest wins),
  2. 30-minute bars for the last 5 days fill in any day the daily feed doesn't have yet,
  3. the latest trading day is rebuilt from the live quote (regularMarketPrice = last/closing
     price, day high/low) plus that day's 30-minute bars.
Falls back to yfinance, and merges with existing files so bars are never lost.
Run by .github/workflows/update-data.yml every weekday at 17:35 SGT and on demand. Run locally: python scripts/fetch_data.py
"""
import json, sys, time, urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

TICKERS = {"D05": "DBS", "O39": "OCBC", "U11": "UOB", "S68": "SGX"}
OUT = Path(__file__).resolve().parent.parent / "data"
HOSTS = ["query1.finance.yahoo.com", "query2.finance.yahoo.com"]
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"


def fetch(sym, rng, interval):
    err = None
    for attempt in range(3):
        for host in HOSTS:
            url = f"https://{host}/v8/finance/chart/{sym}?range={rng}&interval={interval}&includePrePost=false"
            try:
                req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
                with urllib.request.urlopen(req, timeout=30) as r:
                    return json.load(r)["chart"]["result"][0]
            except Exception as e:
                err = e
        time.sleep(2 * (attempt + 1))
    raise RuntimeError(f"{sym} {rng} {interval}: {err}")


def r3(v):
    return round(float(v), 3)


def day_of(ts, off):
    return datetime.fromtimestamp(ts + off, timezone.utc).strftime("%Y-%m-%d")


def bars_of(res):
    """(date, open, high, low, close) for every row with all four prices present."""
    off = res["meta"].get("gmtoffset", 28800)
    q = (res.get("indicators", {}).get("quote") or [{}])[0]
    out = []
    for i, t in enumerate(res.get("timestamp") or []):
        try:
            v = [q["open"][i], q["high"][i], q["low"][i], q["close"][i]]
        except (KeyError, IndexError, TypeError):
            continue
        if any(x is None for x in v):
            continue
        out.append((day_of(t, off), *v))
    return out


def daily(res):
    return {d: {"time": d, "open": r3(o), "high": r3(h), "low": r3(l), "close": r3(c)} for d, o, h, l, c in bars_of(res)}


def intraday_days(res):
    days = {}
    for d, o, h, l, c in bars_of(res):          # rows are in time order
        b = days.get(d)
        if b is None:
            days[d] = {"time": d, "open": r3(o), "high": r3(h), "low": r3(l), "close": r3(c)}
        else:
            b["high"] = max(b["high"], r3(h)); b["low"] = min(b["low"], r3(l)); b["close"] = r3(c)
    return days


def latest_from_quote(res, merged, intra):
    """Rebuild the latest trading day's bar from the live quote. Returns its date or None."""
    m = res.get("meta", {})
    px, ts = m.get("regularMarketPrice"), m.get("regularMarketTime")
    if px is None or ts is None:
        return None
    d = day_of(ts, m.get("gmtoffset", 28800))
    base = intra.get(d) or merged.get(d)
    if base is None:                            # no bars at all for that day: open = previous close
        prev = [k for k in merged if k < d]
        o = merged[max(prev)]["close"] if prev else px
        base = {"open": o, "high": max(o, px), "low": min(o, px)}
    hi = max(x for x in (base["high"], m.get("regularMarketDayHigh"), px) if x is not None)
    lo = min(x for x in (base["low"], m.get("regularMarketDayLow"), px) if x is not None)
    merged[d] = {"time": d, "open": r3(base["open"]), "high": r3(hi), "low": r3(lo), "close": r3(px)}
    return d


def via_yfinance(sym):
    import yfinance as yf
    df = yf.Ticker(sym).history(start=(datetime.now(timezone.utc) - timedelta(days=3700)).date().isoformat(),
                                interval="1d", auto_adjust=False, actions=False).dropna(subset=["Open", "High", "Low", "Close"])
    return {i.strftime("%Y-%m-%d"): {"time": i.strftime("%Y-%m-%d"), "open": r3(r.Open), "high": r3(r.High),
                                     "low": r3(r.Low), "close": r3(r.Close)} for i, r in df.iterrows()}


def update(code, merged):
    sym = code + ".SI"
    try:
        merged.update(daily(fetch(sym, "10y", "1d")))
        merged.update(daily(fetch(sym, "5d", "1d")))
        src = "chart API"
    except Exception as e:
        print(f"{code}: chart API failed ({e}); trying yfinance", file=sys.stderr)
        merged.update(via_yfinance(sym))
        src = "yfinance"
    try:
        res = fetch(sym, "5d", "30m")
        intra = intraday_days(res)
        added = [d for d in intra if d not in merged]
        for d in added:
            merged[d] = intra[d]
        last = latest_from_quote(res, merged, intra)
        src += f" + intraday (added {added or 'none'}, live quote for {last})"
    except Exception as e:
        print(f"{code}: intraday/quote step failed ({e}); daily bars only", file=sys.stderr)
    return src


def main():
    OUT.mkdir(exist_ok=True)
    meta = {"updated_utc": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M"), "symbols": {}}
    failures = 0
    for code, name in TICKERS.items():
        f = OUT / f"{code}.json"
        merged = {b["time"]: b for b in (json.loads(f.read_text()) if f.exists() else [])}
        try:
            src = update(code, merged)
        except Exception as e:
            print(f"{code}: all sources failed ({e}); keeping existing bars", file=sys.stderr)
            failures += 1; src = "unchanged"
        bars = [merged[k] for k in sorted(merged)]
        if bars:
            f.write_text(json.dumps(bars, separators=(",", ":")))
            meta["symbols"][code] = {"name": name, "bars": len(bars), "last": bars[-1]["time"]}
        print(f"{code}: {len(bars)} bars via {src}; last two: {bars[-2:]}")
    (OUT / "meta.json").write_text(json.dumps(meta, indent=1))
    if failures == len(TICKERS):
        sys.exit(1)


if __name__ == "__main__":
    main()
