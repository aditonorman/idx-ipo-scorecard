"""The exchange's price limits, checked against real first-day closes."""

import pytest

from limits import (CEILING, CEILING_10, DOWN, FLAT, FLOOR, UP, ceiling_price, ceiling_streak,
                    day_one_outcome, fits_day_one_band, floor_price, tick_size, upper_limit, widest_lower_limit)


@pytest.mark.parametrize("price, tick", [
    (50, 1), (199, 1), (200, 2), (498, 2), (500, 5), (1995, 5), (2000, 10), (4990, 10), (5000, 25), (9000, 25),
])
def test_tick_size(price, tick):
    assert tick_size(price) == tick


@pytest.mark.parametrize("reference, limit", [(100, 0.35), (200, 0.35), (202, 0.25), (5000, 0.25), (5025, 0.20)])
def test_upper_limit_bands(reference, limit):
    assert upper_limit(reference) == limit


# IPO price and the first-day close of IPOs that closed at the upper limit.
@pytest.mark.parametrize("ticker, ipo_price, first_close", [
    ("ADMR", 100, 135),
    ("RLCO", 168, 226),
    ("CDIA", 190, 256),
    ("CUAN", 220, 274),
    ("SUPA", 635, 790),
    ("BREN", 780, 975),
    ("BUKA", 850, 1060),
    ("RATU", 1150, 1435),
    ("EMAS", 2880, 3600),
    ("CBDK", 4060, 5075),
    ("AADI", 5550, 6650),
])
def test_ceiling_price_matches_real_debuts(ticker, ipo_price, first_close):
    assert ceiling_price(ipo_price) == first_close
    assert day_one_outcome(ipo_price, first_close) == CEILING


@pytest.mark.parametrize("ipo_price, first_close", [(100, 110), (254, 278), (103, 113), (125, 137), (90, 99)])
def test_acceleration_board_ceiling(ipo_price, first_close):
    assert ceiling_price(ipo_price, 0.10) == first_close
    assert day_one_outcome(ipo_price, first_close) == CEILING_10


@pytest.mark.parametrize("ipo_price, limit, first_close", [
    (100, 0.07, 93),
    (360, 0.07, 336),
    (930, 0.07, 865),
    (264, 0.10, 238),
    (100, 0.15, 85),
    (278, 0.25, 210),
    (198, 0.35, 129),
])
def test_floor_price_matches_real_debuts(ipo_price, limit, first_close):
    assert floor_price(ipo_price, limit) == first_close
    assert day_one_outcome(ipo_price, first_close) == FLOOR


def test_outcomes_between_the_limits():
    assert day_one_outcome(338, 382) == UP        # GOTO
    assert day_one_outcome(875, 875) == FLAT      # PGEO
    assert day_one_outcome(800, 765) == DOWN      # MTEL
    assert day_one_outcome(100, 135.4) == CEILING  # a split leaves a rounding crumb


def test_a_limit_close_is_also_the_high_or_low_of_the_day():
    # Main-board stocks that traded at +35% and then closed up exactly 10%.
    assert day_one_outcome(100, 110, high=135, low=104) == UP
    assert day_one_outcome(165, 181, high=222, low=170) == UP
    # A true acceleration-board ceiling: the day never traded above +10%.
    assert day_one_outcome(100, 110, high=110, low=100) == CEILING_10
    # Closed at a price that matches a lower limit, after trading lower still.
    assert day_one_outcome(100, 90, high=101, low=86) == DOWN
    assert day_one_outcome(100, 90, high=101, low=90) == FLOOR


@pytest.mark.parametrize("day, limit", [
    ("2021-09-08", 0.10), ("2023-06-02", 0.10), ("2023-06-05", 0.15), ("2023-09-01", 0.15),
    ("2023-09-04", 0.35), ("2025-04-07", 0.35), ("2025-04-08", 0.15), ("2025-07-10", 0.15),
    ("2026-10-19", 0.10), ("2027-01-04", 0.35),
])
def test_widest_lower_limit_by_date(day, limit):
    assert widest_lower_limit(day) == limit


def test_first_day_range_must_fit_the_band():
    # OJK's figures give 150 for this IPO. The day traded between 112 and 162,
    # which only fits an IPO price of 120.
    assert not fits_day_one_band(150, high=162, low=112, day="2023-01-06")
    assert fits_day_one_band(120, high=162, low=112, day="2023-01-06")
    # A history that starts on day two: the low is already under the day-one floor.
    assert not fits_day_one_band(125, high=117, low=109, day="2022-07-26")
    # After the lower limits were widened, a deep first-day fall is possible.
    assert fits_day_one_band(198, high=200, low=129, day="2023-10-09")
    # From April 2025 the lower limit is 15% at every price. This one closed on it.
    assert fits_day_one_band(180, high=182, low=153, day="2025-07-10")
    assert not fits_day_one_band(180, high=182, low=140, day="2025-07-10")
    assert not fits_day_one_band(100, high=140, low=100, day="2023-10-09")


def test_ceiling_streak_counts_consecutive_limit_closes():
    # 100 -> 135 (+35%) -> 182 (+35%) -> 244 (+35%, tick 2) -> 304 (+25%, tick 2) -> stop
    closes = [135, 182, 244, 304, 310, 387]
    assert ceiling_streak(closes, 100, CEILING) == 4


def test_ceiling_streak_on_the_acceleration_board():
    # 100 -> 110 -> 121 -> 133 (133.1 rounded down) -> stop
    assert ceiling_streak([110, 121, 133, 140], 100, CEILING_10) == 3


def test_no_streak_without_a_limit_close():
    assert ceiling_streak([120, 162], 100, UP) == 0
    assert ceiling_streak([], 100, CEILING) == 0
