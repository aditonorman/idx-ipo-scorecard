"""The return calculations, on small made-up price tables."""

from datetime import datetime

import pandas as pd
import pytest

import returns
from returns import (HORIZONS, JAKARTA, PATH_DAYS, clean_history, fetch_daily, first_day_prices,
                     first_odd_move, ipo_returns, last_finished_day, last_trade_day, real_closes, value_path)


def test_first_day_return_starts_at_the_ipo_price(prices, steady_index):
    stock = prices([125.0, 130.0, 120.0])
    result = ipo_returns("TEST", 100, stock=stock, index=steady_index)
    assert result["day_1"] == 0.25
    assert result["first_close"] == 125.0
    assert result["latest"] == 0.20
    assert result["listing_date"] == "2024-01-02"
    assert result["last_date"] == "2024-01-04"


def test_horizons_count_calendar_days_after_listing(prices, steady_index):
    # One row per calendar day, each close one rupiah higher: row N closes at 101 + N.
    closes = [101.0 + day for day in range(400)]
    result = ipo_returns("TEST", 100, stock=prices(closes, every_day=True), index=steady_index)
    assert HORIZONS == {"day_1": 0, "week_1": 7, "month_1": 30, "month_3": 91, "month_6": 182, "year_1": 365}
    assert result["day_1"] == 0.01
    assert result["week_1"] == 0.08
    assert result["month_1"] == 0.31
    assert result["month_3"] == 0.92
    assert result["month_6"] == 1.83
    assert result["year_1"] == 3.66
    assert result["latest"] == 4.00


def test_horizon_on_a_day_without_trading_uses_the_close_before_it(prices, steady_index):
    # Lists on Tuesday 2 January 2024. Seven days later is a Tuesday, a trading day.
    # Thirty days later is Thursday 1 February. Take that row out, as on a holiday.
    stock = prices([100.0 + day for day in range(1, 60)])
    assert stock.index[5] == pd.Timestamp("2024-01-09")
    holiday = pd.Timestamp("2024-02-01")
    before = stock.loc[: holiday - pd.Timedelta(days=1), "Close"].iloc[-1]
    result = ipo_returns("TEST", 100, stock=stock.drop(holiday), index=steady_index)
    assert result["week_1"] == 0.06
    assert result["month_1"] == pytest.approx(before / 100 - 1)


def test_horizon_is_empty_until_that_date_has_passed(prices, until_today):
    stock = prices([110.0] * 6, every_day=True)   # listed five days ago
    result = ipo_returns("TEST", 100, stock=stock, index=until_today(stock))
    assert result["day_1"] == 0.10
    assert result["week_1"] is None and result["week_1_vs_index"] is None
    assert result["year_1"] is None
    assert result["latest"] == 0.10
    one_more_week = prices([110.0] * 8, every_day=True)
    assert ipo_returns("TEST", 100, stock=one_more_week, index=until_today(one_more_week))["week_1"] == 0.10


def test_later_split_does_not_change_the_first_day(prices, steady_index):
    # Real prices: 135 on day one, then a 1-for-10 split before day three.
    # Yahoo divides the earlier closes by 10.
    stock = prices([13.5, 14.0, 15.0], splits={2: 10.0})
    first_open, first_close, factor = first_day_prices(stock)
    assert factor == 10.0
    assert first_close == pytest.approx(135.0)
    result = ipo_returns("TEST", 100, stock=stock, index=steady_index)
    assert result["day_1"] == 0.35
    # 100 at the IPO is now 10 shares at 15 = 150.
    assert result["latest"] == 0.50
    assert list(real_closes(stock).round(6)) == [135.0, 140.0, 15.0]
    assert result["first_high"] == 135.0 and result["first_low"] == 135.0
    assert result["odd_move_date"] is None


def test_reverse_split_is_undone_too(prices, steady_index):
    # Real first close 110. A 10-into-1 reverse split follows, so Yahoo shows 1100.
    stock = prices([1100.0, 1000.0, 900.0], splits={1: 0.1})
    result = ipo_returns("TEST", 100, stock=stock, index=steady_index)
    assert result["day_1"] == 0.10
    assert result["latest"] == pytest.approx(-0.10)


def test_split_on_listing_day_is_ignored(prices):
    stock = prices([120.0, 121.0], splits={0: 5.0})
    assert first_day_prices(stock)[2] == 1.0


def test_returns_leave_dividends_out(prices, steady_index):
    # The price ends where it started. A dividend was paid on the way.
    stock = prices([100.0, 100.0], adjusted=[95.0, 100.0])
    result = ipo_returns("TEST", 100, stock=stock, index=steady_index)
    assert result["day_1"] == 0.0
    assert result["latest"] == 0.0
    assert result["latest_total"] == pytest.approx(100 / 95 - 1, abs=1e-4)


def test_gap_to_the_index_starts_at_the_close_before_listing(prices):
    index = prices([1000.0, 1100.0, 1210.0], start="2024-01-01")  # +10% a day
    stock = prices([120.0, 132.0], start="2024-01-02")            # lists on the second index day
    result = ipo_returns("TEST", 100, stock=stock, index=index)
    assert result["day_1"] == 0.20
    assert result["day_1_vs_index"] == 0.10          # index did +10% that day
    assert result["latest_vs_index"] == pytest.approx(0.32 - 0.21)


def test_gap_is_empty_when_the_index_has_no_earlier_close(prices):
    index = prices([1000.0, 1010.0], start="2024-01-02")
    stock = prices([120.0, 132.0], start="2024-01-02")
    result = ipo_returns("TEST", 100, stock=stock, index=index)
    assert result["day_1"] == 0.20
    assert result["day_1_vs_index"] is None
    assert result["index_path"][0] is None


def test_index_holiday_uses_the_last_index_close(prices):
    index = prices([1000.0, 1100.0], start="2024-01-01")
    stock = prices([120.0, 120.0, 120.0], start="2024-01-02")  # trades two days the index lacks
    result = ipo_returns("TEST", 100, stock=stock, index=index)
    assert result["latest_vs_index"] == pytest.approx(0.20 - 0.10)


def test_path_follows_the_same_numbers_as_the_horizons(prices, steady_index):
    closes = [101.0 + day for day in range(400)]
    result = ipo_returns("TEST", 100, stock=prices(closes, every_day=True), index=steady_index)
    assert len(result["path"]) == len(PATH_DAYS) == len(result["index_path"])
    assert PATH_DAYS[0] == 0 and PATH_DAYS[-1] == 365
    for name, days in HORIZONS.items():
        assert result["path"][PATH_DAYS.index(days)] == pytest.approx(1 + result[name])
    assert result["path"][PATH_DAYS.index(14)] == 1.15
    assert set(result["index_path"]) == {1.0}


def test_path_stops_at_today(prices, until_today):
    stock = prices([110.0] * 13, every_day=True)   # listed twelve days ago
    result = ipo_returns("TEST", 100, stock=stock, index=until_today(stock))
    reached = [value for value in result["path"] if value is not None]
    assert len(reached) == sum(1 for day in PATH_DAYS if day <= 12)
    assert result["path"][PATH_DAYS.index(14)] is None


def test_nothing_is_measured_after_an_impossible_move(prices, steady_index):
    # Day 20 falls 60% in one go, which the exchange does not allow.
    closes = [110.0] * 20 + [44.0] * 380
    stock = prices(closes, every_day=True)
    result = ipo_returns("TEST", 100, stock=stock, index=steady_index)
    assert first_odd_move(stock) == (stock.index[20], pytest.approx(-0.6))
    assert result["odd_move_date"] == stock.index[20].date().isoformat()
    assert result["odd_move"] == -0.6
    assert result["day_1"] == 0.10 and result["week_1"] == 0.10
    assert result["month_1"] is None and result["year_1"] is None
    assert result["latest"] is None and result["latest_total"] is None
    assert result["path"][PATH_DAYS.index(14)] == 1.10
    assert result["path"][PATH_DAYS.index(21)] is None


def test_a_move_inside_the_limits_is_not_odd(prices):
    assert first_odd_move(prices([100.0, 135.0, 182.0, 119.0])) is None


def test_a_one_rupiah_step_is_never_odd(prices):
    # Since September 2026 a share may trade down to Rp 1, moving Rp 1 at a time.
    assert first_odd_move(prices([100.0, 4.0, 3.0, 2.0, 3.0, 2.0, 1.0, 2.0])[1:]) is None
    stock = prices([5.0, 4.0, 6.0, 6.0])
    assert first_odd_move(stock) == (stock.index[2], pytest.approx(0.5))


def test_horizon_without_trading_is_marked_quiet(prices, steady_index):
    stock = prices([110.0] * 40, every_day=True)
    stock.iloc[5:, stock.columns.get_loc("Volume")] = 0   # suspended from day five on
    result = ipo_returns("TEST", 100, stock=stock, index=steady_index)
    assert result["quiet"] == "week_1 month_1 month_3 month_6 year_1"
    assert result["week_1"] == 0.10
    assert result["last_trade"] == stock.index[4].date().isoformat()
    assert result["last_date"] == stock.index[-1].date().isoformat()
    stock["Volume"] = 0                                   # Yahoo has no volume at all
    assert last_trade_day(stock) == stock.index[-1]


def test_ceiling_streak_and_the_gain_it_delivered(prices, steady_index):
    # 100 -> 135 -> 182 -> 244, then an ordinary day.
    stock = prices([135.0, 182.0, 244.0, 250.0])
    result = ipo_returns("TEST", 100, stock=stock, index=steady_index)
    assert result["day_one"] == "ceiling"
    assert result["ceiling_streak"] == 3
    assert result["streak_gain"] == 1.44
    quiet = ipo_returns("TEST", 100, stock=prices([112.0, 113.0]), index=steady_index)
    assert quiet["day_one"] == "up" and quiet["ceiling_streak"] == 0 and quiet["streak_gain"] is None


def test_closing_up_ten_percent_after_trading_higher_is_not_a_ceiling(prices, steady_index):
    stock = prices([110.0, 111.0], highs=[135.0, 111.0])
    assert ipo_returns("TEST", 100, stock=stock, index=steady_index)["day_one"] == "up"
    capped = prices([110.0, 111.0], highs=[110.0, 111.0])
    assert ipo_returns("TEST", 100, stock=capped, index=steady_index)["day_one"] == "ceiling_10"


def test_without_an_ipo_price_the_first_open_is_the_start(prices, steady_index):
    stock = prices([120.0, 132.0], opens=[110.0, 120.0])
    result = ipo_returns("TEST", None, stock=stock, index=steady_index)
    assert result["start_price"] == 110.0
    assert result["start_price_is_ipo_price"] is False
    assert "day_one" not in result


def test_empty_history_is_reported_as_not_found(steady_index):
    empty = pd.DataFrame(columns=returns.COLUMNS)
    assert ipo_returns("NONE", 100, stock=empty, index=steady_index) == {"ticker": "NONE", "found": False}


def test_value_path_is_one_at_the_start_price(prices):
    path = value_path(prices([100.0, 150.0]), 100)
    assert list(path) == [1.0, 1.5]


def test_market_still_open_means_today_is_not_finished():
    morning = datetime(2026, 12, 3, 10, 30, tzinfo=JAKARTA)
    evening = datetime(2026, 12, 3, 17, 0, tzinfo=JAKARTA)
    assert last_finished_day(morning) == pd.Timestamp("2026-12-02")
    assert last_finished_day(evening) == pd.Timestamp("2026-12-03")


def test_clean_history_drops_unfinished_and_broken_rows():
    days = pd.DatetimeIndex(["2026-12-01", "2026-12-02", "2026-12-03"]).tz_localize("Asia/Jakarta")
    raw = pd.DataFrame({"Close": [10.0, None, 12.0], "Adj Close": [10.0, None, 12.0], "Extra": 1}, index=days)
    tidy = clean_history(raw, finished=pd.Timestamp("2026-12-02"))
    assert list(tidy.index) == [pd.Timestamp("2026-12-01")]
    assert "Extra" not in tidy.columns
    assert tidy.index.tz is None


@pytest.fixture
def fake_yahoo(monkeypatch, tmp_path, prices):
    """Replace Yahoo with a queue of answers and send the cache to a temp folder."""
    answers = []
    calls = []

    def download(symbol):
        calls.append(symbol)
        return answers.pop(0)

    monkeypatch.setattr(returns, "download", download)
    monkeypatch.setattr(returns, "CACHE_DIR", tmp_path)
    monkeypatch.setattr(returns, "_downloaded", {})
    monkeypatch.setattr(returns.time, "sleep", lambda seconds: None)
    return answers, calls


def test_fetch_saves_prices_and_reads_them_back(fake_yahoo, prices, tmp_path):
    answers, calls = fake_yahoo
    answers.append(prices([10.0, 11.0]))
    first = fetch_daily("AAAA.JK")
    returns._downloaded.clear()  # a new run
    second = fetch_daily("AAAA.JK")
    assert calls == ["AAAA.JK"]
    assert (tmp_path / "AAAA.JK.csv").exists()
    assert list(second["Close"]) == list(first["Close"]) == [10.0, 11.0]


def test_fetch_never_saves_an_empty_answer(fake_yahoo, prices, tmp_path):
    answers, calls = fake_yahoo
    answers.extend([pd.DataFrame(), pd.DataFrame(), pd.DataFrame()])
    assert fetch_daily("GONE.JK").empty
    assert len(calls) == 3  # it tried three times
    assert not (tmp_path / "GONE.JK.csv").exists()


def test_fetch_retries_after_an_empty_answer(fake_yahoo, prices):
    answers, calls = fake_yahoo
    answers.extend([pd.DataFrame(), prices([10.0])])
    assert list(fetch_daily("SLOW.JK")["Close"]) == [10.0]
    assert len(calls) == 2


def test_refresh_downloads_again_once_per_run(fake_yahoo, prices):
    answers, calls = fake_yahoo
    answers.extend([prices([10.0]), prices([10.0, 12.0])])
    fetch_daily("AAAA.JK")
    returns._downloaded.clear()  # a new run
    fresh = fetch_daily("AAAA.JK", refresh=True)
    again = fetch_daily("AAAA.JK", refresh=True)
    assert list(fresh["Close"]) == [10.0, 12.0]
    assert again is fresh
    assert len(calls) == 2


def test_index_symbol_gets_a_safe_file_name(fake_yahoo, prices, tmp_path):
    answers, _calls = fake_yahoo
    answers.append(prices([7000.0]))
    fetch_daily("^JKSE")
    assert (tmp_path / "_JKSE.csv").exists()
