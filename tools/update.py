"""The daily update. Reads content/universe.txt, pulls fresh data and writes what the app shows.

    python tools/update.py            everything (about 5 minutes the first time)
    python tools/update.py --quick    skip the slow extras (institutional holders, discovery)

What it does, in order:
  1. Financial statements of every company from SEC EDGAR -> growth, margins, cash, dilution
  2. Prices and market value from Yahoo Finance -> valuation and the score
  3. Recent SEC filings -> new contracts, results, share offerings, executive changes
  4. Number of funds reporting a position (13F filings), this quarter against the last
  5. Full-text search of SEC filings -> companies not yet on the list (Monday's discoveries)
  6. Industry and company headlines from Google News
  7. This week's plan: five discoveries, two companies to study, one case study

Output: public/data/companies.json and public/data/week.json. State that must survive
between runs (which companies were already featured) lives in data/state.json.
"""
import csv
import json
import os
import re
import sys
from datetime import date, timedelta

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import screen
import sources

ROOT = sources.ROOT
DATA = os.path.join(ROOT, "data")
OUT = os.path.join(ROOT, "public", "data")
TODAY = date.today()
QUICK = "--quick" in sys.argv

EVENT_ITEMS = {
    "1.01": ("contract", "Signed a material agreement (contract, partnership or financing)", "Firmó un acuerdo importante (contrato, alianza o financiamiento)"),
    "1.02": ("alert", "A material agreement was terminated", "Se canceló un acuerdo importante"),
    "1.05": ("alert", "Reported a cybersecurity incident", "Informó de un incidente de ciberseguridad"),
    "2.01": ("deal", "Completed an acquisition or a sale of assets", "Completó una adquisición o una venta de activos"),
    "2.02": ("results", "Reported financial results", "Publicó resultados financieros"),
    "2.05": ("alert", "Announced a restructuring", "Anunció una reestructuración"),
    "2.06": ("alert", "Wrote down the value of assets", "Redujo el valor contable de sus activos"),
    "3.01": ("alert", "Received a stock exchange listing warning", "Recibió una advertencia de la bolsa sobre su cotización"),
    "3.02": ("dilution", "Sold new shares in a private sale", "Vendió acciones nuevas en una venta privada"),
    "4.02": ("alert", "Said earlier financial statements cannot be relied on", "Dijo que sus estados financieros anteriores no son confiables"),
    "5.02": ("people", "Executive or director change", "Cambio de ejecutivo o director"),
}
EVENT_FORMS = {
    "10-Q": ("report", "Quarterly report", "Informe trimestral"), "10-K": ("report", "Annual report", "Informe anual"),
    "20-F": ("report", "Annual report", "Informe anual"), "40-F": ("report", "Annual report", "Informe anual"),
    "S-3": ("dilution", "Registered to sell new securities", "Se registró para vender nuevos valores"), "S-3ASR": ("dilution", "Registered to sell new securities", "Se registró para vender nuevos valores"),
    "S-1": ("dilution", "Registered to sell new shares", "Se registró para vender acciones nuevas"), "F-3": ("dilution", "Registered to sell new securities", "Se registró para vender nuevos valores"),
    "424B5": ("dilution", "Offering of new shares or debt", "Oferta de acciones nuevas o deuda"),
    "SC 13D": ("holder", "An investor reported owning more than 5%", "Un inversionista informó que posee más del 5%"),
    "SCHEDULE 13D": ("holder", "An investor reported owning more than 5%", "Un inversionista informó que posee más del 5%"),
}
NAME_STOP = {"INC", "CORP", "CORPORATION", "CO", "LTD", "PLC", "HOLDINGS", "HOLDING", "GROUP", "NV", "SA", "AG", "SE",
             "LIMITED", "COMPANY", "TECHNOLOGIES", "TECHNOLOGY", "INTERNATIONAL", "THE", "CLASS", "COM", "DE", "NEW"}


def load_json(path, default):
    if os.path.isfile(path):
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)
    return default


def save_json(path, value, pretty=False):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(value, fh, ensure_ascii=False, indent=1 if pretty else None, separators=None if pretty else (",", ":"))


def slug(text):
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


def parse_universe():
    industries, companies = [], []
    with open(os.path.join(ROOT, "content", "universe.txt"), encoding="utf-8") as fh:
        for n, raw in enumerate(fh, 1):
            line = raw.strip()
            if not line or (line.startswith("#") and not line.startswith("## ")):
                continue
            if line.startswith("## "):
                name, emoji, what = [p.strip() for p in line[3:].split("|")]
                industries.append({"id": slug(name), "name": name, "emoji": emoji, "what": what})
            elif line.startswith(">"):
                key, _, value = line[1:].partition(":")
                key, value = key.strip(), value.strip()
                industries[-1][key] = [p.strip().strip('"') for p in value.split(";")] if key == "search" else value
            else:
                ticker, _, desc = line.partition("|")
                if not desc:
                    sys.exit(f"content/universe.txt line {n}: expected 'TICKER | what it sells'")
                companies.append({"t": ticker.strip().upper(), "ind": industries[-1]["id"], "desc": desc.strip()})
    spanish(industries, companies)
    return industries, companies


def spanish(industries, companies):
    """Add the Spanish text from content/universe.es.txt (same layout, keyed by English industry name and ticker)."""
    path = os.path.join(ROOT, "content", "universe.es.txt")
    if not os.path.isfile(path):
        return
    by_name = {i["name"]: i for i in industries}
    by_ticker = {c["t"]: c for c in companies}
    ind = None
    with open(path, encoding="utf-8") as fh:
        for raw in fh:
            line = raw.strip()
            if line.startswith("## "):
                parts = [p.strip() for p in line[3:].split("|")]
                ind = by_name.get(parts[0])
                if ind is not None and len(parts) == 3:
                    ind["es"] = {"name": parts[1], "what": parts[2]}
            elif not line or line.startswith("#"):
                continue
            elif line.startswith(">"):
                key, _, value = line[1:].partition(":")
                if ind is not None and "es" in ind and key.strip() in ("why", "money", "metric", "risk"):
                    ind["es"][key.strip()] = value.strip()
            else:
                ticker, _, desc = line.partition("|")
                if ticker.strip().upper() in by_ticker and desc.strip():
                    by_ticker[ticker.strip().upper()]["desc_es"] = desc.strip()


def rounded(value, digits=1):
    return None if value is None else round(value, digits)


def short_name(name):
    name = re.sub(r"[,.]", "", name)
    name = re.sub(r"\s+(Inc|Corp|Corporation|Ltd|PLC|plc|N\.?V\.?|Holdings|Co|Limited|S\.?A\.?|AG|SE|/DE|/DE/|/NEW/?|Class A)\b.*$", "", name)
    return name.strip().title() if name.isupper() else name.strip()


def events_from(sub, cik):
    """What the company filed in the last 45 days, in plain words."""
    recent = sub["filings"]["recent"]
    since = (TODAY - timedelta(days=45)).isoformat()
    out = []
    for i, form in enumerate(recent["form"]):
        day = recent["filingDate"][i]
        if day < since:
            break
        url = sources.filing_url(cik, recent["accessionNumber"][i], recent["primaryDocument"][i])
        if form == "8-K":
            for item in (recent["items"][i] or "").split(","):
                if item in EVENT_ITEMS:
                    kind, text, text_es = EVENT_ITEMS[item]
                    out.append({"d": day, "k": kind, "x": text, "xe": text_es, "u": url})
        elif form in EVENT_FORMS:
            kind, text, text_es = EVENT_FORMS[form]
            out.append({"d": day, "k": kind, "x": text, "xe": text_es, "u": url})
    seen, unique = set(), []
    for e in out:
        if (e["d"], e["x"]) not in seen:
            seen.add((e["d"], e["x"]))
            unique.append(e)
    return unique[:10]


def holder_windows():
    """Funds report their holdings within 45 days of each quarter end. Returns the two
    latest complete reporting windows: [(quarter end, start, end), ...] newest first."""
    ends = []
    year = TODAY.year
    for y in (year, year - 1):
        for month, day in ((12, 31), (9, 30), (6, 30), (3, 31)):
            q = date(y, month, day)
            if q + timedelta(days=50) <= TODAY:
                ends.append(q)
    return [(q.isoformat(), (q + timedelta(days=1)).isoformat(), (q + timedelta(days=50)).isoformat()) for q in ends[:2]]


def holders(name):
    """Roughly how many funds list the company in their quarterly 13F report.

    It searches fund reports for the company name, so it is an estimate. What matters is
    the direction: more funds than last quarter, or fewer.
    """
    words = [w for w in re.sub(r"[^A-Z0-9 &]", " ", name.upper()).split()]
    keep = []
    for w in words:
        if w in NAME_STOP:
            break
        keep.append(w)
    keep = keep or words[:1]
    for phrase in (" ".join(keep[:2]), keep[0]):
        counts = [sources.full_text_search(phrase, "13F-HR", start, end)[1] for _, start, end in holder_windows()]
        if len(counts) == 2 and counts[0] >= 5:
            return {"now": counts[0], "prev": counts[1], "asof": holder_windows()[0][0]}
    return None


def build_company(seed, cik_cache, caps):
    """Everything the app shows about one company, or None if it cannot be analyzed."""
    t = seed["t"]
    if t not in cik_cache:
        found = sources.lookup_cik(t)
        if not found:
            print(f"  {t}: not found on SEC EDGAR, skipped")
            return None
        cik_cache[t] = {"cik": found[0], "name": found[1]}
    cik = cik_cache[t]["cik"]
    sub = sources.submissions(cik)
    facts = sources.company_facts(cik)
    if not sub or not facts:
        print(f"  {t}: no financial data on SEC EDGAR, skipped")
        return None
    m = screen.analyze(facts)
    if not m["asof"] or (TODAY - date.fromisoformat(m["asof"])).days > 420:
        print(f"  {t}: no recent financial statements in the SEC data, skipped")
        return None

    hist = sources.price_history(t)
    fx = sources.fx_to_usd(m["currency"])
    usd = lambda v: None if v is None or fx is None else v * fx
    c = {"t": t, "name": short_name(sub.get("name") or cik_cache[t]["name"]), "ind": seed["ind"], "desc": seed["desc"], "desc_es": seed.get("desc_es"),
         "cik": cik, "sic": sub.get("sicDescription") or "", "cur": m["currency"], "asof": m["asof"]}
    for key in ("new", "found"):
        if seed.get(key):
            c[key] = seed[key]

    for key in ("rev_ttm", "ni_ttm", "op_ttm", "fcf_ttm", "cash", "debt"):
        c[key] = None if usd(m[key]) is None else round(usd(m[key]))
    for key in ("gm", "opm", "fcfm", "g_q", "g_q_prev", "g_fy", "cagr3", "opm_change", "runway", "dilution"):
        c[key] = rounded(m[key])
    c["annual"] = [{"fy": row["end"][:7], **{k: None if usd(row[k]) is None else round(usd(row[k]))
                                             for k in ("rev", "gp", "op", "ni", "fcf")},
                    "shares": row["shares"]} for row in m["annual"]]

    c["price"] = c["mcap"] = c["ps"] = c["r1y"] = c["r3m"] = c["off_high"] = None
    c["spark"] = []
    if hist:
        closes = hist["closes"]
        c["price"] = round(hist["price"], 2)
        year = closes[-252:]
        c["r1y"] = rounded((closes[-1] / closes[-252] - 1) * 100) if len(closes) >= 252 else None
        c["r3m"] = rounded((closes[-1] / closes[-63] - 1) * 100) if len(closes) >= 63 else None
        c["off_high"] = rounded((closes[-1] / max(year) - 1) * 100)
        c["spark"] = [round(v, 2) for v in year[::5]]
        cap = caps.get(t)
        if cap:
            rate = sources.fx_to_usd(cap["currency"])
            c["mcap"] = round(cap["cap"] * rate) if rate else None
        elif m["shares"] and m["currency"] == "USD" and not any(f in ("20-F", "40-F") for f in sub["filings"]["recent"]["form"][:200]):
            c["mcap"] = round(hist["price"] * m["shares"])
    if c["mcap"] and c["rev_ttm"] and c["rev_ttm"] > 0:
        c["ps"] = rounded(c["mcap"] / c["rev_ttm"])

    c["score"] = screen.score(dict(m, rev_usd=c["rev_ttm"], ps=c["ps"], mcap=c["mcap"]))
    c["events"] = events_from(sub, cik)
    return c


def discover(industries, known):
    """Search the text of recent SEC filings for each industry's key phrases and list
    companies that mention them and are not on the list yet."""
    start, end = (TODAY - timedelta(days=270)).isoformat(), TODAY.isoformat()
    found = {}
    for ind in industries:
        for phrase in ind.get("search", []):
            hits, _ = sources.full_text_search(phrase, "10-K,S-1,20-F,F-1,10-Q", start, end)
            for h in hits:
                src = h["_source"]
                if "6770" in (src.get("sics") or []):  # blank-check shells
                    continue
                for display in src.get("display_names") or []:
                    match = re.match(r"^(.*?)\s+\(([A-Z][A-Z0-9.\-]*)[,)].*\(CIK (\d+)\)$", display)
                    if not match or match.group(2) in known:
                        continue
                    entry = found.setdefault(match.group(2), {
                        "t": match.group(2), "name": short_name(match.group(1)), "cik": int(match.group(3)),
                        "ind": ind["id"], "phrase": phrase, "hits": 0})
                    if entry["ind"] == ind["id"]:
                        entry["hits"] += 1
    return sorted(found.values(), key=lambda e: -e["hits"])


def plan_week(companies, discovered, state, cik_cache, caps):
    """Pick this week's five discoveries and two companies to study. Chosen once per week."""
    week = "%d-W%02d" % TODAY.isocalendar()[:2]
    weeks = state.setdefault("weeks", {})
    by_t = {c["t"]: c for c in companies}
    if week in weeks and all(t in by_t or t in weeks[week].get("extra", []) for t in weeks[week]["focus"]):
        return week, weeks[week]

    shown = {t for w in weeks.values() for t in w["discover"]}
    studied = {t for w in weeks.values() for t in w["focus"]}
    recent_inds = {by_t[t]["ind"] for w in list(weeks.values())[-2:] for t in w["focus"] if t in by_t}

    # two companies to study: the best scores not studied yet, from different industries
    # (under $25 billion in market value: the giants are already well covered elsewhere)
    ranked = sorted((c for c in companies if c["score"]["total"] is not None and c["t"] not in studied
                     and c["mcap"] and c["mcap"] < 25e9), key=lambda c: -c["score"]["total"])
    focus = []
    for c in ranked:
        if c["ind"] not in recent_inds and c["ind"] not in {by_t[t]["ind"] for t in focus}:
            focus.append(c["t"])
        if len(focus) == 2:
            break
    focus += [c["t"] for c in ranked if c["t"] not in focus][: 2 - len(focus)]

    # five discoveries: three found in SEC filings, two small companies already on the list
    picks, extra, used_inds = [], [], set()
    for d in discovered:
        if len(picks) == 3:
            break
        if d["t"] in shown or d["ind"] in used_inds:
            continue
        cik_cache.setdefault(d["t"], {"cik": d["cik"], "name": d["name"]})
        company = build_company({"t": d["t"], "ind": d["ind"], "desc": "", "new": d["phrase"]}, cik_cache, caps)
        # skip the very smallest companies: thinly traded and easy to manipulate
        if company and company["price"] and (company["mcap"] or 0) >= 150e6:
            company["desc"] = company["sic"].title() or "Recently found in SEC filings"
            companies.append(company)
            picks.append(d["t"])
            extra.append(d["t"])
            used_inds.add(d["ind"])
            state.setdefault("kept", {})[d["t"]] = {"ind": d["ind"], "phrase": d["phrase"], "cik": d["cik"], "name": d["name"], "week": week}
    small = sorted((c for c in companies if c["mcap"] and c["mcap"] < 5e9 and c["score"]["total"] is not None
                    and c["t"] not in shown and c["t"] not in focus and c["t"] not in picks),
                   key=lambda c: -c["score"]["total"])
    for c in small:
        if len(picks) == 5:
            break
        if c["ind"] not in used_inds:
            picks.append(c["t"])
            used_inds.add(c["ind"])
    weeks[week] = {"discover": picks, "focus": focus, "extra": extra, "n": len(weeks)}
    return week, weeks[week]


def main():
    industries, seeds = parse_universe()
    cik_cache = load_json(os.path.join(DATA, "cik.json"), {})
    state = load_json(os.path.join(DATA, "state.json"), {})
    print(f"{len(seeds)} companies in {len(industries)} industries")

    # Companies found in SEC filings in earlier weeks stay in the screener for good.
    known = {s["t"] for s in seeds}
    kept = state.setdefault("kept", {})
    for w in state.get("weeks", {}).values():  # finds made before this list existed
        for t in w.get("extra", []):
            d = next((d for d in state.get("discovered", []) if d["t"] == t), None)
            if d and t not in kept:
                kept[t] = {"ind": d["ind"], "phrase": d["phrase"], "cik": d["cik"], "name": d["name"], "week": next(k for k, v in state["weeks"].items() if v is w)}
    for t in [t for t in kept if t in known]:  # since added to universe.txt by hand
        del kept[t]
    caps = sources.market_caps([s["t"] for s in seeds] + list(kept))
    print(f"market values: {len(caps)} from Yahoo" + ("" if caps else " (unavailable, using price x shares)"))
    companies = []
    for i, seed in enumerate(seeds, 1):
        company = build_company(seed, cik_cache, caps)
        if company:
            companies.append(company)
        if i % 25 == 0:
            print(f"  {i}/{len(seeds)} analyzed")
            save_json(os.path.join(DATA, "cik.json"), cik_cache, pretty=True)

    for t, k in kept.items():
        cik_cache.setdefault(t, {"cik": k["cik"], "name": k["name"]})
        company = build_company({"t": t, "ind": k["ind"], "desc": "", "found": k["phrase"]}, cik_cache, caps)
        if company:
            company["desc"] = company["sic"].title() or "Found in SEC filings"
            companies.append(company)
    known |= set(kept)
    discovered = state.get("discovered", [])
    if not QUICK:
        print("searching SEC filings for new companies")
        discovered = [d for d in discover(industries, known) if d["hits"] >= 1]
        state["discovered"] = discovered[:150]

    week, plan = plan_week(companies, discovered, state, cik_cache, caps)
    by_t = {c["t"]: c for c in companies}
    for t in plan.get("extra", []):  # this week's finds carry the "new" badge
        if t in by_t and "new" not in by_t[t]:
            by_t[t]["new"] = by_t[t].get("found") or kept.get(t, {}).get("phrase", "")

    if not QUICK:
        print("counting funds that hold each company (13F filings)")
        for c in companies:
            c["holders"] = holders(c["name"])
    else:
        old = {c["t"]: c.get("holders") for c in load_json(os.path.join(OUT, "companies.json"), {}).get("companies", [])}
        for c in companies:
            c["holders"] = old.get(c["t"])

    print("reading the news")
    for ind in industries:
        ind["headlines"] = sources.news(ind.get("news", ind["name"]))
        ind.pop("search", None)
        ind.pop("news", None)
    for t in plan["focus"]:
        if t in by_t:
            by_t[t]["headlines"] = sources.news(f'"{by_t[t]["name"]}" {t}', days=30)

    # personal research notes: content/research/TICKER.md
    notes_dir = os.path.join(ROOT, "content", "research")
    for c in companies:
        path = os.path.join(notes_dir, c["t"] + ".md")
        if os.path.isfile(path):
            with open(path, encoding="utf-8") as fh:
                c["research"] = fh.read()
        path = os.path.join(notes_dir, c["t"] + ".es.md")
        if os.path.isfile(path):
            with open(path, encoding="utf-8") as fh:
                c["research_es"] = fh.read()

    stamp = TODAY.isoformat()
    save_json(os.path.join(OUT, "companies.json"), {"updated": stamp, "industries": industries, "companies": companies})
    save_json(os.path.join(OUT, "week.json"), {"updated": stamp, "week": week, "discover": plan["discover"],
                                               "focus": plan["focus"], "n": plan["n"]})
    save_json(os.path.join(DATA, "cik.json"), cik_cache, pretty=True)
    save_json(os.path.join(DATA, "state.json"), state, pretty=True)

    # one row per company per week, to check later how the scores and predictions turned out
    history = os.path.join(DATA, "history.csv")
    done = set()
    if os.path.isfile(history):
        with open(history, encoding="utf-8") as fh:
            done = {row["week"] for row in csv.DictReader(fh)}
    if week not in done:
        new_file = not os.path.isfile(history)
        with open(history, "a", encoding="utf-8", newline="") as fh:
            out = csv.writer(fh)
            if new_file:
                out.writerow(["week", "date", "ticker", "price", "mcap", "score", "growth", "ps"])
            for c in companies:
                out.writerow([week, stamp, c["t"], c["price"], c["mcap"], c["score"]["total"],
                              c["g_q"] if c["g_q"] is not None else c["g_fy"], c["ps"]])

    scored = sum(1 for c in companies if c["score"]["total"] is not None)
    print(f"done: {len(companies)} companies ({scored} scored), week {week}: study {plan['focus']}, discover {plan['discover']}")


if __name__ == "__main__":
    main()
