"""Download daily OHLC for DBS, OCBC, UOB and SGX into data/<CODE>.json and data/meta.json."""
import json, sys, time, urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

TICKERS = {"D05": "DBS", "O39": "OCBC", "U11": "UOB", "S68": "SGX"}
OUT = Path(__file__).resolve().parent.parent / "data"
HOSTS = ["query1.finance.yahoo.com", "query2.finance.yahoo.com"]
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"


def chart(sym, rng):
    err = None
    for attempt in range(3):
        for host in HOSTS:
            url = f"https://{host}/v8/finance/chart/{sym}?range={rng}&interval=1d&includePrePost=false"
            try:
                req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
                with urllib.request.urlopen(req, timeout=30) as r:
                    res = json.load(r)["chart"]["result"][0]
                off = res["meta"].get("gmtoffset", 28800)
                q = res["indicators"]["quote"][0]
                rows = {}
                for i, t in enumerate(res.get("timestamp") or []):
                    v = [q["open"][i], q["high"][i], q["low"][i], q["close"][i]]
                    if any(x is None for x in v):
                        continue
                    d = datetime.fromtimestamp(t + off, timezone.utc).strftime("%Y-%m-%d")
                    rows[d] = {"time": d, "open": round(v[0], 3), "high": round(v[1], 3), "low": round(v[2], 3), "close": round(v[3], 3)}
                return rows
            except Exception as e:
                err = e
        time.sleep(2 * (attempt + 1))
    raise RuntimeError(f"{sym} {rng}: {err}")


def via_yfinance(sym):
    import yfinance as yf
    df = yf.Ticker(sym).history(start=(datetime.now(timezone.utc) - timedelta(days=3700)).date().isoformat(),
                                interval="1d", auto_adjust=False, actions=False).dropna(subset=["Open", "High", "Low", "Close"])
    return {i.strftime("%Y-%m-%d"): {"time": i.strftime("%Y-%m-%d"), "open": round(float(r.Open), 3), "high": round(float(r.High), 3),
                                     "low": round(float(r.Low), 3), "close": round(float(r.Close), 3)} for i, r in df.iterrows()}


def main():
    OUT.mkdir(exist_ok=True)
    meta = {"updated_utc": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M"), "symbols": {}}
    failures = 0
    for code, name in TICKERS.items():
        f = OUT / f"{code}.json"
        merged = {b["time"]: b for b in (json.loads(f.read_text()) if f.exists() else [])}
        try:
            merged.update(chart(code + ".SI", "10y")); merged.update(chart(code + ".SI", "5d")); src = "chart API"
        except Exception as e:
            print(f"{code}: chart API failed ({e}); trying yfinance", file=sys.stderr)
            try:
                merged.update(via_yfinance(code + ".SI")); src = "yfinance"
            except Exception as e2:
                print(f"{code}: yfinance failed too ({e2}); keeping existing bars", file=sys.stderr)
                failures += 1; src = "unchanged"
        bars = [merged[k] for k in sorted(merged)]
        if bars:
            f.write_text(json.dumps(bars, separators=(",", ":")))
            meta["symbols"][code] = {"name": name, "bars": len(bars), "last": bars[-1]["time"]}
        print(f"{code}: {len(bars)} bars via {src}, last {bars[-1]['time'] if bars else '-'}")
    (OUT / "meta.json").write_text(json.dumps(meta, indent=1))
    if failures == len(TICKERS):
        sys.exit(1)


if __name__ == "__main__":
    main()
