# 📈 Stock Talks

A learn-by-cards app for finding and analyzing growth companies, with a research pipeline
that updates itself every day.

- **Learn**: 12 modules of fundamental analysis in short cards with quiz questions, plus 12 case
  studies of famous successes and failures.
- **Today**: a weekly routine. Monday five unfamiliar companies, Tuesday to Friday one company
  studied step by step (business model, financial statements, competitors, potential and
  risks), Saturday a case study, Sunday a review.
- **Screener**: about 200 companies in 15 industries, scored every day from their official
  filings.
- **My list**: the companies you follow, their latest filings, and a journal that keeps the
  price on the day of each verdict so you can check your predictions later.

It is a plain static website: no server, no accounts, no costs. Notes and progress are kept in
the browser on each device. **It is a learning tool, not financial advice.**

## Try it on your computer

```
python tools/build_cards.py
python tools/update.py
python -m http.server 8000 --directory public
```

Then open http://localhost:8000. Only Python 3 is needed, with nothing to install.
The first update takes about ten minutes; later ones reuse the downloaded data for a few hours.
`python tools/update.py --quick` skips the two slow steps (fund holders and discovery).

## What the daily update does

`tools/update.py` reads `content/universe.txt` and:

1. Downloads each company's reported figures from **SEC EDGAR** and computes revenue growth,
   margins, free cash flow, cash, debt, cash runway and the change in share count.
2. Gets prices and market values from **Yahoo Finance** and computes price ÷ sales.
3. Scores each company from 0 to 100 (`tools/screen.py`): growth 30%, profitability 20%,
   financial health 20%, valuation 20%, dilution 10%.
4. Reads each company's **recent filings** and labels them: new material agreement (8-K item
   1.01), results, share offerings, executive changes, warnings.
5. Counts how many funds list the company in their quarterly **13F** report, now and a quarter
   earlier (an estimate, from a name search).
6. Searches the **full text of SEC filings** for each industry's key phrases to find companies
   that are not on the list yet.
7. Collects industry headlines from **Google News**.
8. Chooses the week's plan once per week: five discoveries and two companies to study that
   were not featured before. The choice is remembered in `data/state.json`.
9. Appends one row per company per week to `data/history.csv` (price, score, growth), so the
   scores can be checked against what happened later.

Known limits: the score only judges numbers, not the product, the moat or the people. Some
foreign companies (for example TSMC and Nu) have no recent figures in the SEC data and are
skipped. Figures are extracted by a program and can be wrong: check the filing.

## Put it online for free (GitHub Pages)

1. Push this folder to a GitHub repository.
2. In the repository open **Settings > Pages** and under **Source** choose **GitHub Actions**.
3. The workflow in `.github/workflows/update.yml` then runs every day at 11:30 UTC: it fetches
   the data, saves it to the repository and publishes the `public` folder.

## Change the content

| To change | Edit | Then run |
|---|---|---|
| Industries and companies | `content/universe.txt` | `python tools/update.py` |
| Lesson cards | `content/lessons.txt` | `python tools/build_cards.py` |
| Case studies | `content/cases.txt` | `python tools/build_cards.py` |
| Research notes on a company | `content/research/TICKER.md` | `python tools/update.py` |

The formats are explained at the top of each file. A research note is plain text with blank
lines between paragraphs and `## Heading` lines; it appears in the company's study sheet.

## Data sources

SEC EDGAR (company filings, public domain), Yahoo Finance (prices), Google News (headlines,
linked to the publisher). The curriculum and case studies are original text.

## English and Spanish

The app runs in English or Spanish; the button at the top right switches between them, and the first visit follows the browser's language.

- Interface text lives in `public/app.js` as `L("English", "Español")`.
- Lesson cards and case studies: `content/lessons.es.txt` and `content/cases.es.txt` hold the same cards in the same order as the English files. `python tools/build_cards.py` stops with an error if they drift apart.
- Industry and company descriptions: `content/universe.es.txt`, keyed by the English industry name and the ticker. A company without a Spanish line is shown in English.
- Research notes: `content/research/TICKER.md` (English) and `content/research/TICKER.es.md` (Spanish).
- SEC filings and news headlines stay in English.

## Companies found by the SEC search

Each week up to three companies found by searching SEC filings are added to the screener, and they stay there. They are recorded in `data/state.json` under `kept`. To give one a proper description, add it to `content/universe.txt` (and `content/universe.es.txt`); to drop one, delete its entry from `kept`.
