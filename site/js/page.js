/* The page: sentences filled from the data, the tables, the list of every IPO and the company panel. */
(function () {
  "use strict";

  const IPO = window.IPO;
  if (!IPO) return;

  const { data, summary, ipos, byTicker, horizons, days, steps, format, el, watch, tip, hideTip } = IPO;
  const { pct, points, share, rupiah, worth, money, count, date, word, upDown, list } = format;
  const coverage = data.coverage;

  // Where the code lives. Left empty until the repository is public.
  const REPO_URL = "";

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
  const OUTCOME_TEXT = {
    ceiling: "Closed at the ceiling",
    ceiling_10: "Closed at the +10% ceiling",
    up: "Rose, below the ceiling",
    flat: "Unchanged",
    down: "Fell, above the floor",
    floor: "Closed at the floor",
  };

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
    fill("span_years", coverage.by_year[0].year + " to " + coverage.by_year[coverage.by_year.length - 1].year);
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

    // Exhibit 4
    fill("fc_y1_median", pct(summary.from_first_close.year_1.median));
    fill("fc_y1_share", share(summary.from_first_close.year_1.share_up));

    // Exhibit 5
    const groups = Object.fromEntries(summary.groups.day_one.map((group) => [group.key, group]));
    const weak = ipos.filter((ipo) => ipo.group === "down" && ipo.year_1 != null);
    fill("cold_n", count(weak.length));
    fill("cold_lower", count(weak.filter((ipo) => ipo.year_1 < ipo.day_1).length));
    fill("cold_y1", upDown(groups.down.stats.year_1.median));
    fill("hot_y1", pct(groups.ceiling.stats.year_1.median));

    // Exhibit 6
    fill("skew_mean", pct(summary.skew.mean));
    fill("skew_median", pct(summary.skew.median));
    fill("skew_trim", pct(summary.skew.mean_without_best_10));
    fill("skew_doubled", count(summary.skew.doubled));
    fill("skew_halved", count(summary.skew.halved));

    // Exhibit 7
    const sizes = summary.groups.size;
    const smallest = sizes[0].stats.year_1;
    const best = sizes.filter((group) => group.stats.year_1.n >= 10)
      .sort((a, b) => b.stats.year_1.share_up - a.stats.year_1.share_up)[0];
    fill("small_n", count(smallest.n));
    fill("small_share", share(smallest.share_up));
    fill("best_size_label", best.label.startsWith("Rp") ? best.label : best.label.charAt(0).toLowerCase() + best.label.slice(1));
    fill("best_size_share", share(best.stats.year_1.share_up));

    // Exhibit 8
    const years = summary.groups.year.filter((group) => group.stats.year_1.n >= 10);
    const worst = years.slice().sort((a, b) => a.stats.year_1.median - b.stats.year_1.median).slice(0, 2)
      .map((group) => group.key).sort();
    fill("worst_years", list(worst.map(String)));
    const busiest = coverage.by_year.slice().sort((a, b) => b.listed - a.listed)[0];
    const busiestStats = summary.groups.year.find((group) => group.key === busiest.year);
    fill("busiest_year", String(busiest.year));
    fill("busiest_count", count(busiest.listed));
    fill("busiest_y1", busiestStats ? upDown(busiestStats.stats.year_1.median) : "n/a");

    // Exhibit 9
    const largest = summary.largest.map((ticker) => byTicker.get(ticker));
    const raised = largest.reduce((total, ipo) => total + ipo.raised, 0);
    fill("big_below", word(largest.filter((ipo) => ipo.latest != null && ipo.latest < 0).length, true));
    fill("big_raised", money(raised));
    fill("big_share", share(raised / coverage.raised_idr_bn));
  }

  // ---------- Ticker tape ----------

  /** Every IPO and where it stands now, running under the masthead. Decoration: the table has it all. */
  function tape() {
    const run = $("tape-run");
    const rows = ipos.filter((ipo) => ipo.latest != null).sort((a, b) => (a.listing_date < b.listing_date ? 1 : -1));
    const item = (ipo) => el("button", { type: "button", tabindex: "-1", onclick: () => openPanel(ipo.ticker) },
      el("b", { text: ipo.ticker }), el("i", { class: IPO.sideOf(ipo.latest) }), pct(ipo.latest, 0));
    run.append(...rows.map(item), ...rows.map(item));
    run.style.setProperty("--tape-time", Math.round(rows.length * 1.5) + "s");

    // The tape moves for as long as the page is open, so it can be stopped.
    const band = $("tape");
    const toggle = $("tape-toggle");
    toggle.addEventListener("click", () => {
      const paused = band.classList.toggle("paused");
      toggle.setAttribute("aria-pressed", String(paused));
      toggle.setAttribute("aria-label", paused ? "Start the moving ticker" : "Pause the moving ticker");
    });
  }

  // ---------- Hero scorecard ----------

  function board() {
    const body = document.querySelector("#board tbody");
    for (const step of steps) {
      const stats = summary.measures[step.key];
      body.append(el("tr", null,
        el("th", { scope: "row", text: step.label }),
        el("td", { title: `${stats.up} of ${stats.n} IPOs` },
          el("div", { class: "share" },
            el("div", { class: "sharebar", "aria-hidden": "true" },
              el("i", { style: { width: (stats.share_up * 100).toFixed(1) + "%" } }), el("i")),
            el("span", { text: share(stats.share_up) }))),
        el("td", { text: pct(stats.median) }),
        el("td", { class: "hide-xs", text: points(stats.median_vs_index) })));
    }
  }

  // ---------- Exhibit 1: the scroll story ----------

  /** On a wide screen the dot chart stays in place and these steps scroll past it. */
  function story() {
    const list = $("dots-story");
    const scrolly = $("dots-scrolly");
    const floor = summary.price_floor;
    const lead = {
      day_1: "closed their first day above the IPO price.",
      week_1: "were above the IPO price a week after listing.",
      month_1: "were above the IPO price a month after listing.",
      month_3: "were above the IPO price three months after listing.",
      month_6: "were above the IPO price six months after listing.",
      year_1: "were above the IPO price a year after listing.",
      latest: "are above the IPO price at the latest close.",
    };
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
        el("p", { class: "step-text", text: `of ${count(stats.n)} IPOs ${lead[step.key]}` }),
        el("p", { class: "step-text", text: more }));
      item.dataset.step = step.key;
      items.set(step.key, item);
      numbers.set(step.key, share(stats.share_up));
      list.append(item);
    }

    const active = () => getComputedStyle(list).display !== "none";
    const chart = IPO.dotField($("fig-dots"), {
      steps: $("dots-steps"),
      play: $("dots-play"),
      big: $("dots-big"),
      label: $("dots-label"),
      minor: $("dots-minor"),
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
        if (!active()) return false;
        items.get(key).scrollIntoView({ block: "center", behavior: "smooth" });
        return true;
      },
    });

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
    scrolly.classList.add("ready");
  }

  // ---------- Motion ----------

  /** The reading bar, then the motion script. Everything on the page is in place before this runs.
      The motion script (js/motion.js, GSAP) only decides how it arrives, and it may decline. */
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

    // If the motion script is missing or declines, take the "motion" mark off so nothing waits for it.
    if (!IPO.motion || !IPO.motion.start()) document.documentElement.classList.remove("motion");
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

  // ---------- Exhibits 3 to 5 ----------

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
    table.append(headRow(["Held for", "From the IPO price", "Above the IPO price", "From the first close", "Above the first close"]));
    const body = el("tbody");
    for (const step of steps) {
      const fromIpo = summary.measures[step.key];
      const fromClose = summary.from_first_close[step.key];
      body.append(el("tr", null,
        el("th", { scope: "row", text: step.label }),
        el("td", { text: pct(fromIpo.median) }),
        el("td", { text: share(fromIpo.share_up) }),
        el("td", { text: fromClose ? pct(fromClose.median) : "n/a" }),
        el("td", { text: fromClose ? share(fromClose.share_up) : "n/a" })));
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
        el("p", { class: "figure-sub", text: `${group.path_n} IPOs. ${share(stats.share_up)} above the IPO price after a year.` }),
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

  // ---------- Exhibits 6 and 7 ----------

  function skew() {
    const host = $("fig-skew");
    watch(host, (width) => IPO.skewChart(host, width, openPanel));
    const off = ipos.filter((ipo) => ipo.year_1 > 3).sort((a, b) => b.year_1 - a.year_1);
    $("note-skew").textContent = off.length
      ? "Bars stop at +300% so the rest stay readable. Above that: " + off.map((ipo) => `${ipo.ticker} ${pct(ipo.year_1, 0)}`).join(", ") + "."
      : "";
  }

  function sizes() {
    const host = $("fig-size");
    watch(host, (width) => IPO.sizeChart(host, width, openPanel));
    const floor = summary.price_floor;
    $("note-size").textContent =
      `The column of dots at 0.5\u00d7 is a price floor. Until 28 September 2026 no share could trade below ${rupiah(floor.price)} on the ` +
      `regular market. ${floor.at_floor} IPOs sat exactly at ${rupiah(floor.price)} a year after listing, ${floor.at_floor_priced_at_twice} of them ` +
      `sold at ${rupiah(floor.price * 2)}. ${floor.below_now} now trade below ${rupiah(floor.price)}.`;

    const table = $("table-size");
    table.append(headRow(["Money raised", "IPOs", "Raised in all", "Day 1 median", "Above the IPO price after 1 year", "1 year median", "Now median"]));
    const body = el("tbody");
    for (const group of summary.groups.size) {
      body.append(el("tr", null,
        el("th", { scope: "row", text: group.label }),
        el("td", { text: count(group.n) }),
        el("td", { text: money(group.raised_idr_bn) }),
        el("td", { text: pct(group.stats.day_1.median) }),
        el("td", { text: share(group.stats.year_1.share_up) }),
        el("td", { text: pct(group.stats.year_1.median) }),
        el("td", { text: pct(group.stats.latest.median) })));
    }
    table.append(body);
  }

  // ---------- Exhibit 8 ----------

  function vintages() {
    const chart = $("fig-timeline");
    watch(chart, (width) => IPO.timeline(chart, width, openPanel));

    const table = $("table-vintages");
    table.append(headRow(["Year", "IPOs cleared", ["Measured", "hide-m"], ["Raised", "hide-s"], ["Day 1 median", "hide-m"],
      "Above the IPO price after 1 year", "1 year median", ["Now median", "hide-s"], ["First year, median", "hide-s"]]));
    const most = Math.max(...coverage.by_year.map((year) => year.listed));
    const body = el("tbody");
    for (const year of coverage.by_year) {
      const group = summary.groups.year.find((item) => item.key === year.year);
      const stats = group ? group.stats : null;
      const tooEarly = !stats || !stats.year_1.n;
      body.append(el("tr", null,
        el("th", { scope: "row", text: String(year.year) }),
        el("td", null, el("span", { class: "countbar" }, el("span", { text: String(year.listed) }),
          el("i", { style: { width: ((year.listed / most) * 70).toFixed(0) + "px" } }))),
        el("td", { class: "hide-m", text: String(year.measured) }),
        el("td", { class: "hide-s", text: money(year.raised_idr_bn) }),
        el("td", { class: "hide-m", text: stats ? pct(stats.day_1.median) : "n/a" }),
        el("td", { class: tooEarly ? "muted" : null, text: tooEarly ? "too early" : share(stats.year_1.share_up) }),
        el("td", null, tooEarly ? el("span", { class: "muted", text: "too early" }) : IPO.cellBar(stats.year_1.median, 0.5)),
        el("td", { class: "hide-s" }, stats ? IPO.cellBar(stats.latest.median, 0.5) : "n/a"),
        el("td", { class: "spark hide-s" }, group && group.path ? IPO.sparkline(group.path.median) : null)));
    }
    table.append(body);
  }

  /** One card per year: how many IPOs, what they raised and where the crowd stood a year later.
      The row scrolls sideways on its own. With motion on, the scroll walks through it. */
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
    return IPO.svg("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": `Rp 100 in the median IPO of the year was worth ${worth(last)} at the end of the line.` },
      IPO.svg("line", { class: "axis", x1: 0, x2: width - 56, y1: y(1), y2: y(1) }),
      IPO.svg("path", { class: "trace", d }),
      IPO.svg("circle", { cx: x(end), cy: y(last), r: 3.6 }),
      IPO.svg("text", { x: x(end) + 9, y: y(last) + 4.5, text: worth(last) }));
  }

  function years() {
    const track = $("years-track");
    if (!track) return;
    fill("years_word", word(coverage.by_year.length, true));
    for (const year of coverage.by_year) {
      const group = summary.groups.year.find((item) => item.key === year.year);
      const stats = group ? group.stats : null;
      const full = stats && stats.year_1.n ? stats.year_1 : null;
      const ranked = ipos.filter((ipo) => ipo.year === year.year && ipo.year_1 != null).sort((a, b) => b.year_1 - a.year_1);
      const pick = (label, ipo) => el("button", { class: "year-pick", type: "button", onclick: () => openPanel(ipo.ticker) },
        el("span", { text: label }), el("b", { text: ipo.ticker }), el("span", { class: IPO.sideOf(ipo.year_1), text: pct(ipo.year_1) }));
      const side = full ? (full.share_up >= 0.5 ? "up" : "down") : "early";
      track.append(el("li", { class: "year-card " + side },
        el("p", { class: "year-num led", text: String(year.year) }),
        el("div", { class: "year-main" },
          full
            ? [el("p", { class: "year-share led", text: share(full.share_up) }),
              el("p", { class: "year-line", text: `of ${count(full.n)} IPOs were above the IPO price a year later. The median one was ${upDown(full.median)}.` })]
            : [el("p", { class: "year-share led", text: "Too early" }),
              el("p", { class: "year-line", text: "No IPO of this year has traded for a full year yet." })],
          group && group.path ? el("p", { class: "year-path" }, yearPath(group.path.median),
            el("span", { text: "The median IPO of the year: Rp 100 at the IPO price, through its first year." })) : null),
        el("div", { class: "year-facts" },
          el("p", null, el("b", { text: count(year.listed) }), " IPOs cleared by OJK"),
          el("p", null, el("b", { text: money(year.raised_idr_bn) }), " raised"),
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
      cell: (ipo) => [el("span", { class: "key " + OUTCOME_OF[ipo.day_one].swatch, title: OUTCOME_TEXT[ipo.day_one] }), pct(ipo.day_1)],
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
          keys.map((key) => el("td", { class: COLUMNS[key].cls }, COLUMNS[key].cell(ipo))));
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
    ipoTable($("table-largest"), ["who", "listed", "raised", "price", "day_1", "year_1", "latest", "spark"], rows);
  }

  function explorer() {
    const state = { query: "", year: "", group: "", size: "", key: "listing_date", dir: -1, limit: 40 };
    const table = $("table-explorer");
    const more = $("explorer-more");
    const empty = $("explorer-empty");
    const counter = $("filter-count");
    const PAGE = 40;
    const kept = new Map(); // ticker -> its row, once built

    const yearChips = ["", ...coverage.by_year.map((year) => String(year.year))].map((year) => {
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
        (!state.year || String(ipo.year) === state.year) &&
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

    render();
  }

  // ---------- Company panel ----------

  const dialog = $("detail");
  const panel = $("detail-body");
  let panelWatch = null;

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
      const labels = ipo.quiet.map((key) => horizons.find((horizon) => horizon.key === key).label.toLowerCase());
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
    if (panelWatch) panelWatch.disconnect();

    const chart = el("div", { class: "figure" });
    const returns = el("table", { class: "plain" }, headRow(["After", "From the IPO price", "vs IHSG", "From the first close"]));
    const body = el("tbody");
    for (const step of steps) {
      const value = ipo[step.key];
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
        fact("First day ended", OUTCOME_TEXT[ipo.day_one]),
        fact("Days at the ceiling", ipo.streak ? `${ipo.streak} in a row (${pct(ipo.streak_gain, 0)})` : "none"),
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
      history.replaceState(null, "", hash || location.pathname + location.search);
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
    window.addEventListener("hashchange", panelFromAddress);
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

    if (REPO_URL) {
      $("footer-code-link").href = REPO_URL;
      $("footer-code").hidden = false;
    }
  }

  // ---------- Light and dark ----------

  function theme() {
    $("theme-toggle").addEventListener("click", () => {
      const root = document.documentElement;
      const dark = root.dataset.theme
        ? root.dataset.theme === "dark"
        : window.matchMedia("(prefers-color-scheme: dark)").matches;
      root.dataset.theme = dark ? "light" : "dark";
      try {
        localStorage.setItem("ipo-scorecard-theme", root.dataset.theme);
      } catch (error) {
        /* The choice lasts for this visit only. */
      }
    });
  }

  part("sentences", sentences);
  part("tape", tape);
  part("hero", () => IPO.heroPaths($("fig-hero"), openPanel));
  part("scorecard", board);
  part("crowd", () => ["pop", "fade", "few"].forEach((mode) => IPO.crowd($("crowd-" + mode), mode)));
  part("first year", story);
  part("limits", limits);
  part("fade", fade);
  part("flip", flip);
  part("debuts", debuts);
  part("skew", skew);
  part("sizes", sizes);
  part("vintages", vintages);
  part("years", years);
  part("largest", largest);
  part("explorer", explorer);
  part("method", method);
  part("theme", theme);
  part("panel", panelEvents);
  part("motion", motion);
})();
