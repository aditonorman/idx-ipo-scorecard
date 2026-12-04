"""Build the scorecard dataset.

Reads the IPO list taken from OJK publications (data/ojk_ipos.csv), finds each
company's ticker on Yahoo Finance, measures its returns after listing and
writes these files:

    data/scorecard.csv   the full table, easy to open in Excel
    data/tickers.csv     which ticker was matched to which company
    data/first_days.csv  each IPO's listing day, IPO price and first close, kept to catch a silent change
    site/data.js         everything the results page shows
    site/scorecard.csv   a copy of the full table, for readers of the page to download

Run it from the project folder:

    python src/build_dataset.py              reuse the prices saved earlier
    python src/build_dataset.py --refresh    download every price again

The first run takes several minutes because it asks Yahoo about every
company. Later runs reuse what is saved in data/tickers.csv and data/cache.

When Yahoo's search cannot find a company, add its ticker by hand to
data/ticker_overrides.csv. The ticker still has to pass the checks.

The build stops before writing the scorecard or the page data when the IPO
list does not add up to OJK's totals, when two companies end up with the same
ticker, when Yahoo returns no prices for a company, or when an IPO measured by
an earlier run has gone missing or shows a different first day. A broken run
then never replaces a good page.
"""

import argparse
import json
import re
import shutil
import sys
import time
from datetime import datetime
from pathlib import Path

import pandas as pd
import yfinance as yf

from limits import MAX_DAILY_MOVE, fits_day_one_band
from returns import (HORIZONS, INDEX_SYMBOL, JAKARTA, LATER_HORIZONS, PATH_DAYS, PriceError, fetch_daily,
                     first_day_prices, ipo_returns, with_retries)
from summary import CONFIRMING_OUTCOMES, build_summary, day_one_group, price_band, size_bucket

ROOT = Path(__file__).resolve().parent.parent
OJK_FILE = ROOT / "data" / "ojk_ipos.csv"
SOURCES_FILE = ROOT / "data" / "sources.csv"
TICKER_FILE = ROOT / "data" / "tickers.csv"
OVERRIDES_FILE = ROOT / "data" / "ticker_overrides.csv"
SCORECARD_FILE = ROOT / "data" / "scorecard.csv"
SITE_DATA_FILE = ROOT / "site" / "data.js"
SITE_TABLE_FILE = ROOT / "site" / "scorecard.csv"
LEDGER_FILE = ROOT / "data" / "first_days.csv"
LEDGER_FIELDS = ["listing_date", "ipo_price", "first_close"]

# The exchange limits how far a price may move in one day. A first-day move
# beyond this is more likely a data problem than a real price.
DAY_ONE_LIMIT = MAX_DAILY_MOVE

# A stock with no price for this many days is marked as not trading.
STALE_AFTER_DAYS = 10

NO_PRICE = "OJK's file gives no share count, so there is no IPO price"

HORIZON_LABELS = {
    "day_1": "Day 1",
    "week_1": "1 week",
    "month_1": "1 month",
    "month_3": "3 months",
    "month_6": "6 months",
    "year_1": "1 year",
    "year_2": "2 years",
    "year_3": "3 years",
}


class BuildError(Exception):
    """The build cannot produce numbers it would stand behind."""


def clean_name(issuer: str) -> str:
    """"PT. BSA Logistics Indonesia Tbk." becomes "BSA Logistics Indonesia"."""
    name = re.sub(r"^PT\.?\s+", "", issuer.strip(), flags=re.IGNORECASE)
    name = re.sub(r"\s+Tbk\.?$", "", name, flags=re.IGNORECASE)
    return name


def check_totals(ipos: pd.DataFrame, sources: pd.DataFrame) -> list:
    """Compare each year's total with the total OJK prints. Returns the years that differ."""
    wrong = []
    for source in sources.to_dict("records"):
        mine = ipos.loc[ipos["year"] == source["year"], "issue_value_idr_bn"]
        gap = abs(mine.sum() - source["ojk_total_idr_bn"])
        # A file that rounds each value can be off by half a step per IPO.
        allowed = 0.01 + source["value_step_idr_bn"] / 2 * len(mine)
        matches = gap <= allowed
        status = "matches OJK's total" if matches else f"DIFFERS from OJK's total by {gap:.4f}"
        print(f"  {source['year']}: {len(mine)} IPOs, Rp {mine.sum():,.1f} bn, {status}")
        if not matches:
            wrong.append(int(source["year"]))
    return wrong


def ipo_prices(ipos: pd.DataFrame, sources: pd.DataFrame) -> pd.Series:
    """IPO price = money raised / shares offered.

    Prices on the exchange are whole rupiah. A rounded total can put the
    result a few cents off, so it is snapped when it is within that rounding.
    """
    # How coarsely the source rounds its values. The 2021 PDF shows two decimals.
    step = ipos["year"].map(sources.set_index("year")["value_step_idr_bn"]).fillna(0)
    price = ipos["issue_value_idr_bn"] * 1e9 / ipos["shares_offered"]
    slack = 0.01 + step / 2 * 1e9 / ipos["shares_offered"]
    near_whole = (price - price.round()).abs() <= slack
    return price.round(2).where(~near_whole, price.round())


def load_ipos() -> tuple:
    """The IPO list with every IPO price worked out, and the list of sources."""
    ipos = pd.read_csv(OJK_FILE)
    sources = pd.read_csv(SOURCES_FILE)
    sources["note"] = sources["note"].fillna("")

    print("Checking the IPO list against OJK's totals...")
    wrong = check_totals(ipos, sources)
    if wrong:
        raise BuildError(f"The IPO list does not add up to OJK's total for {wrong}")
    missing = sorted(set(ipos["year"]) - set(sources["year"]))
    if missing:
        raise BuildError(f"data/sources.csv has no source for {missing}")

    ipos["ipo_price"] = ipo_prices(ipos, sources)
    return ipos, sources


GENERIC_WORDS = {"pt", "tbk", "persero", "indonesia", "the", "and"}


def name_words(name: str) -> set:
    """The words that tell one company name from another."""
    return {word for word in re.findall(r"[a-z0-9]+", name.lower())
            if len(word) >= 3 and word not in GENERIC_WORDS}


def names_agree(issuer: str, yahoo_name: str) -> bool:
    """Does Yahoo's company name share a telling word with OJK's issuer name?

    Many IPOs list in the same week at similar prices, so the listing date
    alone cannot tell two companies apart. A blank Yahoo name passes: there is
    nothing to compare, and the date check still applies.
    """
    if not isinstance(yahoo_name, str) or not yahoo_name.strip():
        return True
    return bool(name_words(issuer) & name_words(yahoo_name))


def search_tickers(query: str) -> list:
    """Jakarta tickers that Yahoo's search returns for a company name, each with Yahoo's name for it."""
    quotes = with_retries(lambda: yf.Search(query, max_results=8).quotes)
    time.sleep(0.3)
    return [
        (quote["symbol"][:-3], quote.get("longname") or quote.get("shortname") or "")
        for quote in quotes if quote.get("symbol", "").endswith(".JK")
    ]


def first_trade_fits(ticker: str, ipo: dict) -> bool:
    """Is this ticker's first trading day where the IPO says it should be?

    This is how a name match gets confirmed. There are three cases:

    1. OJK gives a listing date. The first trade must be within 5 days of it.
    2. The listing date is missing or impossible. The first trade must fall
       within 45 days after the effective date.
    3. OJK gives no dates at all (the 2021 file). The first trade must fall in
       the IPO's year or the January after, and the first close must be within
       the exchange's daily limit of the IPO price.
    """
    stock = fetch_daily(f"{ticker}.JK")
    if stock.empty:
        return False
    first_trade = stock.index[0]
    effective = pd.Timestamp(ipo["effective_date"]) if isinstance(ipo["effective_date"], str) else None
    listing = pd.Timestamp(ipo["listing_date"]) if isinstance(ipo["listing_date"], str) else None

    if effective is None:
        year = int(ipo["year"])
        in_window = pd.Timestamp(year, 1, 1) <= first_trade <= pd.Timestamp(year + 1, 1, 31)
        first_close = first_day_prices(stock)[1]
        return bool(in_window and abs(first_close / ipo["ipo_price"] - 1) <= DAY_ONE_LIMIT)
    if listing is not None and listing >= effective:
        return abs((first_trade - listing).days) <= 5
    return 0 <= (first_trade - effective).days <= 45


def find_ticker(ipo: dict):
    """Search Yahoo by company name and keep the first ticker that fits.

    A ticker fits when Yahoo's name for it agrees with the issuer's name and
    its first trading day is where the IPO says it should be. Yahoo sometimes
    misses a long name, so we retry with fewer words. Returns the ticker and
    Yahoo's name for it, or (None, "").
    """
    words = clean_name(ipo["issuer"]).split()
    tried = []
    sizes = [size for size in dict.fromkeys([len(words), 3, 2, 1]) if size <= len(words)]
    for size in sizes:
        if size == 1 and len(words) > 1 and len(words[0]) < 5:
            continue  # one short word matches too many unrelated companies
        query = " ".join(words[:size])
        for ticker, yahoo_name in search_tickers(query):
            if ticker in tried:
                continue
            tried.append(ticker)
            if names_agree(ipo["issuer"], yahoo_name) and first_trade_fits(ticker, ipo):
                return ticker, yahoo_name
    return None, ""


def saved_tickers() -> dict:
    """Issuer name to ticker, for the matches an earlier run confirmed."""
    if not TICKER_FILE.exists():
        return {}
    return {
        row["issuer"]: row["ticker"]
        for row in pd.read_csv(TICKER_FILE).to_dict("records")
        if isinstance(row["ticker"], str) and row.get("status") in ("matched", "manual")
    }


def load_tickers(ipos: pd.DataFrame) -> dict:
    """Issuer name to ticker. Saved after every company so a broken run can resume.

    Three sources, in this order: a ticker typed by hand into
    data/ticker_overrides.csv, a match saved by an earlier run, and a fresh
    Yahoo search. A hand-typed ticker must pass the same checks.
    """
    overrides = {}
    if OVERRIDES_FILE.exists():
        overrides = dict(pd.read_csv(OVERRIDES_FILE)[["issuer", "ticker"]].values)
    known = {}
    yahoo_names = {}  # Yahoo's own name for each ticker, kept so a person can audit the matches
    if TICKER_FILE.exists():
        for row in pd.read_csv(TICKER_FILE).to_dict("records"):
            if not isinstance(row["ticker"], str):
                continue
            if isinstance(row.get("yahoo_name"), str):
                yahoo_names[row["ticker"]] = row["yahoo_name"]
            if row.get("status") == "matched":
                known[row["issuer"]] = row["ticker"]

    results = {}

    def save():
        pd.DataFrame([
            {"issuer": name, "ticker": t, "status": s, "yahoo_name": yahoo_names.get(t, "")}
            for name, (t, s) in results.items()
        ]).to_csv(TICKER_FILE, index=False)

    for number, ipo in enumerate(ipos.to_dict("records"), start=1):
        issuer = ipo["issuer"]
        if pd.isna(ipo["ipo_price"]):
            results[issuer] = (None, "no_ipo_price")  # nothing to measure a return from
        elif issuer in overrides:
            ticker = overrides[issuer]
            if first_trade_fits(ticker, ipo):
                results[issuer] = (ticker, "manual")
            else:
                results[issuer] = (None, "unmatched")
                print(f"  [{number}/{len(ipos)}] {issuer}: override {ticker} does not fit this IPO")
        elif issuer in known:
            results[issuer] = (known[issuer], "matched")
        else:
            ticker, yahoo_name = find_ticker(ipo)
            if ticker:
                yahoo_names[ticker] = yahoo_name
            results[issuer] = (ticker, "matched" if ticker else "unmatched")
            print(f"  [{number}/{len(ipos)}] {issuer}: {ticker or 'no match'}")
            save()

    save()
    tickers = {name: ticker for name, (ticker, status) in results.items()}
    found = [ticker for ticker in tickers.values() if ticker]
    shared = sorted({ticker for ticker in found if found.count(ticker) > 1})
    if shared:
        raise BuildError("More than one company was matched to: " + ", ".join(shared))
    return tickers


def refresh_prices(symbols: list) -> list:
    """Download every symbol again. Returns the ones Yahoo gave nothing for."""
    failed = []
    for number, symbol in enumerate(symbols, start=1):
        if fetch_daily(symbol, refresh=True).empty:
            failed.append(symbol)
        if number % 50 == 0:
            print(f"  {number} of {len(symbols)} downloaded")
    return failed


def listing_note(ipo: dict, first_trade: str) -> str:
    """Say so when Yahoo's first trading day is not backed by OJK's listing date."""
    ojk_date = ipo["listing_date"] if isinstance(ipo["listing_date"], str) else None
    if not isinstance(ipo["effective_date"], str):
        return "OJK's file has no dates for this year"
    if ojk_date is None:
        return "OJK had no listing date yet"
    if ojk_date < ipo["effective_date"]:
        return "OJK's listing date is before its effective date"
    if ojk_date != first_trade:
        return "first trade differs from OJK's listing date"
    return ""


def sanity_problem(row: dict) -> str:
    """Why this IPO's numbers cannot be trusted, or "" when they look fine."""
    if abs(row["ipo_price"] - round(row["ipo_price"])) > 0.01:
        return "OJK's figures give an IPO price that is not a whole rupiah"
    day_one = row.get("day_1")
    if day_one is not None and abs(day_one) > DAY_ONE_LIMIT:
        return "first-day move is beyond the exchange's daily limit"
    # The whole first-day range has to fit the band, not only the close. This
    # catches a wrong IPO price and a price history that starts a day late.
    if row.get("first_high") is not None and not fits_day_one_band(
            row["ipo_price"], row["first_high"], row["first_low"], row["listing_date"]):
        return "first-day prices do not fit the exchange's band around this IPO price"
    return ""


def market_summary(index: pd.DataFrame, since: str) -> dict:
    """The index over the years the IPOs cover: where it stands, its high, and one close a week.

    "Now" figures mean little without it. A stock that is 20% below its IPO
    price in a market that fell 20% has only kept pace.
    """
    closes = index.loc[index.index >= pd.Timestamp(since), "Close"]
    high_day = closes.idxmax()
    start, last, high = float(closes.iloc[0]), float(closes.iloc[-1]), float(closes[high_day])
    weeks = closes.groupby(closes.index.to_period("W-FRI"))
    return {
        "name": "IHSG",
        "since": closes.index[0].date().isoformat(),
        "start": round(start, 2),
        "last": round(last, 2),
        "last_date": closes.index[-1].date().isoformat(),
        "high": round(high, 2),
        "high_date": high_day.date().isoformat(),
        "from_high": round(last / high - 1, 4),
        "since_start": round(last / start - 1, 4),
        # The last close of each week, under the day it was made.
        "weekly": [[days.index[-1].date().isoformat(), round(float(days.iloc[-1]), 1)] for _week, days in weeks],
    }


def read_ledger() -> dict:
    """Ticker to its listing day, IPO price and first close, as an earlier run saved them."""
    if not LEDGER_FILE.exists():
        return {}
    table = pd.read_csv(LEDGER_FILE)
    return {row["ticker"]: {field: row[field] for field in LEDGER_FIELDS} for row in table.to_dict("records")}


def ledger_problems(page_rows: list, ledger: dict) -> list:
    """What no longer agrees with the first days an earlier run saved.

    A listing day, an IPO price and a first close never change once they have
    happened. If one differs, or an IPO that was measured before is gone, the
    price history or the IPO list changed under us and a person should look
    before the page does.
    """
    measured = {row["ticker"]: row for row in page_rows}
    problems = []
    for ticker, saved in sorted(ledger.items()):
        if ticker not in measured:
            problems.append(f"{ticker} was measured before and is not measured now")
            continue
        for field in LEDGER_FIELDS:
            now = measured[ticker][field]
            same = now == saved[field] if isinstance(now, str) else abs(float(now) - float(saved[field])) < 0.01
            if not same:
                problems.append(f"{ticker} {field.replace('_', ' ')} was {saved[field]} and is now {now}")
    return problems


def write_ledger(page_rows: list) -> None:
    rows = [{"ticker": row["ticker"], **{field: row[field] for field in LEDGER_FIELDS}}
            for row in sorted(page_rows, key=lambda row: row["ticker"])]
    pd.DataFrame(rows).to_csv(LEDGER_FILE, index=False)


def whole(value):
    """A count that pandas turned into a decimal, as a whole number again. None stays None."""
    return None if value is None or pd.isna(value) else int(value)


def page_row(row: dict, prices_to: pd.Timestamp) -> dict:
    """One measured IPO, with only what the page shows."""
    last_trade = pd.Timestamp(row["last_trade"])
    entry = {
        "ticker": row["ticker"],
        "name": row["name"],
        "year": int(row["year"]),
        "listed": int(row["listing_date"][:4]),
        "listing_date": row["listing_date"],
        "effective_date": row["effective_date"] if isinstance(row["effective_date"], str) else None,
        "ipo_price": row["ipo_price"],
        "raised": round(float(row["issue_value_idr_bn"]), 2),
        "shares": int(row["shares_offered"]),
        "first_close": row["first_close"],
        "first_high": row["first_high"],
        "first_low": row["first_low"],
        "day_one": row["day_one"],
        "group": day_one_group(row["day_one"]),
        "confirmed": row["day_one"] in CONFIRMING_OUTCOMES,
        "band": price_band(row["ipo_price"]),
        "streak": int(row["ceiling_streak"]),
        "streak_gain": row["streak_gain"],
        "size": size_bucket(row["issue_value_idr_bn"]),
        "note": row["listing_note"],
        "odd_move_date": row["odd_move_date"],
        "odd_move": row["odd_move"],
        "quiet": row["quiet"].split() if row["quiet"] else [],
        "last_date": row["last_date"],
        "last_trade": row["last_trade"],
        "last_close": row["last_close"],
        "stale": bool((prices_to - last_trade).days > STALE_AFTER_DAYS),
        "trading_days": int(row["trading_days"]),
    }
    for name in [*HORIZONS, *LATER_HORIZONS, "latest"]:
        entry[name] = row[name]
        entry[f"{name}_vs_index"] = row[f"{name}_vs_index"]
    entry["latest_total"] = row["latest_total"]
    entry["year_high"] = row["year_high"]
    entry["year_high_day"] = whole(row["year_high_day"])
    entry["year_low"] = row["year_low"]
    entry["first_below_day"] = whole(row["first_below_day"])
    entry["days_above"] = row["days_above"]
    entry["free_day"] = whole(row["free_day"])
    entry["free_close"] = row["free_close"]
    entry["traded"] = row["traded"]
    # Shares traded on day one for every share sold in the IPO.
    volume = row.get("first_volume")
    entry["turnover"] = None if volume is None or pd.isna(volume) else round(float(volume) / entry["shares"], 4)
    entry["path"] = row["path"]
    entry["index_path"] = row["index_path"]
    return entry


def write_site_data(payload: dict) -> None:
    """Save the page's data as a script the page can load straight from disk.

    Each IPO goes on its own line, and so does each list of plain values, so
    a refresh shows up as a readable change without the file running to
    thousands of one-number lines.
    """
    head = {key: value for key, value in payload.items() if key != "ipos"}
    spread = json.dumps(head, indent=1, allow_nan=False)
    # A list that holds no other list or object goes on one line.
    compact = re.sub(r"\[\s+([^\[\]{}]*?)\s+\]",
                     lambda found: "[" + re.sub(r"\s*\n\s*", " ", found.group(1)) + "]", spread)
    if json.loads(compact) != head:      # a bracket inside a piece of text would upset the tidying
        compact = spread
    lines = [json.dumps(ipo, separators=(",", ":"), allow_nan=False) for ipo in payload["ipos"]]
    text = (
        "window.SCORECARD = " + compact[:-2]
        + ',\n "ipos": [\n' + ",\n".join(lines) + "\n ]\n};\n"
    )
    SITE_DATA_FILE.parent.mkdir(exist_ok=True)
    SITE_DATA_FILE.write_text(text, encoding="utf-8")


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Build the IDX IPO Scorecard dataset")
    parser.add_argument("--refresh", action="store_true", help="download every price again")
    args = parser.parse_args(argv)

    try:
        ipos, sources = load_ipos()

        if args.refresh:
            print("Downloading prices...")
            symbols = [INDEX_SYMBOL] + [f"{ticker}.JK" for ticker in sorted(set(saved_tickers().values()))]
            failed = refresh_prices(symbols)
            if failed:
                raise BuildError("Yahoo returned no prices for: " + ", ".join(failed))

        print("Finding tickers...")
        tickers = load_tickers(ipos)
        ipos["ticker"] = ipos["issuer"].map(tickers)

        print("Measuring returns...")
        index = fetch_daily(INDEX_SYMBOL)
        if index.empty:
            raise BuildError("Yahoo returned no prices for the index")
        prices_to = index.index[-1]
        rows = []
        paths = {}
        for ipo in ipos.to_dict("records"):
            row = dict(ipo)
            row["name"] = clean_name(ipo["issuer"])
            row["ojk_listing_date"] = ipo["listing_date"] if isinstance(ipo["listing_date"], str) else None
            row["found"] = False
            row["problem"] = ""
            if pd.isna(ipo["ipo_price"]):
                row["problem"] = NO_PRICE
            elif isinstance(ipo["ticker"], str):
                stock = fetch_daily(f"{ipo['ticker']}.JK")
                if stock.empty:
                    raise BuildError(f"Yahoo returned no prices for {ipo['ticker']}")
                result = ipo_returns(ipo["ticker"], ipo["ipo_price"], stock=stock, index=index)
                result.pop("ticker", None)
                paths[ipo["ticker"]] = (result.pop("path"), result.pop("index_path"), result.pop("traded"))
                row.update(result)
                # We use Yahoo's first trading day as the listing date.
                row["listing_note"] = listing_note(ipo, row["listing_date"])
                row["problem"] = sanity_problem(row)
            rows.append(row)
    except (BuildError, PriceError) as error:
        print(f"BUILD STOPPED: {error}")
        return 1

    scorecard = pd.DataFrame(rows)
    scorecard["shares_offered"] = scorecard["shares_offered"].astype("Int64")

    no_price = scorecard[scorecard["problem"] == NO_PRICE]
    matched = scorecard[scorecard["found"] == True]  # noqa: E712
    unmatched = scorecard[(scorecard["found"] != True) & (scorecard["problem"] == "")]  # noqa: E712
    flagged = matched[matched["problem"] != ""]
    clean = matched[matched["problem"] == ""]
    warned = clean[clean["odd_move_date"].notna()]
    print(f"OJK lists {len(scorecard)} IPOs. {len(clean)} are measured and go on the page.")
    if len(no_price):
        print(f"  {len(no_price)} have no share count in OJK's file, so no IPO price.")
    if len(unmatched):
        print("  No ticker found for: " + ", ".join(unmatched["name"]))
    if len(flagged):
        print("  Failed a sanity check, left out of the page:")
        for row in flagged.to_dict("records"):
            print(f"    {row['ticker']} {row['name']}: {row['problem']} "
                  f"(IPO price {row['ipo_price']}, day 1 {row['day_1']:+.1%})")
    if len(warned):
        print("  Yahoo's prices show a one-day move the exchange does not allow. "
              "Nothing after that day is used for: " + ", ".join(warned["ticker"]))

    # pandas turns a missing number into NaN. The page wants null.
    page_rows = []
    for row in json.loads(clean.to_json(orient="records")):
        row["path"], row["index_path"], row["traded"] = paths[row["ticker"]]
        page_rows.append(page_row(row, prices_to))

    changed = ledger_problems(page_rows, read_ledger())
    if changed:
        print("BUILD STOPPED: the first days saved by an earlier run no longer agree.")
        for problem in changed:
            print(f"  {problem}")
        print(f"  If the new values are right, correct {LEDGER_FILE.name} by hand and run again.")
        return 1

    by_year = []
    for year, group in scorecard.groupby("year"):
        by_year.append({
            "year": int(year),
            "listed": int(len(group)),
            "raised_idr_bn": round(float(group["issue_value_idr_bn"].sum()), 1),
            "measured": int((clean["year"] == year).sum()),
        })

    payload = {
        "built": datetime.now(JAKARTA).date().isoformat(),
        "prices_to": prices_to.date().isoformat(),
        "horizons": [{"key": key, "label": HORIZON_LABELS[key], "days": days} for key, days in HORIZONS.items()],
        "later_horizons": [{"key": key, "label": HORIZON_LABELS[key], "days": days}
                           for key, days in LATER_HORIZONS.items()],
        "path_days": PATH_DAYS,
        "coverage": {
            "listed": int(len(scorecard)),
            "measured": int(len(clean)),
            "raised_idr_bn": round(float(clean["issue_value_idr_bn"].sum()), 1),
            "no_price": int(len(no_price)),
            "unmatched": sorted(unmatched["name"].tolist()),
            "flagged": flagged[["ticker", "name", "problem"]].sort_values("ticker").to_dict("records"),
            "price_warnings": sorted(warned["ticker"].tolist()),
            "not_trading": sorted(row["ticker"] for row in page_rows if row["stale"]),
            "first_listing": min(row["listing_date"] for row in page_rows),
            "last_listing": max(row["listing_date"] for row in page_rows),
            "by_year": by_year,
        },
        "market": market_summary(index, f"{int(scorecard['year'].min())}-01-01"),
        "sources": sources[["year", "publication", "note"]].to_dict("records"),
        "summary": build_summary(page_rows),
        "ipos": page_rows,
    }
    # Every file is written last, so a run that fails leaves the old ones alone.
    write_ledger(page_rows)
    scorecard.to_csv(SCORECARD_FILE, index=False)
    SITE_TABLE_FILE.parent.mkdir(exist_ok=True)
    shutil.copyfile(SCORECARD_FILE, SITE_TABLE_FILE)
    write_site_data(payload)
    print(f"Prices run to {payload['prices_to']}.")
    print(f"Wrote {SCORECARD_FILE.name}, site/{SITE_TABLE_FILE.name} and site/{SITE_DATA_FILE.name}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
