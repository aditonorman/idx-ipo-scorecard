"""The page's headings are written by hand. The numbers under them are not.

Prices refresh on a schedule, so a heading that is true today can become
false later. Each test here states one hand-written claim as a condition on
the published data. When a refresh breaks a claim the test fails, the site is
not deployed and the heading has to be rewritten by a person.

Sentences the page builds from the data (the worst years, how many of the
twelve biggest deals are below their IPO price) need no test here. They
change with the numbers.
"""

import json
import re
from pathlib import Path

import pytest

from build_dataset import STALE_AFTER_DAYS
from limits import OLD_PRICE_FLOOR, UPPER_BANDS
from returns import HORIZONS

ROOT = Path(__file__).resolve().parent.parent
PREFIX = "window.SCORECARD = "

# A group smaller than this is too thin to rank against the others.
THIN = 10


@pytest.fixture(scope="module")
def site():
    text = (ROOT / "site" / "data.js").read_text(encoding="utf-8")
    return json.loads(text[len(PREFIX):].rstrip().rstrip(";"))


@pytest.fixture(scope="module")
def summary(site):
    return site["summary"]


@pytest.fixture(scope="module")
def page():
    return (ROOT / "site" / "index.html").read_text(encoding="utf-8")


def heading(page: str, name: str) -> str:
    """The text of a heading on the page, without its tags."""
    found = re.search(rf'<h2 id="{name}">(.*?)</h2>', page, flags=re.DOTALL)
    assert found, f"the page has no heading called {name}"
    return re.sub(r"<[^>]+>", "", found.group(1)).strip()


def test_first_day_pop_first_year_fade(summary, page):
    """The title of the page."""
    assert '<h1 aria-label="First-day pop, first-year fade.">' in page
    first, year = summary["measures"]["day_1"], summary["measures"]["year_1"]
    assert first["median"] > 0 and first["share_up"] > 0.5
    assert year["median"] < 0 and year["share_up"] < 0.5


def test_the_crowd_moves_left_within_a_year(summary, page):
    assert heading(page, "h-first-year").startswith("On day one the crowd stands right of the IPO price")
    measures = summary["measures"]
    assert measures["year_1"]["median"] < measures["day_1"]["median"]
    assert measures["year_1"]["share_up"] < measures["day_1"]["share_up"]
    # "The largest group of IPOs stopped" at the ceilings.
    counts = summary["day_one"]["counts"]
    at_ceiling = summary["day_one"]["at_ceiling"]
    assert all(at_ceiling > counts[outcome] for outcome in ("up", "flat", "down", "floor"))


def test_most_first_days_end_at_a_price_limit(summary, page):
    assert heading(page, "h-ceiling") == "Most first days end pinned at a price limit"
    day_one = summary["day_one"]
    assert day_one["at_limit"] / sum(day_one["counts"].values()) > 0.5


def test_first_close_buyers_lost(summary, page):
    assert heading(page, "h-flip") == "The gain went to those who held shares before the first trade"
    year = summary["from_first_close"]["year_1"]
    assert year["median"] < 0
    assert year["share_up"] < 0.5                                   # the page says "Only"
    assert year["median"] < summary["measures"]["year_1"]["median"]  # worse than buying at the IPO price


def test_a_weak_first_day_was_usually_not_the_bottom(site, page):
    assert heading(page, "h-debuts") == "A weak first day was usually not the bottom"
    weak = [ipo for ipo in site["ipos"] if ipo["group"] == "down" and ipo["year_1"] is not None]
    lower_still = [ipo for ipo in weak if ipo["year_1"] < ipo["day_1"]]
    assert len(weak) >= THIN
    assert len(lower_still) / len(weak) > 0.5


def test_a_few_giants_carry_the_average(summary, page):
    assert heading(page, "h-skew") == "A few giants carry the average"
    skew = summary["skew"]
    assert skew["mean"] > 0 > skew["median"]
    # Ten IPOs account for most of the average.
    assert skew["mean_without_best_10"] < skew["mean"] / 2


def test_the_smallest_deals_did_worst(summary, page):
    assert heading(page, "h-size") == "The smallest deals did worst"
    sizes = [group for group in summary["groups"]["size"] if group["stats"]["year_1"]["n"] >= THIN]
    smallest = summary["groups"]["size"][0]
    assert smallest in sizes
    others = [group["stats"]["year_1"] for group in sizes if group is not smallest]
    assert all(smallest["stats"]["year_1"]["share_up"] < other["share_up"] for other in others)
    assert all(smallest["stats"]["year_1"]["median"] < other["median"] for other in others)


def test_twelve_biggest_deals(summary, page):
    assert "of the twelve biggest deals" in heading(page, "h-largest")
    assert len(summary["largest"]) == 12


def test_the_method_text_matches_the_code(page):
    """Numbers typed into the method notes are the ones the code uses."""
    assert list(HORIZONS.values()) == [0, 7, 30, 91, 182, 365]
    assert "7, 30, 91, 182 and 365 days after listing" in page
    assert STALE_AFTER_DAYS == 10
    assert "have not traded for more than ten days" in page
    assert OLD_PRICE_FLOOR == 50
    assert "could not trade below Rp 50" in page
    assert [limit for _top, limit in UPPER_BANDS] == [0.35, 0.25, 0.20]
