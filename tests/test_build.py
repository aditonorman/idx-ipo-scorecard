"""The build's own rules: names, IPO prices, ticker checks and safety stops."""

import json

import pandas as pd
import pytest

import build_dataset
from build_dataset import (BuildError, check_totals, clean_name, find_ticker, first_trade_fits, ipo_prices,
                           ledger_problems, listing_note, load_tickers, market_summary, names_agree, page_row,
                           sanity_problem, write_site_data)
from returns import HORIZONS, LATER_HORIZONS


@pytest.mark.parametrize("issuer, name", [
    ("PT Bukalapak.com Tbk", "Bukalapak.com"),
    ("PT. BSA Logistics Indonesia Tbk.", "BSA Logistics Indonesia"),
    ("pt Master Print", "Master Print"),
    ("  PT Petrindo Jaya Kreasi Tbk  ", "Petrindo Jaya Kreasi"),
    ("PT Tbk Sejahtera Tbk", "Tbk Sejahtera"),
])
def test_clean_name(issuer, name):
    assert clean_name(issuer) == name


def sources_table():
    return pd.DataFrame({
        "year": [2021, 2022],
        "ojk_total_idr_bn": [21900.68, 300.0],
        "value_step_idr_bn": [0.01, 0.0],
    })


def test_ipo_price_snaps_to_a_whole_rupiah_when_the_source_rounds():
    ipos = pd.DataFrame({
        "year": [2021, 2022, 2022, 2021],
        "issue_value_idr_bn": [21900.68, 150.0, 108.0, 12.5],
        "shares_offered": [25765504800, 1500000000, 383123456, None],
    })
    price = ipo_prices(ipos, sources_table())
    assert price.iloc[0] == 850.0                 # 849.9999 from a value rounded to two decimals
    assert price.iloc[1] == 100.0
    assert price.iloc[2] == pytest.approx(281.89, abs=0.01)  # not near a whole rupiah, so left alone
    assert pd.isna(price.iloc[3])                 # no share count, no price


def test_totals_must_match_ojk(capsys):
    ipos = pd.DataFrame({"year": [2021, 2022, 2022], "issue_value_idr_bn": [21900.69, 100.0, 200.0]})
    assert check_totals(ipos, sources_table()) == []       # 2021 is off by 0.01, inside its rounding
    ipos.loc[2, "issue_value_idr_bn"] = 201.0
    assert check_totals(ipos, sources_table()) == [2022]
    assert "DIFFERS" in capsys.readouterr().out


@pytest.fixture
def yahoo_says(monkeypatch, prices):
    """Make first_trade_fits see a stock that first traded on a given day."""
    def set_first_trade(day, close=120.0):
        monkeypatch.setattr(build_dataset, "fetch_daily", lambda symbol: prices([close, close], start=day))
    return set_first_trade


def test_ticker_fits_when_first_trade_is_near_the_listing_date(yahoo_says):
    ipo = {"effective_date": "2024-02-28", "listing_date": "2024-03-07", "year": 2024, "ipo_price": 100.0}
    yahoo_says("2024-03-07")
    assert first_trade_fits("AAAA", ipo)
    yahoo_says("2024-03-12")
    assert first_trade_fits("AAAA", ipo)
    yahoo_says("2024-03-13")
    assert not first_trade_fits("AAAA", ipo)
    yahoo_says("2019-05-02")  # an older company with a similar name
    assert not first_trade_fits("AAAA", ipo)


def test_ticker_falls_back_to_the_effective_date(yahoo_says):
    missing = {"effective_date": "2024-02-28", "listing_date": float("nan"), "year": 2024, "ipo_price": 100.0}
    impossible = dict(missing, listing_date="2024-01-15")  # before the effective date
    for ipo in (missing, impossible):
        yahoo_says("2024-03-07")
        assert first_trade_fits("AAAA", ipo)
        yahoo_says("2024-02-27")
        assert not first_trade_fits("AAAA", ipo)
        yahoo_says("2024-04-15")
        assert not first_trade_fits("AAAA", ipo)


def test_ticker_without_dates_needs_the_right_year_and_price(yahoo_says):
    ipo = {"effective_date": float("nan"), "listing_date": float("nan"), "year": 2021, "ipo_price": 100.0}
    yahoo_says("2021-09-08", close=135.0)
    assert first_trade_fits("AAAA", ipo)
    yahoo_says("2022-01-10", close=135.0)
    assert first_trade_fits("AAAA", ipo)
    yahoo_says("2022-02-02", close=135.0)
    assert not first_trade_fits("AAAA", ipo)
    yahoo_says("2021-09-08", close=250.0)   # right year, wrong company
    assert not first_trade_fits("AAAA", ipo)


def test_ticker_with_no_prices_never_fits(monkeypatch):
    monkeypatch.setattr(build_dataset, "fetch_daily", lambda symbol: pd.DataFrame())
    assert not first_trade_fits("NONE", {"effective_date": "2024-02-28", "listing_date": "2024-03-07"})


@pytest.mark.parametrize("issuer, yahoo_name, agree", [
    ("PT Amman Mineral Internasional Tbk", "PT Amman Mineral Internasional Tbk", True),
    ("PT Penta Valent Tbk", "PT. Penta Valent Tbk", True),
    ("PT Cakra Buana Resources Energi", "PT Cakra Buana Resources Energi Tbk", True),
    ("PT Hillcon Tbk", "", True),                                   # Yahoo gave no name
    ("PT Hillcon Tbk", float("nan"), True),
    ("PT Multi Garam Utama Tbk", "PT Multisarana Intan Eduka Tbk", False),
    ("PT Bank Indonesia Tbk", "PT Indonesia Tbk", False),           # only generic words in common
])
def test_names_agree(issuer, yahoo_name, agree):
    assert names_agree(issuer, yahoo_name) is agree


def test_search_skips_a_ticker_whose_name_belongs_to_another_company(monkeypatch, yahoo_says):
    ipo = {"issuer": "PT Multi Garam Utama Tbk", "effective_date": "2023-07-31",
           "listing_date": "2023-08-07", "year": 2023, "ipo_price": 100.0}
    yahoo_says("2023-08-07")  # every candidate lists on the right day
    monkeypatch.setattr(build_dataset, "search_tickers", lambda query: [
        ("MSIE", "PT Multisarana Intan Eduka Tbk"), ("FOLK", "PT Multi Garam Utama Tbk")])
    assert find_ticker(ipo) == ("FOLK", "PT Multi Garam Utama Tbk")
    monkeypatch.setattr(build_dataset, "search_tickers", lambda query: [
        ("MSIE", "PT Multisarana Intan Eduka Tbk")])
    assert find_ticker(ipo) == (None, "")


def test_two_companies_cannot_share_a_ticker(monkeypatch, tmp_path, yahoo_says):
    ipos = pd.DataFrame({
        "issuer": ["PT Satu Tbk", "PT Dua Tbk"], "effective_date": ["2024-02-28"] * 2,
        "listing_date": ["2024-03-07"] * 2, "year": [2024] * 2, "ipo_price": [100.0] * 2,
    })
    pd.DataFrame({"issuer": ["PT Satu Tbk", "PT Dua Tbk"], "ticker": ["SATU", "SATU"],
                  "status": ["matched"] * 2}).to_csv(tmp_path / "tickers.csv", index=False)
    monkeypatch.setattr(build_dataset, "TICKER_FILE", tmp_path / "tickers.csv")
    monkeypatch.setattr(build_dataset, "OVERRIDES_FILE", tmp_path / "none.csv")
    with pytest.raises(BuildError, match="SATU"):
        load_tickers(ipos)


def test_saved_matches_keep_their_yahoo_name(monkeypatch, tmp_path):
    ipos = pd.DataFrame({
        "issuer": ["PT Satu Tbk", "PT Tanpa Harga Tbk"], "effective_date": ["2024-02-28"] * 2,
        "listing_date": ["2024-03-07"] * 2, "year": [2024] * 2, "ipo_price": [100.0, float("nan")],
    })
    pd.DataFrame({"issuer": ["PT Satu Tbk"], "ticker": ["SATU"], "status": ["matched"],
                  "yahoo_name": ["PT Satu Tbk"]}).to_csv(tmp_path / "tickers.csv", index=False)
    monkeypatch.setattr(build_dataset, "TICKER_FILE", tmp_path / "tickers.csv")
    monkeypatch.setattr(build_dataset, "OVERRIDES_FILE", tmp_path / "none.csv")
    assert load_tickers(ipos) == {"PT Satu Tbk": "SATU", "PT Tanpa Harga Tbk": None}
    saved = pd.read_csv(tmp_path / "tickers.csv")
    assert list(saved["status"]) == ["matched", "no_ipo_price"]
    assert saved.loc[0, "yahoo_name"] == "PT Satu Tbk"


def test_sanity_problem():
    assert sanity_problem({"ipo_price": 100.0, "day_1": 0.35}) == ""
    assert sanity_problem({"ipo_price": 100.0, "day_1": None}) == ""
    assert "whole rupiah" in sanity_problem({"ipo_price": 281.88, "day_1": 0.1})
    assert "daily limit" in sanity_problem({"ipo_price": 100.0, "day_1": 0.405})
    assert "daily limit" in sanity_problem({"ipo_price": 100.0, "day_1": -0.5})


def test_sanity_problem_checks_the_whole_first_day():
    day = {"ipo_price": 150.0, "day_1": -0.2533, "first_high": 162.0, "first_low": 112.0,
           "listing_date": "2023-01-06"}
    assert "band" in sanity_problem(day)
    assert sanity_problem(dict(day, ipo_price=120.0, day_1=-0.0667)) == ""


def test_listing_note():
    base = {"effective_date": "2024-02-28", "listing_date": "2024-03-07"}
    assert listing_note(base, "2024-03-07") == ""
    assert "differs" in listing_note(base, "2024-03-08")
    assert "no listing date" in listing_note(dict(base, listing_date=float("nan")), "2024-03-07")
    assert "before" in listing_note(dict(base, listing_date="2024-01-02"), "2024-03-07")
    assert "no dates" in listing_note({"effective_date": float("nan"), "listing_date": float("nan")}, "2021-09-08")


def test_site_data_is_valid_and_has_one_ipo_per_line(monkeypatch, tmp_path):
    target = tmp_path / "data.js"
    monkeypatch.setattr(build_dataset, "SITE_DATA_FILE", target)
    payload = {"built": "2026-12-03", "coverage": {"listed": 2}, "ipos": [
        {"ticker": "AAAA", "year_1": None, "path": [1.1, None]},
        {"ticker": "BBBB", "year_1": 0.5, "path": [0.9, 1.5]},
    ]}
    write_site_data(payload)
    text = target.read_text(encoding="utf-8")
    assert text.startswith("window.SCORECARD = ") and text.rstrip().endswith("};")
    assert json.loads(text[len("window.SCORECARD = "):].rstrip().rstrip(";")) == payload
    assert sum(1 for line in text.splitlines() if line.startswith('{"ticker"')) == 2


def test_site_data_refuses_not_a_number(monkeypatch, tmp_path):
    monkeypatch.setattr(build_dataset, "SITE_DATA_FILE", tmp_path / "data.js")
    with pytest.raises(ValueError):
        write_site_data({"ipos": [{"ticker": "AAAA", "year_1": float("nan")}]})


def test_build_stops_without_writing_when_the_list_is_wrong(monkeypatch, tmp_path, capsys):
    def broken_list():
        raise BuildError("The IPO list does not add up to OJK's total for [2023]")

    monkeypatch.setattr(build_dataset, "load_ipos", broken_list)
    monkeypatch.setattr(build_dataset, "SITE_DATA_FILE", tmp_path / "data.js")
    monkeypatch.setattr(build_dataset, "SCORECARD_FILE", tmp_path / "scorecard.csv")
    assert build_dataset.main([]) == 1
    assert "BUILD STOPPED" in capsys.readouterr().out
    assert list(tmp_path.iterdir()) == []


def test_build_stops_when_yahoo_returns_nothing(monkeypatch, tmp_path, capsys):
    ipos = pd.DataFrame({
        "issuer": ["PT Contoh Tbk"], "effective_date": ["2024-02-28"], "shares_offered": [1e9],
        "issue_value_idr_bn": [100.0], "listing_date": ["2024-03-07"], "year": [2024], "ipo_price": [100.0],
    })
    monkeypatch.setattr(build_dataset, "load_ipos", lambda: (ipos, pd.DataFrame()))
    monkeypatch.setattr(build_dataset, "saved_tickers", lambda: {"PT Contoh Tbk": "CNTH"})
    monkeypatch.setattr(build_dataset, "fetch_daily", lambda symbol, refresh=False: pd.DataFrame())
    monkeypatch.setattr(build_dataset, "SITE_DATA_FILE", tmp_path / "data.js")
    monkeypatch.setattr(build_dataset, "SCORECARD_FILE", tmp_path / "scorecard.csv")
    assert build_dataset.main(["--refresh"]) == 1
    assert "no prices" in capsys.readouterr().out
    assert list(tmp_path.iterdir()) == []


def test_build_writes_nothing_when_a_matched_company_has_no_prices(monkeypatch, tmp_path, capsys, prices):
    ipos = pd.DataFrame({
        "issuer": ["PT Contoh Tbk"], "effective_date": ["2024-02-28"], "shares_offered": [1e9],
        "issue_value_idr_bn": [100.0], "listing_date": ["2024-03-07"], "year": [2024], "ipo_price": [100.0],
    })
    index = prices([7000.0] * 30, start="2024-03-01")
    monkeypatch.setattr(build_dataset, "load_ipos", lambda: (ipos, pd.DataFrame()))
    monkeypatch.setattr(build_dataset, "load_tickers", lambda table: {"PT Contoh Tbk": "CNTH"})
    monkeypatch.setattr(build_dataset, "fetch_daily",
                        lambda symbol, refresh=False: index if symbol.startswith("^") else pd.DataFrame())
    monkeypatch.setattr(build_dataset, "SITE_DATA_FILE", tmp_path / "data.js")
    monkeypatch.setattr(build_dataset, "SCORECARD_FILE", tmp_path / "scorecard.csv")
    assert build_dataset.main([]) == 1
    assert "no prices for CNTH" in capsys.readouterr().out
    assert list(tmp_path.iterdir()) == []


def test_market_summary_finds_the_high_and_keeps_one_close_a_week(prices):
    # Five weekdays to Friday 1 January 2021, then twelve from Monday 4 January: up to 120, down to 90.
    closes = [100.0, 104.0, 108.0, 112.0, 116.0, 120.0, 114.0, 108.0, 102.0, 96.0, 93.0, 90.0]
    index = prices([50.0] * 5 + closes, start="2020-12-28")
    market = market_summary(index, "2021-01-02")
    assert market["since"] == "2021-01-04" and market["start"] == 100.0
    assert market["high"] == 120.0 and market["high_date"] == "2021-01-11"
    assert market["last"] == 90.0 and market["last_date"] == "2021-01-19"
    assert market["from_high"] == -0.25
    assert market["since_start"] == -0.1
    # The last close of each week, under the date it was really made.
    assert market["weekly"] == [["2021-01-08", 116.0], ["2021-01-15", 96.0], ["2021-01-19", 90.0]]


def page_input(**changes):
    row = {
        "ticker": "CNTH", "name": "Contoh", "year": 2024, "listing_date": "2024-03-07",
        "effective_date": "2024-02-28", "ipo_price": 100.0, "issue_value_idr_bn": 100.0, "shares_offered": 1e9,
        "first_close": 125.0, "first_high": 125.0, "first_low": 110.0, "day_one": "ceiling",
        "ceiling_streak": 1, "streak_gain": 0.25, "listing_note": "", "odd_move_date": None, "odd_move": None,
        "quiet": "", "last_date": "2024-06-28", "last_trade": "2024-06-28", "last_close": 90.0, "trading_days": 80,
        "latest_total": -0.1, "path": [1.25], "index_path": [1.0],
        "year_high": 0.4, "year_high_day": 3.0, "year_low": -0.2, "first_below_day": 40.0, "days_above": 0.5,
        "first_volume": 25_000_000.0, "free_day": 1.0, "free_close": 0.2, "traded": [5.0] + [None] * 11,
    }
    for name in [*HORIZONS, *LATER_HORIZONS, "latest"]:
        row[name], row[f"{name}_vs_index"] = -0.1, -0.12
    row.update(changes)
    return row


def test_page_row_carries_the_first_year_shape_and_the_turnover():
    entry = page_row(page_input(), pd.Timestamp("2024-06-28"))
    assert entry["year_high"] == 0.4 and entry["year_high_day"] == 3
    assert isinstance(entry["year_high_day"], int) and entry["first_below_day"] == 40
    assert entry["turnover"] == 0.025      # 25 million shares traded, of one billion sold


def test_page_row_carries_what_the_newer_exhibits_need():
    entry = page_row(page_input(), pd.Timestamp("2024-06-28"))
    assert entry["listed"] == 2024 and entry["band"] == "100_or_less"
    assert entry["confirmed"] is True                      # a ceiling close confirms the IPO price
    assert entry["free_day"] == 1 and isinstance(entry["free_day"], int) and entry["free_close"] == 0.2
    assert entry["year_2"] == -0.1 and entry["year_3_vs_index"] == -0.12
    assert entry["traded"][0] == 5.0 and len(entry["traded"]) == 12
    ordinary = page_row(page_input(day_one="up", ceiling_streak=0, free_day=None), pd.Timestamp("2024-06-28"))
    assert ordinary["confirmed"] is False and ordinary["free_day"] is None


def ledger_row(**changes):
    row = {"ticker": "CNTH", "listing_date": "2024-03-07", "ipo_price": 100.0, "first_close": 125.0}
    row.update(changes)
    return row


def test_the_ledger_accepts_the_same_first_days_and_new_ipos():
    saved = {"CNTH": {"listing_date": "2024-03-07", "ipo_price": 100, "first_close": 125}}
    assert ledger_problems([ledger_row(), ledger_row(ticker="BARU", first_close=110.0)], saved) == []
    assert ledger_problems([ledger_row()], {}) == []


def test_the_ledger_catches_a_first_day_that_changed():
    saved = {"CNTH": {"listing_date": "2024-03-07", "ipo_price": 100.0, "first_close": 125.0}}
    later_start = ledger_problems([ledger_row(listing_date="2024-03-08", first_close=120.0)], saved)
    assert later_start == ["CNTH listing date was 2024-03-07 and is now 2024-03-08",
                           "CNTH first close was 125.0 and is now 120.0"]
    assert ledger_problems([ledger_row(ipo_price=105.0)], saved) == ["CNTH ipo price was 100.0 and is now 105.0"]


def test_the_ledger_catches_an_ipo_that_went_missing():
    saved = {"CNTH": {"listing_date": "2024-03-07", "ipo_price": 100.0, "first_close": 125.0},
             "LAMA": {"listing_date": "2023-01-10", "ipo_price": 200.0, "first_close": 250.0}}
    assert ledger_problems([ledger_row()], saved) == ["LAMA was measured before and is not measured now"]


def test_page_row_without_a_day_under_water_or_a_volume():
    entry = page_row(page_input(first_below_day=None, first_volume=None), pd.Timestamp("2024-06-28"))
    assert entry["first_below_day"] is None and entry["turnover"] is None


def test_a_good_build_writes_the_table_twice_and_the_page_data(monkeypatch, tmp_path, prices):
    ipos = pd.DataFrame({
        "issuer": ["PT Contoh Tbk"], "effective_date": ["2024-02-28"], "shares_offered": [1e9],
        "issue_value_idr_bn": [100.0], "listing_date": ["2024-03-07"], "year": [2024], "ipo_price": [100.0],
    })
    sources = pd.DataFrame({"year": [2024], "publication": ["OJK"], "note": [""]})
    stock = prices([125.0, 120.0, 118.0, 96.0], start="2024-03-07")
    index = prices([7000.0] * 30, start="2024-03-01")
    monkeypatch.setattr(build_dataset, "load_ipos", lambda: (ipos, sources))
    monkeypatch.setattr(build_dataset, "load_tickers", lambda table: {"PT Contoh Tbk": "CNTH"})
    monkeypatch.setattr(build_dataset, "fetch_daily",
                        lambda symbol, refresh=False: index if symbol.startswith("^") else stock)
    monkeypatch.setattr(build_dataset, "SITE_DATA_FILE", tmp_path / "data.js")
    monkeypatch.setattr(build_dataset, "SCORECARD_FILE", tmp_path / "scorecard.csv")
    monkeypatch.setattr(build_dataset, "SITE_TABLE_FILE", tmp_path / "site-scorecard.csv")
    monkeypatch.setattr(build_dataset, "LEDGER_FILE", tmp_path / "first_days.csv")
    assert build_dataset.main([]) == 0
    assert (tmp_path / "site-scorecard.csv").read_bytes() == (tmp_path / "scorecard.csv").read_bytes()
    page = json.loads((tmp_path / "data.js").read_text(encoding="utf-8").split("=", 1)[1].rstrip().rstrip(";"))
    assert page["market"]["last"] == 7000.0 and page["market"]["weekly"]
    assert page["ipos"][0]["ticker"] == "CNTH" and page["ipos"][0]["first_below_day"] == 5
    assert page["summary"]["turnover"][0]["key"] == "ceiling"
    assert page["ipos"][0]["free_day"] == 0 and page["ipos"][0]["listed"] == 2024   # +25% at Rp 100 is no ceiling
    assert [horizon["key"] for horizon in page["later_horizons"]] == ["year_2", "year_3"]
    ledger = pd.read_csv(tmp_path / "first_days.csv")
    assert ledger.to_dict("records") == [
        {"ticker": "CNTH", "listing_date": "2024-03-07", "ipo_price": 100.0, "first_close": 125.0}]

    # A second run in which Yahoo's history starts a day late must stop and leave every file alone.
    before = (tmp_path / "data.js").read_bytes()
    late = prices([120.0, 118.0, 96.0], start="2024-03-08")
    monkeypatch.setattr(build_dataset, "fetch_daily",
                        lambda symbol, refresh=False: index if symbol.startswith("^") else late)
    assert build_dataset.main([]) == 1
    assert (tmp_path / "data.js").read_bytes() == before
    assert pd.read_csv(tmp_path / "first_days.csv")["listing_date"].tolist() == ["2024-03-07"]
