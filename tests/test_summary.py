"""The statistics shown on the page, on a handful of made-up IPOs."""

import pytest

from returns import PATH_DAYS
from summary import (build_summary, day_one_group, day_one_summary, describe, first_close_stats, from_first_close,
                     measure_stats, path_band, price_floor_summary, size_bucket, skew_summary)


def ipo(ticker, day_1, year_1, outcome="up", raised=120.0, ipo_price=100.0, streak=0, year=2023, gap=None):
    """A page row with a straight-line path from the first close to the year-one value."""
    full_year = year_1 is not None
    path = [round(1 + day_1 + ((year_1 - day_1) * day / 365 if full_year else 0), 4)
            if full_year or day <= 21 else None for day in PATH_DAYS]
    row = {
        "ticker": ticker, "year": year, "listing_date": f"{year}-03-01", "ipo_price": ipo_price,
        "raised": raised, "day_one": outcome, "group": day_one_group(outcome), "size": size_bucket(raised),
        "streak": streak, "path": path, "index_path": [1.0 if value is not None else None for value in path],
    }
    for measure in ("day_1", "week_1", "month_1", "month_3", "month_6"):
        row[measure] = day_1
        row[f"{measure}_vs_index"] = day_1
    row["year_1"] = year_1
    row["year_1_vs_index"] = gap if gap is not None else year_1
    row["latest"] = year_1 if full_year else day_1
    row["latest_vs_index"] = row["latest"]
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
        "n": 0, "up": 0, "share_up": None, "median": None, "q1": None, "q3": None, "mean": None}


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
    assert summary["groups"]["year"][1]["raised_idr_bn"] == 3120.0
    assert summary["largest"][:2] == ["FFFF", "AAAA"]
    empty_size = next(row for row in summary["groups"]["size"] if row["key"] == "50_100")
    assert empty_size["path"] is None and empty_size["stats"]["day_1"]["n"] == 0
