"""Shared helpers for the tests. No test here talks to Yahoo."""

import sys
from pathlib import Path

import pandas as pd
import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "src"))


def make_prices(closes, start="2024-01-02", adjusted=None, splits=None, opens=None, every_day=False,
                highs=None, lows=None) -> pd.DataFrame:
    """A daily price table shaped like the ones Yahoo returns.

    closes     closing prices, oldest first
    adjusted   closes adjusted for dividends (defaults to the closes)
    splits     {row number: split ratio} for days a split took effect
    every_day  one row per calendar day, weekends included, so row N is N days
               after the first row. The default is weekdays only.
    """
    days = pd.date_range(start, periods=len(closes), freq="D" if every_day else "B")
    frame = pd.DataFrame(
        {
            "Open": opens if opens is not None else closes,
            "High": highs if highs is not None else closes,
            "Low": lows if lows is not None else closes,
            "Close": closes,
            "Adj Close": adjusted if adjusted is not None else closes,
            "Volume": 1000,
            "Stock Splits": 0.0,
        },
        index=days,
        dtype=float,
    )
    for row, ratio in (splits or {}).items():
        frame.iloc[row, frame.columns.get_loc("Stock Splits")] = ratio
    return frame


def flat_index(start="2023-12-01", periods=1200, level=7000.0) -> pd.DataFrame:
    """An index that never moves, so a stock's gap to it equals its own return.

    It runs one row per calendar day and far past every test stock, which
    means every horizon counts as reached.
    """
    return make_prices([level] * periods, start=start, every_day=True)


def index_ending_with(stock: pd.DataFrame, level=7000.0) -> pd.DataFrame:
    """A flat index whose last day is the stock's last day: "today" for that stock."""
    days = pd.date_range(stock.index[0] - pd.Timedelta(days=5), stock.index[-1], freq="D")
    return make_prices([level] * len(days), start=days[0], every_day=True)


@pytest.fixture
def prices():
    return make_prices


@pytest.fixture
def steady_index():
    return flat_index()


@pytest.fixture
def until_today():
    return index_ending_with
