/* Shared helpers: the data, number formats, DOM building, the tooltip and scales.
   Everything is published on window.IPO for charts.js and page.js. */
(function () {
  "use strict";

  const data = window.SCORECARD;
  if (!data) {
    document.getElementById("main").textContent = "The data file did not load. Please refresh the page.";
    return;
  }

  const SVG_NS = "http://www.w3.org/2000/svg";
  // A plain hyphen. The long minus sign reads as a dash at headline sizes.
  const MINUS = "-";
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September",
    "October", "November", "December"];
  const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];

  // ---------- Numbers and dates ----------

  function grouped(amount, digits) {
    return amount.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  }

  function signed(amount, digits, suffix) {
    const body = grouped(Math.abs(amount), digits);
    const isZero = Number(body.replace(/,/g, "")) === 0;
    const sign = isZero ? "" : amount > 0 ? "+" : MINUS;
    return sign + body + suffix;
  }

  const format = {
    /** A return such as 0.2471 as "+24.7%". Very large returns drop the decimal. */
    pct(value, digits) {
      if (value == null) return "n/a";
      return signed(value * 100, Math.abs(value) >= 10 ? 0 : digits == null ? 1 : digits, "%");
    },
    /** A gap against the index, in percentage points. */
    points(value) {
      return value == null ? "n/a" : signed(value * 100, 1, " pts");
    },
    share(value) {
      return value == null ? "n/a" : Math.round(value * 100) + "%";
    },
    rupiah(value) {
      return value == null ? "n/a" : "Rp " + grouped(Math.round(value), 0);
    },
    /** What Rp 100 at the IPO price has become. */
    worth(value) {
      return value == null ? "n/a" : "Rp " + grouped(Math.round(value * 100), 0);
    },
    /** Money raised, given in billions of rupiah. */
    money(billions) {
      if (billions == null) return "n/a";
      if (billions >= 1000) return "Rp " + grouped(billions / 1000, 1) + " tn";
      if (billions >= 100) return "Rp " + grouped(Math.round(billions), 0) + " bn";
      return "Rp " + grouped(billions, 1) + " bn";
    },
    count(value) {
      return value == null ? "n/a" : grouped(value, 0);
    },
    date(iso) {
      if (!iso) return "n/a";
      const [year, month, day] = iso.split("-").map(Number);
      return day + " " + MONTHS[month - 1] + " " + year;
    },
    monthYear(iso) {
      const [year, month] = iso.split("-").map(Number);
      return MONTHS_LONG[month - 1] + " " + year;
    },
    /** Small counts as words, for sentences. */
    word(number, capital) {
      const text = number >= 0 && number < WORDS.length ? WORDS[number] : String(number);
      return capital ? text.charAt(0).toUpperCase() + text.slice(1) : text;
    },
    /** "down 28.0%" or "up 12.0%", for sentences. */
    upDown(value) {
      if (value == null) return "n/a";
      const size = grouped(Math.abs(value) * 100, 1) + "%";
      if (Number(size.replace("%", "")) === 0) return "unchanged";
      return (value > 0 ? "up " : "down ") + size;
    },
    /** "a, b and c" */
    list(items) {
      if (items.length < 2) return items.join("");
      return items.slice(0, -1).join(", ") + " and " + items[items.length - 1];
    },
  };

  /** Which side of the IPO price a return sits on. */
  function sideOf(value) {
    return value > 0 ? "up" : value < 0 ? "down" : "flat";
  }

  // ---------- Building the page ----------

  function setProps(node, props) {
    if (!props) return;
    for (const [key, value] of Object.entries(props)) {
      if (value == null || value === false) continue;
      if (key === "text") node.textContent = value;
      else if (key === "style") {
        for (const [name, setting] of Object.entries(value)) {
          if (name.startsWith("--")) node.style.setProperty(name, setting);
          else node.style[name] = setting;
        }
      }
      else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
      else node.setAttribute(key, value === true ? "" : value);
    }
  }

  function addChildren(node, children) {
    for (const child of children.flat(Infinity)) {
      if (child == null || child === false) continue;
      node.append(child);
    }
    return node;
  }

  /** An HTML element. Text always goes in as text, never as markup. */
  function el(tag, props, ...children) {
    const node = document.createElement(tag);
    setProps(node, props);
    return addChildren(node, children);
  }

  /** An SVG element. */
  function svg(tag, props, ...children) {
    const node = document.createElementNS(SVG_NS, tag);
    setProps(node, props);
    return addChildren(node, children);
  }

  /** Redraw a figure whenever its width changes. Returns the observer.
      Each drawing is announced to the motion script, when there is one, so it can bring the marks in. */
  function watch(host, draw) {
    let last = 0;
    const run = () => {
      const width = Math.round(host.clientWidth);
      if (!width || width === last) return;
      last = width;
      draw(width);
      if (window.IPO.motion) window.IPO.motion.drawn(host);
    };
    const observer = new ResizeObserver(run);
    observer.observe(host);
    run();
    return observer;
  }

  /** Where a pointer is, in the coordinates of an SVG drawn at its pixel size. */
  function pointerIn(node, event) {
    const box = node.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  }

  // ---------- Tooltip ----------

  const tip = document.getElementById("tooltip");

  function showTip(event, content) {
    const parts = [];
    if (content.title) parts.push(el("div", { class: "t-title", text: content.title }));
    if (content.sub) parts.push(el("div", { class: "t-sub", text: content.sub }));
    for (const [label, value] of content.rows || []) {
      parts.push(el("div", { class: "t-row" }, el("span", { text: label }), el("b", { text: value })));
    }
    tip.replaceChildren(...parts);
    tip.classList.add("on");
    const box = tip.getBoundingClientRect();
    let left = event.clientX + 14;
    if (left + box.width > window.innerWidth - 8) left = event.clientX - box.width - 14;
    let top = event.clientY + 16;
    if (top + box.height > window.innerHeight - 8) top = event.clientY - box.height - 12;
    tip.style.left = Math.max(8, left) + "px";
    tip.style.top = Math.max(8, top) + "px";
  }

  function hideTip() {
    tip.classList.remove("on");
  }

  window.addEventListener("scroll", hideTip, { passive: true });

  // ---------- Scales ----------

  /** A straight-line scale from a data range to a pixel range. */
  function scale(d0, d1, r0, r1) {
    const slope = (r1 - r0) / (d1 - d0);
    return (value) => r0 + (value - d0) * slope;
  }

  /** Round axis values that cover min to max in about `target` steps. */
  function niceTicks(min, max, target) {
    const span = max - min || 1;
    const rough = span / target;
    const power = Math.pow(10, Math.floor(Math.log10(rough)));
    const step = [1, 2, 2.5, 5, 10].map((multiple) => multiple * power).find((size) => size >= rough - 1e-12);
    const first = Math.floor(min / step + 1e-9);
    const last = Math.ceil(max / step - 1e-9);
    const ticks = [];
    for (let index = first; index <= last; index++) ticks.push(Number((index * step).toFixed(8)));
    return { lo: ticks[0], hi: ticks[ticks.length - 1], step, ticks };
  }

  /** A label for a number of days after listing. */
  function dayLabel(day) {
    if (day === 0) return "First close";
    const horizon = data.horizons.find((item) => item.days === day);
    if (horizon) return horizon.label + " after listing";
    if (day < 14) return day + (day === 1 ? " day" : " days") + " after listing";
    return Math.round(day / 7) + " weeks after listing";
  }

  window.IPO = {
    data,
    summary: data.summary,
    ipos: data.ipos,
    byTicker: new Map(data.ipos.map((ipo) => [ipo.ticker, ipo])),
    horizons: data.horizons,
    days: data.path_days,
    steps: [...data.horizons.map((item) => ({ key: item.key, label: item.label })), { key: "latest", label: "Now" }],
    MINUS,
    format,
    sideOf,
    el,
    svg,
    watch,
    pointerIn,
    showTip,
    hideTip,
    tip,
    scale,
    niceTicks,
    dayLabel,
  };
})();
