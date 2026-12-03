"""Indonesia Stock Exchange price rules that the scorecard relies on.

The exchange rejects any order priced outside a daily band around the previous
close. On a listing day the band sits around the IPO price. That is why so
many IPOs end their first day at exactly the same percentage gain: they closed
at the highest price the exchange would accept.

The bands below are the ones in force for the IPOs this project covers
(2021 to 2026). Every one of them shows up in the price data as a cluster of
first-day closes at exactly the limit price.
"""

import math

import pandas as pd

# Upper limit by reference price on the main and development boards.
# (highest reference price the band applies to, limit)
UPPER_BANDS = ((200, 0.35), (5000, 0.25), (math.inf, 0.20))

# The acceleration board, for small companies, allows 10% either way.
ACCELERATION_LIMIT = 0.10

# Lower limits seen in this period. The exchange changed them several times
# (7%, then 15%, then the same as the upper bands, and 15% again later), so a
# first close counts as "at the floor" when it equals any of these.
LOWER_LIMITS = (0.07, 0.10, 0.15, 0.20, 0.25, 0.35)

# The widest lower limit any board allowed, by the date it took effect. Used
# only to reject first-day prices that could not have happened.
WIDEST_LOWER_LIMIT = (
    ("2000-01-01", 0.10),   # 7% on the main board, 10% on the acceleration board
    ("2023-06-05", 0.15),
    ("2023-09-04", 0.35),   # lower limits widened to match the upper bands
    ("2025-04-08", 0.15),   # one 15% lower limit for every price
    ("2026-10-19", 0.10),   # 7% on the main board
    ("2027-01-01", 0.35),   # the exchange plans to match the upper bands again
)

# The lowest price the regular market allowed until 28 September 2026. Since
# then a share may trade down to Rp 1, and a price of Rp 10 or less may move
# by Rp 1 a day, which is far more than any percentage limit.
OLD_PRICE_FLOOR = 50
SMALLEST_STEP = 1

# No close can move further than this in one day. A little above the widest
# band, to leave room for tick rounding.
MAX_DAILY_MOVE = 0.36

# First-day outcomes, in the order the page lists them.
CEILING = "ceiling"            # closed at the main-board upper limit
CEILING_10 = "ceiling_10"      # closed at the acceleration board's +10%
UP = "up"                      # rose, but closed below the limit
FLAT = "flat"                  # closed at the IPO price
DOWN = "down"                  # fell, but closed above the lower limit
FLOOR = "floor"                # closed at a lower limit


def tick_size(price: float) -> int:
    """The smallest price step the exchange allows at this price."""
    if price < 200:
        return 1
    if price < 500:
        return 2
    if price < 2000:
        return 5
    if price < 5000:
        return 10
    return 25


def upper_limit(reference: float) -> float:
    """The main-board upper limit for a reference price, as a fraction."""
    for top, limit in UPPER_BANDS:
        if reference <= top:
            return limit
    raise ValueError(reference)


def ceiling_price(reference: float, limit=None) -> int:
    """The highest price the exchange accepts today.

    The limit is applied to the reference price and the result is rounded
    down to a price the exchange's tick sizes allow.
    """
    raw = reference * (1 + (upper_limit(reference) if limit is None else limit))
    tick = tick_size(raw)
    return int(math.floor(raw / tick + 1e-9) * tick)


def floor_price(reference: float, limit: float) -> int:
    """The lowest price the exchange accepts today, rounded up to a valid tick."""
    raw = reference * (1 - limit)
    tick = tick_size(raw)
    return int(math.ceil(raw / tick - 1e-9) * tick)


def same_price(a: float, b: float) -> bool:
    """Prices are whole rupiah, so anything within half a rupiah is the same price."""
    return abs(a - b) <= 0.5


def widest_lower_limit(day) -> float:
    """The widest lower limit in force on a date."""
    day = pd.Timestamp(day)
    limit = WIDEST_LOWER_LIMIT[0][1]
    for start, value in WIDEST_LOWER_LIMIT:
        if day >= pd.Timestamp(start):
            limit = value
    return limit


def fits_day_one_band(ipo_price: float, high: float, low: float, day) -> bool:
    """Could these first-day prices have traded, given the IPO price?

    When they could not, either the IPO price is wrong or the price history
    does not start on the listing day.
    """
    highest = ceiling_price(ipo_price)
    lowest = floor_price(ipo_price, widest_lower_limit(day))
    return high <= highest + 0.5 and low >= lowest - 0.5


def day_one_outcome(ipo_price: float, close: float, high=None, low=None) -> str:
    """Where the first close landed against the exchange's limits.

    A close at a limit is also the day's high (or low). Passing the day's high
    and low rules out a stock that only happened to close at a limit price,
    such as a main-board stock that closed up exactly 10%.
    """
    if same_price(close, ceiling_price(ipo_price)):
        return CEILING
    small_ceiling = ceiling_price(ipo_price, ACCELERATION_LIMIT)
    if same_price(close, small_ceiling) and (high is None or high <= small_ceiling + 0.5):
        return CEILING_10
    if same_price(close, ipo_price):
        return FLAT
    if close > ipo_price:
        return UP
    closed_at_low = low is None or low >= close - 0.5
    if closed_at_low and any(same_price(close, floor_price(ipo_price, limit)) for limit in LOWER_LIMITS):
        return FLOOR
    return DOWN


def ceiling_streak(closes, ipo_price: float, outcome: str) -> int:
    """How many days in a row, from listing day, the stock closed at its ceiling.

    `closes` are real closing prices, oldest first. Each day's ceiling is
    worked out from the close before it.
    """
    if outcome not in (CEILING, CEILING_10):
        return 0
    limit = ACCELERATION_LIMIT if outcome == CEILING_10 else None
    streak = 0
    reference = ipo_price
    for close in closes:
        if not same_price(close, ceiling_price(reference, limit)):
            break
        streak += 1
        reference = close
    return streak
