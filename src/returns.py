"""Price engine for the IDX IPO Scorecard.

Given a Jakarta ticker, work out how the stock did after it listed and how
that compares with the Jakarta Composite Index (IHSG) over the same days.

Try it from the project folder:

    python src/returns.py SUPA
    python src/returns.py SUPA --ipo-price 635

Prices come from Yahoo Finance through the yfinance library. Every download is
saved in data/cache/prices so a second run does not ask Yahoo again. Pass
refresh=True (or run the build with --refresh) to download again.

Returns are price returns. Dividends are left out for the stock, because the
index leaves them out too and "above the IPO price" should mean the price.
"""

import argparse
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pandas as pd
import yfinance as yf

from limits import MAX_DAILY_MOVE, SMALLEST_STEP, ceiling_streak, day_one_outcome

ROOT = Path(__file__).resolve().parent.parent
CACHE_DIR = ROOT / "data" / "cache" / "prices"
INDEX_SYMBOL = "^JKSE"  # Jakarta Composite Index (IHSG)
COLUMNS = ["Open", "High", "Low", "Close", "Adj Close", "Volume", "Stock Splits"]
JAKARTA = timezone(timedelta(hours=7))

# How long after listing we measure, in calendar days after the listing day.
# Day 1 is the listing day itself. Each of the others uses the last close on
# or before that date, so a holiday or a suspended day never shifts it.
HORIZONS = {
    "day_1": 0,
    "week_1": 7,
    "month_1": 30,
    "month_3": 91,
    "month_6": 182,
    "year_1": 365,
}

# Longer waits, measured the same way. Fewer IPOs are old enough for them, and
# they are not part of the first-year path.
LATER_HORIZONS = {"year_2": 730, "year_3": 1095}

# Trading is summed up in months of this many days, for this many months.
MONTH_DAYS = 30
TRADED_MONTHS = 12

# The days kept for each IPO's first-year price path: every day of the first
# week, then every seventh day, plus each horizon above.
PATH_DAYS = sorted({*range(0, 8), *range(14, 365, 7), *HORIZONS.values()})

_downloaded = {}  # symbol -> prices, for symbols already downloaded in this run


class PriceError(Exception):
    """Yahoo's answer is missing something the numbers depend on."""


def with_retries(action, attempts=4, wait=20):
    """Run a Yahoo request. If Yahoo says "too many requests", wait and try again."""
    for attempt in range(attempts):
        try:
            return action()
        except Exception as error:  # yfinance raises several different error types
            rate_limited = "rate" in str(error).lower() or "429" in str(error)
            if not rate_limited or attempt == attempts - 1:
                raise
            print(f"    Yahoo asked us to slow down. Waiting {wait} seconds...")
            time.sleep(wait)


def last_finished_day(now=None) -> pd.Timestamp:
    """The latest date whose trading session is over in Jakarta.

    Yahoo shows today's bar while the market is still open. Its "close" is
    only the latest trade, so it is not used until the session has ended.
    """
    now = now or datetime.now(JAKARTA)
    today = pd.Timestamp(now.date())
    session_over = (now.hour, now.minute) >= (16, 45)
    return today if session_over else today - pd.Timedelta(days=1)


def clean_history(prices: pd.DataFrame, finished: pd.Timestamp) -> pd.DataFrame:
    """Yahoo's raw history as tidy daily rows, oldest first, finished days only."""
    if prices.empty:
        return pd.DataFrame(columns=COLUMNS)
    prices = prices.copy()
    prices.index = pd.DatetimeIndex(prices.index).tz_localize(None).normalize()
    prices = prices[[c for c in COLUMNS if c in prices.columns]]
    prices = prices.dropna(subset=["Close"])
    prices = prices[~prices.index.duplicated(keep="last")].sort_index()
    return prices[prices.index <= finished]


def download(symbol: str) -> pd.DataFrame:
    """Ask Yahoo for the full daily history of one symbol."""
    return yf.Ticker(symbol).history(period="max", auto_adjust=False, actions=True)


def fetch_daily(symbol: str, refresh: bool = False) -> pd.DataFrame:
    """Full daily price history for one Yahoo symbol, oldest row first.

    "Close" is adjusted for stock splits. "Adj Close" is adjusted for splits
    and dividends. "Stock Splits" holds the split ratio on the day of a split.

    An empty answer is never saved. Yahoo sometimes returns nothing for a
    symbol that exists, and saving that would hide the company for good.
    """
    if symbol in _downloaded:
        return _downloaded[symbol]
    cache_file = CACHE_DIR / f"{symbol.replace('^', '_')}.csv"
    if cache_file.exists() and not refresh:
        saved = pd.read_csv(cache_file, index_col=0, parse_dates=True)
        return saved[saved.index <= last_finished_day()]

    prices = pd.DataFrame(columns=COLUMNS)
    for attempt in range(3):
        prices = clean_history(with_retries(lambda: download(symbol)), last_finished_day())
        time.sleep(0.3)  # be polite to Yahoo
        if not prices.empty:
            break
        if attempt < 2:
            time.sleep(5)
    if not prices.empty:
        # Without these two columns a split would go unnoticed and no day could be called quiet.
        missing = [column for column in ("Volume", "Stock Splits") if column not in prices.columns]
        if missing:
            raise PriceError(f"Yahoo's prices for {symbol} have no {' or '.join(missing)} column")
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        prices.to_csv(cache_file)
        _downloaded[symbol] = prices
    return prices


def split_factors(stock: pd.DataFrame) -> pd.Series:
    """For each day, the combined ratio of every stock split that came after it."""
    if "Stock Splits" not in stock:
        return pd.Series(1.0, index=stock.index)
    ratios = stock["Stock Splits"].where(stock["Stock Splits"] > 0, 1.0)
    return ratios[::-1].cumprod()[::-1].shift(-1).fillna(1.0)


def real_closes(stock: pd.DataFrame) -> pd.Series:
    """Closing prices as they really were on the day.

    Yahoo rewrites old prices after a stock split. The IPO price is never
    rewritten, so later splits are undone before the two are compared.
    """
    return stock["Close"] * split_factors(stock)


def whole_rupiah_rows(stock: pd.DataFrame) -> pd.DataFrame:
    """The price rows without the closes that cannot have happened.

    Shares on the exchange trade in whole rupiah. A real close with a fraction
    is a fault in Yahoo's history, so that day is left out and the close
    before it stands in. The first day is kept either way. The checks on the
    first day's prices judge that one.
    """
    real = real_closes(stock)
    whole = (real - real.round()).abs() < 0.05
    whole.iloc[0] = True
    return stock[whole]


def first_day_prices(stock: pd.DataFrame) -> tuple:
    """Open and close on the first trading day as they really were, plus the split factor."""
    split_factor = float(split_factors(stock).iloc[0])
    return stock["Open"].iloc[0] * split_factor, stock["Close"].iloc[0] * split_factor, split_factor


def value_path(stock: pd.DataFrame, start_price: float, column: str = "Close") -> pd.Series:
    """What one rupiah put in at the start price is worth on each trading day.

    Step 1: start price to first close, using real first-day prices.
    Step 2: first close to each later day, using Yahoo's split-adjusted
    closes, so a share that later split into ten still counts as ten.

    With column="Adj Close" the later days also count dividends.
    """
    first_close = first_day_prices(stock)[1]
    return (first_close / start_price) * (stock[column] / stock[column].iloc[0])


def first_odd_move(stock: pd.DataFrame):
    """The first day whose close moved further than the exchange allows, or None.

    Such a move means Yahoo's history has a hole or a missed stock split.
    Nothing after that day can be trusted.

    A move of one rupiah is always allowed. At a price of a few rupiah that
    single step is a large percentage, so it is not counted as odd.
    """
    moves = stock["Close"].pct_change()
    rupiah = stock["Close"].diff().abs() * split_factors(stock)
    odd = moves[(moves.abs() > MAX_DAILY_MOVE) & (rupiah > SMALLEST_STEP + 0.5)]
    return None if odd.empty else (odd.index[0], float(odd.iloc[0]))


def last_trade_day(stock: pd.DataFrame) -> pd.Timestamp:
    """The last day shares actually changed hands.

    Yahoo keeps adding rows for a suspended stock, with the old price and no
    volume. The last row with volume is the last real trade.
    """
    if "Volume" in stock:
        traded = stock.index[stock["Volume"] > 0]
        if len(traded):
            return traded[-1]
    return stock.index[-1]


def rounded(value, digits=4):
    return None if value is None or pd.isna(value) else round(float(value), digits)


def first_year_shape(value: pd.Series, until=None) -> dict:
    """The best close, the worst close and the first close under water in the first year.

    `value` is the daily value path, where 1.0 is the start price. Only the
    first 365 days count, and nothing after `until`, the last day that can be
    trusted. Days are calendar days after listing, so 0 is the first close.

    A close exactly at the start price is neither above it nor below it.
    """
    listing_day = value.index[0]
    year = value[value.index <= listing_day + pd.Timedelta(days=HORIZONS["year_1"])]
    if until is not None:
        year = year[year.index <= until]
    days = (year.index - listing_day).days
    closes = year.to_numpy()
    high_at, low_at = int(closes.argmax()), int(closes.argmin())  # the first day, when two tie
    below = closes < 1 - 1e-9
    return {
        "year_high": rounded(closes[high_at] - 1),
        "year_high_day": int(days[high_at]),
        "year_low": rounded(closes[low_at] - 1),
        "year_low_day": int(days[low_at]),
        "first_below_day": int(days[below.argmax()]) if below.any() else None,
        "days_above": rounded((closes > 1 + 1e-9).mean()),
    }


def monthly_value_traded(stock: pd.DataFrame, until=None) -> list:
    """The median value traded in a day, in billions of rupiah, for each month after listing.

    A month is 30 calendar days. A month the stock has not finished yet is
    None, and so is every month that reaches past `until`. Price times volume
    is the same before and after a stock split, so no split is undone here.
    """
    if "Volume" not in stock:
        return [None] * TRADED_MONTHS
    value = stock["Close"] * stock["Volume"] / 1e9
    days = (stock.index - stock.index[0]).days
    last_day = int(days[-1])
    if until is not None:
        last_day = min(last_day, (until - stock.index[0]).days)
    months = []
    for month in range(TRADED_MONTHS):
        start, end = month * MONTH_DAYS, (month + 1) * MONTH_DAYS
        in_month = value[(days >= start) & (days < end)]
        finished = last_day >= end - 1 and len(in_month)
        months.append(rounded(in_month.median(), 3) if finished else None)
    return months


def ipo_returns(ticker: str, ipo_price=None, stock=None, index=None) -> dict:
    """Returns after listing for one IDX ticker, for example "SUPA".

    The starting price is the IPO price when we know it. Without it we fall
    back to the opening price on the first trading day, which misses the
    first-day jump that IPO investors actually got.
    """
    if stock is None:
        stock = fetch_daily(f"{ticker}.JK")
    if stock.empty:
        return {"ticker": ticker, "found": False}
    if index is None:
        index = fetch_daily(INDEX_SYMBOL)
    stock = whole_rupiah_rows(stock)

    listing_day = stock.index[0]
    data_end = max(stock.index[-1], index.index[-1]) if len(index) else stock.index[-1]
    first_open, first_close, split_factor = first_day_prices(stock)
    start_price = ipo_price if ipo_price else first_open
    value = value_path(stock, start_price)

    # The market over the same days, starting from its close before listing day.
    index_before = index.loc[index.index < listing_day, "Close"] if len(index) else []
    market = index["Close"] / index_before.iloc[-1] if len(index_before) else None

    odd = first_odd_move(stock)
    trusted_until = odd[0] - pd.Timedelta(days=1) if odd else None

    result = {
        "ticker": ticker,
        "found": True,
        "listing_date": listing_day.date().isoformat(),
        "last_date": stock.index[-1].date().isoformat(),
        "last_trade": last_trade_day(stock).date().isoformat(),
        "trading_days": len(stock),
        "start_price": float(start_price),
        "start_price_is_ipo_price": bool(ipo_price),
        "first_close": rounded(first_close, 2),
        "first_high": rounded(stock["High"].iloc[0] * split_factor, 2),
        "first_low": rounded(stock["Low"].iloc[0] * split_factor, 2),
        # Yahoo multiplies old volumes by every later split. Undo that, as for the prices.
        "first_volume": rounded(stock["Volume"].iloc[0] / split_factor, 0) if "Volume" in stock else None,
        "last_close": rounded(stock["Close"].iloc[-1], 2),
        "split_factor": round(split_factor, 6),
        "odd_move_date": odd[0].date().isoformat() if odd else None,
        "odd_move": rounded(odd[1]) if odd else None,
    }

    def measure(day):
        """Stock value, gap to the index and whether shares traded, on the last row up to a date."""
        if day > data_end or (trusted_until is not None and day > trusted_until):
            return None, None, False
        row = stock.index.asof(day)
        gap = None
        if market is not None:
            level = market.asof(day)
            gap = None if pd.isna(level) else rounded(value[row] - level)
        quiet = "Volume" in stock and stock.at[row, "Volume"] == 0
        return rounded(value[row] - 1), gap, bool(quiet)

    quiet_horizons = []
    for name, days in {**HORIZONS, **LATER_HORIZONS}.items():
        result[name], result[f"{name}_vs_index"], quiet = measure(listing_day + pd.Timedelta(days=days))
        if quiet:
            quiet_horizons.append(name)
    # Horizons that landed on a day with no trading. They show the last traded price.
    result["quiet"] = " ".join(quiet_horizons)

    result["latest"], result["latest_vs_index"], _ = measure(stock.index[-1])
    with_dividends = value_path(stock, start_price, "Adj Close")
    result["latest_total"] = rounded(with_dividends.iloc[-1] - 1) if result["latest"] is not None else None

    if ipo_price:
        outcome = day_one_outcome(ipo_price, first_close, result["first_high"], result["first_low"])
        streak = ceiling_streak(real_closes(stock).iloc[:60], ipo_price, outcome)
        result["day_one"] = outcome
        result["ceiling_streak"] = streak
        # How far the price had climbed by the end of that run of ceiling closes.
        result["streak_gain"] = rounded(value.iloc[streak - 1] - 1) if streak else None
        # The first close that was not a ceiling close. At a ceiling close buyers
        # queue and almost nobody sells, so this is the first price an ordinary
        # buyer could expect to get. Without a ceiling close it is the first close.
        reached = streak < len(value) and (trusted_until is None or value.index[streak] <= trusted_until)
        result["free_day"] = int((value.index[streak] - listing_day).days) if reached else None
        result["free_close"] = rounded(value.iloc[streak] - 1) if reached else None

    # The first year's best and worst closes. For a younger IPO these cover the days so far.
    result.update(first_year_shape(value, until=trusted_until))
    result["traded"] = monthly_value_traded(stock, until=trusted_until)

    # The first-year path, with the start price as 1. Days not reached yet are None.
    path, index_path = [], []
    for days in PATH_DAYS:
        day = listing_day + pd.Timedelta(days=days)
        stock_return, gap, _ = measure(day)
        path.append(None if stock_return is None else rounded(1 + stock_return))
        index_path.append(None if gap is None else rounded(1 + stock_return - gap))
    result["path"] = path
    result["index_path"] = index_path
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description="Post-listing returns for IDX tickers")
    parser.add_argument("tickers", nargs="+", help="IDX ticker codes, for example SUPA")
    parser.add_argument("--ipo-price", type=float, default=None,
                        help="IPO price in rupiah (only with a single ticker)")
    parser.add_argument("--refresh", action="store_true", help="download prices again")
    args = parser.parse_args()

    index = fetch_daily(INDEX_SYMBOL, refresh=args.refresh)
    rows = []
    for ticker in args.tickers:
        price = args.ipo_price if len(args.tickers) == 1 else None
        stock = fetch_daily(f"{ticker.upper()}.JK", refresh=args.refresh)
        row = ipo_returns(ticker.upper(), price, stock=stock, index=index)
        for long_field in ("path", "index_path", "traded"):
            row.pop(long_field, None)
        rows.append(row)

    table = pd.DataFrame(rows)
    pd.set_option("display.width", 220)
    pd.set_option("display.max_columns", None)
    print(table.to_string(index=False))


if __name__ == "__main__":
    main()
