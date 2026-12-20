"""台指選擇權儀表板：抓期交所盤後資料 → site/data.json。只用標準函式庫。

  python build.py               更新最新一日
  python build.py --backfill 13 補抓過去 13 個月的 30 天隱含波動率
"""
import csv, io, json, os, sys, time, urllib.parse, urllib.request
from datetime import date, datetime, timedelta, timezone
from math import erfc, exp, log, sqrt

BASE = os.path.dirname(os.path.abspath(__file__))
HIST = os.path.join(BASE, "data", "iv_history.csv")
OUT = os.path.join(BASE, "site", "data.json")
R = 0.015            # 無風險利率，只影響折現，影響很小
MIN_DAYS = 5         # 太近的到期日不納入 30 天波動率
UA = {"User-Agent": "Mozilla/5.0"}


def log_(*a):
    print(*a, flush=True)


def fetch(url, data=None, tries=4):
    body = urllib.parse.urlencode(data).encode() if data else None
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, body, UA), timeout=120) as r:
                return r.read()
        except Exception as e:
            if i == tries - 1:
                raise
            log_("重試", url, e)
            time.sleep(5 * (i + 1))


def download(kind, commodity, start, end):
    """期交所歷史行情下載（一次最多約一個月），只留一般交易時段。"""
    path = {"opt": "optDataDown", "fut": "futDataDown"}[kind]
    raw = fetch(f"https://www.taifex.com.tw/cht/3/{path}", {
        "down_type": "1", "commodity_id": commodity, "commodity_id2": "",
        "queryStartDate": start.strftime("%Y/%m/%d"), "queryEndDate": end.strftime("%Y/%m/%d")})
    text = raw.decode("cp950", "replace")
    if not text.startswith("交易日期"):
        raise RuntimeError(f"{kind} 下載格式不對：{text[:80]!r}")
    rows = list(csv.reader(io.StringIO(text)))
    head = [h.strip() for h in rows[0]]
    out = []
    for r in rows[1:]:
        if len(r) < 18:
            continue
        d = {h: v.strip() for h, v in zip(head, r) if h}
        if d["交易時段"] == "一般":
            out.append(d)
    return out


def num(s):
    try:
        return float(s)
    except (TypeError, ValueError):
        return None


# ---------- Black-76 ----------
def cdf(x):
    return 0.5 * erfc(-x / sqrt(2))


def price(F, K, T, v, call):
    s = v * sqrt(T)
    d1 = log(F / K) / s + s / 2
    d2 = d1 - s
    D = exp(-R * T)
    return D * (F * cdf(d1) - K * cdf(d2)) if call else D * (K * cdf(-d2) - F * cdf(-d1))


def implied(p, F, K, T, call):
    if not p or p <= 0:
        return None
    lo, hi = 0.01, 4.0
    if not price(F, K, T, lo, call) < p < price(F, K, T, hi, call):
        return None
    for _ in range(60):
        m = (lo + hi) / 2
        if price(F, K, T, m, call) < p:
            lo = m
        else:
            hi = m
    return (lo + hi) / 2


def interp(x, pts):
    """pts 依 x 排序；範圍外取端點。"""
    if x <= pts[0][0]:
        return pts[0][1]
    for (a, u), (b, v) in zip(pts, pts[1:]):
        if x <= b:
            return u + (v - u) * (x - a) / (b - a)
    return pts[-1][1]


def expiries(rows, day):
    """單日資料 → 各到期契約：遠期價、價平波動率、每檔資料。"""
    g = {}
    for r in rows:
        if r["交易日期"] != day:
            continue
        g.setdefault((r["到期月份(週別)"], r["契約到期日"]), {}).setdefault(
            float(r["履約價"]), {})["C" if r["買賣權"] == "買權" else "P"] = r
    y, m, d = map(int, day.split("/"))
    today, out = date(y, m, d), []
    for (cid, exp_), chain in g.items():
        if len(exp_) != 8:
            continue
        ed = date(int(exp_[:4]), int(exp_[4:6]), int(exp_[6:]))
        days = (ed - today).days
        if days <= 0:
            continue
        T = days / 365
        st = {k: (num(v.get("C", {}).get("結算價")), num(v.get("P", {}).get("結算價"))) for k, v in chain.items()}
        both = sorted((abs(c - p), k) for k, (c, p) in st.items() if c and p)[:5]
        if len(both) < 3:
            continue
        # 買賣權平價反推遠期價，取最接近價平五檔的中位數
        F = sorted(k + (st[k][0] - st[k][1]) * exp(R * T) for _, k in both)[len(both) // 2]
        ivs = {}
        for k in sorted(chain):
            v = implied(st[k][0] if k >= F else st[k][1], F, k, T, k >= F)
            if v:
                ivs[k] = v
        if len(ivs) < 3:
            continue
        out.append(dict(id=cid, exp=ed.isoformat(), days=days, F=F, chain=chain, st=st, ivs=ivs,
                        atm=interp(F, sorted(ivs.items()))))
    return sorted(out, key=lambda e: e["days"])


def iv30(exps):
    """以總變異數內插到 30 天。"""
    p = [(e["days"], e["atm"] ** 2 * e["days"]) for e in exps if e["days"] >= MIN_DAYS]
    if not p:
        return None
    if p[0][0] >= 30:
        return sqrt(p[0][1] / p[0][0])
    if p[-1][0] <= 30:
        return sqrt(p[-1][1] / p[-1][0])
    return sqrt(interp(30, p) / 30)


def load_hist():
    if not os.path.exists(HIST):
        return {}
    with open(HIST, encoding="utf-8") as f:
        return {r["date"]: float(r["iv30"]) for r in csv.DictReader(f)}


def save_hist(h):
    os.makedirs(os.path.dirname(HIST), exist_ok=True)
    with open(HIST, "w", encoding="utf-8", newline="\n") as f:
        f.write("date,iv30\n" + "".join(f"{d},{h[d]:.5f}\n" for d in sorted(h)))


def trading_days(rows):
    return sorted({r["交易日期"] for r in rows})


def add_hist(h, rows):
    for day in trading_days(rows):
        v = iv30(expiries(rows, day))
        if v:
            h[day.replace("/", "-")] = v


def backfill(months):
    h, end = load_hist(), date.today()
    for _ in range(months):
        start = end - timedelta(days=26)  # 期交所上限為一個月，2 月只有 28 天
        rows = download("opt", "TXO", start, end)
        add_hist(h, rows)
        save_hist(h)
        log_("補抓", start, end, "累積", len(h), "天")
        end = start - timedelta(days=1)
        time.sleep(2)


def check_delta(exps, day):
    """和期交所公布的 Delta 比對；日期對不上或抓不到就回傳 None，不影響主流程。"""
    try:
        api = "https://openapi.taifex.com.tw/v1/"
        m = json.loads(fetch(api + "DailyMarketReportOpt").decode("utf-8-sig"))
        if m[0]["Date"] != day.replace("/", ""):
            return None
        off = {(r["ContractMonth(Week)"], float(r["StrikePrice"]), r["CallPut"] == "買權"): float(r["Delta"])
               for r in json.loads(fetch(api + "DailyOptionsDelta").decode("utf-8-sig")) if r["Contract"] == "TXO"}
    except Exception as e:
        log_("Delta 比對略過：", e)
        return None
    diff = []
    for e in exps:
        T = e["days"] / 365
        for k, v in e["ivs"].items():
            s = v * sqrt(T)
            n = cdf(log(e["F"] / k) / s + s / 2)
            for call in (True, False):
                o = off.get((e["id"], k, call))
                if o is not None:
                    diff.append(abs((n if call else n - 1) - o))
    if not diff:
        return None
    diff.sort()
    return dict(n=len(diff), median=round(diff[len(diff) // 2], 4), max=round(diff[-1], 4))


def build():
    today = datetime.now(timezone(timedelta(hours=8))).date()
    start = today - timedelta(days=14)         # 涵蓋連假
    opt, fut = download("opt", "TXO", start, today), download("fut", "TX", start, today)
    days = [d for d in trading_days(opt) if expiries(opt, d)]
    days = [d for d in days if any(r["交易日期"] == d and num(r["結算價"]) for r in fut)]
    if not days:
        raise RuntimeError("找不到可用的交易日資料")
    day, prev = days[-1], (days[-2] if len(days) > 1 else None)

    def futs(d):
        return {r["到期月份(週別)"]: num(r["結算價"]) for r in fut
                if r["交易日期"] == d and len(r["到期月份(週別)"]) == 6 and num(r["結算價"])}
    f1, f0 = futs(day), futs(prev) if prev else {}
    h = load_hist()
    add_hist(h, opt)
    save_hist(h)
    exps = expiries(opt, day)
    old = {}
    for r in opt:
        if r["交易日期"] == prev:
            old[r["到期月份(週別)"], float(r["履約價"]), r["買賣權"]] = num(r["未沖銷契約數"]) or 0
    out = []
    for e in exps:
        curve, rows = sorted(e["ivs"].items()), []
        for k in sorted(e["chain"]):
            c, p = e["chain"][k].get("C", {}), e["chain"][k].get("P", {})
            oi = [int(num(x.get("未沖銷契約數")) or 0) for x in (c, p)]
            vol = [int(num(x.get("成交量")) or 0) for x in (c, p)]
            chg = [int(oi[i] - old.get((e["id"], k, n), 0)) if prev else None for i, n in enumerate(("買權", "賣權"))]
            rows.append([int(k), e["st"][k][0], e["st"][k][1], round(interp(k, curve), 4),
                         1 if k in e["ivs"] else 0, *oi, *chg, *vol])
        out.append(dict(id=e["id"], exp=e["exp"], days=e["days"], F=round(e["F"], 1), atm=round(e["atm"], 4), rows=rows))
    last = day.replace("/", "-")
    hist = [[d, round(h[d], 4)] for d in sorted(h) if d <= last][-250:]
    data = dict(date=last, prev=prev and prev.replace("/", "-"), r=R,
                generated=datetime.now(timezone(timedelta(hours=8))).strftime("%Y-%m-%d %H:%M"),
                futures=[dict(id=m, price=f1[m], prev=f0.get(m)) for m in sorted(f1)],
                expiries=out, hist=hist, check=check_delta(exps, day))
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    log_("完成", last, "契約", [(e["id"], e["days"], e["F"], e["atm"]) for e in out],
         "IV30", hist[-1], "歷史", len(hist), "天", "Delta 比對", data["check"])


if __name__ == "__main__":
    if len(sys.argv) > 2 and sys.argv[1] == "--backfill":
        backfill(int(sys.argv[2]))
    build()
