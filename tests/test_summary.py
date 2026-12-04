"""The statistics shown on the page, on a handful of made-up IPOs."""

import pytest

from returns import PATH_DAYS
from summary import (build_summary, confirmed_summary, day_one_group, day_one_summary, describe, first_close_stats,
                     free_close_summary, from_first_close, from_free_close, high_summary, liquidity_summary,
                     measure_stats, median_range, money_summary, path_band, price_band, price_floor_summary,
                     share_range, size_bucket, skew_summary, turnover_summary)


def ipo(ticker, day_1, year_1, outcome="up", raised=120.0, ipo_price=100.0, streak=0, year=2023, gap=None,
        high=None, high_day=None, below_day=None, turnover=None, free=None, traded=None, latest=None):
    """A page row with a straight-line path from the first close to the year-one value.

    Unless told otherwise, the year's best close is the better of the first close and the last one.
    """
    full_year = year_1 is not None
    path = [round(1 + day_1 + ((year_1 - day_1) * day / 365 if full_year else 0), 4)
            if full_year or day <= 21 else None for day in PATH_DAYS]
    row = {
        "ticker": ticker, "year": year, "listed": year, "listing_date": f"{year}-03-01", "ipo_price": ipo_price,
        "raised": raised, "day_one": outcome, "group": day_one_group(outcome), "size": size_bucket(raised),
        "streak": streak, "path": path, "index_path": [1.0 if value is not None else None for value in path],
    }
    for measure in ("day_1", "week_1", "month_1", "month_3", "month_6"):
        row[measure] = day_1
        row[f"{measure}_vs_index"] = day_1
    row["year_1"] = year_1
    row["year_1_vs_index"] = gap if gap is not None else year_1
    row["latest"] = latest if latest is not None else (year_1 if full_year else day_1)
    row["latest_vs_index"] = gap if gap is not None else row["latest"]
    for later in ("year_2", "year_3"):
        row[later] = row[f"{later}_vs_index"] = None
    row["free_close"] = free if free is not None else day_1
    row["free_day"] = streak
    row["traded"] = traded
    ends_higher = full_year and year_1 > day_1
    row["year_high"] = high if high is not None else (year_1 if ends_higher else day_1)
    row["year_high_day"] = high_day if high_day is not None else (365 if ends_higher else 0)
    row["first_below_day"] = below_day
    row["turnover"] = turnover
    return row


@pytest.fixture
def sample():
    return [
        ipo("AAAA", 0.35, 1.00, outcome="ceiling", streak=5, raised=600.0, gap=0.9),
        ipo("BBBB", 0.25, -0.20, outcome="ceiling", ipo_price=500.0, year=2024, gap=-0.3),
        ipo("CCCC", 0.10, -0.50, outcome="ceiling_10", raised=30.0, gap=-0.6),
        ipo("DDDD", 0.05, 0.10, outcome="up", gap=-0.05),
        ipo("EEEE", 0.00, -0.60, outcome="flat", raised=30.0, gap=-0.7),
        ipo("FFFF", -0.07, None, outcome="floor", year=2024, ipo_price=6000.0, raised=3000.0),
    ]


def test_describe():
    stats = describe([0.5, -0.1, None, 0.0, 0.3])
    assert stats["n"] == 4
    assert stats["up"] == 2 and stats["share_up"] == 0.5
    assert stats["median"] == 0.15
    assert stats["mean"] == 0.175
    assert stats["q1"] == -0.025 and stats["q3"] == 0.35


def test_describe_with_nothing_to_measure():
    assert describe([None, None]) == {
        "n": 0, "up": 0, "share_up": None, "share_low": None, "share_high": None, "median": None,
        "median_low": None, "median_high": None, "q1": None, "q3": None, "mean": None}


def test_share_range_is_wide_for_a_small_group():
    # 11 of 15 is 73%, but fifteen IPOs cannot pin a share down: the Wilson range is 48% to 89%.
    assert share_range(11, 15) == (0.4805, 0.8910)
    low, high = share_range(98, 225)
    assert 0.37 < low < 0.4356 < high < 0.51
    assert share_range(0, 10)[0] == 0.0 and share_range(10, 10)[1] == 1.0
    assert share_range(0, 0) == (None, None)


def test_median_range_comes_from_the_sorted_values():
    # Six values: the range is the smallest to the largest (it holds 31 times in 32).
    assert median_range([0.3, -0.2, 0.1, 0.5, -0.4, 0.0]) == (-0.4, 0.5)
    # Five values cannot give a 95% range at all.
    assert median_range([0.3, -0.2, 0.1, 0.5, -0.4]) == (None, None)
    # Twenty values: the 6th smallest and the 6th largest.
    values = [step / 10 for step in range(20)]
    assert median_range(values) == (0.5, 1.4)


def test_describe_carries_both_ranges():
    stats = describe([-0.4, -0.2, 0.0, 0.1, 0.3, 0.5])
    assert (stats["median_low"], stats["median_high"]) == (-0.4, 0.5)
    assert stats["share_low"] < stats["share_up"] < stats["share_high"]


@pytest.mark.parametrize("ipo_price, band", [
    (50, "100_or_less"), (100, "100_or_less"), (101, "101_200"), (200, "101_200"),
    (201, "201_500"), (500, "201_500"), (501, "over_500"), (5550, "over_500"),
])
def test_price_band_edges(ipo_price, band):
    assert price_band(ipo_price) == band


@pytest.mark.parametrize("raised, bucket", [
    (0.5, "under_50"), (49.99, "under_50"), (50, "50_100"), (100, "100_500"),
    (499.9, "100_500"), (500, "500_2000"), (2000, "over_2000"), (21900.68, "over_2000"),
])
def test_size_bucket_edges(raised, bucket):
    assert size_bucket(raised) == bucket


def test_day_one_groups():
    assert day_one_group("ceiling") == day_one_group("ceiling_10") == "ceiling"
    assert day_one_group("up") == "up"
    assert day_one_group("flat") == day_one_group("down") == day_one_group("floor") == "down"
    with pytest.raises(ValueError):
        day_one_group("sideways")


def test_measure_stats_counts_only_ipos_that_got_that_far(sample):
    stats = measure_stats(sample)
    assert stats["day_1"]["n"] == 6 and stats["day_1"]["up"] == 4
    assert stats["year_1"]["n"] == 5 and stats["year_1"]["up"] == 2
    assert stats["year_1"]["median"] == -0.2
    assert stats["year_1"]["median_vs_index"] == -0.3
    assert stats["year_1"]["beat_index"] == 1
    assert stats["latest"]["n"] == 6


def test_buying_at_the_first_close(sample):
    assert from_first_close(sample[0], "year_1") == pytest.approx(2.0 / 1.35 - 1)
    assert from_first_close(sample[5], "year_1") is None
    stats = first_close_stats(sample)
    assert "day_1" not in stats
    assert stats["year_1"]["n"] == 5
    assert stats["year_1"]["up"] == 2  # AAAA and DDDD


def test_buying_at_the_first_close_below_the_ceiling():
    rows = [
        ipo("AAAA", 0.35, 0.50, outcome="ceiling", streak=3, free=1.00),     # ran to +100% before it could be bought
        ipo("BBBB", 0.25, -0.20, outcome="ceiling", streak=1, free=0.30),
        ipo("CCCC", 0.05, 0.10, outcome="up"),                               # no ceiling: the first close is free
        ipo("DDDD", 0.35, None, outcome="ceiling", streak=1, free=0.40),     # too young for a full year
    ]
    assert from_free_close(rows[0]) == pytest.approx(1.5 / 2.0 - 1)
    assert from_free_close(rows[2]) == pytest.approx(1.10 / 1.05 - 1)
    assert from_free_close(rows[3]) is None
    summary = free_close_summary(rows)
    assert "day_1" not in summary["measures"]
    assert summary["measures"]["year_1"]["n"] == 3 and summary["measures"]["year_1"]["up"] == 1
    # A week after listing AAAA had been buyable for four days, so it counts. A run of seven days would not.
    assert summary["measures"]["week_1"]["n"] == 4
    long_run = ipo("EEEE", 0.35, 0.50, outcome="ceiling", streak=7, free=2.0)
    assert from_free_close(long_run, "week_1") is None and from_free_close(long_run, "month_1") is not None
    assert summary["ceiling"]["n"] == 2 and summary["ceiling"]["up"] == 0
    assert summary["ceiling"]["median"] == pytest.approx(-0.3173, abs=1e-4)
    assert summary["median_wait_days"] == 1
    assert summary["streaks"] == [{"days": 1, "n": 2}, {"days": 3, "n": 1}]


def test_money_followed_as_one_pot():
    rows = [
        ipo("BIGG", 0.10, 1.00, raised=1000.0, gap=0.80),    # Rp 1,000 bn became 2,000
        ipo("MIDD", 0.10, -0.50, raised=600.0, gap=-0.60),   # Rp 600 bn became 300
        ipo("SMAL", 0.10, -0.25, raised=400.0, gap=-0.05),   # Rp 400 bn became 300
    ]
    money = money_summary(rows)
    assert money["n"] == 3
    assert money["raised_idr_bn"] == 2000.0 and money["worth_idr_bn"] == 2600.0
    assert money["change"] == 0.3
    # The index over the same days: +20%, +10% and -20% of each pot.
    assert money["index_change"] == pytest.approx((1000 * 1.2 + 600 * 1.1 + 400 * 0.8) / 2000 - 1)
    assert money["below"] == 2 and money["below_raised_idr_bn"] == 1000.0
    assert money["below_share_of_money"] == 0.5
    assert money["behind_index"] == 2
    assert money["best"] == "BIGG" and money["best_gain_idr_bn"] == 1000.0
    assert money["change_without_best"] == -0.4            # Rp 1,000 bn became 600
    assert money_summary([]) == {"n": 0}


def test_trading_thins_out_month_by_month():
    busy_then_quiet = [8.0] + [1.0] * 10 + [0.05]
    always_quiet = [0.08] * 12
    rows = [
        ipo("AAAA", 0.1, 0.1, traded=busy_then_quiet),
        ipo("BBBB", 0.1, 0.1, traded=always_quiet),
        ipo("CCCC", 0.1, 0.1, traded=[4.0] * 12),
        ipo("DDDD", 0.1, None, traded=[9.0] * 3 + [None] * 9),    # too young: left out of every month
        ipo("EEEE", 0.1, 0.1),                                     # no volume from Yahoo
    ]
    liquidity = liquidity_summary(rows)
    assert liquidity["n"] == 3
    assert liquidity["median_idr_bn"][0] == 4.0 and liquidity["median_idr_bn"][-1] == 0.08
    assert liquidity["thin"][0] == 1 and liquidity["thin"][-1] == 2
    assert liquidity["thin_idr_bn"] == 0.1
    assert liquidity_summary([rows[4]]) == {"n": 0}


def test_ipo_prices_confirmed_by_the_first_close():
    rows = [
        ipo("AAAA", 0.35, 0.50, outcome="ceiling"),
        ipo("BBBB", 0.10, -0.20, outcome="ceiling_10"),
        ipo("CCCC", 0.00, -0.30, outcome="flat"),
        ipo("DDDD", -0.07, None, outcome="floor"),
        ipo("EEEE", 0.12, 0.90, outcome="up"),          # an ordinary close confirms nothing
        ipo("FFFF", -0.03, 0.40, outcome="down"),
    ]
    confirmed = confirmed_summary(rows)
    assert confirmed["n"] == 4 and confirmed["of"] == 6
    assert confirmed["stats"]["n"] == 3 and confirmed["stats"]["median"] == -0.2


def test_path_band_keeps_only_full_year_ipos(sample):
    band = path_band(sample)
    assert band["n"] == 5
    for name in ("median", "q1", "q3", "index"):
        assert len(band[name]) == len(PATH_DAYS)   # lines up with every IPO's own path
    assert band["median"][0] == 1.10            # first close: middle of 1.35, 1.25, 1.10, 1.05, 1.00
    assert band["median"][-1] == 0.80           # a year on: middle of 2.0, 0.8, 0.5, 1.1, 0.4
    assert band["q1"][-1] <= band["median"][-1] <= band["q3"][-1]
    assert set(band["index"]) == {1.0}


def test_path_band_with_nobody_at_a_full_year(sample):
    band = path_band([sample[5]])
    assert band["n"] == 0 and band["median"] == []


def test_day_one_summary(sample):
    summary = day_one_summary(sample)
    assert summary["counts"] == {"ceiling": 2, "ceiling_10": 1, "up": 1, "flat": 1, "down": 0, "floor": 1}
    assert summary["at_ceiling"] == 3 and summary["at_floor"] == 1 and summary["at_limit"] == 4
    assert [band["n"] for band in summary["bands"]] == [4, 1, 1]
    assert [band["at_ceiling"] for band in summary["bands"]] == [1, 1, 0]
    assert summary["bands"][0]["at_ceiling_10"] == 1
    assert summary["streaks"] == [{"ticker": "AAAA", "days": 5}]


def test_skew(sample):
    skew = skew_summary(sample)
    assert skew["n"] == 5
    assert skew["median"] == -0.2
    assert skew["mean"] == pytest.approx(-0.04)
    assert skew["doubled"] == 1 and skew["halved"] == 2


def test_ipos_stuck_at_the_old_minimum_price():
    rows = [
        ipo("AAAA", 0.10, -0.50),                          # Rp 100 down to Rp 50
        ipo("BBBB", 0.10, -0.5833, ipo_price=120.0),       # Rp 120 down to Rp 50
        ipo("CCCC", 0.10, -0.50, ipo_price=500.0),         # Rp 500 down to Rp 250, nowhere near the floor
        ipo("DDDD", 0.10, None),
    ]
    rows[0]["last_close"], rows[1]["last_close"], rows[2]["last_close"], rows[3]["last_close"] = 22.0, 50.0, 260.0, 14.0
    rows[3]["odd_move_date"] = "2026-03-02"                # a broken price history is not counted
    assert price_floor_summary(rows) == {"price": 50, "at_floor": 2, "at_floor_priced_at_twice": 1, "below_now": 1}


def test_build_summary_groups(sample):
    summary = build_summary(sample)
    by_day_one = {row["key"]: row for row in summary["groups"]["day_one"]}
    assert [row["key"] for row in summary["groups"]["day_one"]] == ["ceiling", "up", "down"]
    assert by_day_one["ceiling"]["n"] == 3 and by_day_one["down"]["n"] == 2
    assert by_day_one["ceiling"]["stats"]["year_1"]["median"] == -0.2
    assert by_day_one["down"]["path_n"] == 1
    by_size = {row["key"]: row["n"] for row in summary["groups"]["size"]}
    assert by_size == {"under_50": 2, "50_100": 0, "100_500": 2, "500_2000": 1, "over_2000": 1}
    assert [row["key"] for row in summary["groups"]["year"]] == [2023, 2024]
    assert [row["key"] for row in summary["groups"]["listed"]] == [2023, 2024]
    by_price = {row["key"]: row["n"] for row in summary["groups"]["price"]}
    assert by_price == {"100_or_less": 4, "101_200": 0, "201_500": 1, "over_500": 1}
    # One year on, from the first close: the ceiling group's three were 2.0/1.35, 0.8/1.25 and 0.5/1.1.
    assert by_day_one["ceiling"]["after_close"]["median"] == pytest.approx(0.8 / 1.25 - 1, abs=1e-4)
    assert by_day_one["ceiling"]["after_free"]["n"] == 3
    assert summary["largest_money"]["n"] == 6 and summary["money"]["n"] == 6
    assert summary["confirmed"]["of"] == 6 and summary["free_close"]["measures"]["year_1"]["n"] == 5
    assert summary["liquidity"] == {"n": 0}
    assert summary["groups"]["year"][1]["raised_idr_bn"] == 3120.0
    assert summary["largest"][:2] == ["FFFF", "AAAA"]
    empty_size = next(row for row in summary["groups"]["size"] if row["key"] == "50_100")
    assert empty_size["path"] is None and empty_size["stats"]["day_1"]["n"] == 0


def test_when_the_high_came():
    rows = [
        ipo("AAAA", 0.25, -0.50, high=0.25, high_day=0, below_day=40),     # never better than day one
        ipo("BBBB", 0.25, -0.20, high=0.60, high_day=5, below_day=200),
        ipo("CCCC", 0.10, 0.50, high=1.00, high_day=30),                   # never under water
        ipo("DDDD", -0.05, -0.40, high=0.02, high_day=90, below_day=0),
        ipo("EEEE", 0.35, None, high=0.90, high_day=12),                   # too young, left out
    ]
    high = high_summary(rows)
    assert high["n"] == 4
    assert high["median_high"] == 0.425
    assert high["median_day"] == 17.5
    assert (high["on_day_one"], high["within_week"], high["within_month"]) == (1, 2, 3)
    # From the best close to the end of the year: -60%, -50%, -25%, -41.2%.
    assert high["median_fall"] == pytest.approx(-0.4559, abs=1e-4)
    assert (high["ever_below"], high["never_below"]) == (3, 1)
    assert high["median_first_below_day"] == 40
    assert high["below_within_month"] == 1


def test_when_the_high_came_with_nothing_to_measure():
    assert high_summary([ipo("EEEE", 0.35, None)]) == {"n": 0}


def test_first_day_turnover_by_how_the_day_ended():
    rows = [
        ipo("AAAA", 0.35, 0.1, outcome="ceiling", turnover=0.02),
        ipo("BBBB", 0.25, 0.1, outcome="ceiling", turnover=0.10),
        ipo("CCCC", 0.10, 0.1, outcome="ceiling_10", turnover=0.06),
        ipo("DDDD", 0.05, 0.1, outcome="up", turnover=0.80),
        ipo("EEEE", 0.00, 0.1, outcome="flat"),                            # Yahoo gave no volume
    ]
    by_group = {row["key"]: row for row in turnover_summary(rows)}
    assert list(by_group) == ["ceiling", "up", "down"]
    assert by_group["ceiling"] == {"key": "ceiling", "label": "Closed at the ceiling", "n": 3,
                                   "median": 0.06, "q1": 0.04, "q3": 0.08}
    assert by_group["up"]["median"] == 0.8 and by_group["up"]["n"] == 1
    assert by_group["down"] == {"key": "down", "label": "Flat or fell", "n": 0, "median": None, "q1": None, "q3": None}


def test_build_summary_has_the_high_and_the_turnover(sample):
    summary = build_summary(sample)
    assert summary["high"]["n"] == 5
    assert [row["key"] for row in summary["turnover"]] == ["ceiling", "up", "down"]
