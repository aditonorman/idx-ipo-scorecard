"""The build's own rules: names, IPO prices, ticker checks and safety stops."""

import json

import pandas as pd
import pytest

import build_dataset
from build_dataset import (BuildError, check_totals, clean_name, find_ticker, first_trade_fits, ipo_prices,
                           listing_note, load_tickers, names_agree, sanity_problem, write_site_data)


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
