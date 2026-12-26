"""Free data sources used by the pipeline: SEC EDGAR, Yahoo Finance prices, Google News.

Everything is fetched with the Python standard library, so there is nothing to install.
Responses are cached in data/cache for a few hours so repeated runs are fast and polite.
"""
import hashlib
import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from email.utils import parsedate_to_datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, "data", "cache")

# The SEC asks automated clients to identify themselves. Set SEC_USER_AGENT to your own
# "Name email" if you want to; the generic name below works for the endpoints used here.
SEC_UA = os.environ.get("SEC_USER_AGENT") or "growth-cards-research/1.0 (educational screener)"
BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36"

_last_call = {}


def fetch(url, ua, max_age_hours=20, pause=0.15, retries=3):
    """GET a URL and return its text, or None if it cannot be fetched. Cached on disk."""
    os.makedirs(CACHE, exist_ok=True)
    path = os.path.join(CACHE, hashlib.sha1(url.encode()).hexdigest() + ".txt")
    if os.path.isfile(path) and time.time() - os.path.getmtime(path) < max_age_hours * 3600:
        with open(path, encoding="utf-8") as fh:
            return fh.read()
    host = urllib.parse.urlparse(url).netloc
    for attempt in range(retries):
        wait = _last_call.get(host, 0) + pause - time.time()
        if wait > 0:
            time.sleep(wait)
        _last_call[host] = time.time()
        try:
            req = urllib.request.Request(url, headers={"User-Agent": ua, "Accept-Encoding": "identity"})
            with urllib.request.urlopen(req, timeout=40) as resp:
                text = resp.read().decode("utf-8", "replace")
            with open(path, "w", encoding="utf-8") as fh:
                fh.write(text)
            return text
        except urllib.error.HTTPError as err:
            if err.code == 404:
                return None
            time.sleep(2 + 4 * attempt)  # rate limited or a temporary server error
        except (urllib.error.URLError, TimeoutError, OSError):
            time.sleep(2 + 4 * attempt)
    return None


def fetch_json(url, ua, **kw):
    text = fetch(url, ua, **kw)
    if not text:
        return None
    try:
        return json.loads(text)
    except ValueError:
        return None


# ---------- SEC EDGAR ----------
def lookup_cik(ticker):
    """Ticker -> (cik, company name) using EDGAR's company search box."""
    url = "https://efts.sec.gov/LATEST/search-index?keysTyped=" + urllib.parse.quote(ticker)
    data = fetch_json(url, SEC_UA, max_age_hours=24 * 30)
    for hit in (data or {}).get("hits", {}).get("hits", []):
        src = hit["_source"]
        tickers = [t.strip().upper() for t in (src.get("tickers") or "").split(",")]
        if tickers[0] == ticker.upper():  # its main ticker, not a preferred share or warrant
            return int(hit["_id"]), re.sub(r"\s*\([^)]*\)\s*$", "", src["entity"]).strip()
    return None


def company_facts(cik):
    """Every number the company has reported in its financial statements (XBRL)."""
    return fetch_json(f"https://data.sec.gov/api/xbrl/companyfacts/CIK{cik:010d}.json", SEC_UA)


def submissions(cik):
    """The company's profile and its list of recent filings."""
    return fetch_json(f"https://data.sec.gov/submissions/CIK{cik:010d}.json", SEC_UA, max_age_hours=6)


def full_text_search(phrase, forms, start, end):
    """Search the text of all filings. Returns the list of hits (up to 100)."""
    query = urllib.parse.urlencode({
        "q": f'"{phrase}"', "forms": forms, "dateRange": "custom", "startdt": start, "enddt": end,
    })
    data = fetch_json("https://efts.sec.gov/LATEST/search-index?" + query, SEC_UA, max_age_hours=24 * 3)
    if not data:
        return [], 0
    return data["hits"]["hits"], data["hits"]["total"]["value"]


def filing_url(cik, accession, doc):
    return f"https://www.sec.gov/Archives/edgar/data/{cik}/{accession.replace('-', '')}/{doc}"


# ---------- Yahoo Finance (prices) ----------
def price_history(symbol):
    """Two years of daily closes. Returns dict(price, closes, currency, name) or None."""
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(symbol)}?range=2y&interval=1d"
    data = fetch_json(url, BROWSER_UA, max_age_hours=6, pause=0.25)
    try:
        result = data["chart"]["result"][0]
        closes = [c for c in result["indicators"]["quote"][0]["close"] if c is not None]
        meta = result["meta"]
        if not closes:
            return None
        return {"price": meta.get("regularMarketPrice") or closes[-1], "closes": closes,
                "currency": meta.get("currency"), "name": meta.get("longName") or meta.get("shortName")}
    except (TypeError, KeyError, IndexError):
        return None


def market_caps(symbols):
    """Market value in US dollars for each symbol: {symbol: dict(cap, currency)}.

    Yahoo wants a cookie and a token for this one. If that fails the pipeline falls back
    to price x shares from the filings, so an empty answer here is not fatal.
    """
    import http.cookiejar
    out = {}
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
    opener.addheaders = [("User-Agent", BROWSER_UA)]
    try:
        try:
            opener.open("https://fc.yahoo.com", timeout=20)
        except urllib.error.HTTPError:
            pass  # the 404 page still sets the cookie
        crumb = opener.open("https://query2.finance.yahoo.com/v1/test/getcrumb", timeout=20).read().decode()
        for i in range(0, len(symbols), 50):
            url = ("https://query2.finance.yahoo.com/v7/finance/quote?symbols="
                   + urllib.parse.quote(",".join(symbols[i:i + 50])) + "&crumb=" + urllib.parse.quote(crumb))
            data = json.loads(opener.open(url, timeout=30).read().decode())
            for q in data["quoteResponse"]["result"]:
                if q.get("marketCap"):
                    out[q["symbol"]] = {"cap": q["marketCap"], "currency": q.get("currency")}
            time.sleep(0.5)
    except (urllib.error.URLError, TimeoutError, OSError, ValueError, KeyError):
        pass
    return out


def fx_to_usd(currency):
    """How many US dollars one unit of the currency buys (1.0 for USD)."""
    if currency in (None, "USD"):
        return 1.0
    hist = price_history(f"{currency}USD=X")
    return hist["price"] if hist else None


# ---------- Google News ----------
def news(query, days=7, limit=6):
    url = "https://news.google.com/rss/search?" + urllib.parse.urlencode(
        {"q": f"{query} when:{days}d", "hl": "en-US", "gl": "US", "ceid": "US:en"})
    text = fetch(url, BROWSER_UA, max_age_hours=12, pause=0.5)
    if not text:
        return []
    items = []
    try:
        for item in ET.fromstring(text).iter("item"):
            title = item.findtext("title") or ""
            source = item.findtext("source") or ""
            if source and title.endswith(" - " + source):
                title = title[: -len(source) - 3]
            try:
                date = parsedate_to_datetime(item.findtext("pubDate")).strftime("%Y-%m-%d")
            except (TypeError, ValueError):
                date = ""
            items.append({"title": title, "source": source, "url": item.findtext("link"), "date": date})
    except ET.ParseError:
        return []
    items.sort(key=lambda i: i["date"], reverse=True)
    return items[:limit]
