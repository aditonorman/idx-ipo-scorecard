# IDX IPO Scorecard

How do Indonesian IPOs perform after they list?

This project takes every IPO cleared by OJK, the Indonesian financial regulator, since 2021. It works out each IPO price, joins the company to its daily share prices and measures the return from the IPO price after one day, one week, one, three and six months and one year. Each return is also compared with the Jakarta Composite Index (IHSG).

The result is one page: nine findings, each with its chart and its numbers, and a table of every IPO.

![The top of the page. Every IPO's first year as one line, with the typical IPO in white](docs/hero.jpg)

## What it found

Numbers as of prices to 3 December 2026. 263 IPOs on OJK's lists, 235 measured.

| After | IPOs | Above the IPO price | Median return | Median vs IHSG |
| --- | ---: | ---: | ---: | ---: |
| Day 1 | 235 | 79% | +24.4% | +23.9 pts |
| 1 week | 235 | 70% | +14.8% | +13.7 pts |
| 1 month | 234 | 62% | +14.1% | +12.0 pts |
| 3 months | 234 | 53% | +3.5% | +4.6 pts |
| 6 months | 228 | 46% | -3.3% | -4.9 pts |
| 1 year | 225 | 42% | -13.8% | -18.0 pts |
| Now | 232 | 38% | -20.9% | -0.4 pts |

1. **First-day pop, first-year fade.** 186 of 235 IPOs closed day one above the IPO price. A year on, 94 of 225 were still above it.
2. **Most first days end pinned at a price limit.** 128 closed at the highest price the exchange allows and 26 at the lowest. For these 154 IPOs the first-day return shows where the limit sat, not what buyers would have paid.
3. **The typical IPO hands back its first-day gain within six months.** Rp 100 in the median IPO was worth Rp 121 at the first close and Rp 86 a year later. The index ended at Rp 104.
4. **The gain went to those who held shares before the first trade.** Buy at the first close instead and the median result after a year is -27.7%. One IPO in three was higher than its first close.
5. **A weak first day was usually not the bottom.** 31 of the 49 IPOs that closed flat or lower on day one were lower still a year later.
6. **A few giants carry the average.** The average one-year return is +49.2%. The median is -13.8%. Without the ten best the average is +4.7%.
7. **The smallest deals did worst.** Of 39 IPOs that raised under Rp 50 billion, 23% were above their IPO price after a year.
8. **2022 and 2023 were the worst years to buy.** The median 2023 IPO was down 28.0% twelve months later.
9. **Eight of the twelve biggest deals trade below their IPO price.** Together they raised 68% of all the money.

One thing the data showed that I did not expect: 21 IPOs sat at exactly Rp 50 a year after listing. Until 28 September 2026 no share could trade below Rp 50 on the regular market, so these stocks had found the floor, not a price. 14 of them were sold at Rp 100, which is why so many one-year returns are exactly -50%.

![Exhibit 1, one dot per IPO, a year after listing](docs/first-year.jpg)

## The page

- Nine exhibits in three chapters: the pop, the fade and the few. Each exhibit has a heading that states the finding, a chart, and the same numbers as a table.
- The top of the page replays the first year of every IPO as one line each, then draws the typical IPO over them. A handle under the chart lets you drag the year back and forth.
- Each chapter opens with a strip of one dot per IPO, in the order they listed.
- The finding in four sentences, right under the opening chart, set large.
- Exhibit 1 draws one dot per IPO and steps through the first year, so you can watch the crowd move from the right of the IPO price to the left.
- Exhibit 8 gives each year its own card: the share of its IPOs still above the IPO price a year later, the median path, the best and the worst.
- Exhibit 9 sizes every IPO by the money it raised and colours it by what became of that money.
- Every IPO opens a record with its price path, its returns and the checks it passed. Each record has its own address, for example `#ipo-BREN`.
- A table of all 235 IPOs with search, filters and sorting.
- Light and dark themes, phone layout, keyboard access.
- Colour carries one meaning everywhere: blue is above the IPO price, red is below. Both palettes were checked for colour-blind separation.
- No framework and no build step. Four plain scripts, one stylesheet and one data file. The charts are drawn by hand as SVG. The only library is GSAP, and it only handles motion.
- One typeface, Archivo, at different widths and weights. Labels are sentence case. There are no decorative dashes, grids, glows or blurred panels.

![Exhibit 9: where the money went, and what became of it](docs/money.jpg)

## Motion

The page moves with [GSAP](https://gsap.com) 3.15.1 and fifteen of its plugins: ScrollTrigger, SplitText, DrawSVG, MorphSVG, MotionPath, Flip, Draggable, Inertia, Observer, ScrollTo, ScrambleText, Physics2D, CustomEase, CustomWiggle and CustomBounce. All of it lives in one file, `site/js/motion.js`. The charts know nothing about it.

![The first seconds: the count of IPOs, the cover lifting, the headline, the first year replayed](docs/intro.jpg)

What it does:

- **The cover.** The page opens on a count from 0 to 235 with one dot per IPO, lit in listing order in the colour of its first day. A second count keeps the number that closed above the IPO price. It lifts after a second and a half, or at once on a key, a press or a scroll. It shows once a visit, and never when the page opens part of the way down.
- **The opening.** The headline rises line by line. "Pop" overshoots and throws off a burst of dots, and "fade" thins out. Then the chart replays the first year from left to right and draws the median, while its label counts down from Rp 121 to Rp 86.
- **A replay you can hold.** A handle under the opening chart drags the year back and forth, and it coasts when you throw it. Every line stops at the day under the handle. A label reads that day's share of IPOs above their IPO price. Arrow keys, Home and End move it too, and Enter plays the year through.
- **The statement.** The four sentences hold the screen. Their words are dim until the scroll reaches them. The figures are the true ones the whole way, only dimmer.
- **Three scenes that hold the screen.** Each chapter opens with one dot per IPO. The page holds still while the scroll moves the dots: from the IPO price to the first close, from the first close to a year later, then onto a scale tall enough for the best IPO. A label counts along with the wave, so the picture is true wherever you stop. The letters join in. The O in "pop" jumps as the wave passes, and "fade" thins out and sinks.
- **Chapter edges that draw their story.** As a colour chapter comes up the screen, its top edge morphs into a small outline of what the chapter says: a jump on day one, a slide through the year, a flat crowd with three towers. It lies flat as the chapter arrives.
- **The years walk.** Exhibit 8 holds still and the scroll walks sideways through one card per year. Each card's share counts up and its median path draws as the card arrives. A sideways swipe or wheel walks the row too. On a phone the row scrolls by hand.
- **A marker that rides the line.** In Exhibit 3 a marker travels the median path as the chart crosses the screen. Its label reads the nearest day that was measured, never a value between two of them.
- **Each chart builds in the order its finding reads.** Dots arrive from the worst first day to the best. Lines draw from the listing day. Bars grow from zero. Bubbles travel out from the IPO price line.
- **The scroll story.** In Exhibit 1 the share above the IPO price rolls from one number to the next as the dots move.
- **A footer you can play with.** The letters of the wordmark drop in and bounce to rest. With a mouse each one can be picked up and thrown, and it springs back.
- **Small things.** A reading bar. A marker in the menu that follows the section you are in. Menu links that travel to their section. A marker that glides between tabs. Table rows that travel to their new places after a sort. The record panel sliding in. A ticker tape that speeds up with the scroll, can be pulled by hand and has a pause button.

![The three chapter scenes and the replay handle](docs/scenes.jpg)

![The statement part way through, and the years walk](docs/walk.jpg)

The rules it keeps:

- Motion is an extra. The numbers and charts are complete without it. If GSAP or the motion script fails to load, the page shows everything at once. A test checks that no style can hide content unless motion is on.
- Each plugin is optional. If one fails to load, its effect is skipped and the rest still runs.
- Readers who ask their device for less motion get the finished page with no animation and no held scenes. Turning that setting on while the page is open restores everything on the spot.
- Entrances play once, and nothing replays when a chart redraws at a new width. Only the pieces tied to the scroll run both ways.
- No block fades or slides in just for arriving. A chart builds its own marks, a heading rises out of a mask, and that is all.
- A number on screen is never false part way through a scene. The big figures stay put and the moving label counts only what has arrived.
- A held chapter is never a link target. Menu links point at marks placed before each chapter, so a link always lands at the start of its scene.
- The replay handle is a real slider, so it works from the keyboard and reads out its position.
- A fast scroll or a jump to a link skips the entrances it passes, so no one waits for a chart to finish drawing.
- When a browser rations frames, as an embedded view or a covered window does, the animations keep real time. Content never sits hidden behind a slow entrance.
- Printing switches motion off first, so the page prints whole.
- Entrances use transforms, opacity, clip paths and SVG attributes, so the text around them never shifts.
- GSAP is served from this site at a pinned version. No script is loaded from another site.

GSAP is free to use under GreenSock's [standard license](https://gsap.com/standard-license). The sixteen files in `site/vendor/gsap/` are the unmodified release.

## How it works

| Step | File | What it does |
| --- | --- | --- |
| 1 | `data/ojk_ipos.csv` | The IPO lists from OJK: issuer, effective date, shares offered, value raised, listing date |
| 2 | `data/sources.csv` | Which OJK publication each year came from, and OJK's own total for that year |
| 3 | `src/build_dataset.py` | Checks the list against OJK's totals, works out each IPO price, finds and checks each ticker, writes the outputs |
| 4 | `src/returns.py` | Downloads daily prices and measures returns from the IPO price and against the IHSG |
| 5 | `src/limits.py` | The exchange's daily price limits, tick sizes and the dates the rules changed |
| 6 | `src/summary.py` | Every statistic the page shows |
| 7 | `data/scorecard.csv` | The finished table, easy to open in Excel |
| 8 | `site/` | The page. `site/data.js` is written by step 3 |
| 9 | `site/js/` | `core.js` holds the shared helpers, `charts.js` draws every chart, `page.js` runs the controls, `motion.js` adds the motion |

Other files:

- `data/tickers.csv` records which ticker was matched to which company.
- `data/ticker_overrides.csv` holds 18 tickers typed in by hand because Yahoo's search did not return them. Each one still had to pass the same checks.
- `data/cache/` keeps downloaded prices so a second build is fast. It is not in git.

## Run it

Set up once:

```powershell
python -m venv .venv
```

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

Rebuild the data from saved prices, or download every price again with `--refresh`. A first run takes several minutes.

```powershell
.\.venv\Scripts\python.exe src\build_dataset.py --refresh
```

Run the tests:

```powershell
.\.venv\Scripts\python.exe -m pytest -q
```

Open the page:

```powershell
.\.venv\Scripts\python.exe -m http.server 8765 --directory site
```

Then go to http://localhost:8765.

Check one company on its own:

```powershell
.\.venv\Scripts\python.exe src\returns.py SUPA --ipo-price 635
```

## Tests

188 tests. None of them talks to Yahoo.

| File | What it covers |
| --- | --- |
| `tests/test_limits.py` | Price limits, tick sizes, the dates the rules changed |
| `tests/test_returns.py` | Returns, stock splits, horizons, price paths, impossible moves |
| `tests/test_summary.py` | Every statistic, on small hand-made lists |
| `tests/test_build.py` | IPO prices, ticker checks, the rows written for the page |
| `tests/test_data.py` | The published data: OJK totals, one ticker per company, rows that agree with each other, seven debuts anyone can verify |
| `tests/test_claims.py` | The page's hand-written headings. If new prices make one false, the test fails |
| `tests/test_motion.py` | Motion stays an extra: GSAP is the pinned copy served by the site, scripts load in order, every plugin shipped is used, nothing is hidden unless motion is on, reduced motion is respected, menu links avoid held chapters, the replay handle is a slider, the ticker can be paused, the cover can be skipped, the statement and the year cards are plain markup, labels stay plain |

## Keeping it fresh

`.github/workflows/site.yml` runs on weekdays at 17:30 Jakarta time. It downloads fresh prices, rebuilds the data, runs every test, commits the new data and publishes the page.

Nothing is committed or published unless the build and all tests pass. If Yahoo refuses the download, or a new price breaks a heading, the run fails and the page keeps its last good numbers.

New IPOs do not appear on their own. OJK's list is added by hand to `data/ojk_ipos.csv`, with the publication recorded in `data/sources.csv`.

## Data sources

IPO lists come from Otoritas Jasa Keuangan (OJK), on the Statistik Pasar Modal page of ojk.go.id. OJK's terms allow quoting with the source named in full.

| IPOs cleared in | Publication | IPOs | Total raised |
| --- | --- | ---: | ---: |
| 2021 | Statistik Mingguan Pasar Modal, Desember 2021, Minggu ke-5 (PDF) | 53 | Rp 61.7 tn |
| 2022 | Statistik Mingguan Pasar Modal, Desember 2022, Minggu ke-4 | 65 | Rp 33.0 tn |
| 2023 | Statistik Mingguan Pasar Modal, Desember 2023, Minggu ke-4 | 78 | Rp 54.3 tn |
| 2024 | Statistik Mingguan Pasar Modal, Januari 2025, Minggu ke-1 | 42 | Rp 16.7 tn |
| 2025 | Ikhtisar Perkembangan Emisi Efek & Aksi Korporasi, Desember 2025, Minggu ke-5 | 18 | Rp 14.4 tn |
| 2026 | Ikhtisar Perkembangan Emisi Efek & Aksi Korporasi, November 2026, Minggu ke-1 | 7 | Rp 2.2 tn |

Every year's total in `data/ojk_ipos.csv` equals the total OJK prints under its own table. The build checks this each time. The 2021 PDF rounds each value to two decimals, so that year is allowed a rounding gap.

The 2021 file is thinner than the others. It has no dates, and it gives a share count for only 28 of its 53 IPOs (Bukalapak in August 2021 and almost everything after it). The other 25 stay in the list but cannot be measured, because there is no IPO price.

Prices come from Yahoo Finance daily data through the `yfinance` library. Jakarta tickers end in `.JK`. The index is `^JKSE`.

The e-IPO website is not used. Its terms of use do not allow passing its information on without written permission from the exchange.

## How the numbers are calculated

- IPO price = value raised / shares offered. Prices on the exchange are whole rupiah, so a result within rounding distance of a whole rupiah is snapped to it.
- Every return starts at the IPO price. Later stock splits are undone, so a share that split into ten still counts as ten.
- Returns are price returns. Dividends are left out, for the stock and for the index.
- Day 1 is the first close. The other periods are 7, 30, 91, 182 and 365 calendar days after listing, using the last close on or before that date. A holiday or a suspension never shifts the date.
- "vs IHSG" is the stock's return minus the index's return over the same days.
- A ticker is accepted only when Yahoo's first trading day fits OJK's dates and Yahoo's company name agrees with OJK's.
- The year of an IPO is the year OJK declared it effective.

## Exchange rules the code knows

The Indonesia Stock Exchange rejects orders outside a daily band. `src/limits.py` holds the bands and the dates they changed, and the tests cover each date.

| Rule | Value |
| --- | --- |
| Upper limit | +35% up to Rp 200, +25% up to Rp 5,000, +20% above |
| Acceleration board | 10% either way |
| Lower limit to 4 June 2023 | 7% |
| Lower limit from 5 June 2023 | 15% |
| Lower limit from 4 September 2023 | The same as the upper bands |
| Lower limit from 8 April 2025 | 15% for every price |
| Lower limit from 19 October 2026 | 7% |
| Minimum price | Rp 50 until 28 September 2026, then Rp 1 |

The exchange has said the lower limits will match the upper bands again from 1 January 2027. That is a plan, not yet a fact.

## Checks built into the build

- Each year's total must equal OJK's printed total.
- An IPO price that is not a whole rupiah is treated as a data problem. This removes Venteny Fortuna International (VTNY).
- First-day prices must fit the exchange's band around the IPO price. This removes ELIT and KRYA, where Yahoo's first day does not fit.
- After a one-day move the exchange does not allow, nothing later from that price history is used. Today that affects INET, ISEA and PACK.
- If Yahoo returns no prices for a company, the build stops before it writes anything.

## Limits

- Yahoo's prices have not been checked against the exchange's own records. The largest gains come straight from Yahoo.
- 2021 is partial. Only the 28 IPOs from August 2021 on are measured, and their listing dates come from Yahoo alone.
- 2020 and earlier are not included. 2026 stops at OJK's list for the first week of November 2026.
- A first day at the ceiling understates demand. A stock resting on the old Rp 50 floor understates the loss.
- A suspended stock keeps its last traded price. Ten of the IPOs here have not traded for more than ten days.
- OJK does not publish underwriters or the book-building price range, so those are not in the data.
- The date of the 15% lower limit in April 2025 rests on one data point and should be checked against the exchange's own circular.
- The page was tested in a Chromium browser at desktop and phone sizes. Safari and Firefox have not been checked.
- This is an independent student project. It is not affiliated with the Indonesia Stock Exchange or OJK. It is a study of past prices and not investment advice.

## Next steps

1. Get the IPO price of the 25 early-2021 IPOs from their prospectuses.
2. Add underwriters from each prospectus and rank them by how their IPOs performed.
3. Check a sample of Yahoo's prices against the exchange's records.
