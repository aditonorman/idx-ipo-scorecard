/* The page: sentences filled from the data, the tables, the list of every IPO and the company panel. */
(function () {
  "use strict";

  const IPO = window.IPO;
  if (!IPO) return;

  const { data, summary, ipos, byTicker, horizons, days, steps, boardSteps, format, el, watch, tip, hideTip } = IPO;
  const { pct, points, share, rupiah, worth, money, count, date, word, upDown, list, range } = format;
  const coverage = data.coverage;

  // Where the code lives.
  const REPO_URL = "https://github.com/aditonorman/idx-ipo-scorecard";
  const FULL_SCALE_LINE = 3; // the sorted bars of exhibit 7 stop at +300%
  const PAGE_ROWS = 40;      // rows the list of every IPO shows at a time

  const $ = (id) => document.getElementById(id);

  function fill(key, text) {
    document.querySelectorAll(`[data-fill="${key}"]`).forEach((node) => (node.textContent = text));
  }

  /** Run one part of the page. A failure in one part must not blank the others. */
  function part(name, build) {
    try {
      build();
    } catch (error) {
      console.error("Could not draw: " + name, error);
    }
  }

  // How day one ended, in the colours of exhibit 2.
  const OUTCOMES = [
    { key: "ceiling", swatch: "up", label: "Closed at the ceiling", from: ["ceiling", "ceiling_10"] },
    { key: "up", swatch: "up-soft", label: "Rose, below the ceiling", from: ["up"] },
    { key: "flat", swatch: "flat", label: "Unchanged", from: ["flat"] },
    { key: "down", swatch: "down-soft", label: "Fell, above the floor", from: ["down"] },
    { key: "floor", swatch: "down", label: "Closed at the floor", from: ["floor"] },
  ];
  const OUTCOME_OF = {};
  for (const outcome of OUTCOMES) for (const key of outcome.from) OUTCOME_OF[key] = outcome;
  const outcomeText = (key) => (key === "ceiling_10" ? "Closed at the +10% ceiling" : OUTCOME_OF[key].label);
  // One letter beside each first-day return, so the outcome does not rest on colour alone.
  const OUTCOME_LETTER = { ceiling: "C", ceiling_10: "C", up: "", flat: "", down: "", floor: "F" };

  function headRow(labels) {
    return el("thead", null, el("tr", null, labels.map((label) =>
      el("th", { scope: "col", class: Array.isArray(label) ? label[1] : null, text: Array.isArray(label) ? label[0] : label }))));
  }

  // ---------- Sentences ----------

  function sentences() {
    const first = summary.measures.day_1;
    const year = summary.measures.year_1;
    fill("prices_to", date(data.prices_to));
    fill("built", date(data.built));
    fill("span_listing", format.monthYear(coverage.first_listing) + " to " + format.monthYear(coverage.last_listing));
    fill("listed", count(coverage.listed));
    fill("measured", count(coverage.measured));
    fill("raised_total", money(coverage.raised_idr_bn));
    fill("d1_up", count(first.up));
    fill("d1_n", count(first.n));
    fill("y1_up", count(year.up));
    fill("y1_n", count(year.n));
    fill("at_ceiling", count(summary.day_one.at_ceiling));
    fill("at_floor", count(summary.day_one.at_floor));
    fill("not_trading", word(coverage.not_trading.length, true));
    fill("ch_pop_share", share(first.share_up));
    fill("ch_fade_share", share((year.n - year.up) / year.n));

    // Exhibit 3: when the median slips below the IPO price for good.
    const path = summary.path;
    const end = path.median.length - 1;
    let cross = -1;
    for (let position = end; position >= 0 && path.median[position] < 1; position--) cross = position;
    if (cross > 0) {
      const months = Math.ceil(days[cross] / 30.44);
      fill("cross_phrase", months >= 12 ? "within a year" : `within ${word(months)} month${months === 1 ? "" : "s"}`);
    } else {
      $("h-fade").textContent = cross === 0
        ? "The typical IPO spends its whole first year below the IPO price"
        : "The typical IPO keeps part of its first-day gain";
    }
    fill("path_n", count(path.n));
    fill("path_first", worth(path.median[0]));
    fill("path_end", worth(path.median[end]));
    fill("path_index_end", worth(path.index[end]));
    fill("path_q1_end", worth(path.q1[end]));
    fill("path_q3_end", worth(path.q3[end]));

    // Exhibit 4: when the year's best close came.
    const high = summary.high;
    fill("high_n", count(high.n));
    fill("high_median_day", count(Math.round(high.median_day)));
    fill("high_day_one", count(high.on_day_one));
    fill("high_fall", share(-high.median_fall));
    fill("high_below", count(high.ever_below));
    fill("high_below_day", count(Math.round(high.median_first_below_day)));
    fill("liq_n", count(summary.liquidity.n));

    // Exhibit 5
    const free = summary.free_close.measures.year_1;
    fill("fc_y1_median", pct(summary.from_first_close.year_1.median));
    fill("fc_y1_share", share(summary.from_first_close.year_1.share_up));
    fill("free_y1_median", pct(free.median));
    fill("free_y1_share", share(free.share_up));

    // Exhibit 6
    const groups = Object.fromEntries(summary.groups.day_one.map((group) => [group.key, group]));
    fill("cold_n", count(groups.down.stats.year_1.n));
    fill("cold_y1", upDown(groups.down.stats.year_1.median));
    fill("cold_free", upDown(groups.down.after_free.median));
    fill("hot_free", upDown(groups.ceiling.after_free.median));

    // Exhibit 7
    fill("skew_mean", pct(summary.skew.mean));
    fill("skew_median", pct(summary.skew.median));
    fill("skew_trim", pct(summary.skew.mean_without_best_10));
    fill("skew_doubled", count(summary.skew.doubled));
    fill("skew_halved", count(summary.skew.halved));

    // Exhibit 8
    const smallest = summary.groups.size[0].stats.year_1;
    const bands = summary.groups.price;
    fill("small_n", count(smallest.n));
    fill("small_share", share(smallest.share_up));
    fill("cheap_share", share(bands[0].stats.year_1.share_up));
    fill("dear_share", share(bands[bands.length - 1].stats.year_1.share_up));

    // Exhibit 9: by the year the shares began trading.
    const classes = summary.groups.listed;
    const ranked = classes.filter((group) => group.stats.year_1.n >= 10);
    const worst = ranked.slice().sort((a, b) => a.stats.year_1.median - b.stats.year_1.median).slice(0, 2)
      .map((group) => group.key).sort();
    fill("worst_years", list(worst.map(String)));
    const busiest = classes.slice().sort((a, b) => b.n - a.n)[0];
    fill("busiest_year", String(busiest.key));
    fill("busiest_count", count(busiest.n));
    fill("busiest_y1", upDown(busiest.stats.year_1.median));

    // Exhibit 10
    const big = summary.largest_money;
    fill("big_below", word(big.below, true));
    fill("big_below_word", word(big.below));
    fill("big_raised", money(big.raised_idr_bn));
    fill("big_share", share(big.raised_idr_bn / coverage.raised_idr_bn));
    fill("big_worth", money(big.worth_idr_bn));
    fill("big_below_share", share(big.below_share_of_money));

    // In short
    const later = boardSteps.filter((step) => step.later).map((step) => summary.measures[step.key]).filter((stats) => stats.n);
    fill("take_year", share(year.share_up));
    // When the later shares round to the same number, it is said once.
    const laterShares = later.map((stats) => share(stats.share_up));
    const sameShare = laterShares.length > 1 && new Set(laterShares).size === 1;
    fill("take_later", sameShare ? laterShares[0] + (laterShares.length === 2 ? " both times" : " each time") : list(laterShares));
    fill("take_money", pct(summary.money.change));
    fill("take_money_index", pct(summary.money.index_change));
  }

  // ---------- Ticker tape ----------

  /** Every IPO and where it stands now, running under the masthead. Decoration: the table has it all. */
  function tape() {
    const run = $("tape-run");
    const rows = ipos.filter((ipo) => ipo.latest != null).sort((a, b) => (a.listing_date < b.listing_date ? 1 : -1));
    const item = (ipo) => el("button", { type: "button", tabindex: "-1", onclick: () => openPanel(ipo.ticker) },
      el("b", { text: ipo.ticker }), el("i", { class: IPO.sideOf(ipo.latest) }), pct(ipo.latest, 0));
    run.append(...rows.map(item), ...rows.map(item));
    run.style.setProperty("--tape-time", Math.round(rows.length * IPO.TAPE_SECONDS_EACH) + "s");

    // The tape moves for as long as the page is open, so it can be stopped.
    const band = $("tape");
    const toggle = $("tape-toggle");
    toggle.addEventListener("click", () => {
      const paused = band.classList.toggle("paused");
      toggle.setAttribute("aria-pressed", String(paused));
    });
  }

  // ---------- Hero scorecard ----------

  function board() {
    const body = document.querySelector("#board tbody");
    for (const step of boardSteps) {
      const stats = summary.measures[step.key];
      if (!stats || !stats.n) continue;
      body.append(el("tr", { class: step.later ? "later" : null },
        el("th", { scope: "row", text: step.label }),
        el("td", null,
          el("div", { class: "share" },
            el("div", { class: "sharebar", "aria-hidden": "true" },
              el("i", { style: { width: (stats.share_up * 100).toFixed(1) + "%" } }), el("i")),
            el("span", { text: share(stats.share_up) }),
            el("small", { text: `${count(stats.up)} of ${count(stats.n)}` }))),
        el("td", null, pct(stats.median),
          el("small", { class: "only-xs", text: points(stats.median_vs_index) + " vs IHSG" })),
        el("td", { class: "hide-xs", text: points(stats.median_vs_index) })));
    }

    const year = summary.measures.year_1;
    $("board-range").textContent =
      `Each figure is an estimate. With ${count(year.n)} IPOs, the one-year median of ${pct(year.median)} has a 95% range of ` +
      `${range(year.median_low, year.median_high, pct)}, and the share above the IPO price a range of ` +
      `${range(year.share_low, year.share_high, share)}.`;
    const market = data.market;
    const now = summary.measures.latest;
    const level = Math.abs(now.median_vs_index) < 0.01 ? "level with it" : points(now.median_vs_index) + " against it";
    $("board-market").textContent =
      `"Now" is read in a fallen market. The IHSG closed at ${count(Math.round(market.last))} on ${date(market.last_date)}, ` +
      `${share(-market.from_high)} below its high of ${date(market.high_date)}. The typical IPO is ${level}.`;
  }

  // ---------- Exhibit 1: the scroll story ----------

  /** On a wide screen the dot chart stays in place and these steps scroll past it. */
  function story() {
    const list = $("dots-story");
    const scrolly = $("dots-scrolly");
    const floor = summary.price_floor;
    const items = new Map();
    const numbers = new Map();
    let shown = null;
    for (const step of steps) {
      const stats = summary.measures[step.key];
      let more = `The median IPO is ${upDown(stats.median)} from its IPO price.`;
      if (step.key === "day_1") more = `${count(summary.day_one.at_ceiling)} stopped at a price ceiling. Those are the two tall towers.`;
      else if (step.key === "month_6" && stats.share_up < 0.5) more += " More than half are now at or below it.";
      else if (step.key === "year_1" && floor && floor.at_floor_priced_at_twice) more += ` The tower at ${pct(-0.5, 0)} is the old ${rupiah(floor.price)} price floor.`;
      const item = el("li", null,
        el("p", { class: "step-when", text: step.label }),
        el("p", { class: "step-num led", text: share(stats.share_up) }),
        el("p", { class: "step-text", text: `of ${count(stats.n)} IPOs ${IPO.DOT_PHRASES[step.key]}.` }),
        el("p", { class: "step-text", text: more }));
      item.dataset.step = step.key;
      items.set(step.key, item);
      numbers.set(step.key, share(stats.share_up));
      list.append(item);
    }

    const active = () => getComputedStyle(list).display !== "none";
    let held = null; // set by the motion script while it holds the chart and steps it by scroll
    const chart = IPO.dotField($("fig-dots"), {
      steps: $("dots-steps"),
      play: $("dots-play"),
      big: $("dots-big"),
      label: $("dots-label"),
      minor: $("dots-minor"),
      said: $("dots-said"),
      onPick: openPanel,
      onStep(key) {
        items.forEach((item, name) => item.classList.toggle("on", name === key));
        // With motion on, the share runs down from the step before, so the fall can be seen.
        if (IPO.motion && shown && shown !== key) {
          IPO.motion.roll(items.get(key).querySelector(".step-num"), numbers.get(shown), numbers.get(key));
        }
        shown = key;
      },
      jump(key) {
        if (held) return held(key);
        if (!active()) return false;
        const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        items.get(key).scrollIntoView({ block: "center", behavior: calm ? "auto" : "smooth" });
        return true;
      },
    });

    // In a window too small for the two columns, the motion script holds the chart and steps it by scroll.
    IPO.story = {
      keys: steps.map((step) => step.key),
      active,
      show: (key) => chart.show(key),
      hold: (jump) => (held = jump || null),
    };

    // The chart stays in the middle of the screen while the steps pass. Its height feeds the CSS.
    const stage = scrolly.querySelector(".scrolly-stage");
    if ("ResizeObserver" in window) {
      new ResizeObserver(() => scrolly.style.setProperty("--stage-h", stage.offsetHeight + "px")).observe(stage);
    }

    if (!("IntersectionObserver" in window)) return;
    const watcher = new IntersectionObserver((entries) => {
      if (!active()) return;
      for (const entry of entries) if (entry.isIntersecting) chart.show(entry.target.dataset.step);
    }, { rootMargin: "-46% 0px -46% 0px" });
    items.forEach((item) => watcher.observe(item));
  }

  // ---------- Motion ----------

  /** The reading bar. Then the page says it is drawn, which is what the motion script waits for.
      That script (js/motion.js, with GSAP) is fetched after this one, and only for readers who get motion.
      It decides how things arrive, and it may decline. */
  function motion() {
    const bar = document.querySelector(".progress");
    let queued = false;
    const read = () => {
      queued = false;
      const room = document.documentElement.scrollHeight - window.innerHeight;
      bar.style.setProperty("--read", room > 0 ? Math.min(1, window.scrollY / room).toFixed(4) : "0");
    };
    window.addEventListener("scroll", () => {
      if (!queued) {
        queued = true;
        requestAnimationFrame(read);
      }
    }, { passive: true });
    read();
    IPO.ready = true;
  }

  /** The menu on narrow screens closes once a section has been chosen, and when the reader clicks away. */
  function menu() {
    const box = $("menu");
    if (!box) return;
    box.addEventListener("click", (event) => {
      if (event.target.closest("a")) box.open = false;
    });
    document.addEventListener("click", (event) => {
      if (box.open && !box.contains(event.target)) box.open = false;
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && box.open) {
        box.open = false;
        box.querySelector("summary").focus();
      }
    });
  }

  // ---------- Exhibit 2 ----------

  function limits() {
    const counts = summary.day_one.counts;
    const total = summary.measures.day_1.n;
    const host = $("fig-outcomes");
    const parts = OUTCOMES.map((outcome) => ({ ...outcome, n: outcome.from.reduce((sum, key) => sum + counts[key], 0) }));
    host.setAttribute("aria-label", parts.map((item) => `${item.label}: ${item.n}`).join(". "));

    watch(host, (width) => {
      host.replaceChildren(...parts.filter((item) => item.n).map((item) => {
        const wide = (item.n / total) * width >= 20;
        const seg = el("div", { class: "seg " + item.key, style: { flex: `${item.n} 1 0px` } },
          el("b", { text: wide ? String(item.n) : "" }), el("i"));
        seg.addEventListener("pointermove", (event) => IPO.showTip(event, {
          title: item.label,
          rows: [["IPOs", String(item.n)], ["Share of first days", share(item.n / total)]],
        }));
        seg.addEventListener("pointerleave", hideTip);
        return seg;
      }));
    });
    $("legend-outcomes").replaceChildren(...parts.map((item) =>
      el("span", null, el("span", { class: "key " + item.swatch }), item.label + " ", el("b", { text: String(item.n) }))));

    const body = document.querySelector("#table-bands tbody");
    for (const band of summary.day_one.bands) {
      body.append(el("tr", null,
        el("th", { scope: "row", text: band.label }),
        el("td", { text: pct(band.limit, 0) }),
        el("td", { text: count(band.n) }),
        el("td", null, count(band.at_ceiling), el("span", { class: "muted", text: band.n ? " (" + share(band.at_ceiling / band.n) + ")" : "" }))));
    }
    $("note-bands").textContent =
      `Another ${counts.ceiling_10} closed up exactly 10% without trading higher. That is the ceiling of the exchange's ` +
      "acceleration board for small companies. The lower limit has changed several times since 2021.";

    const streaks = summary.day_one.streaks.slice(0, 8);
    const longest = Math.max(...streaks.map((item) => item.days));
    const bars = $("fig-streaks");
    for (const item of streaks) {
      const ipo = byTicker.get(item.ticker);
      bars.append(
        el("div", { class: "name" },
          el("button", { class: "link", type: "button", text: item.ticker, title: ipo.name, onclick: () => openPanel(item.ticker) }),
          ipo.day_one === "ceiling_10" ? el("small", { text: "10% board" }) : null),
        el("div", { class: "track" },
          el("div", { class: "bar", style: { "--share": (item.days / longest).toFixed(3) } }),
          el("span", { class: "value" }, item.days + " days", el("small", { text: pct(ipo.streak_gain, 0) }))));
    }
  }

  /** Shares traded on day one for every 100 sold in the IPO, by how the day ended. */
  function turnover() {
    const rows = summary.turnover.filter((row) => row.n);
    const host = $("fig-turnover");
    if (!rows.length) return;
    const longest = Math.max(...rows.map((row) => row.q3));
    const per100 = (value) => count(Math.round(value * 100));
    for (const row of rows) {
      host.append(
        el("div", { class: "name" }, el("span", { text: row.label }), el("small", { text: count(row.n) + " IPOs" })),
        el("div", { class: "track" },
          el("div", { class: "rail" },
            el("div", { class: "bar " + row.key, style: { "--share": (row.median / longest).toFixed(4) } }),
            el("i", { class: "spread", style: { left: ((row.q1 / longest) * 100).toFixed(2) + "%", width: (((row.q3 - row.q1) / longest) * 100).toFixed(2) + "%" } })),
          el("span", { class: "value" }, per100(row.median),
            el("small", { text: `middle half ${per100(row.q1)} to ${per100(row.q3)}` }))));
    }
    const ceiling = rows.find((row) => row.key === "ceiling");
    const rose = rows.find((row) => row.key === "up");
    $("note-turnover").textContent = ceiling && rose
      ? `At a ceiling close buyers queue at the limit and few holders sell: ${per100(ceiling.median)} shares changed hands for every 100 sold in the IPO. ` +
        `On a day that rose without reaching the ceiling it was ${per100(rose.median)}. Volume: Yahoo Finance.`
      : "";
  }

  // ---------- Exhibit 4 ----------

  function highs() {
    const host = $("fig-high");
    watch(host, (width) => IPO.highChart(host, width, openPanel));

    const liquidity = summary.liquidity;
    if (!liquidity.n) return;
    const bars = $("fig-liquidity");
    watch(bars, (width) => IPO.monthBars(bars, width));
    const last = liquidity.thin.length - 1;
    const thin = money(liquidity.thin_idr_bn);
    $("note-liquidity").textContent =
      `In the first month ${liquidity.thin[0] ? count(liquidity.thin[0]) : "none"} of these IPOs traded less than ${thin} on a typical day. ` +
      `By month ${word(last + 1)} it was ${count(liquidity.thin[last])}, or ${share(liquidity.thin[last] / liquidity.n)}. ` +
      "A month is 30 days. Value traded is the closing price times the day's volume, from Yahoo Finance.";
  }

  // ---------- Exhibits 3, 5 and 6 ----------

  function fade() {
    const path = summary.path;
    const host = $("fig-fade");
    watch(host, (width) => IPO.pathChart(host, width, {
      main: path.median,
      low: path.q1,
      high: path.q3,
      index: path.index,
      mainLabel: "Median IPO",
      indexLabel: "IHSG",
      note: true,
      label: "Line chart: the median IPO's value over its first year, the middle half of IPOs, and the index. The table below has the same numbers.",
    }));

    const table = $("table-fade");
    table.append(headRow(["After", "Median IPO", "Middle half of IPOs", "IHSG"]));
    const body = el("tbody");
    for (const horizon of horizons) {
      const position = days.indexOf(horizon.days);
      body.append(el("tr", null,
        el("th", { scope: "row", text: horizon.label }),
        el("td", { text: worth(path.median[position]) }),
        el("td", { text: worth(path.q1[position]) + " to " + worth(path.q3[position]) }),
        el("td", { text: worth(path.index[position]) })));
    }
    table.append(body);
  }

  function flip() {
    const host = $("fig-flip");
    watch(host, (width) => IPO.flipChart(host, width));

    const table = $("table-flip");
    table.append(headRow(["Held for", "From the IPO price", "Above the IPO price", "From the first close", "Above the first close",
      "From the first close below the ceiling", "Above it"]));
    const body = el("tbody");
    for (const step of boardSteps) {
      const fromIpo = summary.measures[step.key];
      const fromClose = summary.from_first_close[step.key];
      const fromFree = summary.free_close.measures[step.key];
      if (!fromIpo.n) continue;
      body.append(el("tr", null,
        el("th", { scope: "row", text: step.label }),
        el("td", { text: pct(fromIpo.median) }),
        el("td", { text: share(fromIpo.share_up) }),
        el("td", { text: fromClose ? pct(fromClose.median) : "" }),
        el("td", { text: fromClose ? share(fromClose.share_up) : "" }),
        el("td", { text: fromFree ? pct(fromFree.median) : "" }),
        el("td", { text: fromFree ? share(fromFree.share_up) : "" })));
    }
    table.append(body);
  }

  function debuts() {
    const groups = summary.groups.day_one.filter((group) => group.path);
    const medians = groups.flatMap((group) => group.path.median);
    const domain = [Math.min(...medians), Math.max(...medians)];
    const host = $("fig-debuts");
    for (const group of groups) {
      const stats = group.stats.year_1;
      const chart = el("div");
      host.append(el("div", null,
        el("p", { class: "figure-title", text: group.label }),
        el("p", { class: "figure-sub" }, `${group.path_n} IPOs. ${share(stats.share_up)} above the IPO price after a year. `,
          el("b", { text: `Bought after day one: ${pct(group.after_free.median)}.` })),
        chart));
      watch(chart, (width) => IPO.pathChart(chart, width, {
        main: group.path.median,
        mainLabel: "Median",
        compact: true,
        domain,
        label: `${group.label}: the median value of Rp 100 over the first year ends at ${worth(group.path.median[group.path.median.length - 1])}.`,
      }));
    }
  }

  // ---------- Exhibits 7 and 8 ----------

  function skew() {
    const host = $("fig-skew");
    watch(host, (width) => IPO.skewChart(host, width, openPanel));
    const off = ipos.filter((ipo) => ipo.year_1 > FULL_SCALE_LINE).sort((a, b) => b.year_1 - a.year_1);
    $("note-skew").textContent = off.length
      ? `Bars stop at ${pct(FULL_SCALE_LINE, 0)} so the rest stay readable. Above that: ` + off.map((ipo) => `${ipo.ticker} ${pct(ipo.year_1, 0)}`).join(", ") + "."
      : "";
  }

  /** A share with its 95% range beside it, for a table cell. */
  function shareCell(stats) {
    if (!stats.n) return el("td", { class: "muted", text: "too early" });
    return el("td", null, share(stats.share_up),
      el("span", { class: "muted", text: ` (${range(stats.share_low, stats.share_high, share)})` }));
  }

  function sizes() {
    const host = $("fig-size");
    const WAYS = {
      size: { tab: "By money raised", first: "Money raised", title: "Value after one year as a multiple of the IPO price, by money raised" },
      price: { tab: "By IPO price", first: "IPO price", title: "Value after one year as a multiple of the IPO price, by the IPO price itself" },
    };
    let by = "size";
    let width = 0;
    const table = $("table-size");

    function tabulate() {
      const body = el("tbody");
      for (const group of summary.groups[by]) {
        body.append(el("tr", null,
          el("th", { scope: "row", text: group.label }),
          el("td", { text: count(group.n) }),
          el("td", { text: money(group.raised_idr_bn) }),
          el("td", { text: pct(group.stats.day_1.median) }),
          shareCell(group.stats.year_1),
          el("td", { text: pct(group.stats.year_1.median) }),
          el("td", { text: pct(group.stats.latest.median) })));
      }
      table.replaceChildren(
        headRow([WAYS[by].first, "IPOs", "Raised in all", "Day 1 median", "Above the IPO price after 1 year (95% range)", "1 year median", "Now median"]),
        body);
    }

    const tabs = Object.entries(WAYS).map(([key, way]) => el("button", {
      type: "button",
      "aria-pressed": String(key === by),
      text: way.tab,
      onclick: () => {
        if (by === key) return;
        by = key;
        tabs.forEach((tab, position) => tab.setAttribute("aria-pressed", String(Object.keys(WAYS)[position] === by)));
        $("size-title").textContent = WAYS[by].title;
        tabulate();
        if (width) {
          IPO.sizeChart(host, width, openPanel, by);
          if (IPO.motion) IPO.motion.drawn(host);
        }
      },
    }));
    $("size-by").append(...tabs);
    watch(host, (current) => IPO.sizeChart(host, (width = current), openPanel, by));
    tabulate();

    const floor = summary.price_floor;
    $("note-size").textContent = floor && floor.price
      ? `The column of dots at 0.5× is a price floor. Until 28 September 2026 no share could trade below ${rupiah(floor.price)} on the ` +
        `regular market. ${floor.at_floor} IPOs sat exactly at ${rupiah(floor.price)} a year after listing, ${floor.at_floor_priced_at_twice} of them ` +
        `sold at ${rupiah(floor.price * 2)}. ${floor.below_now} now trade below ${rupiah(floor.price)}.`
      : "";
  }

  // ---------- Exhibit 9 ----------

  function vintages() {
    const chart = $("fig-timeline");
    watch(chart, (width) => IPO.timeline(chart, width, openPanel));

    const table = $("table-vintages");
    table.setAttribute("aria-label", "Each year's IPOs, by the year the shares began trading");
    table.append(headRow(["Year listed", "IPOs measured", ["Raised", "hide-s"], ["Day 1 median", "hide-m"],
      "Above the IPO price after 1 year (95% range)", "1 year median", ["Now median", "hide-s"], ["First year, median", "hide-s"]]));
    const classes = summary.groups.listed;
    const most = Math.max(...classes.map((group) => group.n));
    const body = el("tbody");
    for (const group of classes) {
      const stats = group.stats;
      const tooEarly = !stats.year_1.n;
      body.append(el("tr", null,
        el("th", { scope: "row", text: yearName(group.key) }),
        el("td", null, el("span", { class: "countbar" }, el("span", { text: String(group.n) }),
          el("i", { style: { width: ((group.n / most) * 70).toFixed(0) + "px" } }))),
        el("td", { class: "hide-s", text: money(group.raised_idr_bn) }),
        el("td", { class: "hide-m", text: pct(stats.day_1.median) }),
        shareCell(stats.year_1),
        el("td", null, tooEarly ? el("span", { class: "muted", text: "too early" }) : IPO.cellBar(stats.year_1.median, 0.5)),
        el("td", { class: "hide-s" }, IPO.cellBar(stats.latest.median, 0.5)),
        el("td", { class: "spark hide-s" }, group.path ? IPO.sparkline(group.path.median) : null)));
    }
    table.append(body);
  }

  /** The first year on record is a part-year, and says so. */
  function yearName(year) {
    const first = coverage.first_listing;
    return year === Number(first.slice(0, 4)) && first.slice(5, 7) !== "01"
      ? `${year}, from ${format.monthYear(first).split(" ")[0]}`
      : String(year);
  }

  /** A year's median path, drawn large for its card: Rp 100 at the IPO price through the first year. */
  function yearPath(values) {
    const width = 320;
    const height = 150;
    const series = [1, ...(values || [])];
    let end = series.length - 1;
    while (end > 0 && series[end] == null) end -= 1;
    if (end < 1) return null;
    const shown = series.slice(0, end + 1);
    const y = IPO.scale(Math.min(...shown), Math.max(...shown, 1.02), height - 12, 12);
    const x = (position) => (position === 0 ? 2 : 10 + (IPO.days[position - 1] / 365) * (width - 68));
    let d = "";
    shown.forEach((value, position) => (d += (position ? "L" : "M") + x(position).toFixed(1) + "," + y(value).toFixed(1)));
    const last = shown[end];
    return IPO.svg("svg", { viewBox: `0 0 ${width} ${height}`, preserveAspectRatio: "xMinYMax meet", role: "img", "aria-label": `Rp 100 in the median IPO of the year was worth ${worth(last)} at the end of the line.` },
      IPO.svg("line", { class: "axis", x1: 0, x2: width - 56, y1: y(1), y2: y(1) }),
      IPO.svg("path", { class: "trace", d }),
      IPO.svg("circle", { cx: x(end), cy: y(last), r: 3.6 }),
      IPO.svg("text", { x: x(end) + 9, y: y(last) + 4.5, text: worth(last) }));
  }

  /** One card per year: how many IPOs listed, what they raised and where the crowd stood a year later.
      The row scrolls sideways on its own. With motion on, the scroll walks through it. */
  function years() {
    const track = $("years-track");
    if (!track) return;
    const classes = summary.groups.listed;
    fill("years_word", word(classes.length, true));
    for (const group of classes) {
      const year = { year: group.key };
      const stats = group.stats;
      const full = stats.year_1.n ? stats.year_1 : null;
      const ranked = ipos.filter((ipo) => ipo.listed === group.key && ipo.year_1 != null).sort((a, b) => b.year_1 - a.year_1);
      const pick = (label, ipo) => el("button", { class: "year-pick", type: "button", onclick: () => openPanel(ipo.ticker) },
        el("span", { text: label }), el("b", { text: ipo.ticker }), el("span", { class: IPO.sideOf(ipo.year_1), text: pct(ipo.year_1) }));
      const side = full ? (full.share_up >= 0.5 ? "up" : "down") : "early";
      track.append(el("li", { class: "year-card " + side },
        el("div", { class: "year-top" },
          el("p", { class: "year-num led" }, String(year.year),
            yearName(group.key) !== String(group.key) ? el("small", { text: yearName(group.key).split(", ")[1] }) : null),
          el("div", { class: "year-main" },
            full
              ? [el("p", { class: "year-share led", text: share(full.share_up) }),
                el("p", { class: "year-line", text: `of ${count(full.n)} IPOs were above the IPO price a year later. The median one was ${upDown(full.median)}.` })]
              : [el("p", { class: "year-share led", text: "Too early" }),
                el("p", { class: "year-line", text: "No IPO of this year has traded for a full year yet." })])),
        group.path ? el("div", { class: "year-path" }, yearPath(group.path.median),
          el("span", { text: "The median IPO of the year: Rp 100 at the IPO price, through its first year." })) : el("div", { class: "year-path" }),
        el("div", { class: "year-facts" },
          el("p", null, el("b", { text: count(group.n) }), " IPOs listed and measured"),
          el("p", null, el("b", { text: money(group.raised_idr_bn) }), " raised"),
          ranked.length > 1 ? el("p", { class: "year-picks" }, pick("Best", ranked[0]), pick("Worst", ranked[ranked.length - 1])) : null)));
    }
  }

  // ---------- Tables of IPOs ----------

  const COLUMNS = {
    who: {
      label: "Company",
      sort: "ticker",
      cls: "who",
      cell(ipo) {
        return [
          el("button", { type: "button", text: ipo.ticker, "aria-label": `${ipo.ticker}, ${ipo.name}. Open the record.` }),
          ipo.stale ? el("span", { class: "flag", text: "not trading" }) : null,
          ipo.odd_move_date ? el("span", { class: "flag", text: "data cut short" }) : null,
          el("span", { text: ipo.name }),
        ];
      },
    },
    listed: { label: "Listed", sort: "listing_date", cls: "hide-t", cell: (ipo) => date(ipo.listing_date) },
    raised: { label: "Raised", sort: "raised", cls: "hide-s", cell: (ipo) => money(ipo.raised) },
    price: { label: "IPO price", sort: "ipo_price", cls: "hide-s", cell: (ipo) => rupiah(ipo.ipo_price) },
    day_1: {
      label: "Day 1",
      sort: "day_1",
      cell: (ipo) => [
        el("span", { class: "key mark " + OUTCOME_OF[ipo.day_one].swatch, "aria-hidden": "true", text: OUTCOME_LETTER[ipo.day_one] }),
        pct(ipo.day_1),
        el("span", { class: "sr-only", text: ". " + outcomeText(ipo.day_one) }),
      ],
    },
    month_1: { label: "1 month", sort: "month_1", cls: "hide-m", cell: (ipo) => pct(ipo.month_1) },
    year_1: { label: "1 year", sort: "year_1", cell: (ipo) => IPO.cellBar(ipo.year_1) },
    latest: { label: "Now", sort: "latest", cell: (ipo) => IPO.cellBar(ipo.latest) },
    gap: { label: "1 year vs IHSG", sort: "year_1_vs_index", cls: "hide-m", cell: (ipo) => points(ipo.year_1_vs_index) },
    spark: { label: "First year", cls: "spark hide-t", cell: (ipo) => IPO.sparkline(ipo.path) },
  };

  /** Fill a table with one row per IPO. `sorting` adds headings that sort. */
  function ipoTable(table, keys, rows, sorting) {
    const head = el("tr");
    for (const key of keys) {
      const column = COLUMNS[key];
      const th = el("th", { scope: "col", class: column.cls });
      if (sorting && column.sort) {
        if (sorting.key === column.sort) th.setAttribute("aria-sort", sorting.dir > 0 ? "ascending" : "descending");
        th.append(el("button", { type: "button", text: column.label, onclick: () => sorting.pick(column.sort) }));
      } else {
        th.textContent = column.label;
      }
      head.append(th);
    }
    const body = el("tbody");
    // A table that sorts keeps each row it has built. The same row moving to a new place is something
    // the motion script can follow. A row built again from scratch is not.
    const kept = sorting && sorting.kept;
    for (const ipo of rows) {
      let row = kept && kept.get(ipo.ticker);
      if (!row) {
        row = el("tr", { onclick: () => openPanel(ipo.ticker) },
          keys.map((key) => (key === "who"
            ? el("th", { scope: "row", class: COLUMNS[key].cls }, COLUMNS[key].cell(ipo))
            : el("td", { class: COLUMNS[key].cls }, COLUMNS[key].cell(ipo)))));
        if (kept) kept.set(ipo.ticker, row);
      }
      body.append(row);
    }
    table.replaceChildren(el("thead", null, head), body);
  }

  function largest() {
    const chart = $("fig-treemap");
    watch(chart, (width) => IPO.treemap(chart, width, openPanel));
    $("legend-treemap").replaceChildren(...[
      ["up", "up 25% or more"], ["up-soft", "up"], ["down-soft", "down"], ["down", "down 25% or more"],
    ].map(([swatch, label]) => el("span", null, el("span", { class: "key " + swatch }), label)));

    const rows = summary.largest.map((ticker) => byTicker.get(ticker));
    const table = $("table-largest");
    table.setAttribute("aria-label", "The twelve biggest IPOs by money raised");
    ipoTable(table, ["who", "listed", "raised", "price", "day_1", "year_1", "latest", "spark"], rows);
  }

  /** The money raised, followed as one pot: the twelve biggest deals, everything else, and all of it. */
  function pots() {
    const all = summary.money;
    const big = summary.largest_money;
    const host = $("fig-pots");
    if (!all.n || !big.n) return;
    const rows = [
      { label: `The ${word(big.n)} biggest deals`, raised: big.raised_idr_bn, worth: big.worth_idr_bn },
      { label: `The other ${count(all.n - big.n)} IPOs`, raised: all.raised_idr_bn - big.raised_idr_bn, worth: all.worth_idr_bn - big.worth_idr_bn },
      { label: `All ${count(all.n)} IPOs`, raised: all.raised_idr_bn, worth: all.worth_idr_bn, total: true },
    ];
    const longest = Math.max(...rows.flatMap((row) => [row.raised, row.worth]));
    for (const row of rows) {
      const change = row.worth / row.raised - 1;
      const side = IPO.sideOf(change);
      host.append(el("div", { class: "pot" + (row.total ? " total" : "") },
        el("p", { class: "pot-name", text: row.label }),
        el("div", { class: "pot-bars" },
          el("div", { class: "pot-bar raised" },
            el("i", { style: { "--share": (row.raised / longest).toFixed(4) } }),
            el("span", null, "Raised ", el("b", { text: money(row.raised) }))),
          el("div", { class: "pot-bar " + side },
            el("i", { style: { "--share": (row.worth / longest).toFixed(4) } }),
            el("span", null, "Worth now ", el("b", { text: money(row.worth) })))),
        el("p", { class: "pot-change led " + side, text: pct(change) })));
    }
    const best = byTicker.get(all.best);
    const cut = coverage.measured - all.n;
    $("note-pots").textContent =
      `Put into the index on each listing day instead, the whole pot would be ${upDown(all.index_change)}. ` +
      `One IPO, ${all.best}${best ? " (" + best.name + ")" : ""}, added ${money(all.best_gain_idr_bn)}. Without it the pot is ${upDown(all.change_without_best)}.` +
      (cut ? ` ${word(cut, true)} ${cut === 1 ? "IPO whose price history is cut short is" : "IPOs whose price history is cut short are"} left out.` : "");
  }

  function explorer() {
    const PAGE = PAGE_ROWS;
    const state = { query: "", year: "", group: "", size: "", key: "listing_date", dir: -1, limit: PAGE };
    const table = $("table-explorer");
    const more = $("explorer-more");
    const empty = $("explorer-empty");
    const counter = $("filter-count");
    const kept = new Map(); // ticker -> its row, once built

    const yearChips = ["", ...summary.groups.listed.map((group) => String(group.key))].map((year) => {
      const chip = el("button", {
        type: "button",
        "aria-pressed": String(year === ""),
        text: year || "All years",
        onclick: () => {
          state.year = year;
          state.limit = PAGE;
          yearChips.forEach((other) => other.setAttribute("aria-pressed", String(other === chip)));
          render(0);
        },
      });
      return chip;
    });
    $("filter-year").append(...yearChips);
    for (const group of summary.groups.size) $("filter-size").append(el("option", { value: group.key, text: group.label }));

    $("filter-search").addEventListener("input", (event) => {
      state.query = event.target.value.trim().toLowerCase();
      state.limit = PAGE;
      render();
    });
    $("filter-day-one").addEventListener("change", (event) => {
      state.group = event.target.value;
      state.limit = PAGE;
      render(0);
    });
    $("filter-size").addEventListener("change", (event) => {
      state.size = event.target.value;
      state.limit = PAGE;
      render(0);
    });
    more.addEventListener("click", () => {
      const before = state.limit;
      state.limit += PAGE;
      render(before);
    });

    function pick(key) {
      if (state.key === key) state.dir = -state.dir;
      else {
        state.key = key;
        state.dir = key === "ticker" ? 1 : -1;
      }
      render(0);
      // The headings are rebuilt on every draw. Give keyboard focus back to the one just used.
      const heading = table.querySelector("th[aria-sort] button");
      if (heading) heading.focus({ preventScroll: true });
    }

    function matching() {
      const rows = ipos.filter((ipo) =>
        (!state.query || ipo.ticker.toLowerCase().includes(state.query) || ipo.name.toLowerCase().includes(state.query)) &&
        (!state.year || String(ipo.listed) === state.year) &&
        (!state.group || ipo.group === state.group) &&
        (!state.size || ipo.size === state.size));
      // Missing values always go last, whichever way the column is sorted.
      return rows.sort((a, b) => {
        const left = a[state.key];
        const right = b[state.key];
        if (left == null || right == null) return (left == null) - (right == null) || (a.ticker < b.ticker ? -1 : 1);
        if (left === right) return a.ticker < b.ticker ? -1 : 1;
        return (left < right ? -1 : 1) * state.dir;
      });
    }

    /** Draw the table. `fresh` is the first row that is new to the reader, when there is one.
        Typing in the search box passes nothing, so the rows do not flicker on every key. */
    function render(fresh) {
      const rows = matching();
      const shown = rows.slice(0, state.limit);
      // After a sort or a filter the rows travel to their new places. The motion script needs to see the old ones first.
      const was = fresh === 0 && IPO.motion ? IPO.motion.before(table) : null;
      ipoTable(table, ["who", "listed", "raised", "price", "day_1", "month_1", "year_1", "latest", "gap", "spark"], shown,
        { key: state.key, dir: state.dir, pick, kept });
      table.hidden = rows.length === 0;
      empty.hidden = rows.length !== 0;
      const left = rows.length - shown.length;
      more.hidden = left <= 0;
      more.textContent = `Show ${Math.min(PAGE, left)} more (${left} left)`;
      counter.textContent = rows.length === ipos.length ? `${count(ipos.length)} IPOs` : `${rows.length} of ${count(ipos.length)} IPOs`;
      if (fresh != null && IPO.motion) IPO.motion.rows(table, fresh, was);
    }

    // A browser may bring back what was typed or chosen before a reload. Start from what the controls show.
    state.query = $("filter-search").value.trim().toLowerCase();
    state.group = $("filter-day-one").value;
    state.size = $("filter-size").value;
    render();
  }

  // ---------- Company panel ----------

  const dialog = $("detail");
  const panel = $("detail-body");
  let panelWatch = null;
  let panelCameFrom = "";

  function bold(text) {
    return el("b", { text });
  }

  function verdict(ipo) {
    const parts = [`${ipo.ticker} came to market at ${rupiah(ipo.ipo_price)} a share. It closed its first day at ${rupiah(ipo.first_close)}, `];
    if (ipo.day_1 === 0) parts.push(bold("unchanged"));
    else parts.push(bold(pct(ipo.day_1)), " on the IPO price");
    if (ipo.day_one === "ceiling") parts.push(", the highest close the exchange allows");
    else if (ipo.day_one === "ceiling_10") parts.push(", the ceiling of the acceleration board");
    else if (ipo.day_one === "floor") parts.push(", the lowest close the exchange allowed that day");
    parts.push(". ");
    if (ipo.year_1 != null) {
      parts.push("A year after listing it was ", bold(pct(ipo.year_1)), " from the IPO price");
      if (ipo.year_1_vs_index != null) {
        parts.push(`, ${points(Math.abs(ipo.year_1_vs_index)).replace("+", "")} ${ipo.year_1_vs_index >= 0 ? "ahead of" : "behind"} the IHSG`);
      }
      parts.push(". ");
    } else if (!ipo.odd_move_date) {
      parts.push("It has not yet traded for a full year. ");
    }
    if (ipo.latest != null) {
      parts.push(`At the latest close, ${date(ipo.last_date)}, it stands at `, bold(pct(ipo.latest)), ".");
    }
    return el("p", { class: "verdict" }, parts);
  }

  function flags(ipo) {
    const notes = [];
    if (ipo.stale) notes.push(`Last traded on ${date(ipo.last_trade)}. The latest figures use that price.`);
    if (ipo.odd_move_date) {
      notes.push(`Yahoo shows a one-day move of ${pct(ipo.odd_move, 0)} on ${date(ipo.odd_move_date)}. ` +
        "The exchange does not allow a move that large, so nothing after that day is measured.");
    }
    if (ipo.quiet.length) {
      const labels = ipo.quiet.map((key) => boardSteps.find((step) => step.key === key).label.toLowerCase());
      notes.push(`No shares traded on the day used for ${list(labels)}. The last traded price stands in.`);
    }
    if (ipo.note) notes.push(ipo.note.charAt(0).toUpperCase() + ipo.note.slice(1) + ".");
    return notes.length ? el("div", { class: "flags" }, notes.map((text) => el("p", { text }))) : null;
  }

  function fact(label, value) {
    return el("div", null, el("dt", { text: label }), el("dd", { text: value }));
  }

  function openPanel(ticker, fromAddress) {
    const ipo = byTicker.get(ticker);
    if (!ipo) return;
    hideTip();
    // Remember a place on the page the address pointed at, to put it back when the record closes.
    if (!dialog.open) panelCameFrom = /^#ipo-/.test(location.hash) ? "" : location.hash;
    if (panelWatch) panelWatch.disconnect();

    const chart = el("div", { class: "figure" });
    const returns = el("table", { class: "plain", "aria-label": "Returns of " + ipo.ticker },
      headRow(["After", "From the IPO price", "vs IHSG", "From the first close"]));
    const body = el("tbody");
    for (const step of boardSteps) {
      const value = ipo[step.key];
      if (step.later && value == null) continue;
      const fromClose = step.key === "day_1" || value == null ? null : (1 + value) / (1 + ipo.day_1) - 1;
      body.append(el("tr", null,
        el("th", { scope: "row", text: step.label + (ipo.quiet.includes(step.key) ? " *" : "") }),
        el("td", { text: pct(value) }),
        el("td", { text: points(ipo[step.key + "_vs_index"]) }),
        el("td", { text: step.key === "day_1" ? "" : pct(fromClose) })));
    }
    returns.append(body);

    panel.replaceChildren(...[
      el("div", { class: "panel-top" },
        el("div", null,
          el("h2", { id: "detail-ticker", text: ipo.ticker }),
          el("p", { class: "company", text: ipo.name })),
        el("button", { class: "icon-button", type: "button", "aria-label": "Close", onclick: () => dialog.close() },
          el("span", { "aria-hidden": "true", text: "×" }))),
      el("p", { class: "sub", text: `Listed ${date(ipo.listing_date)}. Raised ${money(ipo.raised)}.` }),
      verdict(ipo),
      flags(ipo),
      el("h3", { text: "First year" }),
      el("div", { class: "legend" },
        el("span", null, el("span", { class: "key line signed" }), ipo.ticker),
        el("span", null, el("span", { class: "key line" }), "IHSG, same days")),
      chart,
      el("p", { class: "source", text: "Value of Rp 100 bought at the IPO price. Blue is above the IPO price, red is below." }),
      el("h3", { text: "Returns" }),
      el("div", { class: "table-scroll" }, returns),
      ipo.quiet.length ? el("p", { class: "source", text: "* No shares traded that day. The last traded price is used." }) : null,
      el("h3", { text: "The offering" }),
      el("dl", { class: "facts" },
        fact("IPO price", rupiah(ipo.ipo_price)),
        fact("Shares offered", count(ipo.shares)),
        fact("Money raised", money(ipo.raised)),
        fact("Cleared by OJK", ipo.effective_date ? date(ipo.effective_date) : String(ipo.year)),
        fact("First trading day", date(ipo.listing_date)),
        fact("First close", rupiah(ipo.first_close)),
        fact("First-day range", `${rupiah(ipo.first_low)} to ${count(ipo.first_high)}`),
        fact("First day ended", outcomeText(ipo.day_one)),
        fact("Days at the ceiling", ipo.streak ? `${ipo.streak} in a row (${pct(ipo.streak_gain, 0)})` : "none"),
        fact("Day-one trading", ipo.turnover == null ? "n/a" : `${count(Math.round(ipo.turnover * 100))} shares per 100 sold`),
        fact("Highest close, first year", ipo.year_high == null ? "n/a" : `${pct(ipo.year_high)}, day ${ipo.year_high_day}`),
        fact("Latest close", ipo.odd_move_date ? "not used" : rupiah(ipo.last_close)),
        fact("Now, with dividends", pct(ipo.latest_total)),
        fact("Trading days so far", count(ipo.trading_days))),
      el("a", { class: "out", href: `https://finance.yahoo.com/quote/${encodeURIComponent(ipo.ticker)}.JK`, target: "_blank", rel: "noopener", text: "Price history on Yahoo Finance" }),
    ].filter(Boolean));

    const wasOpen = dialog.open;
    if (!wasOpen) dialog.showModal();
    dialog.append(tip);
    dialog.scrollTop = 0;
    if (IPO.motion) IPO.motion.panel(dialog, panel, wasOpen);
    panelWatch = watch(chart, (width) => IPO.pathChart(chart, width, {
      main: ipo.path,
      index: ipo.index_path,
      mainLabel: ipo.ticker,
      indexLabel: "IHSG",
      height: 250,
      rightPad: 78,
      label: `${ipo.ticker}: value of Rp 100 bought at the IPO price over the first year, against the index.`,
    }));
    if (!fromAddress) setAddress("#ipo-" + ipo.ticker);
  }

  function setAddress(hash) {
    try {
      history.replaceState(null, "", hash || location.pathname + location.search + (panelCameFrom || ""));
    } catch (error) {
      /* Some embedded viewers do not allow this. The panel still works. */
    }
  }

  function panelFromAddress() {
    const match = /^#ipo-([A-Za-z0-9]+)$/.exec(location.hash);
    if (match) openPanel(match[1].toUpperCase(), true);
  }

  function panelEvents() {
    dialog.addEventListener("close", () => {
      hideTip();
      document.body.append(tip);
      if (location.hash.startsWith("#ipo-")) setAddress("");
    });
    dialog.addEventListener("click", (event) => {
      if (event.target !== dialog) return;
      const box = dialog.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.close();
    });
    // Going back in the browser's history closes the record again.
    window.addEventListener("hashchange", () => {
      if (/^#ipo-/.test(location.hash)) panelFromAddress();
      else if (dialog.open) dialog.close();
    });
    panelFromAddress();
  }

  // ---------- Method ----------

  function method() {
    const items = [];
    if (coverage.no_price) {
      items.push(`${coverage.no_price} IPOs from early 2021. OJK's file for that year gives no share count for them, so the IPO price cannot be worked out.`);
    }
    for (const flagged of coverage.flagged) {
      const problem = flagged.problem.charAt(0).toUpperCase() + flagged.problem.slice(1);
      items.push(`${flagged.ticker} (${flagged.name}). ${problem}.`);
    }
    for (const name of coverage.unmatched) items.push(`${name}. No ticker could be confirmed.`);
    if (coverage.price_warnings.length) {
      items.push(`${list(coverage.price_warnings)} are measured only up to a one-day price move that the exchange does not allow.`);
    }
    $("method-left-out").replaceChildren(...items.map((text) => el("li", { text })));

    const table = $("table-sources");
    table.append(headRow(["Year", ["Publication", "text"]]));
    const body = el("tbody");
    const sourceRow = (name, publication, note) => el("tr", null,
      el("th", { scope: "row", text: name }),
      el("td", { class: "text" }, publication, note ? el("span", { class: "source-note", text: note }) : null));
    for (const source of data.sources) body.append(sourceRow(String(source.year), source.publication, source.note));
    body.append(sourceRow("Prices", "Yahoo Finance, daily closes in rupiah", "Adjusted for stock splits. Dividends are left out."));
    table.append(body);

    // Coverage, by the year OJK counts each offering in.
    const cover = $("table-coverage");
    cover.append(headRow(["Year cleared", "IPOs cleared", "Measured here", "Raised by all cleared"]));
    const coverBody = el("tbody");
    for (const year of coverage.by_year) {
      coverBody.append(el("tr", null,
        el("th", { scope: "row", text: String(year.year) }),
        el("td", { text: count(year.listed) }),
        el("td", { text: count(year.measured) }),
        el("td", { text: money(year.raised_idr_bn) })));
    }
    cover.append(coverBody);

    const confirmed = summary.confirmed;
    $("method-confirmed").textContent = confirmed.stats.n
      ? `For ${count(confirmed.n)} of ${count(confirmed.of)} IPOs the first close sits exactly on a price limit or on the IPO price, ` +
        `which only happens when that price is right. On those alone, ${share(confirmed.stats.share_up)} were above the IPO price after a year ` +
        `and the median was ${pct(confirmed.stats.median)}.`
      : "";
    const market = data.market;
    $("method-market").textContent =
      `"Now" depends on the day it is read. Since ${date(market.since)} the IHSG is ${upDown(market.since_start)}, and it stands ` +
      `${share(-market.from_high)} below its high of ${date(market.high_date)}.`;

    if (REPO_URL) {
      $("footer-code-link").href = REPO_URL;
      $("footer-code").hidden = false;
      $("closing-code").href = REPO_URL;
      $("closing-code").hidden = false;
    }
  }

  // ---------- Light and dark ----------

  function theme() {
    const root = document.documentElement;
    const KEY = "ipo-scorecard-theme";
    const saved = () => {
      try {
        return localStorage.getItem(KEY);
      } catch (error) {
        return null;
      }
    };
    $("theme-toggle").addEventListener("click", () => {
      root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark";
      try {
        localStorage.setItem(KEY, root.dataset.theme);
      } catch (error) {
        /* The choice lasts for this visit only. */
      }
    });
    // Until the reader has chosen, the page follows the system when it changes.
    const system = window.matchMedia("(prefers-color-scheme: dark)");
    if (system.addEventListener) {
      system.addEventListener("change", (event) => {
        if (!saved()) root.dataset.theme = event.matches ? "dark" : "light";
      });
    }
  }

  /** Paper cannot be clicked, so every "Show the numbers" table is open in print. */
  function printing() {
    let opened = [];
    window.addEventListener("beforeprint", () => {
      opened = [...document.querySelectorAll("details.numbers:not([open])")];
      opened.forEach((box) => (box.open = true));
    });
    window.addEventListener("afterprint", () => {
      opened.forEach((box) => (box.open = false));
      opened = [];
    });
  }

  part("sentences", sentences);
  part("tape", tape);
  part("hero", () => IPO.heroPaths($("fig-hero"), openPanel));
  part("scorecard", board);
  part("crowd", () => ["pop", "fade", "few"].forEach((mode) => IPO.crowd($("crowd-" + mode), mode)));
  part("first year", story);
  part("limits", limits);
  part("turnover", turnover);
  part("fade", fade);
  part("highs", highs);
  part("flip", flip);
  part("debuts", debuts);
  part("skew", skew);
  part("sizes", sizes);
  part("vintages", vintages);
  part("years", years);
  part("largest", largest);
  part("pots", pots);
  part("explorer", explorer);
  part("method", method);
  part("theme", theme);
  part("print", printing);
  part("panel", panelEvents);
  part("menu", menu);
  part("motion", motion);
})();
