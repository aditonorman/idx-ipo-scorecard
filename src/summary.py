"""The statistics the results page shows.

Everything here works on plain lists of IPO rows (dictionaries), so each
number on the page can be checked by a test without touching Yahoo.

A return of 0.25 means +25% from the IPO price. None means the stock has not
traded that long yet.
"""

import math

import numpy as np

from limits import CEILING, CEILING_10, DOWN, FLAT, FLOOR, OLD_PRICE_FLOOR, UP, UPPER_BANDS
from returns import HORIZONS, PATH_DAYS

FULL_YEAR = "year_1"
MEASURES = [*HORIZONS, "latest"]

# Deal size by money raised, in billions of rupiah: (key, label, from, up to).
SIZE_BUCKETS = (
    ("under_50", "Under Rp 50 bn", 0, 50),
    ("50_100", "Rp 50 to 100 bn", 50, 100),
    ("100_500", "Rp 100 to 500 bn", 100, 500),
    ("500_2000", "Rp 500 bn to 2 tn", 500, 2000),
    ("over_2000", "Over Rp 2 tn", 2000, math.inf),
)

# How the first day went: (key, label, the outcomes it covers).
DAY_ONE_GROUPS = (
    ("ceiling", "Closed at the ceiling", (CEILING, CEILING_10)),
    ("up", "Rose, below the ceiling", (UP,)),
    ("down", "Flat or fell", (FLAT, DOWN, FLOOR)),
)

BAND_LABELS = ("Rp 200 or less", "Rp 201 to 5,000", "Above Rp 5,000")


def size_bucket(raised_idr_bn: float) -> str:
    for key, _label, low, high in SIZE_BUCKETS:
        if low <= raised_idr_bn < high:
            return key
    raise ValueError(raised_idr_bn)


def day_one_group(outcome: str) -> str:
    for key, _label, outcomes in DAY_ONE_GROUPS:
        if outcome in outcomes:
            return key
    raise ValueError(outcome)


def known(values) -> list:
    return [v for v in values if v is not None and not (isinstance(v, float) and math.isnan(v))]


def describe(values) -> dict:
    """Count, share above zero, quartiles and mean of a list of returns."""
    values = known(values)
    if not values:
        return {"n": 0, "up": 0, "share_up": None, "median": None, "q1": None, "q3": None, "mean": None}
    q1, median, q3 = np.percentile(values, [25, 50, 75])
    up = sum(1 for v in values if v > 0)
    return {
        "n": len(values),
        "up": up,
        "share_up": round(up / len(values), 4),
        "median": round(float(median), 4),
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


def build_summary(ipos: list) -> dict:
    """Every statistic the page shows, from the rows of measured IPOs."""
    years = sorted({ipo["year"] for ipo in ipos})
    return {
        "measures": measure_stats(ipos),
        "from_first_close": first_close_stats(ipos),
        "day_one": day_one_summary(ipos),
        "path": path_band(ipos),
        "skew": skew_summary(ipos),
        "price_floor": price_floor_summary(ipos),
        "groups": {
            "day_one": group_rows(ipos, [(k, label) for k, label, _ in DAY_ONE_GROUPS], lambda ipo: ipo["group"]),
            "size": group_rows(ipos, [(k, label) for k, label, _, _ in SIZE_BUCKETS], lambda ipo: ipo["size"]),
            "year": group_rows(ipos, [(year, str(year)) for year in years], lambda ipo: ipo["year"]),
        },
        "largest": [ipo["ticker"] for ipo in sorted(ipos, key=lambda ipo: -ipo["raised"])[:12]],
    }
