"""Turn a company's raw SEC numbers into the figures and the score shown in the app.

The score covers only what numbers can answer (growth, profitability, financial health,
dilution, valuation). Innovation, competitive advantage and management stay questions
for the reader, on purpose: no formula can judge them.
"""
from datetime import date, timedelta

REVENUE = ["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues", "SalesRevenueNet", "RevenuesNetOfInterestExpense",
           "RevenueFromContractWithCustomerIncludingAssessedTax", "Revenue", "RevenueFromContractsWithCustomers"]
COST = ["CostOfRevenue", "CostOfGoodsAndServicesSold", "CostOfGoodsSold", "CostOfSales"]
GROSS = ["GrossProfit"]
OPERATING = ["OperatingIncomeLoss", "ProfitLossFromOperatingActivities"]
NET = ["NetIncomeLoss", "ProfitLoss", "ProfitLossAttributableToOwnersOfParent"]
OCF = ["NetCashProvidedByUsedInOperatingActivities", "CashFlowsFromUsedInOperatingActivities"]
CAPEX = ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets",
         "PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities"]
SHARES = ["WeightedAverageNumberOfSharesOutstandingBasic", "WeightedAverageShares"]
ASSETS = ["Assets"]
CASH = ["CashAndCashEquivalentsAtCarryingValue", "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents",
        "CashAndCashEquivalents"]
SHORT_INVESTMENTS = ["MarketableSecuritiesCurrent", "ShortTermInvestments", "AvailableForSaleSecuritiesDebtSecuritiesCurrent",
                     "AvailableForSaleSecuritiesDebtSecurities", "CurrentInvestments", "OtherCurrentFinancialAssets"]
DEBT_TOTAL = ["LongTermDebt", "DebtLongtermAndShorttermCombinedAmount", "LongTermDebtAndCapitalLeaseObligations", "Borrowings"]
DEBT_LONG = ["LongTermDebtNoncurrent", "ConvertibleNotesPayableNoncurrent", "LongTermNotesPayable",
             "ConvertibleDebtNoncurrent", "SeniorNotes", "NoncurrentPortionOfNoncurrentBorrowings"]
DEBT_SHORT = ["LongTermDebtCurrent", "ConvertibleNotesPayableCurrent", "ShortTermBorrowings", "DebtCurrent"]


def _day(text):
    return date.fromisoformat(text)


def collect(facts, tags, largest=False):
    """All reported values of a concept: ({(start, end): row}, currency).

    Companies use different tags for the same concept. Normally the first tag that has a
    period wins. With largest=True the biggest value wins, which for revenue picks the
    total when a company also reports a partial figure under another tag.
    """
    rows, rank, currency = {}, {}, None
    for taxonomy in ("us-gaap", "ifrs-full"):
        group = (facts.get("facts") or {}).get(taxonomy, {})
        for n, tag in enumerate(tags):
            units = group.get(tag, {}).get("units")
            if not units:
                continue
            if "shares" in units:
                unit = "shares"
            else:
                # Some foreign companies add a US dollar translation for the latest year only:
                # the real reporting currency is the one with the most values.
                unit = currency if currency in units else max(units, key=lambda u: len(units[u]))
                currency = currency or unit
                if unit != currency:
                    continue
            own = {}
            for f in units[unit]:
                key = (f.get("start"), f["end"])
                # A later filing restates earlier periods (for example after a stock split).
                if key not in own or f["filed"] > own[key]["filed"]:
                    own[key] = f
            for key, f in own.items():
                if key not in rows or (largest and f["val"] > rows[key]["val"]):
                    rows[key] = f
    return rows, currency


def _span(key):
    return (_day(key[1]) - _day(key[0])).days if key[0] else 0


def annual(rows):
    """{end date: value} for full fiscal years."""
    return {k[1]: (k[0], r["val"]) for k, r in sorted(rows.items(), key=lambda kv: kv[0][1]) if 340 <= _span(k) <= 380}


def quarters(rows):
    """{end date: value} for single quarters. The fourth quarter is the year minus nine months."""
    out = {k[1]: r["val"] for k, r in rows.items() if 75 <= _span(k) <= 105}
    for (start, end), r in rows.items():
        if 340 <= _span((start, end)) <= 380 and end not in out:
            for (s2, e2), r2 in rows.items():
                if s2 == start and 255 <= _span((s2, e2)) <= 290:
                    out[end] = r["val"] - r2["val"]
    return dict(sorted(out.items()))


def _near(a, b, days=10):
    return abs((_day(a) - _day(b)).days) <= days


def ttm(rows):
    """Trailing twelve months: last full year + this year so far - same months last year."""
    years = annual(rows)
    if not years:
        q = list(quarters(rows).items())[-4:]
        if len(q) == 4 and (_day(q[-1][0]) - _day(q[0][0])).days < 300:
            return sum(v for _, v in q), q[-1][0]
        return None, None
    end = max(years)
    value = years[end][1]
    after = (_day(end) + timedelta(days=1)).isoformat()
    so_far = [(k, r) for k, r in rows.items() if k[0] and _near(k[0], after, 7) and _span(k) < 340]
    if so_far:
        key, cur = max(so_far, key=lambda kr: kr[0][1])
        year_ago = [(k, r) for k, r in rows.items() if k[0]
                    and _near(k[0], (_day(key[0]) - timedelta(days=365)).isoformat())
                    and _near(k[1], (_day(key[1]) - timedelta(days=365)).isoformat())]
        if year_ago:
            return value + cur["val"] - year_ago[0][1]["val"], key[1]
    return value, end


def instant(rows, on):
    """A balance sheet value on a given date."""
    for (start, end), r in rows.items():
        if start is None and end == on:
            return r["val"]
    return None


def year_ago_value(series, end):
    for other, value in series.items():
        if _near(other, (_day(end) - timedelta(days=365)).isoformat()):
            return value
    return None


def pct(new, old):
    if new is None or old is None or old <= 0:
        return None
    return (new / old - 1) * 100


def lerp(x, points):
    """Read a score off a line drawn through the given (value, score) points."""
    if x is None:
        return None
    if x <= points[0][0]:
        return float(points[0][1])
    for (x0, y0), (x1, y1) in zip(points, points[1:]):
        if x <= x1:
            return y0 + (y1 - y0) * (x - x0) / (x1 - x0)
    return float(points[-1][1])


def _minus(a_rows, b_rows):
    """Period by period difference of two series (revenue - cost = gross profit)."""
    return {k: dict(r, val=r["val"] - b_rows[k]["val"]) for k, r in a_rows.items() if k in b_rows}


def analyze(facts):
    """Read the financial statements. Money values stay in the reporting currency."""
    rev, currency = collect(facts, REVENUE, largest=True)
    gross, _ = collect(facts, GROSS)
    if not annual(gross):
        gross = _minus(rev, collect(facts, COST)[0])
    op, cur2 = collect(facts, OPERATING)
    net, cur3 = collect(facts, NET)
    ocf, _ = collect(facts, OCF)
    capex, _ = collect(facts, CAPEX)
    shares, _ = collect(facts, SHARES)
    currency = currency or cur2 or cur3 or "USD"

    m = {"currency": currency}
    rev_years = {e: v for e, (s, v) in annual(rev).items()}
    base_years = rev_years or {e: v for e, (s, v) in annual(net).items()}
    ends = sorted(base_years)[-6:]

    def at(rows, end):
        for e, (s, v) in annual(rows).items():
            if _near(e, end, 7):
                return v
        return None

    table = []
    for end in ends:
        o, c = at(ocf, end), at(capex, end)
        table.append({"end": end, "rev": rev_years.get(end), "gp": at(gross, end), "op": at(op, end),
                      "ni": at(net, end), "ocf": o, "fcf": None if o is None else o - (c or 0),
                      "shares": at(shares, end)})
    m["annual"] = table

    m["rev_ttm"], m["asof"] = ttm(rev)
    if m["asof"] is None:
        m["asof"] = ttm(net)[1]
    gp_ttm, op_ttm, ni_ttm = ttm(gross)[0], ttm(op)[0], ttm(net)[0]
    ocf_ttm, capex_ttm = ttm(ocf)[0], ttm(capex)[0]
    m["ni_ttm"], m["op_ttm"] = ni_ttm, op_ttm
    m["fcf_ttm"] = None if ocf_ttm is None else ocf_ttm - (capex_ttm or 0)
    r = m["rev_ttm"]
    has_sales = bool(r and r > 0)
    m["gm"] = gp_ttm / r * 100 if has_sales and gp_ttm is not None else None
    m["opm"] = op_ttm / r * 100 if has_sales and op_ttm is not None else None
    m["fcfm"] = m["fcf_ttm"] / r * 100 if has_sales and m["fcf_ttm"] is not None else None

    # growth
    q = quarters(rev)
    m["g_q"] = m["g_q_prev"] = None
    if q:
        ends_q = sorted(q)
        m["q_end"] = ends_q[-1]
        m["g_q"] = pct(q[ends_q[-1]], year_ago_value(q, ends_q[-1]))
        if len(ends_q) > 1:
            m["g_q_prev"] = pct(q[ends_q[-2]], year_ago_value(q, ends_q[-2]))
    ry = [row["rev"] for row in table]
    m["g_fy"] = pct(ry[-1], ry[-2]) if len(ry) >= 2 else None
    m["cagr3"] = None
    if len(ry) >= 4 and ry[-1] and ry[-4] and ry[-4] > 0 and ry[-1] > 0:
        m["cagr3"] = ((ry[-1] / ry[-4]) ** (1 / 3) - 1) * 100
    # operating margin: last full year against the year before
    m["opm_change"] = None
    if len(table) >= 2 and all(t["rev"] and t["op"] is not None for t in table[-2:]):
        m["opm_change"] = (table[-1]["op"] / table[-1]["rev"] - table[-2]["op"] / table[-2]["rev"]) * 100

    # balance sheet
    assets, _ = collect(facts, ASSETS)
    dates = [k[1] for k in assets if k[0] is None]
    m["cash"] = m["debt"] = None
    if dates:
        on = max(dates)
        m["bs_date"] = on
        pick = lambda tags: [v for v in (instant(collect(facts, [t])[0], on) for t in tags) if v is not None]
        cash = pick(CASH)
        if cash:
            m["cash"] = max(cash) + max(pick(SHORT_INVESTMENTS) or [0])
        total, long_, short = pick(DEBT_TOTAL), pick(DEBT_LONG), pick(DEBT_SHORT)
        m["debt"] = max(total + [sum([max(long_ or [0]), max(short or [0])])])
    m["runway"] = None
    if m["cash"] is not None and m["fcf_ttm"] is not None and m["fcf_ttm"] < 0:
        m["runway"] = m["cash"] / (-m["fcf_ttm"] / 12)

    # share count
    sq = {k[1]: r["val"] for k, r in shares.items() if 75 <= _span(k) <= 105}
    sy = [t["shares"] for t in table if t["shares"]]
    m["shares"] = m["dilution"] = None
    if sq:
        last = max(sq)
        m["shares"] = sq[last]
        m["dilution"] = pct(sq[last], year_ago_value(sq, last))
    if sy and (m["shares"] is None or (table[-1]["shares"] and table[-1]["end"] > max(sq or ["0"]))):
        m["shares"] = sy[-1]
    if m["dilution"] is None and len(sy) >= 2:
        m["dilution"] = pct(sy[-1], sy[-2])
    if m["dilution"] is not None and not -60 < m["dilution"] < 150:
        m["dilution"] = None  # a stock split or reverse split, not real dilution
    return m


def score(m):
    """Five scores from 0 to 10, an overall score from 0 to 100, and plain-language flags."""
    good, bad = [], []
    rev = m.get("rev_usd")
    growth = m["g_q"] if m["g_q"] is not None else m["g_fy"]
    pre_revenue = rev is None or rev < 5e6
    s = {}

    # 1. revenue growth
    s["growth"] = None if pre_revenue else lerp(growth, [(-20, 0), (0, 2), (10, 4), (20, 6), (30, 7.5), (50, 9), (80, 10)])
    if pre_revenue:
        bad.append(("Almost no revenue yet: the price rests on expectations, and the score cannot judge it", "Casi no tiene ingresos todavía: el precio se apoya en expectativas y la puntuación no puede juzgarlo"))
    elif growth is not None:
        if growth >= 30:
            good.append((f"Revenue is growing {growth:.0f}% a year", f"Los ingresos crecen {growth:.0f}% al año"))
        elif growth < 0:
            bad.append((f"Revenue is shrinking ({growth:.0f}%)", f"Los ingresos están cayendo ({growth:.0f}%)"))
        if m["g_q"] is not None and m["g_q_prev"] is not None:
            if m["g_q"] - m["g_q_prev"] >= 5:
                good.append((f"Growth is speeding up ({m['g_q_prev']:.0f}% → {m['g_q']:.0f}%)", f"El crecimiento se acelera ({m['g_q_prev']:.0f}% → {m['g_q']:.0f}%)"))
            elif m["g_q_prev"] - m["g_q"] >= 10:
                bad.append((f"Growth is slowing down ({m['g_q_prev']:.0f}% → {m['g_q']:.0f}%)", f"El crecimiento se frena ({m['g_q_prev']:.0f}% → {m['g_q']:.0f}%)"))

    # 2. profitability: margin level and direction
    parts = [(lerp(m["gm"], [(0, 0), (20, 3), (40, 6), (60, 8.5), (80, 10)]), 0.4),
             (lerp(m["opm"], [(-100, 0), (-30, 2), (0, 5), (15, 8), (30, 10)]), 0.4),
             (lerp(m["opm_change"], [(-10, 0), (0, 5), (10, 10)]), 0.2)]
    parts = [(v, w) for v, w in parts if v is not None]
    s["profit"] = None if pre_revenue or not parts else sum(v * w for v, w in parts) / sum(w for _, w in parts)
    if not pre_revenue:
        if m["opm"] is not None and m["opm"] > 15:
            good.append((f"Keeps {m['opm']:.0f}% of sales as operating profit", f"Conserva {m['opm']:.0f}% de las ventas como ganancia operativa"))
        if m["gm"] is not None and m["gm"] < 20:
            bad.append((f"Thin gross margin ({m['gm']:.0f}%): little is left after the cost of the product", f"Margen bruto bajo ({m['gm']:.0f}%): queda poco después del costo del producto"))
        if m["opm"] is not None and m["opm"] < 0 and m["opm_change"] is not None and m["opm_change"] > 5:
            good.append(("Still losing money, but losses are shrinking relative to sales", "Todavía pierde dinero, pero las pérdidas se reducen en relación con las ventas"))

    # 3. financial health: can it survive and fund its plans?
    fcf, cash, debt = m["fcf_ttm"], m["cash"], m["debt"] or 0
    if fcf is None or cash is None:
        s["health"] = None
    elif fcf >= 0:
        s["health"] = 10 if cash >= debt else 8.5 if debt - cash < 3 * fcf else 6.5
        good.append(("Generates cash: it funds itself without outside money", "Genera efectivo: se financia sola, sin dinero externo"))
        if debt - cash > 5 * max(fcf, 1):
            bad.append(("Debt is large compared with the cash it generates", "La deuda es grande comparada con el efectivo que genera"))
    else:
        s["health"] = lerp(m["runway"], [(0, 0), (6, 1), (12, 3), (24, 6), (48, 9), (72, 10)])
        if m["runway"] < 12:
            bad.append((f"Cash covers only about {m['runway']:.0f} months at the current burn rate", f"El efectivo alcanza solo para unos {m['runway']:.0f} meses al ritmo de gasto actual"))
        elif m["runway"] < 24:
            bad.append((f"About {m['runway']:.0f} months of cash left: it will probably need to raise money", f"Le quedan unos {m['runway']:.0f} meses de efectivo: probablemente tendrá que conseguir más dinero"))
        else:
            good.append((f"Burning cash, but has about {min(m['runway'] / 12, 10):.0f} years of it", f"Gasta más efectivo del que genera, pero tiene para unos {min(m['runway'] / 12, 10):.0f} años"))

    # 4. dilution
    s["dilution"] = lerp(m["dilution"], [(-3, 10), (0, 9), (2, 7.5), (5, 6), (10, 4), (20, 1.5), (35, 0)])
    if m["dilution"] is not None:
        if m["dilution"] >= 10:
            bad.append((f"Share count rose {m['dilution']:.0f}% in a year: each share owns a smaller piece", f"El número de acciones subió {m['dilution']:.0f}% en un año: cada acción representa una parte más pequeña"))
        elif m["dilution"] <= -1:
            good.append((f"Share count fell {-m['dilution']:.0f}% in a year (buybacks)", f"El número de acciones bajó {-m['dilution']:.0f}% en un año (recompras)"))

    # 5. valuation: price compared with sales and growth
    ps = m.get("ps")
    if ps is None:
        s["value"] = 0 if pre_revenue and m.get("mcap") else None
    elif growth is not None and growth > 5:
        # growth above 100% never lasts, so it is not allowed to excuse any price
        s["value"] = lerp(ps / min(growth, 100), [(0.1, 10), (0.25, 8), (0.5, 6), (1, 3.5), (2, 1.5), (4, 0)])
    else:
        s["value"] = lerp(ps, [(1, 6), (3, 4), (8, 2), (20, 0)])
    if ps is not None and ps > 30 and not pre_revenue:
        bad.append((f"Priced at {ps:.0f} times its yearly sales: years of growth are already in the price", f"Cotiza a {ps:.0f} veces sus ventas anuales: el precio ya incluye años de crecimiento"))

    weights = {"growth": 30, "profit": 20, "health": 20, "dilution": 10, "value": 20}
    have = {k: v for k, v in s.items() if v is not None}
    total = sum(have[k] * weights[k] for k in have) / sum(weights[k] for k in have) * 10 if len(have) >= 3 else None
    if pre_revenue and total is not None:
        total = min(total, 40)
    elif rev < 25e6 and total is not None:
        total = min(total, 55)
        bad.append(("Sales are still very small, so growth percentages say little", "Las ventas todavía son muy pequeñas, así que los porcentajes de crecimiento dicen poco"))
    return {"total": None if total is None else round(total),
            "parts": {k: None if v is None else round(v, 1) for k, v in s.items()},
            "good": [en for en, _ in good], "bad": [en for en, _ in bad],
            "good_es": [es for _, es in good], "bad_es": [es for _, es in bad]}
