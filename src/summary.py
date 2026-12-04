"""The statistics the results page shows.

Everything here works on plain lists of IPO rows (dictionaries), so each
number on the page can be checked by a test without touching Yahoo.

A return of 0.25 means +25% from the IPO price. None means the stock has not
traded that long yet.
"""

import math

import numpy as np

from limits import CEILING, CEILING_10, DOWN, FLAT, FLOOR, OLD_PRICE_FLOOR, UP, UPPER_BANDS
from returns import HORIZONS, LATER_HORIZONS, PATH_DAYS, TRADED_MONTHS

FULL_YEAR = "year_1"
MEASURES = [*HORIZONS, *LATER_HORIZONS, "latest"]
HORIZON_DAYS = {**HORIZONS, **LATER_HORIZONS}

# A day's trading below this value, in billions of rupiah, is called thin: Rp 100 million.
THIN_TRADING_IDR_BN = 0.1

# Deal size by money raised, in billions of rupiah: (key, label, from, up to).
SIZE_BUCKETS = (
    ("under_50", "Under Rp 50 bn", 0, 50),
    ("50_100", "Rp 50 to 100 bn", 50, 100),
    ("100_500", "Rp 100 to 500 bn", 100, 500),
    ("500_2000", "Rp 500 bn to 2 tn", 500, 2000),
    ("over_2000", "Over Rp 2 tn", 2000, math.inf),
)

# The IPO price itself, in rupiah: (key, label, above, up to).
PRICE_BANDS = (
    ("100_or_less", "Rp 100 or less", 0, 100),
    ("101_200", "Rp 101 to 200", 100, 200),
    ("201_500", "Rp 201 to 500", 200, 500),
    ("over_500", "Above Rp 500", 500, math.inf),
)

# How the first day went: (key, label, the outcomes it covers).
DAY_ONE_GROUPS = (
    ("ceiling", "Closed at the ceiling", (CEILING, CEILING_10)),
    ("up", "Rose, below the ceiling", (UP,)),
    ("down", "Flat or fell", (FLAT, DOWN, FLOOR)),
)

BAND_LABELS = ("Rp 200 or less", "Rp 201 to 5,000", "Above Rp 5,000")

# A first close that sits exactly on a price limit, or exactly on the IPO price,
# can only do so when the IPO price worked out from OJK's figures is right.
CONFIRMING_OUTCOMES = (CEILING, CEILING_10, FLAT, FLOOR)

Z_95 = 1.96  # how many standard errors wide a 95% range is


def size_bucket(raised_idr_bn: float) -> str:
    for key, _label, low, high in SIZE_BUCKETS:
        if low <= raised_idr_bn < high:
            return key
    raise ValueError(raised_idr_bn)


def price_band(ipo_price: float) -> str:
    for key, _label, above, up_to in PRICE_BANDS:
        if above < ipo_price <= up_to:
            return key
    raise ValueError(ipo_price)


def day_one_group(outcome: str) -> str:
    for key, _label, outcomes in DAY_ONE_GROUPS:
        if outcome in outcomes:
            return key
    raise ValueError(outcome)


def known(values) -> list:
    return [v for v in values if v is not None and not (isinstance(v, float) and math.isnan(v))]


def share_range(count: int, total: int) -> tuple:
    """The range a share would probably fall in if these IPOs were a sample of many more.

    This is the Wilson 95% range. With 11 of 15 it runs from 48% to 89%, which
    says how little a share of fifteen IPOs pins down.
    """
    if not total:
        return None, None
    share = count / total
    middle = share + Z_95 ** 2 / (2 * total)
    spread = Z_95 * math.sqrt(share * (1 - share) / total + Z_95 ** 2 / (4 * total ** 2))
    scale = 1 + Z_95 ** 2 / total
    return round(max(0.0, (middle - spread) / scale), 4), round(min(1.0, (middle + spread) / scale), 4)


def median_range(values) -> tuple:
    """A 95% range for the median, read straight off the sorted values.

    The true median lies between the k-th smallest and the k-th largest value
    at least 95 times in 100, where k comes from counting coin flips. It needs
    no assumption about the shape of the returns. Fewer than six values cannot
    give a 95% range, so the answer is None.
    """
    values = sorted(values)
    total = len(values)
    rank, below = 0, 0
    for position in range(total):
        below += math.comb(total, position)
        if below > 0.025 * 2 ** total:
            break
        rank = position + 1
    if not rank:
        return None, None
    return values[rank - 1], values[total - rank]


def describe(values) -> dict:
    """Count, share above zero, quartiles and mean of a list of returns, with 95% ranges."""
    values = known(values)
    if not values:
        return {"n": 0, "up": 0, "share_up": None, "share_low": None, "share_high": None, "median": None,
                "median_low": None, "median_high": None, "q1": None, "q3": None, "mean": None}
    q1, median, q3 = np.percentile(values, [25, 50, 75])
    up = sum(1 for v in values if v > 0)
    share_low, share_high = share_range(up, len(values))
    median_low, median_high = median_range(values)
    return {
        "n": len(values),
        "up": up,
        "share_up": round(up / len(values), 4),
        "share_low": share_low,
        "share_high": share_high,
        "median": round(float(median), 4),
        "median_low": None if median_low is None else round(float(median_low), 4),
        "median_high": None if median_high is None else round(float(median_high), 4),
        "q1": round(float(q1), 4),
        "q3": round(float(q3), 4),
        "mean": round(float(np.mean(values)), 4),
    }


def measure_stats(ipos: list) -> dict:
    """For each horizon: the return from the IPO price, and the gap to the index."""
    stats = {}
    for measure in MEASURES:
        entry = describe(ipo.get(measure) for ipo in ipos)
        gaps = describe(ipo.get(f"{measure}_vs_index") for ipo in ipos)
        entry["median_vs_index"] = gaps["median"]
        entry["beat_index"] = gaps["up"]
        entry["share_beat_index"] = gaps["share_up"]
        stats[measure] = entry
    return stats


def from_first_close(ipo: dict, measure: str):
    """The return for someone who bought at the first day's close instead of the IPO price."""
    later, day_one = ipo.get(measure), ipo.get("day_1")
    if later is None or day_one is None:
        return None
    return (1 + later) / (1 + day_one) - 1


def first_close_stats(ipos: list) -> dict:
    return {
        measure: describe(from_first_close(ipo, measure) for ipo in ipos)
        for measure in MEASURES if measure != "day_1"
    }


def from_free_close(ipo: dict, measure: str = FULL_YEAR):
    """The return for someone who bought at the first close below the ceiling.

    At a ceiling close buyers queue and almost nobody sells, so the first
    close is a price few could get. This starts from the first one they could.
    A horizon the ceiling run had not ended before gives no answer.
    """
    later, free = ipo.get(measure), ipo.get("free_close")
    if later is None or free is None:
        return None
    if measure in HORIZON_DAYS and ipo["free_day"] >= HORIZON_DAYS[measure] and ipo["free_day"] > 0:
        return None
    return (1 + later) / (1 + free) - 1


def free_close_summary(ipos: list, measure: str = FULL_YEAR) -> dict:
    """What a buyer got from the first close below the ceiling, and how long the ceiling runs lasted."""
    ceiling = [ipo for ipo in ipos if ipo["group"] == "ceiling"]
    lengths = {}
    for ipo in ceiling:
        lengths[ipo["streak"]] = lengths.get(ipo["streak"], 0) + 1
    waits = known(ipo.get("free_day") for ipo in ceiling)
    return {
        "measures": {name: describe(from_free_close(ipo, name) for ipo in ipos)
                     for name in MEASURES if name != "day_1"},
        "ceiling": describe(from_free_close(ipo, measure) for ipo in ceiling),
        "median_wait_days": float(np.median(waits)) if waits else None,
        "streaks": [{"days": days, "n": lengths[days]} for days in sorted(lengths)],
    }


def path_band(ipos: list) -> dict:
    """The typical first-year path of the IPOs that have traded a full year.

    Every list lines up with PATH_DAYS, the same as each IPO's own path. A
    value of 1.0 is the IPO price. Using only full-year IPOs keeps the same
    companies in every point.
    """
    panel = [ipo for ipo in ipos if ipo.get(FULL_YEAR) is not None]
    band = {"n": len(panel), "median": [], "q1": [], "q3": [], "index": []}
    if not panel:
        return band
    for position in range(len(PATH_DAYS)):
        values = known(ipo["path"][position] for ipo in panel)
        market = known(ipo["index_path"][position] for ipo in panel)
        q1, median, q3 = np.percentile(values, [25, 50, 75])
        band["median"].append(round(float(median), 4))
        band["q1"].append(round(float(q1), 4))
        band["q3"].append(round(float(q3), 4))
        band["index"].append(round(float(np.median(market)), 4) if market else None)
    return band


def group_rows(ipos: list, groups, key_of) -> list:
    """Statistics for each group, in the order the groups are defined."""
    rows = []
    for key, label in groups:
        members = [ipo for ipo in ipos if key_of(ipo) == key]
        band = path_band(members)
        rows.append({
            "key": key,
            "label": label,
            "n": len(members),
            "raised_idr_bn": round(sum(ipo["raised"] for ipo in members), 1),
            "stats": measure_stats(members),
            # One year on, for a buyer at the first close and at the first close below the ceiling.
            "after_close": describe(from_first_close(ipo, FULL_YEAR) for ipo in members),
            "after_free": describe(from_free_close(ipo) for ipo in members),
            "path_n": band["n"],
            "path": {name: band[name] for name in ("median", "q1", "q3", "index")} if band["n"] else None,
        })
    return rows


def day_one_summary(ipos: list) -> dict:
    """How many first days ended at one of the exchange's price limits."""
    counts = {outcome: 0 for outcome in (CEILING, CEILING_10, UP, FLAT, DOWN, FLOOR)}
    for ipo in ipos:
        counts[ipo["day_one"]] += 1

    bands = []
    low = 0
    for (top, limit), label in zip(UPPER_BANDS, BAND_LABELS):
        members = [ipo for ipo in ipos if low < ipo["ipo_price"] <= top]
        bands.append({
            "label": label,
            "limit": limit,
            "n": len(members),
            "at_ceiling": sum(1 for ipo in members if ipo["day_one"] == CEILING),
            "at_ceiling_10": sum(1 for ipo in members if ipo["day_one"] == CEILING_10),
        })
        low = top

    streaks = sorted(
        (ipo for ipo in ipos if ipo["streak"] >= 4),
        key=lambda ipo: (-ipo["streak"], ipo["listing_date"]),
    )
    return {
        "counts": counts,
        "at_ceiling": counts[CEILING] + counts[CEILING_10],
        "at_floor": counts[FLOOR],
        "at_limit": counts[CEILING] + counts[CEILING_10] + counts[FLOOR],
        "bands": bands,
        "streaks": [{"ticker": ipo["ticker"], "days": ipo["streak"]} for ipo in streaks],
    }


def skew_summary(ipos: list, measure: str = FULL_YEAR) -> dict:
    """How far a few big winners pull the average away from the typical IPO."""
    values = sorted(known(ipo.get(measure) for ipo in ipos))
    if not values:
        return {"n": 0}
    without_best = values[:-10] if len(values) > 10 else values
    return {
        "n": len(values),
        "mean": round(float(np.mean(values)), 4),
        "median": round(float(np.median(values)), 4),
        "mean_without_best_10": round(float(np.mean(without_best)), 4),
        "doubled": sum(1 for v in values if v >= 1),
        "halved": sum(1 for v in values if v <= -0.5),
    }


def price_floor_summary(ipos: list, measure: str = FULL_YEAR) -> dict:
    """IPOs stuck at the old minimum price.

    Until September 2026 a share could not trade below Rp 50 on the regular
    market. A stock resting exactly there had found its floor, not its price,
    so its loss is understated.
    """
    stuck = [ipo for ipo in ipos if ipo.get(measure) is not None
             and abs(ipo["ipo_price"] * (1 + ipo[measure]) - OLD_PRICE_FLOOR) < 0.6]
    below_now = [ipo for ipo in ipos if not ipo.get("odd_move_date")
                 and ipo.get("last_close") is not None and ipo["last_close"] < OLD_PRICE_FLOOR]
    return {
        "price": OLD_PRICE_FLOOR,
        "at_floor": len(stuck),
        "at_floor_priced_at_twice": sum(1 for ipo in stuck if ipo["ipo_price"] == 2 * OLD_PRICE_FLOOR),
        "below_now": len(below_now),
    }


def high_summary(ipos: list, measure: str = FULL_YEAR) -> dict:
    """When the first year's best close came, and how much of it was left at the end.

    Only IPOs that have traded a full year count, so every one of them had the
    same 365 days in which to set its high.
    """
    panel = [ipo for ipo in ipos if ipo.get(measure) is not None and ipo.get("year_high") is not None]
    if not panel:
        return {"n": 0}
    days = [ipo["year_high_day"] for ipo in panel]
    falls = [(1 + ipo[measure]) / (1 + ipo["year_high"]) - 1 for ipo in panel]
    under_water = [ipo["first_below_day"] for ipo in panel if ipo.get("first_below_day") is not None]
    return {
        "n": len(panel),
        "median_high": round(float(np.median([ipo["year_high"] for ipo in panel])), 4),
        "median_day": float(np.median(days)),
        "on_day_one": sum(1 for day in days if day == 0),
        "within_week": sum(1 for day in days if day <= 7),
        "within_month": sum(1 for day in days if day <= 30),
        "median_fall": round(float(np.median(falls)), 4),
        "ever_below": len(under_water),
        "never_below": len(panel) - len(under_water),
        "median_first_below_day": float(np.median(under_water)) if under_water else None,
        "below_within_month": sum(1 for day in under_water if day <= 30),
    }


def turnover_summary(ipos: list) -> list:
    """Shares traded on day one as a share of the shares sold in the IPO, by how the day ended."""
    rows = []
    for key, label, _outcomes in DAY_ONE_GROUPS:
        values = known(ipo.get("turnover") for ipo in ipos if ipo["group"] == key)
        q1, median, q3 = np.percentile(values, [25, 50, 75]) if values else (None, None, None)
        rows.append({
            "key": key,
            "label": label,
            "n": len(values),
            "median": None if median is None else round(float(median), 4),
            "q1": None if q1 is None else round(float(q1), 4),
            "q3": None if q3 is None else round(float(q3), 4),
        })
    return rows


def money_summary(ipos: list, measure: str = "latest") -> dict:
    """The money raised, followed as one pot: what it is worth, and what the index would have made of it.

    Every rupiah counts the same here, so one large IPO outweighs fifty small
    ones. The medians elsewhere count every IPO the same.
    """
    panel = [ipo for ipo in ipos if ipo.get(measure) is not None and ipo.get(f"{measure}_vs_index") is not None]
    if not panel:
        return {"n": 0}
    raised = sum(ipo["raised"] for ipo in panel)
    worth = sum(ipo["raised"] * (1 + ipo[measure]) for ipo in panel)
    in_index = sum(ipo["raised"] * (1 + ipo[measure] - ipo[f"{measure}_vs_index"]) for ipo in panel)
    below = [ipo for ipo in panel if ipo[measure] < 0]
    behind = [ipo for ipo in panel if ipo[f"{measure}_vs_index"] < 0]
    best = max(panel, key=lambda ipo: ipo["raised"] * ipo[measure])
    without_best = [ipo for ipo in panel if ipo is not best]
    return {
        "n": len(panel),
        "raised_idr_bn": round(raised, 1),
        "worth_idr_bn": round(worth, 1),
        "change": round(worth / raised - 1, 4),
        "index_change": round(in_index / raised - 1, 4),
        "below": len(below),
        "below_raised_idr_bn": round(sum(ipo["raised"] for ipo in below), 1),
        "below_share_of_money": round(sum(ipo["raised"] for ipo in below) / raised, 4),
        "behind_index": len(behind),
        # The one IPO that added the most rupiah, and the pot without it.
        "best": best["ticker"],
        "best_gain_idr_bn": round(best["raised"] * best[measure], 1),
        "change_without_best": round(
            sum(ipo["raised"] * (1 + ipo[measure]) for ipo in without_best)
            / sum(ipo["raised"] for ipo in without_best) - 1, 4) if without_best else None,
    }


def liquidity_summary(ipos: list) -> dict:
    """How much of each stock changed hands in a typical day, month by month through the first year.

    Only IPOs with twelve finished months count, so every month holds the same companies.
    """
    panel = [ipo for ipo in ipos
             if ipo.get("traded") and len(known(ipo["traded"])) == TRADED_MONTHS]
    if not panel:
        return {"n": 0}
    return {
        "n": len(panel),
        "thin_idr_bn": THIN_TRADING_IDR_BN,
        "median_idr_bn": [round(float(np.median([ipo["traded"][month] for ipo in panel])), 3)
                          for month in range(TRADED_MONTHS)],
        "thin": [sum(1 for ipo in panel if ipo["traded"][month] < THIN_TRADING_IDR_BN)
                 for month in range(TRADED_MONTHS)],
    }


def confirmed_summary(ipos: list, measure: str = FULL_YEAR) -> dict:
    """IPOs whose first close confirms the IPO price, and whether the result holds on those alone."""
    confirmed = [ipo for ipo in ipos if ipo["day_one"] in CONFIRMING_OUTCOMES]
    return {
        "n": len(confirmed),
        "of": len(ipos),
        "stats": describe(ipo.get(measure) for ipo in confirmed),
    }


def build_summary(ipos: list) -> dict:
    """Every statistic the page shows, from the rows of measured IPOs."""
    years = sorted({ipo["year"] for ipo in ipos})
    listed = sorted({ipo["listed"] for ipo in ipos})
    largest = sorted(ipos, key=lambda ipo: -ipo["raised"])[:12]
    return {
        "measures": measure_stats(ipos),
        "from_first_close": first_close_stats(ipos),
        "day_one": day_one_summary(ipos),
        "path": path_band(ipos),
        "skew": skew_summary(ipos),
        "price_floor": price_floor_summary(ipos),
        "high": high_summary(ipos),
        "turnover": turnover_summary(ipos),
        "free_close": free_close_summary(ipos),
        "money": money_summary(ipos),
        "liquidity": liquidity_summary(ipos),
        "confirmed": confirmed_summary(ipos),
        "groups": {
            "day_one": group_rows(ipos, [(k, label) for k, label, _ in DAY_ONE_GROUPS], lambda ipo: ipo["group"]),
            "size": group_rows(ipos, [(k, label) for k, label, _, _ in SIZE_BUCKETS], lambda ipo: ipo["size"]),
            "price": group_rows(ipos, [(k, label) for k, label, _, _ in PRICE_BANDS],
                                lambda ipo: price_band(ipo["ipo_price"])),
            # By the year OJK's registration took effect, which is how OJK counts them.
            "year": group_rows(ipos, [(year, str(year)) for year in years], lambda ipo: ipo["year"]),
            # By the year the shares began trading, which is what an investor remembers.
            "listed": group_rows(ipos, [(year, str(year)) for year in listed], lambda ipo: ipo["listed"]),
        },
        "largest": [ipo["ticker"] for ipo in largest],
        "largest_money": money_summary(largest),
    }
