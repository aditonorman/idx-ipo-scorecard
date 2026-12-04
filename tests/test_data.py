"""Checks on the data files in the repository. They run after every build.

These do not test code. They test that the published numbers still agree
with OJK's totals, with each other and with a few debuts everyone can verify.
"""

import json
from pathlib import Path

import pandas as pd
import pytest

from build_dataset import DAY_ONE_LIMIT, check_totals, names_agree
from limits import day_one_outcome, fits_day_one_band
from returns import HORIZONS, LATER_HORIZONS, PATH_DAYS, TRADED_MONTHS
from summary import CONFIRMING_OUTCOMES, build_summary, day_one_group, price_band, size_bucket

ROOT = Path(__file__).resolve().parent.parent
PREFIX = "window.SCORECARD = "


@pytest.fixture(scope="module")
def site():
    text = (ROOT / "site" / "data.js").read_text(encoding="utf-8")
    assert text.startswith(PREFIX)
    return json.loads(text[len(PREFIX):].rstrip().rstrip(";"))


@pytest.fixture(scope="module")
def ipos(site):
    return {ipo["ticker"]: ipo for ipo in site["ipos"]}


@pytest.fixture(scope="module")
def ojk_list():
    return pd.read_csv(ROOT / "data" / "ojk_ipos.csv")


def test_ipo_list_adds_up_to_ojk_totals(ojk_list):
    sources = pd.read_csv(ROOT / "data" / "sources.csv")
    assert set(sources["year"]) == set(ojk_list["year"])
    assert check_totals(ojk_list, sources) == []


def test_ipo_list_is_clean(ojk_list):
    assert not ojk_list["issuer"].duplicated().any()
    assert (ojk_list["issue_value_idr_bn"] > 0).all()
    assert (ojk_list["shares_offered"].dropna() > 0).all()
    dated = ojk_list.dropna(subset=["effective_date"])
    assert (pd.to_datetime(dated["effective_date"]).dt.year == dated["year"]).all()


def test_every_ticker_belongs_to_one_company():
    tickers = pd.read_csv(ROOT / "data" / "tickers.csv").dropna(subset=["ticker"])
    assert not tickers["ticker"].duplicated().any()
    assert set(tickers["status"]) <= {"matched", "manual"}
    overrides = pd.read_csv(ROOT / "data" / "ticker_overrides.csv")
    typed = tickers[tickers["status"] == "manual"]
    assert dict(typed[["issuer", "ticker"]].values) == dict(overrides[["issuer", "ticker"]].values)


def test_searched_tickers_carry_the_right_company_name():
    """A ticker found by search must not carry another company's name on Yahoo.

    Hand-typed tickers are left out. Several of those companies have changed
    their name since listing, which is why the search could not find them.
    """
    tickers = pd.read_csv(ROOT / "data" / "tickers.csv").dropna(subset=["ticker"])
    searched = tickers[tickers["status"] == "matched"]
    wrong = [row["ticker"] for row in searched.to_dict("records")
             if not names_agree(row["issuer"], row["yahoo_name"])]
    assert wrong == []
    assert searched["yahoo_name"].notna().mean() > 0.9   # nearly all of them have a name to compare


def test_coverage_counts_agree(site, ojk_list):
    coverage = site["coverage"]
    assert coverage["listed"] == len(ojk_list)
    assert coverage["measured"] == len(site["ipos"]) == len({ipo["ticker"] for ipo in site["ipos"]})
    left_out = coverage["no_price"] + len(coverage["flagged"]) + len(coverage["unmatched"])
    assert coverage["measured"] + left_out == coverage["listed"]
    assert sum(year["listed"] for year in coverage["by_year"]) == coverage["listed"]
    assert sum(year["measured"] for year in coverage["by_year"]) == coverage["measured"]
    assert coverage["raised_idr_bn"] == pytest.approx(sum(ipo["raised"] for ipo in site["ipos"]), abs=0.1)


def test_page_statistics_are_the_ones_the_code_computes(site):
    assert build_summary(site["ipos"]) == site["summary"]


def test_each_ipo_row_is_consistent(site):
    assert site["path_days"] == PATH_DAYS
    assert [horizon["key"] for horizon in site["horizons"]] == list(HORIZONS)
    assert [horizon["key"] for horizon in site["later_horizons"]] == list(LATER_HORIZONS)
    for ipo in site["ipos"]:
        ticker = ipo["ticker"]
        assert ipo["ipo_price"] == round(ipo["ipo_price"]), ticker
        assert abs(ipo["day_1"]) <= DAY_ONE_LIMIT, ticker
        assert ipo["day_1"] == pytest.approx(ipo["first_close"] / ipo["ipo_price"] - 1, abs=1e-4), ticker
        assert ipo["first_low"] <= ipo["first_close"] <= ipo["first_high"], ticker
        assert fits_day_one_band(ipo["ipo_price"], ipo["first_high"], ipo["first_low"], ipo["listing_date"]), ticker
        outcome = day_one_outcome(ipo["ipo_price"], ipo["first_close"], ipo["first_high"], ipo["first_low"])
        assert ipo["day_one"] == outcome, ticker
        assert ipo["group"] == day_one_group(ipo["day_one"]), ticker
        assert ipo["size"] == size_bucket(ipo["raised"]), ticker
        assert ipo["band"] == price_band(ipo["ipo_price"]), ticker
        assert ipo["confirmed"] == (ipo["day_one"] in CONFIRMING_OUTCOMES), ticker
        assert ipo["listed"] == int(ipo["listing_date"][:4]), ticker
        assert ipo["raised"] * 1e9 == pytest.approx(ipo["ipo_price"] * ipo["shares"], rel=1e-3), ticker
        assert ipo["year"] <= int(ipo["listing_date"][:4]) <= ipo["year"] + 1, ticker
        assert ipo["listing_date"] <= ipo["last_trade"] <= ipo["last_date"] <= site["prices_to"], ticker
        assert len(ipo["path"]) == len(PATH_DAYS) == len(ipo["index_path"]), ticker
        assert set(ipo["quiet"]) <= {*HORIZONS, *LATER_HORIZONS}, ticker
        assert len(ipo["traded"]) == TRADED_MONTHS, ticker
        # A longer wait is only measured once the shorter one has been.
        for shorter, longer in (("year_1", "year_2"), ("year_2", "year_3")):
            assert ipo[longer] is None or ipo[shorter] is not None, (ticker, longer)
        # The first close below the ceiling comes after the ceiling run, never before it.
        if ipo["free_day"] is not None:
            assert (ipo["free_day"] == 0) == (ipo["streak"] == 0), ticker
            assert ipo["free_day"] >= ipo["streak"], ticker
        if ipo["streak"] == 0:
            assert ipo["free_close"] == ipo["day_1"], ticker
        for name, days in HORIZONS.items():
            on_path = ipo["path"][PATH_DAYS.index(days)]
            assert (ipo[name] is None) == (on_path is None), (ticker, name)
            if ipo[name] is not None:
                assert on_path == pytest.approx(1 + ipo[name], abs=1e-4), (ticker, name)
                assert ipo[name] > -1, (ticker, name)
        # A path never has a value after a gap: once it stops, it has stopped.
        reached = [value is not None for value in ipo["path"]]
        assert reached == sorted(reached, reverse=True), ticker


def test_prices_after_an_impossible_move_are_not_used(site):
    for ipo in site["ipos"]:
        if ipo["odd_move_date"]:
            assert ipo["latest"] is None and ipo["latest_total"] is None, ipo["ticker"]
            assert abs(ipo["odd_move"]) > DAY_ONE_LIMIT
            for name, days in {**HORIZONS, **LATER_HORIZONS}.items():
                target = pd.Timestamp(ipo["listing_date"]) + pd.Timedelta(days=days)
                if target >= pd.Timestamp(ipo["odd_move_date"]):
                    assert ipo[name] is None, (ipo["ticker"], name)
        else:
            assert ipo["latest"] is not None, ipo["ticker"]
    assert sorted(ipo["ticker"] for ipo in site["ipos"] if ipo["odd_move_date"]) == site["coverage"]["price_warnings"]


# IPO price and first-day close of debuts that were widely reported.
@pytest.mark.parametrize("ticker, listed, ipo_price, first_close", [
    ("BUKA", "2021-08-06", 850, 1060),
    ("MTEL", "2021-11-22", 800, 765),
    ("GOTO", "2022-04-11", 338, 382),
    ("PGEO", "2023-02-24", 875, 875),
    ("AMMN", "2023-07-07", 1695, 1755),
    ("BREN", "2023-10-09", 780, 975),
    ("AADI", "2024-12-05", 5550, 6650),
])
def test_well_known_debuts(ipos, ticker, listed, ipo_price, first_close):
    ipo = ipos[ticker]
    assert ipo["listing_date"] == listed
    assert ipo["ipo_price"] == ipo_price
    assert ipo["first_close"] == first_close


# Debuts that a correction of the price history once changed. They are pinned so it cannot happen unseen.
@pytest.mark.parametrize("ticker, listed, ipo_price, first_close", [
    ("NETV", "2022-01-26", 196, 264),
    ("HILL", "2023-03-01", 1250, 1330),
    ("CUAN", "2023-03-08", 220, 274),
])
def test_debuts_that_were_corrected_before(ipos, ticker, listed, ipo_price, first_close):
    ipo = ipos[ticker]
    assert ipo["listing_date"] == listed
    assert ipo["ipo_price"] == ipo_price
    assert ipo["first_close"] == first_close


def test_first_days_ledger_matches_the_page(site):
    """data/first_days.csv is the record a later download is checked against. It must be the page's own."""
    ledger = pd.read_csv(ROOT / "data" / "first_days.csv").set_index("ticker")
    assert not ledger.index.duplicated().any()
    assert set(ledger.index) == {ipo["ticker"] for ipo in site["ipos"]}
    for ipo in site["ipos"]:
        row = ledger.loc[ipo["ticker"]]
        assert row["listing_date"] == ipo["listing_date"], ipo["ticker"]
        assert row["ipo_price"] == ipo["ipo_price"], ipo["ticker"]
        assert row["first_close"] == ipo["first_close"], ipo["ticker"]


def test_who_is_left_out_has_not_changed_unseen(site):
    """The IPOs set aside, by name. A refresh that adds or drops one should be looked at by a person."""
    coverage = site["coverage"]
    assert sorted(flagged["ticker"] for flagged in coverage["flagged"]) == ["ELIT", "KRYA", "VTNY"]
    assert coverage["price_warnings"] == ["ISEA", "PACK"]
    assert coverage["listed"] == coverage["measured"] + coverage["no_price"] + len(coverage["flagged"])


def test_left_out_ipos_are_explained(site):
    for flagged in site["coverage"]["flagged"]:
        assert flagged["problem"]
        assert flagged["ticker"] not in {ipo["ticker"] for ipo in site["ipos"]}
    assert site["coverage"]["unmatched"] == []
