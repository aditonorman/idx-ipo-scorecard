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


def test_the_best_price_came_in_the_first_weeks(summary, page):
    assert heading(page, "h-high") == "The best price of the year came in the first weeks"
    high = summary["high"]
    assert high["n"] >= THIN
    assert high["median_day"] <= 42      # "the first weeks": half had peaked within six
    assert high["median_fall"] < 0       # "From that high ... the typical IPO fell"
    # "Trading dries up as well": the typical day's trading at least halves over the year.
    by_month = summary["liquidity"]["median_idr_bn"]
    assert by_month[-1] < by_month[0] / 2


def test_first_close_buyers_did_worse_once_the_ceiling_let_go(summary):
    """Exhibit 5 says the first close "flatters the late buyer"."""
    free = summary["free_close"]["measures"]["year_1"]
    assert free["median"] < summary["from_first_close"]["year_1"]["median"]
    assert free["share_up"] < 0.5


def test_few_shares_change_hands_at_a_ceiling_close(summary):
    """Exhibit 2: "At a ceiling close, few shares changed hands"."""
    turnover = {row["key"]: row for row in summary["turnover"]}
    assert all(row["n"] >= THIN for row in turnover.values())
    assert turnover["ceiling"]["median"] < turnover["up"]["median"] / 2
    assert turnover["ceiling"]["median"] < turnover["down"]["median"]


def test_buying_after_day_one_lost_money_whatever_the_debut(site, summary, page):
    assert heading(page, "h-debuts") == "Strong debut or weak, buying after day one lost money"
    groups = {group["key"]: group for group in summary["groups"]["day_one"]}
    assert set(groups) == {"ceiling", "up", "down"}
    for group in groups.values():
        late = group["after_free"]
        assert late["n"] >= THIN
        assert late["median"] < 0
        assert late["share_up"] < 0.5
    # "A weak first day was not the bottom."
    weak = [ipo for ipo in site["ipos"] if ipo["group"] == "down" and ipo["year_1"] is not None]
    lower_still = [ipo for ipo in weak if ipo["year_1"] < ipo["day_1"]]
    assert len(weak) >= THIN
    assert len(lower_still) / len(weak) > 0.5
    assert groups["down"]["stats"]["year_1"]["median"] < 0


def test_a_few_big_winners_carry_the_average(summary, page):
    assert heading(page, "h-skew") == "A few big winners carry the average"
    skew = summary["skew"]
    assert skew["mean"] > 0 > skew["median"]
    # Ten IPOs account for most of the average.
    assert skew["mean_without_best_10"] < skew["mean"] / 2


def test_the_smallest_deals_and_the_cheapest_shares_did_worst(summary, page):
    assert heading(page, "h-size") == "The smallest deals and the cheapest shares did worst"
    for way in ("size", "price"):
        groups = [group for group in summary["groups"][way] if group["stats"]["year_1"]["n"] >= THIN]
        lowest = summary["groups"][way][0]
        assert lowest in groups
        others = [group["stats"]["year_1"] for group in groups if group is not lowest]
        assert all(lowest["stats"]["year_1"]["share_up"] < other["share_up"] for other in others), way
        assert all(lowest["stats"]["year_1"]["median"] < other["median"] for other in others), way
    # "Group the same IPOs by the IPO price itself and the steps are plainer": each band beats the one below.
    shares = [group["stats"]["year_1"]["share_up"] for group in summary["groups"]["price"]]
    assert shares == sorted(shares)


def test_the_closing_list(site, summary, page):
    """The five lines under "In short". Their numbers are filled in. Their headings are typed."""
    assert heading(page, "h-takeaways") == "What five years of IPOs say"
    first_year, last_year = int(site["coverage"]["first_listing"][:4]), int(site["prices_to"][:4])
    assert last_year - first_year == 5

    measures = summary["measures"]
    assert "The pop is real, and it is rationed" in page
    assert measures["day_1"]["share_up"] > 0.5
    assert summary["day_one"]["at_ceiling"] / measures["day_1"]["up"] > 0.5   # "Most of those closes sat at the price ceiling"

    assert "The fade is the normal case" in page
    assert all(measures[name]["share_up"] < 0.5 for name in ("year_1", "year_2", "year_3"))

    assert "Buying after day one was worse" in page
    assert summary["free_close"]["measures"]["year_1"]["median"] < measures["year_1"]["median"]

    assert "The money did better than the typical IPO" in page
    money = summary["money"]
    assert money["change"] > measures["latest"]["median"]
    assert money["change_without_best"] < money["change"]                    # "A handful of large winners made the difference"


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
