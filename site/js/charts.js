/* The charts. Each one takes a host element and a width, and draws an SVG at pixel size.
   Colour has one meaning everywhere: blue is above the IPO price, red is below, gray is unchanged. */
(function () {
  "use strict";

  const IPO = window.IPO;
  if (!IPO) return;

  const { data, summary, ipos, horizons, days, steps, format, sideOf, el, svg, pointerIn, showTip, hideTip, scale,
    niceTicks, dayLabel } = IPO;
  const { pct, share, worth, points, count } = format;

  let uid = 0;

  // Short names for narrow screens.
  const SHORT_LABELS = { day_1: "Day 1", week_1: "1 wk", month_1: "1 mo", month_3: "3 mo", month_6: "6 mo", year_1: "1 yr" };

  /** A bar from the baseline to its value, rounded at the value end only. */
  function barPath(x, base, end, width) {
    const radius = Math.min(4, width / 2, Math.abs(end - base));
    const dir = end < base ? -1 : 1;
    const x1 = x + width;
    return `M${x},${base} L${x},${end - dir * radius} Q${x},${end} ${x + radius},${end} ` +
      `L${x1 - radius},${end} Q${x1},${end} ${x1},${end - dir * radius} L${x1},${base} Z`;
  }

  /** Two clip regions that split a chart at one height: above the line and below it. */
  function splitAt(height, width, totalHeight) {
    const id = "split-" + (uid += 1);
    const defs = svg("defs", null,
      svg("clipPath", { id: id + "-a" }, svg("rect", { x: -20, y: -20, width: width + 40, height: height + 20 })),
      svg("clipPath", { id: id + "-b" }, svg("rect", { x: -20, y: height, width: width + 40, height: totalHeight - height + 20 })));
    return { defs, above: `url(#${id}-a)`, below: `url(#${id}-b)` };
  }

  // ---------- Exhibit 1: one dot per IPO ----------

  const DOT_PHRASES = {
    day_1: "closed their first day above the IPO price",
    week_1: "were above the IPO price a week after listing",
    month_1: "were above the IPO price a month after listing",
    month_3: "were above the IPO price three months after listing",
    month_6: "were above the IPO price six months after listing",
    year_1: "were above the IPO price a year after listing",
    latest: "are above the IPO price at the latest close",
  };

  const PLAY_STEP_MS = 1800; // how long "Play the first year" rests on each step

  function dotField(host, controls) {
    let stepKey = "day_1";
    let timer = null;
    let view = null;

    // Dots set off in order of their first-day return, so a move reads as a wave.
    const wave = new Map(ipos.slice().sort((a, b) => a.day_1 - b.day_1).map((ipo, position) => [ipo.ticker, position]));

    const buttons = steps.map((step) => {
      const button = el("button", {
        type: "button",
        "aria-pressed": "false",
        "aria-label": step.label,
        onclick: () => {
          stop();
          if (!(controls.jump && controls.jump(step.key))) show(step.key);
          say(step.key);
        },
      }, el("span", { class: "long", text: step.label }), el("span", { class: "short", text: SHORT_LABELS[step.key] || step.label }));
      controls.steps.append(button);
      return button;
    });

    function geometry(width) {
      const narrow = width < 620;
      const binPct = narrow ? 10 : 5;
      const bins = 200 / binPct;
      const gapUnits = narrow ? 0.5 : 1;
      const overUnits = narrow ? 1.7 : 3;
      const bw = width / (bins + gapUnits + overUnits);
      const overLeft = (bins + gapUnits) * bw;

      // Wide screens centre each 5% bin on a multiple of five, so the +25% and +35% ceilings
      // each fall in the middle of one bin. Narrow screens use 10% bins that start on a multiple of ten.
      const binOf = (value) => {
        const p = value * 100;
        if (p >= 100) return bins;
        const slot = narrow ? Math.floor(p / binPct + 1e-9) : Math.round(p / binPct);
        return Math.max(0, Math.min(bins - 1, slot + bins / 2));
      };
      const xOf = (p) => ((p + 100) / binPct + (narrow ? 0 : 0.5)) * bw;

      // The largest dot that keeps the tallest tower of any step inside the height on offer.
      const tallest = narrow ? Math.max(150, Math.min(250, window.innerHeight - 400)) : Math.max(150, Math.min(440, window.innerHeight - 420));
      const tallies = steps.map((step) => {
        const counts = new Array(bins + 1).fill(0);
        for (const ipo of ipos) if (ipo[step.key] != null) counts[binOf(ipo[step.key])] += 1;
        return counts;
      });
      let pitch = 4;
      let cols = 1;
      let overCols = 1;
      let rows = 1;
      for (let candidate = 11; candidate >= 4; candidate -= 0.25) {
        pitch = candidate;
        cols = Math.max(1, Math.floor((bw - 2) / pitch));
        overCols = Math.max(1, Math.floor((overUnits * bw - 2) / pitch));
        rows = 1;
        for (const counts of tallies) {
          counts.forEach((count, slot) => {
            rows = Math.max(rows, Math.ceil(count / (slot === bins ? overCols : cols)));
          });
        }
        if (rows * pitch <= tallest) break;
      }

      const top = 32;
      const baseY = top + rows * pitch + 2;
      const binLeft = (slot) => (slot === bins ? overLeft + (overUnits * bw - overCols * pitch) : slot * bw + (bw - cols * pitch) / 2);

      /** Where every dot sits for one point in time. Dots stack from the baseline, lowest return first. */
      function place(key) {
        const groups = Array.from({ length: bins + 1 }, () => []);
        for (const ipo of ipos) if (ipo[key] != null) groups[binOf(ipo[key])].push(ipo);
        const spots = new Map();
        groups.forEach((group, slot) => {
          group.sort((a, b) => a[key] - b[key] || (a.ticker < b.ticker ? -1 : 1));
          const perRow = slot === bins ? overCols : cols;
          const left = binLeft(slot);
          group.forEach((ipo, index) => {
            spots.set(ipo.ticker, {
              x: left + (index % perRow) * pitch + pitch / 2,
              y: baseY - Math.floor(index / perRow) * pitch - pitch / 2 - 1,
            });
          });
        });
        const stackRows = groups.map((group, slot) => Math.ceil(group.length / (slot === bins ? overCols : cols)));
        return { spots, stackRows };
      }

      return { narrow, bins, bw, overLeft, binOf, xOf, pitch, cols, top, baseY, height: baseY + 30, binLeft, place };
    }

    function draw(width) {
      const g = geometry(width);
      const node = svg("svg", {
        width,
        height: g.height,
        viewBox: `0 0 ${width} ${g.height}`,
        role: "img",
        class: "still",
        "aria-label": "Dot chart of returns from the IPO price. Each dot is one IPO. The figures above the chart and the table at the top of the page carry the same numbers.",
      });
      const mainEnd = g.bins * g.bw;

      // Axis: a broken baseline, with everything from +100% up gathered in one block on the right.
      node.append(
        svg("line", { class: "axis", x1: 0, x2: mainEnd, y1: g.baseY, y2: g.baseY }),
        svg("line", { class: "axis", x1: g.overLeft, x2: width, y1: g.baseY, y2: g.baseY }),
        svg("line", { class: "baseline", x1: g.xOf(0), x2: g.xOf(0), y1: g.top - 6, y2: g.baseY + 5 }));
      for (const tick of [-100, -50, 50]) {
        const x = g.xOf(tick);
        node.append(
          svg("line", { class: "axis", x1: x, x2: x, y1: g.baseY, y2: g.baseY + 4 }),
          svg("text", {
            x: tick === -100 ? 0 : x,
            y: g.baseY + 19,
            "text-anchor": tick === -100 ? "start" : "middle",
            text: pct(tick / 100, 0),
          }));
      }
      node.append(
        svg("text", { class: "strong", x: g.xOf(0), y: g.baseY + 19, "text-anchor": "middle", text: "IPO price" }),
        svg("text", { x: width, y: g.baseY + 19, "text-anchor": "end", text: g.narrow ? "+100%+" : "+100% or more" }));

      // The median, as a line behind the dots with its label above them.
      const markerText = svg("text", { class: "strong", x: 0, y: 11, "text-anchor": "middle" });
      const marker = svg("g", { class: "marker" },
        svg("line", { class: "guide", x1: 0, x2: 0, y1: 24, y2: g.baseY }),
        svg("path", { class: "ink-fill", d: "M-5,15 L5,15 L0,23 Z" }),
        markerText);
      node.append(marker);

      // Notes on the two price ceilings. They show on day one only.
      const firstDay = g.place("day_1");
      const notes = [];
      for (const band of summary.day_one.bands) {
        if (band.limit !== 0.35 && band.limit !== 0.25) continue;
        if (g.narrow && band.limit === 0.25) continue;
        const slot = g.binOf(band.limit - 0.001);
        const towerTop = g.baseY - firstDay.stackRows[slot] * g.pitch;
        const toLeft = band.limit === 0.25;
        const edge = toLeft ? slot * g.bw - 5 : (slot + 1) * g.bw + 5;
        const reach = 78;
        const from = toLeft ? edge - reach : edge;
        const covered = firstDay.stackRows.filter((count, other) =>
          other !== slot && other < g.bins && (other + 1) * g.bw > from && other * g.bw < from + reach);
        const clearY = g.baseY - Math.max(0, ...covered) * g.pitch - 8;
        const y = Math.min(towerTop + 26, clearY);
        const note = svg("g", { class: "note" },
          svg("text", { class: "strong lab", x: edge, y: y - 14, "text-anchor": toLeft ? "end" : "start", text: pct(band.limit, 0) + " ceiling" }),
          svg("text", { class: "lab", x: edge, y, "text-anchor": toLeft ? "end" : "start", text: band.at_ceiling + " IPOs" }));
        notes.push({ node: note, steps: ["day_1"] });
        node.append(note);
      }

      // A year on, the tower at -50% is the old minimum price: IPOs sold at twice the floor that fell onto it.
      const floor = summary.price_floor;
      if (floor && floor.at_floor_priced_at_twice) {
        const yearOne = g.place("year_1");
        const slot = g.binOf(-0.5);
        const centre = (slot + 0.5) * g.bw;
        const reach = g.narrow ? 110 : 250;
        const from = g.narrow ? 0 : Math.max(0, centre - reach / 2);
        const covered = yearOne.stackRows.filter((count, other) =>
          other < g.bins && (other + 1) * g.bw > from && other * g.bw < from + reach);
        const y = g.baseY - Math.max(0, ...covered) * g.pitch - 8;
        const anchor = g.narrow ? "start" : "middle";
        const x = g.narrow ? 0 : from + reach / 2;
        const note = svg("g", { class: "note" },
          svg("text", { class: "strong", x, y: y - 14, "text-anchor": anchor, text: "Stuck at " + format.rupiah(floor.price) }),
          svg("text", {
            x,
            y,
            "text-anchor": anchor,
            text: g.narrow
              ? "the old price floor"
              : `the old price floor. ${floor.at_floor_priced_at_twice} of these IPOs sold at ${format.rupiah(floor.price * 2)}`,
          }));
        notes.push({ node: note, steps: ["year_1"] });
        node.append(note);
      }

      const layer = svg("g");
      const dotNodes = new Map();
      for (const ipo of ipos) {
        const dot = svg("circle", { class: "dot", r: g.pitch / 2 - 0.6 });
        dot.style.setProperty("--i", wave.get(ipo.ticker));
        dotNodes.set(ipo.ticker, dot);
        layer.append(dot);
      }
      const ring = svg("circle", { class: "ring", r: g.pitch / 2 + 1.6, visibility: "hidden" });
      node.append(layer, ring);

      function nearest(point) {
        let best = null;
        let bestGap = Math.max(g.pitch * 1.6, 10) ** 2;
        for (const [ticker, spot] of view.spots) {
          const gap = (spot.x - point.x) ** 2 + (spot.y - point.y) ** 2;
          if (gap < bestGap) {
            bestGap = gap;
            best = { ticker, spot };
          }
        }
        return best;
      }

      node.addEventListener("pointermove", (event) => {
        const hit = nearest(pointerIn(node, event));
        if (!hit) {
          ring.setAttribute("visibility", "hidden");
          node.style.cursor = "default";
          hideTip();
          return;
        }
        const ipo = IPO.byTicker.get(hit.ticker);
        ring.setAttribute("cx", hit.spot.x);
        ring.setAttribute("cy", hit.spot.y);
        ring.setAttribute("visibility", "visible");
        node.style.cursor = "pointer";
        showTip(event, {
          title: ipo.ticker,
          sub: ipo.name,
          rows: [
            [steps.find((step) => step.key === stepKey).label, pct(ipo[stepKey])],
            ["IPO price", format.rupiah(ipo.ipo_price)],
            ["Listed", format.date(ipo.listing_date)],
          ],
        });
      });
      node.addEventListener("pointerleave", () => {
        ring.setAttribute("visibility", "hidden");
        hideTip();
      });
      node.addEventListener("click", (event) => {
        const hit = nearest(pointerIn(node, event));
        if (hit) controls.onPick(hit.ticker);
      });

      host.replaceChildren(node);
      view = { g, node, dotNodes, marker, markerText, notes, ring, width, spots: new Map() };
      apply();
      node.getBoundingClientRect();
      requestAnimationFrame(() => node.classList.remove("still"));
    }

    function apply() {
      const { g, dotNodes, marker, markerText, notes, ring, width } = view;
      const placed = g.place(stepKey);
      view.spots = placed.spots;
      ring.setAttribute("visibility", "hidden");
      for (const ipo of ipos) {
        const dot = dotNodes.get(ipo.ticker);
        const spot = placed.spots.get(ipo.ticker);
        if (!spot) {
          dot.classList.add("away");
          continue;
        }
        dot.setAttribute("class", "dot " + sideOf(ipo[stepKey]));
        dot.style.transform = `translate(${spot.x.toFixed(1)}px, ${spot.y.toFixed(1)}px)`;
      }

      const stats = summary.measures[stepKey];
      const x = stats.median >= 1 ? g.overLeft + (width - g.overLeft) / 2 : g.xOf(stats.median * 100);
      marker.style.transform = `translate(${x.toFixed(1)}px, 0px)`;
      markerText.textContent = "Median " + pct(stats.median);
      markerText.setAttribute("text-anchor", x < 60 ? "start" : x > width - 60 ? "end" : "middle");
      for (const note of notes) note.node.style.opacity = note.steps.includes(stepKey) ? 1 : 0;

      steps.forEach((step, index) => buttons[index].setAttribute("aria-pressed", String(step.key === stepKey)));
      controls.big.textContent = share(stats.share_up);
      controls.label.textContent = `of ${stats.n} IPOs ${DOT_PHRASES[stepKey]}.`;
      controls.minor.replaceChildren(
        el("span", null, "Median return ", el("b", { text: pct(stats.median) })),
        el("span", null, "Middle half ", el("b", { text: pct(stats.q1) + " to " + pct(stats.q3) })),
        el("span", null, "Median vs IHSG ", el("b", { text: points(stats.median_vs_index) })));
      if (controls.onStep) controls.onStep(stepKey);
    }

    function show(key) {
      stepKey = key;
      if (view) apply();
    }

    /** For a screen reader: the figure for one step, spoken when the reader chose it. The chart also
        changes as the page scrolls, and that must not interrupt whatever is being read. */
    function say(key) {
      if (!controls.said) return;
      const stats = summary.measures[key];
      const label = steps.find((step) => step.key === key).label;
      controls.said.textContent =
        `${label}: ${share(stats.share_up)} of ${stats.n} IPOs ${DOT_PHRASES[key]}. Median return ${pct(stats.median)}.`;
    }

    function stop() {
      if (timer) clearInterval(timer);
      timer = null;
      controls.play.querySelector("span").textContent = "Play the first year";
    }

    function play() {
      let index = 0;
      show(horizons[0].key);
      say(horizons[0].key);
      controls.play.querySelector("span").textContent = "Pause";
      timer = setInterval(() => {
        index += 1;
        show(horizons[index].key);
        say(horizons[index].key);
        if (index === horizons.length - 1) stop();
      }, PLAY_STEP_MS);
    }

    controls.play.addEventListener("click", () => (timer ? stop() : play()));
    IPO.watch(host, draw);
    return {
      show(key) {
        if (key === stepKey) return;
        stop();
        show(key);
      },
    };
  }

  // ---------- Value of Rp 100 over the first year ----------

  /** A line of what Rp 100 at the IPO price became, with an optional middle-half band and index line.
      spec: { main, low, high, index, mainLabel, indexLabel, compact, height, domain, note, rightPad } */
  function pathChart(host, width, spec) {
    const compact = Boolean(spec.compact);
    const narrow = width < 520;
    const pad = {
      top: 16,
      right: spec.rightPad != null ? spec.rightPad : compact ? 52 : narrow ? 76 : 108,
      bottom: 26,
      left: compact ? 44 : 50,
    };
    const height = spec.height || (compact ? 200 : narrow ? 290 : 350);
    const left = pad.left;
    const right = width - pad.right;
    const top = pad.top;
    const bottom = height - pad.bottom;
    const lead = compact ? 10 : narrow ? 14 : 24;
    const xs = [left, ...days.map((day) => left + lead + (day / 365) * (right - left - lead))];

    // Every series starts from the IPO price itself, one step before the first close.
    const withStart = (values) => (values ? [1, ...values] : null);
    const main = withStart(spec.main);
    const low = withStart(spec.low);
    const high = withStart(spec.high);
    const index = withStart(spec.index);

    const known = [main, low, high, index].filter(Boolean).flat().filter((value) => value != null);
    const range = spec.domain || [Math.min(...known), Math.max(...known)];
    const ticks = niceTicks(Math.min(range[0], 1), Math.max(range[1], 1), 4);
    const y = scale(ticks.lo, ticks.hi, bottom, top);

    const lastOf = (values) => {
      let position = values.length - 1;
      while (position > 0 && values[position] == null) position -= 1;
      return position;
    };
    const line = (values) => {
      let d = "";
      for (let position = 0; position <= lastOf(values); position++) {
        d += (position ? "L" : "M") + xs[position].toFixed(1) + "," + y(values[position]).toFixed(1);
      }
      return d;
    };

    const node = svg("svg", { width, height, viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": spec.label || "Line chart of the value of Rp 100 bought at the IPO price." });
    const split = splitAt(y(1), width, height);
    node.append(split.defs);

    for (const tick of ticks.ticks) {
      const isStart = Math.abs(tick - 1) < 1e-9;
      node.append(
        svg("line", { class: isStart ? "baseline" : "grid", x1: left, x2: right, y1: y(tick), y2: y(tick) }),
        svg("text", { class: isStart ? "strong" : null, x: left - 8, y: y(tick) + 4, "text-anchor": "end", text: worth(tick) }));
    }

    const xLabels = compact || width < 520
      ? [[0, "IPO", "start"], [days.indexOf(182) + 1, "6 months", "middle"], [xs.length - 1, "1 year", "end"]]
      : width < 640
        ? [[0, "IPO", "start"], [days.indexOf(91) + 1, "3 months", "middle"], [days.indexOf(182) + 1, "6 months", "middle"],
          [xs.length - 1, "1 year", "end"]]
        : [[0, "IPO price", "start"], [days.indexOf(30) + 1, "1 month", "middle"], [days.indexOf(91) + 1, "3 months", "middle"],
          [days.indexOf(182) + 1, "6 months", "middle"], [xs.length - 1, "1 year", "end"]];
    for (const [position, text, anchor] of xLabels) {
      node.append(svg("text", { x: xs[position], y: bottom + 18, "text-anchor": anchor, text }));
    }

    if (low && high) {
      const end = Math.min(lastOf(low), lastOf(high));
      let d = "";
      for (let position = 0; position <= end; position++) d += (position ? "L" : "M") + xs[position].toFixed(1) + "," + y(high[position]).toFixed(1);
      for (let position = end; position >= 0; position--) d += "L" + xs[position].toFixed(1) + "," + y(low[position]).toFixed(1);
      node.append(svg("path", { class: "band", d: d + "Z" }));
    }
    const mainEnd = lastOf(main);
    let gap = "M" + xs[0].toFixed(1) + "," + y(1).toFixed(1);
    for (let position = 0; position <= mainEnd; position++) gap += "L" + xs[position].toFixed(1) + "," + y(main[position]).toFixed(1);
    gap += "L" + xs[mainEnd].toFixed(1) + "," + y(1).toFixed(1) + "Z";
    node.append(
      svg("path", { class: "area up", d: gap, "clip-path": split.above }),
      svg("path", { class: "area down", d: gap, "clip-path": split.below }));
    if (index) node.append(svg("path", { class: "line index", d: line(index) }));
    node.append(
      svg("path", { class: "line up", d: line(main), "clip-path": split.above }),
      svg("path", { class: "line down", d: line(main), "clip-path": split.below }));

    // Labels at the end of each line, pushed apart when they would touch.
    const ends = [];
    ends.push({ x: xs[mainEnd], y: y(main[mainEnd]), value: main[mainEnd], name: spec.mainLabel, cls: sideOf(main[mainEnd] - 1) });
    if (index && spec.indexLabel) {
      const indexEnd = lastOf(index);
      ends.push({ x: xs[indexEnd], y: y(index[indexEnd]), value: index[indexEnd], name: spec.indexLabel, cls: "index-dot" });
    }
    ends.sort((a, b) => a.y - b.y);
    ends.forEach((end) => (end.labelY = end.y));
    const room = compact ? 16 : 30;
    if (ends.length === 2 && ends[1].y - ends[0].y < room) {
      const middle = (ends[0].y + ends[1].y) / 2;
      ends[0].labelY = middle - room / 2;
      ends[1].labelY = middle + room / 2;
    }
    const endMarks = svg("g", { class: "ends" });
    for (const end of ends) {
      endMarks.append(
        svg("circle", { class: end.cls + " halo", cx: end.x, cy: end.y, r: 4 }),
        svg("text", { class: "strong", x: end.x + 9, y: end.labelY + 4, text: worth(end.value) }));
      if (!compact && end.name) endMarks.append(svg("text", { x: end.x + 9, y: end.labelY + 18, text: end.name }));
    }
    node.append(endMarks);

    if (spec.note) {
      node.append(svg("g", { class: "first-close" },
        svg("circle", { class: sideOf(main[1] - 1) + " halo", cx: xs[1], cy: y(main[1]), r: 4 }),
        svg("text", { class: "strong val", x: xs[1] + 9, y: y(main[1]) - 10, text: "First close " + worth(main[1]) })));
    }

    // Hover: a crosshair that snaps to the nearest measured day.
    const cross = svg("line", { class: "crosshair", y1: top, y2: bottom, visibility: "hidden" });
    const hoverMain = svg("circle", { class: "ink-fill halo", r: 4, visibility: "hidden" });
    const hit = svg("rect", { class: "hit", x: left, y: top, width: Math.max(0, width - left), height: bottom - top });
    hit.addEventListener("pointermove", (event) => {
      const px = pointerIn(node, event).x;
      let position = 0;
      for (let other = 1; other <= mainEnd; other++) if (Math.abs(xs[other] - px) < Math.abs(xs[position] - px)) position = other;
      cross.setAttribute("x1", xs[position]);
      cross.setAttribute("x2", xs[position]);
      cross.setAttribute("visibility", "visible");
      hoverMain.setAttribute("cx", xs[position]);
      hoverMain.setAttribute("cy", y(main[position]));
      hoverMain.setAttribute("visibility", "visible");
      const rows = [[spec.mainLabel || "Median", worth(main[position])]];
      if (low && high && low[position] != null) rows.push(["Middle half", worth(low[position]) + " to " + worth(high[position])]);
      if (index && index[position] != null) rows.push([spec.indexLabel || "IHSG", worth(index[position])]);
      showTip(event, { title: position === 0 ? "At the IPO price" : dayLabel(days[position - 1]), rows });
    });
    hit.addEventListener("pointerleave", () => {
      cross.setAttribute("visibility", "hidden");
      hoverMain.setAttribute("visibility", "hidden");
      hideTip();
    });
    node.append(cross, hoverMain, hit);
    host.replaceChildren(node);
  }

  /** A small first-year line for a table cell. Each one has its own vertical scale. */
  function sparkline(values) {
    const width = 96;
    const height = 26;
    const series = [1, ...(values || [])];
    let end = series.length - 1;
    while (end > 0 && series[end] == null) end -= 1;
    const node = svg("svg", { viewBox: `0 0 ${width} ${height}`, "aria-hidden": "true" });
    if (end < 1) return node;
    const shown = series.slice(0, end + 1);
    const lo = Math.min(...shown);
    const hi = Math.max(...shown);
    const y = scale(lo, hi === lo ? lo + 1 : hi, height - 3, 3);
    const x = (position) => (position === 0 ? 2 : 6 + (days[position - 1] / 365) * (width - 10));
    let d = "";
    shown.forEach((value, position) => (d += (position ? "L" : "M") + x(position).toFixed(1) + "," + y(value).toFixed(1)));
    const split = splitAt(y(1), width, height);
    node.append(
      split.defs,
      svg("line", { class: "axis", x1: 0, x2: width, y1: y(1), y2: y(1) }),
      svg("path", { class: "line up thin", d, "clip-path": split.above }),
      svg("path", { class: "line down thin", d, "clip-path": split.below }),
      svg("circle", { class: sideOf(shown[end] - 1), cx: x(end), cy: y(shown[end]), r: 2.2 }));
    return node;
  }

  // ---------- Exhibit 5: bought at the IPO price, at the first close, or once the ceiling let go ----------

  /** A diamond centred on a point. */
  function diamond(cx, cy, half) {
    return `M${cx},${cy - half} L${cx + half},${cy} L${cx},${cy + half} L${cx - half},${cy} Z`;
  }

  function flipChart(host, width) {
    const narrow = width < 620;
    const pad = { top: 22, right: 10, bottom: 30, left: 46 };
    const height = narrow ? 320 : 360;
    const left = pad.left;
    const right = width - pad.right;
    const top = pad.top;
    const bottom = height - pad.bottom;

    // Three medians for each wait. The last two start after day one, so day one has only the first.
    const columns = horizons.map((horizon, position) => {
      const close = position ? summary.from_first_close[horizon.key] : null;
      const free = position ? summary.free_close.measures[horizon.key] : null;
      return { horizon, ipo: summary.measures[horizon.key], close, free };
    });
    const every = columns.flatMap((column) => [column.ipo, column.close, column.free])
      .filter(Boolean).map((stats) => stats.median);
    const ticks = niceTicks(Math.min(...every, 0) - 0.05, Math.max(...every, 0) + 0.05, 5);
    const y = scale(ticks.lo, ticks.hi, bottom, top);
    const span = (right - left) / columns.length;
    const x = (position) => left + (position + 0.5) * span;

    const node = svg("svg", { width, height, viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": "Median return by holding period, for shares bought at the IPO price, at the first close, and at the first close below the ceiling. The table below has the same numbers." });
    for (const tick of ticks.ticks) {
      const isZero = Math.abs(tick) < 1e-9;
      node.append(
        svg("line", { class: isZero ? "baseline" : "grid", x1: left, x2: right, y1: y(tick), y2: y(tick) }),
        svg("text", { class: isZero ? "strong" : null, x: left - 8, y: y(tick) + 4, "text-anchor": "end", text: isZero ? "0" : pct(tick, 0) }));
    }

    columns.forEach((column, position) => {
      const { horizon } = column;
      const a = column.ipo.median;
      const cx = x(position);
      const heights = [column.ipo, column.close, column.free].filter(Boolean).map((stats) => y(stats.median));
      const upper = Math.min(...heights);
      const lower = Math.max(...heights);
      const marks = svg("g", { class: "col" },
        svg("text", { x: cx, y: bottom + 19, "text-anchor": "middle", text: narrow ? SHORT_LABELS[horizon.key] : horizon.label }),
        svg("line", { class: "guide", x1: cx, x2: cx, y1: upper, y2: lower }));
      if (column.close) marks.append(svg("circle", { class: "hollow " + sideOf(column.close.median), cx, cy: y(column.close.median), r: 5.5 }));
      if (column.free) marks.append(svg("path", { class: "diamond " + sideOf(column.free.median) + " halo", d: diamond(cx, y(column.free.median), 6.5) }));
      marks.append(svg("circle", { class: sideOf(a) + " halo", cx, cy: y(a), r: 6.5 }));

      // The IPO-price figure sits beside its dot when it is the upper mark, clear of the zero line.
      let aboveY = y(a) - 13;
      if (Math.abs(aboveY - 4 - y(0)) < 11) aboveY = Math.min(aboveY, y(0) - 8);
      const ipoOnTop = y(a) <= upper + 0.5;
      marks.append(svg("text", { class: "strong val", x: cx, y: ipoOnTop ? aboveY : y(a) + 22, "text-anchor": "middle", text: pct(a) }));
      if (column.free) {
        const c = column.free.median;
        const b = column.close.median;
        if (narrow) {
          // One figure under the column: the lower of the two late buyers.
          marks.append(svg("text", { class: "val", x: cx, y: lower + 21, "text-anchor": "middle", text: pct(Math.min(b, c)) }));
        } else {
          // A figure that would sit on the zero line is lifted clear of it.
          const beside = (value) => y(value) + (Math.abs(y(value) - y(0)) < 9 ? -6 : 4);
          marks.append(
            svg("text", { class: "val", x: cx - 13, y: beside(b), "text-anchor": "end", text: pct(b) }),
            svg("text", { class: "val", x: cx + 13, y: beside(c), "text-anchor": "start", text: pct(c) }));
        }
      }
      node.append(marks);

      const hit = svg("rect", { class: "hit", x: left + position * span, y: top, width: span, height: bottom - top });
      hit.addEventListener("pointermove", (event) => {
        const rows = [["From the IPO price", pct(a)], ["Above the IPO price", share(column.ipo.share_up)]];
        if (column.close) rows.push(["From the first close", pct(column.close.median)], ["Above the first close", share(column.close.share_up)]);
        if (column.free) rows.push(["From the first close below the ceiling", pct(column.free.median)], ["Above it", share(column.free.share_up)]);
        showTip(event, { title: horizon.label, rows });
      });
      hit.addEventListener("pointerleave", hideTip);
      node.append(hit);
    });
    host.replaceChildren(node);
  }

  // ---------- Exhibit 4: when the best close of the first year came ----------

  const YEAR_DAYS = 365;
  const HIGH_TICKS = [[0, "Day 1"], [30, "1 month"], [91, "3 months"], [182, "6 months"], [273, "9 months"], [365, "1 year"]];

  /** One dot per IPO, stacked in the week its highest close of the first year came.
      Blue dots ended the year above the IPO price, red at or below. */
  function highChart(host, width, onPick) {
    const narrow = width < 620;
    const binDays = narrow ? 14 : 7;
    const members = ipos.filter((ipo) => ipo.year_1 != null && ipo.year_high_day != null);
    if (!members.length) return;
    const bins = Math.ceil((YEAR_DAYS + 1) / binDays);
    const left = 2;
    const right = width - 2;
    const bw = (right - left) / bins;
    const groups = Array.from({ length: bins }, () => []);
    for (const ipo of members) groups[Math.min(bins - 1, Math.floor(ipo.year_high_day / binDays))].push(ipo);
    const tallest = Math.max(...groups.map((group) => group.length));

    // The largest dot that keeps the first tower inside the height on offer.
    const room = narrow ? 220 : 250;
    let pitch = 3.5;
    let cols = 1;
    for (let candidate = 9; candidate >= 3.5; candidate -= 0.25) {
      pitch = candidate;
      cols = Math.max(1, Math.floor((bw - 1.5) / pitch));
      if (Math.ceil(tallest / cols) * pitch <= room) break;
    }
    const top = 40;
    const baseY = top + Math.ceil(tallest / cols) * pitch + 3;
    const height = baseY + 28;
    const x = (day) => left + (day / binDays) * bw;

    const node = svg("svg", {
      width,
      height,
      viewBox: `0 0 ${width} ${height}`,
      role: "img",
      "aria-label": `Dot chart of ${members.length} IPOs by the day their highest close of the first year came. ` +
        `${groups[0].length} peaked in the first ${narrow ? "two weeks" : "week"}. The sentence above the chart has the main numbers.`,
    });
    node.append(svg("line", { class: "axis", x1: left, x2: right, y1: baseY, y2: baseY }));
    for (const [day, text] of HIGH_TICKS) {
      if (narrow && (day === 30 || day === 273)) continue;
      const at = x(day);
      node.append(
        svg("line", { class: "axis", x1: at, x2: at, y1: baseY, y2: baseY + 4 }),
        svg("text", { x: at, y: baseY + 19, "text-anchor": day === 0 ? "start" : day === YEAR_DAYS ? "end" : "middle", text }));
    }

    // The median: half of the IPOs had made their high by this day.
    const half = summary.high.median_day;
    const halfX = x(half);
    node.append(svg("g", { class: "marker" },
      svg("line", { class: "guide", x1: halfX, x2: halfX, y1: 24, y2: baseY }),
      svg("path", { class: "ink-fill", d: `M${halfX - 5},15 L${halfX + 5},15 L${halfX},23 Z` }),
      svg("text", { class: "strong", x: halfX + 9, y: 21, text: `Half had peaked by day ${Math.round(half)}` })));

    const all = [];
    const layer = svg("g", { class: "dots" });
    groups.forEach((group, slot) => {
      // Winners at the foot of each tower, so the blue share can be read across the year.
      group.sort((a, b) => b.year_1 - a.year_1 || (a.ticker < b.ticker ? -1 : 1));
      const start = left + slot * bw + (bw - cols * pitch) / 2;
      group.forEach((ipo, position) => {
        const cx = start + (position % cols) * pitch + pitch / 2;
        const cy = baseY - Math.floor(position / cols) * pitch - pitch / 2 - 1;
        layer.append(svg("circle", { class: sideOf(ipo.year_1) === "up" ? "up" : "down", cx: cx.toFixed(1), cy: cy.toFixed(1), r: (pitch / 2 - 0.5).toFixed(2) }));
        all.push({ ipo, x: cx, y: cy });
      });
    });
    node.append(layer);

    // The first tower, in words. It stands to the right of the median line, level with the tower's head.
    const dayOne = members.filter((ipo) => ipo.year_high_day === 0).length;
    const noteX = Math.max(left + bw + 10, halfX + 12);
    const noteY = top + 22;
    node.append(svg("g", { class: "note" },
      svg("text", { class: "strong val", x: noteX, y: noteY, text: `${count(groups[0].length)} IPOs` }),
      svg("text", { class: "val", x: noteX, y: noteY + 16, text: narrow ? "peaked in two weeks," : "peaked in the first week," }),
      svg("text", { class: "val", x: noteX, y: noteY + 32, text: `${count(dayOne)} of them on day one` })));

    const ring = svg("circle", { class: "ring", r: pitch / 2 + 1.8, visibility: "hidden" });
    node.append(ring);
    const nearest = (event) => {
      const point = pointerIn(node, event);
      let best = null;
      let bestGap = Math.max(pitch * 1.6, 10) ** 2;
      for (const item of all) {
        const gap = (item.x - point.x) ** 2 + (item.y - point.y) ** 2;
        if (gap < bestGap) {
          bestGap = gap;
          best = item;
        }
      }
      return best;
    };
    node.addEventListener("pointermove", (event) => {
      const hit = nearest(event);
      if (!hit) {
        ring.setAttribute("visibility", "hidden");
        node.style.cursor = "default";
        hideTip();
        return;
      }
      ring.setAttribute("cx", hit.x);
      ring.setAttribute("cy", hit.y);
      ring.setAttribute("visibility", "visible");
      node.style.cursor = "pointer";
      showTip(event, {
        title: hit.ipo.ticker,
        sub: hit.ipo.name,
        rows: [
          ["Highest close", pct(hit.ipo.year_high)],
          ["Reached", hit.ipo.year_high_day === 0 ? "on day one" : "day " + count(hit.ipo.year_high_day)],
          ["After 1 year", pct(hit.ipo.year_1)],
        ],
      });
    });
    node.addEventListener("pointerleave", () => {
      ring.setAttribute("visibility", "hidden");
      hideTip();
    });
    node.addEventListener("click", (event) => {
      const hit = nearest(event);
      if (hit) onPick(hit.ipo.ticker);
    });
    host.replaceChildren(node);
  }

  /** Twelve bars: the value traded on a typical day in each month after listing, for the median IPO. */
  function monthBars(host, width) {
    const liquidity = summary.liquidity;
    const values = liquidity.median_idr_bn;
    if (!values || !values.length) return;
    const narrow = width < 560;
    const pad = { top: 26, right: 6, bottom: 40, left: narrow ? 44 : 60 };
    const height = narrow ? 220 : 250;
    const left = pad.left;
    const right = width - pad.right;
    const top = pad.top;
    const bottom = height - pad.bottom;
    const ticks = niceTicks(0, Math.max(...values), 4);
    const y = scale(0, ticks.hi, bottom, top);
    const step = (right - left) / values.length;
    const barWidth = Math.min(step - 2, Math.max(10, step * 0.72));
    const amount = format.money;

    const node = svg("svg", { width, height, viewBox: `0 0 ${width} ${height}`, role: "img",
      "aria-label": `Bar chart: the value of shares traded on a typical day falls from ${amount(values[0])} in the first month after listing to ${amount(values[values.length - 1])} in month ${values.length}.` });
    for (const tick of ticks.ticks) {
      node.append(
        svg("line", { class: tick === 0 ? "axis" : "grid", x1: left, x2: right, y1: y(tick), y2: y(tick) }),
        svg("text", { x: left - 8, y: y(tick) + 4, "text-anchor": "end", text: tick === 0 ? "0" : narrow ? String(tick) : "Rp " + tick + " bn" }));
    }
    const hover = svg("rect", { class: "hover-col", y: top, width: step, height: bottom - top, visibility: "hidden" });
    node.append(hover);
    values.forEach((value, position) => {
      const x = left + position * step + (step - barWidth) / 2;
      node.append(svg("path", { class: "bar-plain", d: barPath(x, y(0), y(value), barWidth) }));
      // The first, the middle and the last bar carry their figure. The rest are in the hover.
      if (position === 0 || position === values.length - 1 || (!narrow && position === Math.floor(values.length / 2) - 1)) {
        // On a narrow chart the end figures are wider than their bars, so each keeps to its own side.
        const first = position === 0;
        node.append(svg("text", {
          class: "strong val",
          x: !narrow ? x + barWidth / 2 : first ? x : x + barWidth,
          y: y(value) - 7,
          "text-anchor": !narrow ? "middle" : first ? "start" : "end",
          text: amount(value),
        }));
      }
      node.append(svg("text", { x: x + barWidth / 2, y: bottom + 17, "text-anchor": "middle", text: String(position + 1) }));
      const hit = svg("rect", { class: "hit", x: left + position * step, y: top, width: step, height: bottom - top });
      hit.addEventListener("pointermove", (event) => {
        hover.setAttribute("x", left + position * step);
        hover.setAttribute("visibility", "visible");
        showTip(event, {
          title: "Month " + (position + 1) + " after listing",
          rows: [
            ["Traded on a typical day", amount(value)],
            ["IPOs trading under " + amount(liquidity.thin_idr_bn), count(liquidity.thin[position]) + " of " + count(liquidity.n)],
          ],
        });
      });
      hit.addEventListener("pointerleave", () => {
        hover.setAttribute("visibility", "hidden");
        hideTip();
      });
      node.append(hit);
    });
    node.append(svg("text", { x: left, y: height - 6, text: (narrow ? "Month after listing. Rp bn a day." : "Month after listing") }));
    host.replaceChildren(node);
  }

  // ---------- Exhibit 7: every one-year return, sorted ----------

  const SKEW_CAP = 3;

  function skewChart(host, width, onPick) {
    const rows = ipos.filter((ipo) => ipo.year_1 != null).sort((a, b) => a.year_1 - b.year_1);
    const narrow = width < 560;
    const pad = { top: 30, right: 4, bottom: 10, left: 46 };
    const height = narrow ? 280 : 340;
    const left = pad.left;
    const right = width - pad.right;
    const top = pad.top;
    const bottom = height - pad.bottom;
    const y = scale(-1, SKEW_CAP, bottom, top);
    const step = (right - left) / rows.length;
    const barWidth = Math.max(1, step - (step >= 3 ? 1 : 0.4));

    const node = svg("svg", { width, height, viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": "Bar chart of one-year returns, one bar per IPO, sorted from worst to best. The table of all IPOs below has every number." });
    for (const tick of [-1, 0, 1, 2, 3]) {
      node.append(
        svg("line", { class: tick === 0 ? "baseline" : "grid", x1: left, x2: right, y1: y(tick), y2: y(tick) }),
        svg("text", { class: tick === 0 ? "strong" : null, x: left - 8, y: y(tick) + 4, "text-anchor": "end", text: tick === 0 ? "0" : pct(tick, 0) }));
    }

    const hover = svg("rect", { class: "hover-col", y: top, width: Math.max(step, 3), height: bottom - top, visibility: "hidden" });
    node.append(hover);
    let offScale = 0;
    rows.forEach((ipo, position) => {
      const value = Math.min(ipo.year_1, SKEW_CAP);
      const x = left + position * step + (step - barWidth) / 2;
      if (value !== 0) node.append(svg("path", { class: sideOf(value), d: barPath(x, y(0), y(value), barWidth) }));
      if (ipo.year_1 > SKEW_CAP) {
        offScale += 1;
        node.append(svg("rect", { class: "up off", x, y: top - 8, width: barWidth, height: 5, rx: Math.min(2, barWidth / 2) }));
      }
    });

    // The mean and the median. Each label sits where there are no bars.
    const skew = summary.skew;
    node.append(
      svg("line", { class: "guide", x1: left, x2: right, y1: y(skew.mean), y2: y(skew.mean) }),
      svg("text", { class: "strong ref", x: left + 6, y: y(skew.mean) - 7, text: "Average " + pct(skew.mean) }),
      svg("line", { class: "guide", x1: left, x2: right, y1: y(skew.median), y2: y(skew.median) }),
      svg("text", { class: "strong ref", x: right - 6, y: y(skew.median) + 16, "text-anchor": "end", text: "Median " + pct(skew.median) }));
    if (offScale) {
      node.append(svg("text", { class: "ref", x: right - offScale * step - 8, y: top - 3, "text-anchor": "end", text: offScale + " run off the top" }));
    }

    const hit = svg("rect", { class: "hit", x: left, y: top - 10, width: right - left, height: bottom - top + 10 });
    const pick = (event) => rows[Math.max(0, Math.min(rows.length - 1, Math.floor((pointerIn(node, event).x - left) / step)))];
    hit.addEventListener("pointermove", (event) => {
      const ipo = pick(event);
      hover.setAttribute("x", left + rows.indexOf(ipo) * step + (step - Math.max(step, 3)) / 2);
      hover.setAttribute("visibility", "visible");
      showTip(event, {
        title: ipo.ticker,
        sub: ipo.name,
        rows: [["After 1 year", pct(ipo.year_1)], ["Rank", rows.indexOf(ipo) + 1 + " of " + rows.length]],
      });
    });
    hit.addEventListener("pointerleave", () => {
      hover.setAttribute("visibility", "hidden");
      hideTip();
    });
    hit.addEventListener("click", (event) => onPick(pick(event).ticker));
    hit.style.cursor = "pointer";
    node.append(hit);
    host.replaceChildren(node);
  }

  // ---------- Exhibit 8: one-year value by deal size, or by the IPO price ----------

  const SIZE_WAYS = {
    size: { field: "size", name: "money raised", row: (ipo) => ["Raised", format.money(ipo.raised)] },
    price: { field: "band", name: "the IPO price", row: (ipo) => ["IPO price", format.rupiah(ipo.ipo_price)] },
  };

  function sizeChart(host, width, onPick, by) {
    const way = SIZE_WAYS[by] || SIZE_WAYS.size;
    const groupsShown = summary.groups[by] || summary.groups.size;
    const narrow = width < 560;
    const left = 4;
    const right = width - 4;
    const values = ipos.filter((ipo) => ipo.year_1 != null).map((ipo) => 1 + ipo.year_1);
    const lo = Math.min(0.09, Math.min(...values) * 0.9);
    const hi = Math.max(34, Math.max(...values) * 1.08);
    const x = (value) => left + ((Math.log(Math.min(hi, Math.max(lo, value))) - Math.log(lo)) / (Math.log(hi) - Math.log(lo))) * (right - left);
    const radius = narrow ? 2.4 : 2.9;
    const gap = radius * 2 + 0.9;

    // Lay out each row as a swarm: dots at the same value step away from the centre line.
    let cursor = 6;
    const bands = groupsShown.map((group) => {
      const dots = ipos
        .filter((ipo) => ipo[way.field] === group.key && ipo.year_1 != null)
        .map((ipo) => ({ ipo, x: x(1 + ipo.year_1), dy: 0 }))
        .sort((a, b) => a.x - b.x);
      const placed = [];
      for (const dot of dots) {
        for (let attempt = 0; attempt < 80; attempt++) {
          dot.dy = attempt === 0 ? 0 : (attempt % 2 ? 1 : -1) * Math.ceil(attempt / 2) * gap * 0.92;
          const clash = placed.some((other) => Math.abs(other.x - dot.x) < gap && Math.hypot(other.x - dot.x, other.dy - dot.dy) < gap);
          if (!clash) break;
        }
        placed.push(dot);
      }
      const half = Math.max(12, ...dots.map((dot) => Math.abs(dot.dy) + radius + 2));
      const band = { group, dots, labelY: cursor + 12, centre: cursor + 24 + half, half };
      cursor = band.centre + half + 16;
      return band;
    });
    const axisY = cursor - 6;
    const height = axisY + 26;

    const node = svg("svg", { width, height, viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": `Each IPO's value after one year as a multiple of its IPO price, in rows by ${way.name}. The table below has the group numbers.` });
    const tickValues = (narrow ? [0.1, 0.25, 1, 4, 16] : [0.1, 0.25, 0.5, 1, 2, 4, 8, 16, 32]).filter((value) => value >= lo && value <= hi);
    for (const value of tickValues) {
      const isStart = value === 1;
      node.append(
        svg("line", { class: isStart ? "baseline" : "grid", x1: x(value), x2: x(value), y1: 0, y2: axisY }),
        svg("text", {
          class: isStart ? "strong" : null,
          x: x(value),
          y: axisY + 17,
          "text-anchor": "middle",
          text: isStart ? "IPO price" : value + "×",
        }));
    }

    const all = [];
    for (const band of bands) {
      const stats = band.group.stats.year_1;
      const facts = !stats.n ? "no IPO has traded a year yet"
        : narrow ? `${share(stats.share_up)} above, median ${pct(stats.median)}`
          : `${stats.n} IPOs, ${share(stats.share_up)} above, median ${pct(stats.median)}`;
      const label = svg("text", { class: "lab val", x: left, y: band.labelY },
        svg("tspan", { class: "strong", text: band.group.label }),
        svg("tspan", { dx: 10, text: facts }));
      node.append(label);
      for (const dot of band.dots) {
        const cy = band.centre + dot.dy;
        node.append(svg("circle", { class: sideOf(dot.ipo.year_1), cx: dot.x, cy, r: radius }));
        all.push({ ipo: dot.ipo, x: dot.x, y: cy });
      }
      if (stats.n) {
        const mx = x(1 + stats.median);
        node.append(svg("line", { class: "median-tick", x1: mx, x2: mx, y1: band.centre - band.half, y2: band.centre + band.half }));
      }
    }

    const ring = svg("circle", { class: "ring", r: radius + 2.2, visibility: "hidden" });
    node.append(ring);
    const nearest = (event) => {
      const point = pointerIn(node, event);
      let best = null;
      let bestGap = 12 ** 2;
      for (const item of all) {
        const distance = (item.x - point.x) ** 2 + (item.y - point.y) ** 2;
        if (distance < bestGap) {
          bestGap = distance;
          best = item;
        }
      }
      return best;
    };
    node.addEventListener("pointermove", (event) => {
      const hit = nearest(event);
      if (!hit) {
        ring.setAttribute("visibility", "hidden");
        node.style.cursor = "default";
        hideTip();
        return;
      }
      ring.setAttribute("cx", hit.x);
      ring.setAttribute("cy", hit.y);
      ring.setAttribute("visibility", "visible");
      node.style.cursor = "pointer";
      showTip(event, {
        title: hit.ipo.ticker,
        sub: hit.ipo.name,
        rows: [["After 1 year", pct(hit.ipo.year_1)], way.row(hit.ipo)],
      });
    });
    node.addEventListener("pointerleave", () => {
      ring.setAttribute("visibility", "hidden");
      hideTip();
    });
    node.addEventListener("click", (event) => {
      const hit = nearest(event);
      if (hit) onPick(hit.ipo.ticker);
    });
    host.replaceChildren(node);
  }

  // ---------- Hero: every IPO's first year ----------

  const HERO_LOW = 0.2;
  const HERO_HIGH = 5;

  /** One thin line per IPO on a scale of multiples, with the median drawn over them.
      The lines sit in their own layer so the motion script can sweep them in from the left. */
  function heroPaths(host, onPick) {
    const series = ipos.filter((ipo) => ipo.path && ipo.path[0] != null);
    const median = summary.path.median;

    IPO.watch(host, (width) => {
      const narrow = width < 700;
      const height = Math.round(Math.max(narrow ? 300 : 340, Math.min(560, window.innerHeight * (narrow ? 0.44 : 0.5))));
      host.style.height = height + "px";

      // Line the chart up with the text column above it.
      const column = document.querySelector(".hero .wrap");
      const box = column.getBoundingClientRect();
      const inset = box.left - host.getBoundingClientRect().left + parseFloat(getComputedStyle(column).paddingLeft);
      const left = inset;
      const right = width - inset - (narrow ? 50 : 70);
      const top = 12;
      const bottom = height - 32;
      const lead = narrow ? 18 : 42;
      const xs = [left, ...days.map((day) => left + lead + (day / 365) * (right - left - lead))];
      // The scale ends at the floor the deepest falls are held at, so no line runs into the axis labels under the plot.
      const floor = HERO_LOW * 0.78;
      const span = Math.log(HERO_HIGH) - Math.log(floor);
      const y = (value) => {
        const held = Math.max(floor, Math.min(HERO_HIGH * 1.4, value));
        return top + ((Math.log(HERO_HIGH) - Math.log(held)) / span) * (bottom - top);
      };
      const trace = (values) => {
        let d = "M" + xs[0].toFixed(1) + "," + y(1).toFixed(1);
        for (let position = 0; position < values.length && values[position] != null; position++) {
          d += "L" + xs[position + 1].toFixed(1) + "," + y(values[position]).toFixed(1);
        }
        return d;
      };
      const clips = (name) => svg("defs", null,
        svg("clipPath", { id: name + "-a" }, svg("rect", { x: 0, y: -60, width, height: y(1) + 60 })),
        svg("clipPath", { id: name + "-b" }, svg("rect", { x: 0, y: y(1), width, height: height - y(1) + 60 })));

      const lines = svg("svg", { class: "hp-lines", width, height, viewBox: `0 0 ${width} ${height}`, "aria-hidden": "true" });
      const up = svg("g", { class: "up", "clip-path": "url(#hp-a)" });
      const down = svg("g", { class: "down", "clip-path": "url(#hp-b)" });
      const traces = new Map();
      for (const ipo of series) {
        const d = trace(ipo.path);
        traces.set(ipo.ticker, d);
        up.append(svg("path", { d }));
        down.append(svg("path", { d }));
      }
      lines.append(clips("hp"), up, down);

      const over = svg("svg", {
        class: "hp-over",
        width,
        height,
        viewBox: `0 0 ${width} ${height}`,
        role: "img",
        "aria-label": `Line chart with one line for each of ${series.length} IPOs: the value of Rp 100 bought at the IPO price over the first year. ` +
          "Most lines jump on day one and then drift below the IPO price. The scorecard below has the numbers.",
      });
      over.append(clips("hpo"));
      for (const tick of [0.25, 0.5, 2, 4]) {
        over.append(
          svg("line", { class: "grid", x1: 0, x2: width, y1: y(tick), y2: y(tick) }),
          svg("text", { class: "lab", x: width - inset, y: y(tick) - 5, "text-anchor": "end", text: pct(tick - 1, 0) }));
      }
      const xLabels = narrow
        ? [[0, "IPO", "start"], [days.indexOf(182) + 1, "6 months", "middle"], [xs.length - 1, "1 year", "end"]]
        : [[0, "IPO", "start"], [1, "Day 1", "start"], [days.indexOf(30) + 1, "1 month", "middle"], [days.indexOf(91) + 1, "3 months", "middle"],
          [days.indexOf(182) + 1, "6 months", "middle"], [xs.length - 1, "1 year", "end"]];
      for (const [position, text, anchor] of xLabels) {
        over.append(svg("text", { x: xs[position] + (text === "Day 1" ? 4 : 0), y: height - 5, "text-anchor": anchor, text }));
      }
      over.append(
        svg("line", { class: "hp-base", x1: 0, x2: width, y1: y(1), y2: y(1) }),
        // A cursor for the motion script. It stays invisible unless the first year is being replayed.
        svg("line", { class: "hp-sweep", x1: 0, x2: 0, y1: top, y2: bottom }));

      const hiUp = svg("path", { class: "hp-hi up", "clip-path": "url(#hpo-a)" });
      const hiDown = svg("path", { class: "hp-hi down", "clip-path": "url(#hpo-b)" });
      const hiHalo = svg("path", { class: "hp-halo" });
      const hiEnd = svg("text", { class: "strong lab", visibility: "hidden" });

      const end = median.length;
      const typical = svg("g", { class: "hp-typical" },
        svg("path", { class: "hp-halo", d: trace(median) }),
        svg("path", { class: "hp-median", d: trace(median) }),
        svg("circle", { class: "ink-fill halo first", cx: xs[1], cy: y(median[0]), r: 5 }),
        svg("circle", { class: "ink-fill halo last", cx: xs[end], cy: y(median[end - 1]), r: 5 }),
        svg("text", { class: "strong lab first", x: xs[1] + 10, y: y(median[0]) - 12, text: (narrow ? "" : "Median IPO: ") + worth(median[0]) + " at the first close" }),
        svg("text", { class: "strong lab last worth", x: xs[end] + 10, y: y(median[end - 1]) + 4, text: worth(median[end - 1]) }),
        svg("text", { class: "lab last", x: xs[end] + 10, y: y(median[end - 1]) + 18, text: "median" }));
      over.append(hiHalo, hiUp, hiDown, typical, hiEnd);

      const tagWidth = 74;
      over.append(
        svg("rect", { class: "hp-tag", x: Math.max(0, left - tagWidth - 10), y: y(1) - 9, width: tagWidth, height: 18, rx: 3 }),
        svg("text", { class: "hp-tag-text", x: Math.max(0, left - tagWidth - 10) + tagWidth / 2, y: y(1) + 4, "text-anchor": "middle", text: "IPO PRICE" }));

      function nearest(point) {
        let position = 1;
        for (let other = 2; other < xs.length; other++) if (Math.abs(xs[other] - point.x) < Math.abs(xs[position] - point.x)) position = other;
        let best = null;
        let bestGap = 18;
        for (const ipo of series) {
          const value = ipo.path[position - 1];
          if (value == null) continue;
          const gap = Math.abs(y(value) - point.y);
          if (gap < bestGap) {
            bestGap = gap;
            best = ipo;
          }
        }
        return best && { ipo: best, position };
      }
      function clear() {
        for (const node of [hiUp, hiDown, hiHalo]) node.removeAttribute("d");
        hiEnd.setAttribute("visibility", "hidden");
        over.style.cursor = "default";
        hideTip();
      }
      over.addEventListener("pointermove", (event) => {
        const hit = nearest(pointerIn(over, event));
        if (!hit) return clear();
        const d = traces.get(hit.ipo.ticker);
        for (const node of [hiUp, hiDown, hiHalo]) node.setAttribute("d", d);
        let last = hit.ipo.path.length - 1;
        while (last > 0 && hit.ipo.path[last] == null) last -= 1;
        hiEnd.setAttribute("x", Math.min(xs[last + 1] + 8, width - 44));
        hiEnd.setAttribute("y", Math.max(14, Math.min(height - 34, y(hit.ipo.path[last]) + 4)));
        hiEnd.textContent = hit.ipo.ticker;
        hiEnd.setAttribute("visibility", "visible");
        over.style.cursor = "pointer";
        const rows = [[dayLabel(days[hit.position - 1]), worth(hit.ipo.path[hit.position - 1])]];
        if (hit.ipo.year_1 != null) rows.push(["After 1 year", pct(hit.ipo.year_1)]);
        rows.push(["Listed", format.date(hit.ipo.listing_date)]);
        showTip(event, { title: hit.ipo.ticker, sub: hit.ipo.name, rows });
      });
      over.addEventListener("pointerleave", clear);
      over.addEventListener("click", (event) => {
        const hit = nearest(pointerIn(over, event));
        if (hit) onPick(hit.ipo.ticker);
      });

      host.replaceChildren(lines, over);
      // Where each day and value sits, for anything that wants to point at them.
      host.plot = { xs, y, top, bottom, width, height, series, median };
    });
  }

  // ---------- Exhibit 9: every IPO by listing date ----------

  function timeline(host, width, onPick) {
    const narrow = width < 620;
    const weekly = (data.market && data.market.weekly) || [];
    // The index runs in its own strip under the bubbles, on the same dates.
    const strip = weekly.length ? (narrow ? 64 : 84) : 0;
    const pad = { top: 56, right: narrow ? 6 : 14, bottom: 14, left: 58 };
    const height = (narrow ? 420 : 540) + (strip ? strip + 26 : 0);
    const left = pad.left;
    const right = width - pad.right;
    const top = pad.top;
    const bottom = height - pad.bottom - (strip ? strip + 26 : 0);
    const LOW = 0.1;
    const HIGH = 16;
    const DAY = 86400000;

    const marks = ipos.map((ipo) => {
      const young = ipo.year_1 == null;
      const result = young ? ipo.latest : ipo.year_1;
      return result == null ? null : { ipo, young, result, time: Date.parse(ipo.listing_date) };
    }).filter(Boolean);
    const times = marks.map((mark) => mark.time);
    const start = Math.min(...times) - 40 * DAY;
    const finish = Math.max(...times) + 50 * DAY;
    const x = scale(start, finish, left, right);
    const span = Math.log(HIGH) - Math.log(LOW);
    const y = (value) => top + ((Math.log(HIGH) - Math.log(Math.max(LOW, Math.min(HIGH, value)))) / span) * (bottom - top);
    const largest = Math.max(...marks.map((mark) => mark.ipo.raised));
    const radius = (raised) => Math.max(2.4, Math.sqrt(raised / largest) * (narrow ? 24 : 38));

    const node = svg("svg", { width, height, viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": "Bubble chart: each IPO by its listing date and its value one year later, sized by money raised. A bar marks the median of each year. The table below has the yearly numbers." });
    for (const tick of narrow ? [0.1, 0.25, 1, 4, 16] : [0.1, 0.25, 0.5, 1, 2, 4, 8, 16]) {
      const isStart = tick === 1;
      node.append(
        svg("line", { class: isStart ? "baseline" : "grid", x1: left, x2: right, y1: y(tick), y2: y(tick) }),
        svg("text", { class: isStart ? "strong" : null, x: left - 8, y: y(tick) + 4, "text-anchor": "end", text: isStart ? "IPO price" : pct(tick - 1, 0) }));
    }

    const placed = marks
      .map((mark) => ({ ...mark, cx: x(mark.time), cy: y(1 + mark.result), r: radius(mark.ipo.raised) }))
      .sort((a, b) => b.r - a.r);

    // Each year gets a column. Its heading carries the year and that year's median, so the
    // number never sits on top of the bubbles.
    const firstYear = new Date(start).getUTCFullYear();
    const lastYear = new Date(finish).getUTCFullYear();
    const medians = [];
    for (let year = firstYear; year <= lastYear; year++) {
      const at = Math.max(left, x(Date.UTC(year, 0, 1)));
      const end = Math.min(right, x(Date.UTC(year + 1, 0, 1)));
      if (year > firstYear) node.append(svg("line", { class: "grid", x1: at, x2: at, y1: top - 44, y2: strip ? height - pad.bottom : bottom }));
      if (end - at < 44) continue;
      node.append(svg("text", { class: "year-label", x: at + 7, y: top - 28, text: String(year) }));
      const group = summary.groups.listed.find((item) => item.key === year);
      if (!group) continue;
      const stats = group.stats.year_1;
      if (stats.n < 10) {
        node.append(svg("text", { x: at + 7, y: top - 12, text: stats.n ? "too few yet" : "too early" }));
        continue;
      }
      node.append(
        svg("rect", { class: sideOf(stats.median), x: at + 7, y: top - 19, width: 7, height: 7, rx: 1.5 }),
        svg("text", { class: "strong", x: at + 19, y: top - 12, text: (end - at > 96 ? "median " : "") + pct(stats.median) }));
      const members = placed.filter((mark) => mark.ipo.listed === year && !mark.young);
      medians.push({
        from: Math.min(...members.map((mark) => mark.cx)),
        to: Math.max(...members.map((mark) => mark.cx)),
        at: y(1 + stats.median),
      });
    }

    for (const mark of placed) {
      node.append(svg("circle", { class: "bubble " + sideOf(mark.result) + (mark.young ? " young" : ""), cx: mark.cx, cy: mark.cy, r: mark.r }));
    }
    // The median of each year, drawn across the dates its IPOs listed on.
    for (const bar of medians) {
      node.append(
        svg("line", { class: "median-tick under", x1: bar.from, x2: bar.to, y1: bar.at, y2: bar.at }),
        svg("line", { class: "median-tick", x1: bar.from, x2: bar.to, y1: bar.at, y2: bar.at }));
    }
    // Name the largest bubbles, skipping a name that would land on one already written.
    const named = [];
    for (const mark of placed.filter((item) => item.r >= (narrow ? 15 : 17))) {
      if (named.length === 8) break;
      if (named.some((other) => Math.abs(other.cx - mark.cx) < 38 && Math.abs(other.cy - mark.cy) < 15)) continue;
      named.push(mark);
      node.append(svg("text", { class: "strong lab", x: mark.cx, y: mark.cy + 4, "text-anchor": "middle", text: mark.ipo.ticker }));
    }

    // The market the IPOs listed into.
    let level = null;
    if (strip) {
      const stripTop = bottom + 26;
      const stripBottom = stripTop + strip;
      const weeks = weekly.map(([day, close]) => ({ time: Date.parse(day), close })).filter((week) => week.time >= start && week.time <= finish);
      if (weeks.length > 1) {
        const closes = weeks.map((week) => week.close);
        const low = Math.min(...closes);
        const high = Math.max(...closes);
        const sy = scale(low, high, stripBottom - 4, stripTop + 6);
        let d = "";
        weeks.forEach((week, position) => (d += (position ? "L" : "M") + x(week.time).toFixed(1) + "," + sy(week.close).toFixed(1)));
        const last = weeks[weeks.length - 1];
        node.append(
          svg("line", { class: "axis", x1: left, x2: right, y1: stripBottom, y2: stripBottom }),
          svg("text", { class: "strong", x: left - 8, y: stripTop + 10, "text-anchor": "end", text: "IHSG" }),
          svg("text", { x: left - 8, y: sy(high) + 22, "text-anchor": "end", text: count(Math.round(high)) }),
          svg("text", { x: left - 8, y: stripBottom, "text-anchor": "end", text: count(Math.round(low)) }),
          svg("path", { class: "line index thin", d }),
          svg("circle", { class: "index-dot", cx: x(last.time), cy: sy(last.close), r: 3 }));
        level = (time) => {
          let best = weeks[0];
          for (const week of weeks) if (Math.abs(week.time - time) < Math.abs(best.time - time)) best = week;
          return best.close;
        };
      }
    }

    const ring = svg("circle", { class: "ring", visibility: "hidden" });
    node.append(ring);
    const nearest = (event) => {
      const point = pointerIn(node, event);
      let best = null;
      for (const mark of placed) {
        const distance = Math.hypot(mark.cx - point.x, mark.cy - point.y);
        if (distance <= mark.r + 4 && (!best || mark.r < best.r)) best = mark;
      }
      return best;
    };
    node.addEventListener("pointermove", (event) => {
      const hit = nearest(event);
      if (!hit) {
        ring.setAttribute("visibility", "hidden");
        node.style.cursor = "default";
        hideTip();
        return;
      }
      ring.setAttribute("cx", hit.cx);
      ring.setAttribute("cy", hit.cy);
      ring.setAttribute("r", hit.r + 2.5);
      ring.setAttribute("visibility", "visible");
      node.style.cursor = "pointer";
      showTip(event, {
        title: hit.ipo.ticker,
        sub: hit.ipo.name,
        rows: [["Listed", format.date(hit.ipo.listing_date)], ["Raised", format.money(hit.ipo.raised)],
          [hit.young ? "Now" : "After 1 year", pct(hit.result)],
          ...(level ? [["IHSG that week", count(Math.round(level(hit.time)))]] : [])],
      });
    });
    node.addEventListener("pointerleave", () => {
      ring.setAttribute("visibility", "hidden");
      hideTip();
    });
    node.addEventListener("click", (event) => {
      const hit = nearest(event);
      if (hit) onPick(hit.ipo.ticker);
    });
    host.replaceChildren(node);
  }

  // ---------- Exhibit 10: where the money went ----------

  /** Squarified treemap: rectangles whose areas follow `value`, kept as square as they can be. */
  function squarify(items, width, height) {
    const total = items.reduce((sum, item) => sum + item.value, 0);
    const nodes = items.map((item) => ({ item, area: (item.value / total) * width * height }));
    const out = [];
    let rect = { x: 0, y: 0, w: width, h: height };
    const worst = (row, side) => {
      const sum = row.reduce((all, one) => all + one.area, 0);
      const biggest = Math.max(...row.map((one) => one.area));
      const smallest = Math.min(...row.map((one) => one.area));
      return Math.max((side * side * biggest) / (sum * sum), (sum * sum) / (side * side * smallest));
    };
    const lay = (row) => {
      const sum = row.reduce((all, one) => all + one.area, 0);
      if (rect.w >= rect.h) {
        const w = sum / rect.h;
        let cy = rect.y;
        for (const one of row) {
          out.push({ item: one.item, x: rect.x, y: cy, w, h: one.area / w });
          cy += one.area / w;
        }
        rect = { x: rect.x + w, y: rect.y, w: rect.w - w, h: rect.h };
      } else {
        const h = sum / rect.w;
        let cx = rect.x;
        for (const one of row) {
          out.push({ item: one.item, x: cx, y: rect.y, w: one.area / h, h });
          cx += one.area / h;
        }
        rect = { x: rect.x, y: rect.y + h, w: rect.w, h: rect.h - h };
      }
    };
    let row = [];
    for (const one of nodes) {
      const side = Math.min(rect.w, rect.h);
      if (!row.length || worst([...row, one], side) <= worst(row, side)) row.push(one);
      else {
        lay(row);
        row = [one];
      }
    }
    if (row.length) lay(row);
    return out;
  }

  /** The four steps of colour a block can take, by its return since the IPO price. */
  function moneyStep(result) {
    if (result == null || result === 0) return "flat";
    if (result >= 0.25) return "up";
    if (result > 0) return "up-soft";
    return result > -0.25 ? "down-soft" : "down";
  }

  function treemap(host, width, onPick) {
    const narrow = width < 620;
    const height = narrow ? 560 : Math.round(Math.max(440, Math.min(580, width * 0.44)));
    const items = ipos.slice().sort((a, b) => b.raised - a.raised).map((ipo) => ({ ipo, value: ipo.raised }));
    const node = svg("svg", { width, height, viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": "Treemap: one block per IPO, sized by money raised and coloured by its return since the IPO price. The table below lists the twelve largest." });
    for (const box of squarify(items, width, height)) {
      const ipo = box.item.ipo;
      const w = Math.max(0.5, box.w - 2);
      const h = Math.max(0.5, box.h - 2);
      const cell = svg("g", { class: "cell " + moneyStep(ipo.latest) },
        svg("rect", { class: moneyStep(ipo.latest), x: box.x + 1, y: box.y + 1, width: w, height: h, rx: Math.min(4, w / 2, h / 2) }));
      const big = w > 150 && h > 96;
      if (w > 44 && h > 22) {
        cell.append(svg("text", { class: "t" + (big ? " big" : ""), x: box.x + (big ? 12 : 7), y: box.y + (big ? 30 : 18), text: ipo.ticker }));
        if (h > 38) cell.append(svg("text", { class: "v", x: box.x + (big ? 12 : 7), y: box.y + (big ? 48 : 32), text: pct(ipo.latest, big ? 1 : 0) }));
        if (big) cell.append(svg("text", { class: "v", x: box.x + 12, y: box.y + 64, text: "raised " + format.money(ipo.raised) }));
      }
      cell.addEventListener("pointermove", (event) => showTip(event, {
        title: ipo.ticker,
        sub: ipo.name,
        rows: [["Raised", format.money(ipo.raised)], ["Now", pct(ipo.latest)], ["After 1 year", pct(ipo.year_1)],
          ["Listed", format.date(ipo.listing_date)]],
      }));
      cell.addEventListener("pointerleave", hideTip);
      cell.addEventListener("click", () => onPick(ipo.ticker));
      node.append(cell);
    }
    host.replaceChildren(node);
  }

  /** A signed bar with its number, for a table cell. The rail runs from -full to +full. */
  function cellBar(value, full) {
    if (value == null) return el("span", { class: "muted", text: "n/a" });
    const size = Math.min(Math.abs(value) / (full || 1), 1) * 50;
    return el("span", { class: "cellbar" },
      el("span", { class: "rail", "aria-hidden": "true" },
        value !== 0 ? el("i", { class: sideOf(value), style: { width: size.toFixed(1) + "%" } }) : null),
      el("span", { text: pct(value) }));
  }


  // ---------- The crowd ----------

  const CROWD_CAP = 1.5; // the "fade" strip stops at +150%, so the crowd stays readable
  const CROWD_LABEL = {
    pop: (n, up) => `Strip chart with one dot for each of ${n} IPOs in the order they listed. Height is the first-day return. ${up} dots sit above the IPO price line.`,
    fade: (n, up) => `Strip chart with one dot for each of ${n} IPOs in the order they listed. Height is the return a year after listing. ${up} dots sit above the IPO price line.`,
    few: (n) => `Strip chart with one dot for each of ${n} IPOs in the order they listed, on a scale tall enough for the best one-year return. Almost every dot lies on the IPO price line and a handful stand far above it.`,
  };

  /** One dot per IPO in listing order, raised or lowered by its return. The chapter openers use it.
      `mode` is "pop" (the first day), "fade" (a year on) or "few" (a year on, at full scale).
      Each mark that stood somewhere else a moment earlier carries the distance in data-from, for the motion script:
      on the IPO price line before the first day, at its first-day height before the year, at the capped scale before the full one. */
  function crowd(host, mode) {
    if (!host) return;
    const listed = ipos.slice().sort((a, b) => (a.listing_date < b.listing_date ? -1 : a.listing_date > b.listing_date ? 1 : 0));
    const members = listed.filter((ipo) => (mode === "pop" ? ipo.day_1 : ipo.year_1) != null);
    const best = Math.max(...members.map((ipo) => ipo.year_1 || 0));
    const above = members.filter((ipo) => (mode === "pop" ? ipo.day_1 : ipo.year_1) > 0).length;
    host.setAttribute("role", "img");
    host.setAttribute("aria-label", CROWD_LABEL[mode](members.length, above));

    IPO.watch(host, (width) => {
      const height = Math.max(60, Math.round(host.clientHeight) || 220);
      const top = height < 120 ? 12 : 20;
      const bottom = height - 22;
      const edge = width < 520 ? 16 : 4; // room for the last year's name on a narrow strip
      const pitch = (width - edge) / members.length;
      const radius = Math.max(1.6, Math.min(3.6, pitch * 0.58));
      const x = (position) => (position + 0.5) * pitch;
      const linear = (low, high) => (value) => bottom - ((value - low) / (high - low)) * (bottom - top);
      const capped = linear(-1, CROWD_CAP);
      const scales = { pop: linear(-0.4, 0.4), fade: capped, few: linear(-1, best) };
      const y = scales[mode];
      const before = {
        pop: () => y(0),
        fade: (ipo) => capped(ipo.day_1),
        few: (ipo) => capped(Math.min(ipo.year_1, CROWD_CAP)),
      }[mode];
      const now = (ipo) => (mode === "pop" ? ipo.day_1 : mode === "fade" ? Math.min(ipo.year_1, CROWD_CAP) : ipo.year_1);
      const node = svg("svg", { width, height, viewBox: `0 0 ${width} ${height}`, "aria-hidden": "true" });
      const moved = (mark, was, is) => {
        if (Math.abs(was - is) > 0.05) mark.dataset.from = (was - is).toFixed(2);
        return mark;
      };

      // Reference heights. On the full scale they arrive from above as the scale opens up.
      const guides = {
        pop: [[0.35, "+35% ceiling"], [0.25, "+25% ceiling"]],
        fade: [[1, "+100%"], [-0.5, pct(-0.5, 0)]],
        few: [[10, pct(10, 0)], [20, pct(20, 0)], [30, pct(30, 0)]].filter(([value]) => value <= best),
      }[mode];
      // Their names stand at the left edge, where the tag over the strip and the newest dots are not.
      for (const [value, text] of guides) {
        const mark = svg("g", { class: "guide" + (mode === "pop" ? " late" : "") },
          svg("line", { x1: 0, x2: width, y1: y(value), y2: y(value) }),
          svg("text", { x: 2, y: y(value) - 6, "text-anchor": "start", text }));
        node.append(mode === "few" ? moved(mark, capped(value), y(value)) : mark);
      }

      // The years, along the bottom.
      let year = null;
      members.forEach((ipo, position) => {
        const listedIn = ipo.listing_date.slice(0, 4);
        if (listedIn === year) return;
        year = listedIn;
        node.append(
          svg("line", { class: "tick", x1: x(position) - pitch / 2, x2: x(position) - pitch / 2, y1: bottom + 6, y2: bottom + 12 }),
          svg("text", { class: "year", x: x(position) - pitch / 2 + 5, y: height - 4, text: width < 520 ? "'" + listedIn.slice(2) : listedIn }));
      });

      node.append(moved(svg("line", { class: "base", x1: 0, x2: width, y1: y(0), y2: y(0) }), before({ day_1: 0, year_1: 0 }), y(0)));

      const dots = svg("g", { class: "dots" });
      members.forEach((ipo, position) => {
        const value = now(ipo);
        const side = value > 0 ? "up" : "down";
        const limit = mode === "pop" && ipo.group === "ceiling" ? " at-limit" : "";
        const dot = moved(svg("circle", { class: "dot " + side + limit, cx: x(position).toFixed(2), cy: y(value).toFixed(2), r: radius.toFixed(2) }), before(ipo), y(value));
        // A year on, most dots have changed sides. The motion script starts each one in the colour it had.
        if (mode === "fade" && (ipo.day_1 > 0) !== (value > 0)) dot.dataset.was = ipo.day_1 > 0 ? "up" : "down";
        dots.append(dot);
      });
      node.append(dots);

      // The few that tower over the rest, by name.
      if (mode === "few") {
        const named = members.map((ipo, position) => ({ ipo, position })).sort((a, b) => b.ipo.year_1 - a.ipo.year_1).slice(0, width < 520 ? 2 : 3);
        for (const { ipo, position } of named) {
          const toLeft = x(position) > width - 120;
          node.append(svg("text", {
            class: "name late",
            x: x(position) + (toLeft ? -8 : 8),
            y: Math.max(11, y(ipo.year_1) + 4),
            "text-anchor": toLeft ? "end" : "start",
            text: ipo.ticker + " " + pct(ipo.year_1),
          }));
        }
      }

      host.replaceChildren(node);
      host.plot = { cap: CROWD_CAP, best };
    }, true);
  }

  // ---------- The film: every IPO as one dot, standing five ways ----------

  const FILM_BIN = 0.2; // the width of one bin of one-year returns
  const FILM_BINS = 20; // from a total loss to +300%. Everything over that shares one last bin.
  const FILM_BEST = 10; // how many of the best the last arrangement sets aside

  /** The finding under the hero as one picture: a dot for every IPO, and five ways to stand them.
      0 in listing order along the IPO price line. 1 the first day, above the line or not. 2 a year on.
      3 every one-year return, in bins. 4 the same with the ten best set aside.
      This draws the first arrangement at `width` by `height` and says where each dot stands in the others.
      The motion script walks the dots from one to the next. Nothing here moves. */
  function film(host, width, height) {
    if (!host || !width || !height) return null;
    const listed = ipos.slice().sort((a, b) =>
      (a.listing_date < b.listing_date ? -1 : a.listing_date > b.listing_date ? 1 : a.ticker < b.ticker ? -1 : 1));
    const total = listed.length;
    const tone = (value) => (value > 0 ? "up" : value < 0 ? "down" : "flat");
    const aboveDay = listed.filter((ipo) => ipo.day_1 > 0);
    const belowDay = listed.filter((ipo) => !(ipo.day_1 > 0));
    const aged = listed.filter((ipo) => ipo.year_1 != null);
    const young = listed.filter((ipo) => ipo.year_1 == null);
    const aboveYear = aged.filter((ipo) => ipo.year_1 > 0);
    const belowYear = aged.filter((ipo) => !(ipo.year_1 > 0));
    const best = new Set(aged.slice().sort((a, b) => b.year_1 - a.year_1).slice(0, FILM_BEST).map((ipo) => ipo.ticker));
    const small = height < 330;
    const labelRoom = small ? 17 : 32;
    const lineGap = small ? 5 : Math.min(12, Math.max(7, height * 0.016));

    // The two blocks either side of the line. The largest dot that lets both days fit, with the latecomers parked beside them.
    const parkCols = young.length > 6 ? 2 : young.length ? 1 : 0;
    const parkUnits = parkCols ? parkCols + 1.1 : 0;
    let block = null;
    for (let cols = 5; cols <= 70; cols++) {
      const rowsUp = Math.max(Math.ceil(aboveDay.length / cols), Math.ceil(aboveYear.length / cols));
      const rowsDown = Math.max(Math.ceil(belowDay.length / cols), Math.ceil(belowYear.length / cols));
      const pitch = Math.min(width / (cols + parkUnits), (height - 2 * labelRoom - 2 * lineGap) / (rowsUp + rowsDown), 64);
      if (!block || pitch > block.pitch + 0.01) block = { cols, rowsUp, rowsDown, pitch };
    }
    const pitch = Math.max(2, block.pitch);
    const radius = pitch * 0.4;
    const used = 2 * labelRoom + 2 * lineGap + (block.rowsUp + block.rowsDown) * pitch;
    const lineY = Math.round((height - used) / 2 + labelRoom + block.rowsUp * pitch + lineGap);
    const left = (width - (block.cols + parkUnits) * pitch) / 2;

    /** Fill a block column by column, so a dot keeps roughly the place along the line that its listing date gave it. */
    const stand = (group, upward, spots, extra) => {
      const rows = Math.max(1, Math.ceil(group.length / block.cols));
      group.forEach((ipo, index) => {
        const col = Math.floor(index / rows);
        const row = index % rows;
        spots.set(ipo.ticker, {
          x: left + (col + 0.5) * pitch,
          y: lineY + (upward ? -1 : 1) * (lineGap + (row + 0.5) * pitch),
          s: 1,
          ...extra(ipo),
        });
      });
      return rows;
    };

    // 0: on the line.
    const along = width / total;
    const fine = Math.min(1, Math.max(0.8, along * 0.36) / radius);
    const line = new Map(listed.map((ipo, index) => [ipo.ticker, { x: (index + 0.5) * along, y: lineY, s: fine, tone: "wait", ring: 0, show: 1 }]));

    // 1: the first day.
    const day = new Map();
    const dayRowsUp = stand(aboveDay, true, day, () => ({ tone: "up", ring: 0, show: 1 }));
    const dayRowsDown = stand(belowDay, false, day, (ipo) => ({ tone: tone(ipo.day_1), ring: 0, show: 1 }));

    // 2: a year on. The ones without a one-year price wait beside the blocks, on the line.
    const year = new Map();
    const yearRowsUp = stand(aboveYear, true, year, () => ({ tone: "up", ring: 0, show: 1 }));
    const yearRowsDown = stand(belowYear, false, year, (ipo) => ({ tone: tone(ipo.year_1), ring: 0, show: 1 }));
    const parkRows = parkCols ? Math.ceil(young.length / parkCols) : 0;
    const parkLeft = left + (block.cols + 1.1) * pitch;
    young.forEach((ipo, index) => {
      year.set(ipo.ticker, {
        x: parkLeft + (index % parkCols + 0.5) * pitch,
        y: lineY + (Math.floor(index / parkCols) - (parkRows - 1) / 2) * pitch,
        s: 1,
        tone: "wait",
        ring: 1,
        show: 1,
      });
    });

    // 3: every one-year return in bins of 20 points. A return on a bin's upper edge belongs to that bin,
    // so an IPO exactly at its IPO price stands left of the line with the ones below it.
    const binOf = (value) => (value > FILM_BIN * FILM_BINS - 1 ? FILM_BINS
      : Math.max(0, Math.min(FILM_BINS - 1, Math.ceil((value + 1) / FILM_BIN - 1e-9) - 1)));
    const groups = Array.from({ length: FILM_BINS + 1 }, () => []);
    for (const ipo of aged) groups[binOf(ipo.year_1)].push(ipo);
    const overGap = 0.7;
    const binWidth = width / (FILM_BINS + overGap + 1);
    const topRoom = small ? 34 : 50;
    const axisRoom = small ? 20 : 28;
    let bins = null;
    for (let per = 1; per <= 8; per++) {
      const rows = Math.max(...groups.map((group) => Math.ceil(group.length / per)));
      const size = Math.min((binWidth - Math.max(1.5, binWidth * 0.14)) / per, (height - topRoom - axisRoom) / rows, pitch);
      if (!bins || size > bins.pitch + 0.01) bins = { per, rows, pitch: size };
    }
    const step = Math.max(1.5, bins.pitch);
    const baseY = Math.round((height - (topRoom + bins.rows * step + axisRoom)) / 2 + topRoom + bins.rows * step);
    const plotTop = baseY - bins.rows * step;
    const binLeft = (slot) => (slot === FILM_BINS ? (FILM_BINS + overGap) * binWidth : slot * binWidth);
    const xOf = (value) => ((value + 1) / FILM_BIN) * binWidth;
    const sorted = new Map();
    groups.forEach((group, slot) => {
      group.sort((a, b) => a.year_1 - b.year_1 || (a.ticker < b.ticker ? -1 : 1));
      const start = binLeft(slot) + (binWidth - bins.per * step) / 2;
      group.forEach((ipo, index) => {
        sorted.set(ipo.ticker, {
          x: start + (index % bins.per + 0.5) * step,
          y: baseY - (Math.floor(index / bins.per) + 0.5) * step,
          s: (step * 0.4) / radius,
          tone: tone(ipo.year_1),
          ring: 0,
          show: 1,
        });
      });
    });
    for (const ipo of young) sorted.set(ipo.ticker, { ...year.get(ipo.ticker), show: 0 });

    // 4: the ten best leave the count. They wait in a row at the top right, as rings.
    const upperRow = plotTop - topRoom + (small ? 10 : 14);
    const lowerRow = upperRow + (small ? 14 : 18);
    const asideY = lowerRow;
    const without = new Map(sorted);
    aged.filter((ipo) => best.has(ipo.ticker)).sort((a, b) => b.year_1 - a.year_1).forEach((ipo, index) => {
      without.set(ipo.ticker, { ...sorted.get(ipo.ticker), x: width - (index + 0.5) * step - 1, y: asideY, ring: 1 });
    });

    const states = [line, day, year, sorted, without].map((spots) => listed.map((ipo) => spots.get(ipo.ticker)));

    // The drawing. Every label is there from the start. The motion script decides when each one shows.
    const node = svg("svg", { class: small ? "small" : null, width, height, viewBox: `0 0 ${width} ${height}`, "aria-hidden": "true" });
    const note = (name, ...children) => svg("g", { class: "film-note", "data-for": name }, ...children);
    const words = (x, y, anchor, figure, text, kind) => svg("text", { class: "film-text" + (kind ? " " + kind : ""), x, y, "text-anchor": anchor },
      ...(figure ? [svg("tspan", { class: "figure", text: figure }), svg("tspan", { text: " " + text })] : [svg("tspan", { text })]));
    const blockLeft = left + 1;
    const first = summary.measures.day_1;
    const later = summary.measures.year_1;
    const skew = summary.skew;
    const priceLine = svg("line", { class: "film-line", x1: 0, x2: width, y1: lineY, y2: lineY });

    const marker = (name, rowY, kind) => svg("g", { class: "film-marker " + kind, "data-for": name },
      svg("line", { x1: 0, x2: 0, y1: baseY, y2: rowY + 4 }));
    const median = marker("median", lowerRow, "median");
    // The median's name stands left of its line where there is room, clear of the average beside it.
    const roomLeft = xOf(skew.median) > 140;
    median.append(words(roomLeft ? -7 : 7, lowerRow + 4, roomLeft ? "end" : "start", "", "Median " + pct(skew.median), "lab"));
    const mean = marker("mean", upperRow, "mean");
    const meanAll = words(7, upperRow + 4, "start", "", "Average " + pct(skew.mean), "lab");
    const meanRest = words(7, upperRow + 4, "start", "", "Without the ten best " + pct(skew.mean_without_best_10), "lab");
    meanAll.dataset.for = "all";
    meanRest.dataset.for = "rest";
    mean.append(meanAll, meanRest);

    const mainEnd = FILM_BINS * binWidth;
    const axis = note("axis",
      svg("line", { class: "film-rule", x1: 0, x2: mainEnd, y1: baseY, y2: baseY }),
      svg("line", { class: "film-rule", x1: binLeft(FILM_BINS), x2: width, y1: baseY, y2: baseY }),
      words(0, baseY + (small ? 14 : 19), "start", "", pct(-1, 0)),
      words(xOf(0), baseY + (small ? 14 : 19), "middle", "", "IPO price", "strong"),
      ...(width >= 520 ? [words(xOf(1), baseY + (small ? 14 : 19), "middle", "", pct(1, 0))] : []),
      words(xOf(2), baseY + (small ? 14 : 19), "middle", "", pct(2, 0)),
      words(width, baseY + (small ? 14 : 19), "end", "", "over " + pct(FILM_BIN * FILM_BINS - 1, 0)));

    const dots = svg("g", { class: "film-dots" });
    listed.forEach((ipo, index) => {
      const spot = states[0][index];
      dots.append(svg("circle", {
        class: "film-dot",
        r: radius.toFixed(2),
        transform: `translate(${spot.x.toFixed(2)} ${spot.y.toFixed(2)}) scale(${spot.s.toFixed(4)})`,
      }));
    });

    node.append(
      priceLine,
      median,
      mean,
      axis,
      note("line",
        words(0, lineY - 12, "start", "", "IPO price", "strong"),
        words(width, lineY - 12, "end", count(total), width < 520 ? "IPOs, oldest first" : "IPOs in the order they listed")),
      note("day",
        words(blockLeft, lineY - lineGap - dayRowsUp * pitch - 10, "start", count(first.up), "above the IPO price", "up"),
        words(blockLeft, lineY + lineGap + dayRowsDown * pitch + (small ? 13 : 24), "start", count(first.n - first.up), "at or below it", "down")),
      note("year",
        words(blockLeft, lineY - lineGap - yearRowsUp * pitch - 10, "start", count(later.up), "above the IPO price", "up"),
        words(blockLeft, lineY + lineGap + yearRowsDown * pitch + (small ? 13 : 24), "start", count(later.n - later.up), "at or below it", "down"),
        ...(young.length ? [words(Math.min(width, parkLeft + parkCols * pitch),
          Math.min(lineY - lineGap - yearRowsUp * pitch, lineY - (parkRows / 2) * pitch) - 10, "end", count(young.length), "with no one-year price")] : [])),
      note("aside", words(width, asideY + step * 0.5 + (small ? 12 : 16), "end", "", "The ten best, set aside")),
      dots);
    host.replaceChildren(node);

    host.plot = {
      width,
      height,
      states,
      // Where along each move a dot sets off, from 0 to 1: left to right along the line, then left to right along the returns.
      order: {
        listed: listed.map((ipo, index) => index / Math.max(1, total - 1)),
        returns: listed.map((ipo, index) => states[3][index].x / width),
        best: listed.map((ipo) => (best.has(ipo.ticker) ? 1 : 0)),
        last: listed.map((ipo, index) => (best.has(ipo.ticker) ? 1 - states[4][index].x / width : 0)),
      },
      line: {
        flat: { x1: 0, y1: lineY, x2: width, y2: lineY },
        upright: { x1: xOf(0), y1: baseY + 5, x2: xOf(0), y2: plotTop - 6 },
      },
      marks: { median: xOf(skew.median), mean: xOf(skew.mean), rest: xOf(skew.mean_without_best_10) },
    };
    return host.plot;
  }

  Object.assign(IPO, { DOT_PHRASES, dotField, pathChart, sparkline, flipChart, highChart, monthBars, skewChart, sizeChart, cellBar,
    heroPaths, timeline, treemap, crowd, film });
})();
