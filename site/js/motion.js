/* Motion, run by GSAP: how the page arrives, how each chart builds, and the pieces tied to scrolling.

   Nothing here draws data. The page is finished before this file runs, and it stays finished when
   GSAP is missing, when the reader asks for less motion, or when anything in here fails. In those
   cases every mark is simply where the charts put it.

   Rules this file keeps:
   - one timeline per entrance, each played once when its block scrolls into view
   - every figure on screen is a true one at every moment. A number rises into place, it never counts up
   - a camera move changes the frame of a chart, through its viewBox, and never the place of a mark
   - entrances move transforms, opacity and SVG attributes, never layout
   - one curve for whatever arrives and one for whatever changes places, on the whole page
   - every start state is set by GSAP inside one context, so one call puts it all back */
(function () {
  "use strict";

  const IPO = window.IPO;
  if (!IPO) return;

  const gsap = window.gsap;
  const ScrollTrigger = window.ScrollTrigger;
  const SplitText = window.SplitText;
  const DrawSVG = window.DrawSVGPlugin;
  const Flip = window.Flip;
  const Draggable = window.Draggable;
  const Inertia = window.InertiaPlugin;
  const Scramble = window.ScrambleTextPlugin;
  const Physics = window.Physics2DPlugin;
  const CustomEase = window.CustomEase;
  const CustomWiggle = window.CustomWiggle;
  const CustomBounce = window.CustomBounce;
  const MotionPath = window.MotionPathPlugin;
  const MorphSVG = window.MorphSVGPlugin;
  const ScrollTo = window.ScrollToPlugin;
  const Observer = window.Observer;
  const root = document.documentElement;

  // The page moves with one hand: EASE for whatever arrives, SWAP for whatever changes places.
  // start() draws both curves with CustomEase. Without it these two built-in ones stand in.
  let EASE = "expo.out";
  let SWAP = "expo.inOut";
  const CLEAR = "transform,opacity,visibility";
  // Where a figure waits before it rises: one line below its place, behind the edge it rises over.
  const SUNK = { yPercent: 120, clipPath: "inset(-20% -10% 100% -10%)" };

  let media = null; // the gsap.matchMedia() that owns everything below
  let ctx = null; // its live context, while motion is on
  let early = []; // charts drawn before motion started
  const states = new WeakMap(); // chart host -> { played, live }
  const waiting = new Set(); // entrances that have not run yet
  const tidy = []; // listeners and observers to remove when motion goes off
  let backstop = null;
  const backstopItems = new WeakMap();
  const riders = new WeakMap(); // line chart -> the marker that rides its median
  const scenes = new Map(); // crowd strip -> the scene its chapter plays
  let rest = () => {}; // stops the wheel's glide, for anything else that is about to move the page
  // The hero chart's replay: f runs from the IPO price (0) to a year after listing (1).
  // lens is how far the camera is pushed in when the year starts. At 1 the whole chart is in the frame.
  const replay = { f: 1, line: 0, lens: 1, framed: false, held: false, used: false, span: 0, shares: null, parts: null, drag: null };

  const all = (selector, scope) => Array.from((scope || document).querySelectorAll(selector));

  /** timeline.from(), skipped when a chart has none of those marks. */
  const from = (timeline, targets, vars, at) => (targets.length ? timeline.from(targets, vars, at) : timeline);

  function listen(target, type, handler, options) {
    target.addEventListener(type, handler, options);
    tidy.push(() => target.removeEventListener(type, handler, options));
  }

  /** Something went wrong. Put every mark back where the charts drew it and stop. */
  function fail(error) {
    console.error("Motion is off after an error.", error);
    setTimeout(() => {
      if (media) media.revert();
    }, 0);
  }

  /** Point a camera at a chart that was drawn at its pixel size. It changes the frame, through the viewBox,
      and never a mark. `zoom` 1 is the chart as drawn. (x, y) is the point of the drawing to put at the centre
      of the frame, as near as the edges of the drawing allow. Returns the frame, so a label that lives outside
      the drawing can follow a mark inside it. */
  function shoot(node, view) {
    const width = Number(node.getAttribute("width"));
    const height = Number(node.getAttribute("height"));
    if (!width || !height) return null;
    const zoom = Math.max(1, view.zoom || 1);
    const w = width / zoom;
    const h = height / zoom;
    const near = zoom > 1.0005;
    const left = near ? Math.max(0, Math.min(width - w, view.x - w / 2)) : 0;
    const top = near ? Math.max(0, Math.min(height - h, view.y - h / 2)) : 0;
    const box = near ? `${left.toFixed(2)} ${top.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)}` : `0 0 ${width} ${height}`;
    if (node.getAttribute("viewBox") !== box) node.setAttribute("viewBox", box);
    return { left, top, zoom: near ? zoom : 1 };
  }

  /** Some blocks hold the screen while a scene plays, but only on a screen they fit. Whether a block fits is
      asked again when the window changes size, and the scene is built again if the answer has changed.
      `make(held)` builds it and returns what takes it down. */
  function fitted(fits, make) {
    let held = null;
    let undo = null;
    let wide = window.innerWidth;
    const settle = (later) => {
      if (!ctx) return;
      const next = Boolean(fits());
      if (next === held) return;
      held = next;
      if (undo) undo();
      undo = null;
      const build = () => {
        undo = make(held) || null;
      };
      if (!later) {
        build();
        return;
      }
      ctx.add(build);
      ScrollTrigger.sort();
      ScrollTrigger.refresh();
    };
    settle(false);
    const wait = gsap.delayedCall(0.3, () => settle(true)).pause();
    listen(window, "resize", () => {
      // A phone's toolbar sliding away changes the height and nothing else. That is not a new screen.
      if (window.innerWidth === wide && ScrollTrigger.isTouch === 1) return;
      wide = window.innerWidth;
      wait.restart(true);
    });
    tidy.push(() => {
      wait.kill();
      if (undo) undo();
    });
  }

  /** What follows a held scene comes up over it like a sheet of paper, and the scene steps back as it is
      covered. Call this before the scene is held, then hold the scene for one more screen: that last screen
      is the sheet's way up. Returns what takes it down, or nothing when no block follows. */
  function sheet(under) {
    const over = under.nextElementSibling;
    const inner = under.querySelector(":scope > .wrap");
    if (!over || !inner) return null;
    const mast = document.querySelector(".masthead");
    over.classList.add("sheet");
    const back = gsap.fromTo(inner, { scale: 1, opacity: 1 }, {
      scale: 0.93,
      opacity: 0.28,
      ease: "power1.in",
      transformOrigin: "50% 42%",
      immediateRender: false,
      scrollTrigger: { trigger: over, start: "top bottom", end: () => "top " + (mast ? mast.offsetHeight : 0), scrub: true },
    });
    return () => {
      if (back.scrollTrigger) back.scrollTrigger.kill();
      back.kill();
      gsap.set(inner, { clearProps: "transform,opacity" });
      over.classList.remove("sheet");
    };
  }

  // ---------- Entrances ----------

  /** Play an entrance once, the first time `trigger` scrolls into view. `make` returns its timeline.
      A block the reader has already scrolled past, or is racing past, is not animated. It jumps to its end. */
  function enter(trigger, make, start) {
    const item = { done: false };
    item.run = (instant) => {
      if (item.done) return;
      item.done = true;
      waiting.delete(item);
      if (backstop) backstop.unobserve(trigger);
      try {
        const timeline = make();
        if (instant && timeline) timeline.progress(1);
      } catch (error) {
        fail(error);
      }
    };
    item.kill = () => {
      item.done = true;
      waiting.delete(item);
      item.trigger.kill();
      if (backstop) backstop.unobserve(trigger);
    };
    item.trigger = ScrollTrigger.create({
      trigger,
      start: start || "top 84%",
      once: true,
      // Passed already, or flying past on a long jump: no one is watching, so do not animate.
      onEnter: (self) => item.run(trigger.getBoundingClientRect().bottom < 0 || Math.abs(self.getVelocity()) > 6000),
    });
    if (item.done) return item; // it was already in view and has played
    waiting.add(item);
    // A second, independent check. If a block is plainly on screen and has not played, play it.
    if (backstop) {
      backstopItems.set(trigger, item);
      backstop.observe(trigger);
    }
    return item;
  }

  /** Lines of text rising out of a mask. The element gets its own markup back once they land. */
  function lines(target, vars) {
    if (!SplitText) return gsap.from(target, { autoAlpha: 0, y: 18, duration: 0.8, clearProps: CLEAR, ...vars });
    const split = SplitText.create(target, { type: "lines", mask: "lines", aria: "none" });
    // Room for descenders, so the mask does not shave them while the line is at rest.
    // It goes on one side only. Margins of stacked masks merge, and room on both sides would move the lines.
    gsap.set(split.masks, { paddingBottom: "0.16em", marginBottom: "-0.16em" });
    return gsap.from(split.lines, {
      yPercent: 125,
      duration: 0.95,
      ease: EASE,
      stagger: 0.08,
      ...vars,
      onComplete: () => split.revert(),
    });
  }

  /** The same, word by word, for the poster words. */
  function words(target, vars) {
    if (!SplitText) return gsap.from(target, { autoAlpha: 0, yPercent: 30, duration: 0.9, clearProps: CLEAR, ...vars });
    const split = SplitText.create(target, { type: "words", mask: "words", aria: "none" });
    gsap.set(split.masks, { paddingTop: "0.1em", marginTop: "-0.1em", paddingBottom: "0.1em", marginBottom: "-0.1em" });
    return gsap.from(split.words, {
      yPercent: 135,
      duration: 1.15,
      ease: EASE,
      stagger: 0.13,
      ...vars,
      onComplete: () => split.revert(),
    });
  }

  /** A figure rises into place from behind an edge. It reads true from its first frame,
      where a count up from zero would show numbers that never were. */
  function rise(node, vars) {
    return gsap.fromTo(node, { ...SUNK }, {
      yPercent: 0,
      clipPath: "inset(-20% -10% -20% -10%)",
      duration: 0.95,
      ease: EASE,
      clearProps: "transform,clipPath",
      ...vars,
    });
  }

  // ---------- The top of the page ----------

  /** The cover. Every IPO measured gets one dot, lit in the order they listed and in the colour of its
      first day, while the count runs with them. It lifts after a second and a half, or at once on a key,
      a press or a scroll. A reader sees it once a visit, and not when the page opens part of the way down.
      `lift` is called as the cover starts to rise. Returns the paused sequence, or null when there is no cover. */
  function cover(lift) {
    let seen = false;
    try {
      seen = sessionStorage.getItem("ipo-scorecard-cover") === "1";
    } catch (error) { /* storage is optional */ }
    const list = IPO.ipos.filter((ipo) => ipo.day_1 != null).sort((a, b) => (a.listing_date < b.listing_date ? -1 : 1));
    if (seen || !list.length || window.scrollY > 8 || location.hash.length > 1) return null;
    try {
      sessionStorage.setItem("ipo-scorecard-cover", "1");
    } catch (error) { /* storage is optional */ }

    const el = IPO.el;
    const total = list.length;
    const ups = [0];
    list.forEach((ipo) => ups.push(ups[ups.length - 1] + (ipo.day_1 > 0 ? 1 : 0)));
    const dots = list.map(() => el("i"));
    const number = el("p", { class: "cover-count led", text: "0" });
    const above = el("b", { text: "0" });
    const rows = window.innerWidth < 700 ? 9 : 5;
    const face = el("div", { class: "cover-face night" },
      el("div", { class: "cover-in" },
        number,
        el("p", { class: "cover-label" }, "Indonesian IPOs since " + list[0].listing_date.slice(0, 4) + ". ", above, " closed their first day above the IPO price."),
        el("div", { class: "cover-dots", style: { "--per-row": Math.ceil(total / rows) } }, dots)));
    const sheet = el("div", { class: "cover-sheet" });
    const box = el("div", { class: "cover", "aria-hidden": "true" }, sheet, face);
    document.body.append(box);
    tidy.push(() => box.remove());

    let lit = 0;
    const state = { n: 0 };
    const show = () => {
      const n = Math.round(state.n);
      for (; lit < n; lit++) dots[lit].className = list[lit].day_1 > 0 ? "up" : "down";
      number.textContent = String(n);
      above.textContent = String(ups[n]);
    };
    let lifted = false;
    const timeline = gsap.timeline({ paused: true });
    timeline
      .to(state, { n: total, duration: 1.25, ease: "power2.inOut", onUpdate: show }, 0.1)
      .addLabel("lift", 1.7)
      .call(() => {
        lifted = true;
        unhook();
        lift();
      }, null, "lift")
      .to(face, { yPercent: -100, duration: 0.85, ease: SWAP }, "lift")
      .to(sheet, { yPercent: -100, duration: 0.85, ease: SWAP }, "lift+=0.12")
      .call(() => box.remove());
    // Anyone in a hurry goes straight to the page. Once the cover is on its way the page stops listening.
    const quiet = { passive: true };
    const signs = ["keydown", "pointerdown", "wheel", "touchstart"];
    const hurry = () => {
      if (!lifted && timeline.isActive()) timeline.seek("lift", false);
    };
    function unhook() {
      signs.forEach((type) => window.removeEventListener(type, hurry, quiet));
    }
    signs.forEach((type) => window.addEventListener(type, hurry, quiet));
    tidy.push(unhook);
    // A cover must never stand in the way. A browser that hands out few frames, as a background tab or an
    // embedded view does, would stretch it. After three and a half seconds by the clock it goes, finished or not.
    const limit = setTimeout(() => {
      if (box.isConnected) timeline.progress(1);
    }, 3500);
    tidy.push(() => clearTimeout(limit));
    return timeline;
  }

  /** The headline, the standfirst and the hero chart, in one sequence. */
  function intro() {
    const chart = document.getElementById("fig-hero");
    root.classList.add("motion-intro");

    const timeline = gsap.timeline({
      defaults: { ease: EASE },
      onComplete: () => chart.classList.add("played"),
    });

    timeline
      .from(".h1-in", { yPercent: 132, duration: 1.1, stagger: 0.13, clearProps: "transform" }, 0.1)
      // "Pop" jumps past its line and settles.
      .from("h1 .pop", { yPercent: 44, scale: 0.84, transformOrigin: "0% 100%", duration: 0.8, ease: "back.out(2.8)", clearProps: "transform" }, 0.62)
      // "Fade" starts level and solid. Each letter then dims and sinks to where the stylesheet keeps it.
      .from("h1 .fade i", { y: 0, opacity: 1, duration: 0.85, ease: "power2.inOut", stagger: 0.11, clearProps: "transform,opacity" }, 1.0)
      .add(lines(".standfirst", { stagger: 0.08 }), 0.8)
      .from(".hero-figure", { autoAlpha: 0, duration: 0.8, ease: "power1.out", clearProps: CLEAR }, 0.5);

    // Every IPO's first year, replayed from the IPO price to day 365. The camera opens close on the IPO
    // price, where every line starts, and pulls back as the year passes until the whole chart is in the
    // frame. The handle under the chart rides along, the median is drawn as the day passes, and its label
    // reads the value on the nearest day that was measured.
    replay.f = 0;
    replay.line = 0.9;
    replay.lens = window.innerWidth < 700 ? 1.5 : 2.1;
    showReplay();
    // The scale and the axis belong to the whole chart. They come in once the camera has all of it.
    from(timeline, all(".hp-over > text:not(.strong), .hp-tag, .hp-tag-text", chart),
      { autoAlpha: 0, duration: 0.6, ease: "power1.out", clearProps: "opacity,visibility" }, 2.9);
    from(timeline, all(".hp-track"), { autoAlpha: 0, duration: 0.4, clearProps: "opacity,visibility" }, 0.9);
    timeline
      .to(replay, { f: 1, duration: 2.5, ease: "power1.inOut", onUpdate: showReplay }, 0.9)
      .call(() => {
        replay.lens = 1;
        showReplay();
      }, null, 3.4)
      .to(replay, { line: 0, duration: 0.5, ease: "none", onUpdate: showReplay }, 3.4);

    // "Pop" throws off a handful of dots as it lands.
    if (Physics) timeline.call(() => burst(document.querySelector("h1 .pop")), null, 0.98);

    return timeline;
  }

  /** A few dots thrown up from a word, falling under gravity. */
  function burst(node) {
    const hero = document.querySelector(".hero");
    if (!node || !hero || !ctx || !Physics) return;
    const box = node.getBoundingClientRect();
    const base = hero.getBoundingClientRect();
    const bits = [];
    for (let position = 0; position < 18; position++) {
      const bit = IPO.el("i", { class: "pop-bit", "aria-hidden": "true" });
      const size = gsap.utils.random(5, 12, 1);
      gsap.set(bit, {
        left: box.left - base.left + box.width * gsap.utils.random(0.08, 0.92),
        top: box.top - base.top + box.height * 0.35,
        width: size,
        height: size,
      });
      hero.append(bit);
      bits.push(bit);
      gsap.to(bit, {
        physics2D: { velocity: gsap.utils.random(280, 640), angle: gsap.utils.random(-145, -35), gravity: 1250 },
        duration: 1.5,
        ease: "none",
      });
      gsap.to(bit, { opacity: 0, duration: 0.3, delay: gsap.utils.random(0.7, 1.1) });
    }
    gsap.delayedCall(1.6, () => bits.forEach((bit) => bit.remove()));
  }

  // ---------- The first year, by hand ----------

  /** The share of IPOs above the IPO price at each point along the hero chart. */
  function sharesAbove(plot) {
    const shares = [null];
    for (let position = 0; position < plot.median.length; position++) {
      let trading = 0;
      let above = 0;
      for (const ipo of plot.series) {
        const value = ipo.path[position];
        if (value == null) continue;
        trading += 1;
        if (value > 1) above += 1;
      }
      shares.push(trading ? above / trading : null);
    }
    return shares;
  }

  /** Show the hero chart as it stood at replay.f: lines up to that day, the median drawn that far,
      its marker on the value of that day. At 1 the chart is exactly as it was drawn. */
  function showReplay() {
    const chart = document.getElementById("fig-hero");
    const plot = chart && chart.plot;
    if (!plot) return;
    const { xs, y, median, width, height } = plot;
    const end = median.length; // xs[end] is day 365
    const f = Math.max(0, Math.min(1, replay.f));
    const x = xs[0] + f * (xs[end] - xs[0]);
    const whole = f > 0.9995;

    // The camera. While the page opens it is close on the IPO price at the start of the year, and it pulls
    // back as the year passes. The IPO price on listing day stays where it is on screen the whole way.
    const zoom = replay.lens > 1 && !whole ? 1 + (replay.lens - 1) * Math.pow(1 - f, 1.6) : 1;
    const layer = chart.querySelector(".hp-lines");
    const over = chart.querySelector(".hp-over");
    if (zoom > 1 || replay.framed) {
      const view = { zoom, x: xs[0] * (1 - 1 / zoom) + width / zoom / 2, y: y(1) * (1 - 1 / zoom) + height / zoom / 2 };
      if (layer) {
        shoot(layer, view);
        // Seen from close, each line is drawn thinner by as much, so it stays a hairline on screen.
        if (zoom > 1) layer.style.setProperty("--hp-stroke", (1 / zoom).toFixed(3));
        else layer.style.removeProperty("--hp-stroke");
      }
      if (over) shoot(over, view);
      replay.framed = zoom > 1;
    }
    // Where the playhead stands in the frame. The lines are cut off there.
    const seen = xs[0] + (x - xs[0]) * zoom;
    if (layer) layer.style.clipPath = whole ? "none" : `inset(0 ${Math.max(0, 100 - (seen / width) * 100).toFixed(2)}% 0 0)`;
    const cursor = chart.querySelector(".hp-sweep");
    if (cursor) {
      cursor.setAttribute("x1", x.toFixed(1));
      cursor.setAttribute("x2", x.toFixed(1));
      cursor.style.opacity = (whole ? replay.line : 0.9).toFixed(3);
    }

    // Where the playhead sits between two measured days, and the median there.
    let k = 0;
    while (k < end - 1 && xs[k + 1] <= x) k += 1;
    const gap = xs[k + 1] - xs[k];
    const part = gap > 0 ? Math.max(0, Math.min(1, (x - xs[k]) / gap)) : 0;
    const valueAt = (position) => (position === 0 ? 1 : median[position - 1]);
    const value = valueAt(k) + (valueAt(k + 1) - valueAt(k)) * part;
    // The marker rides the line. What it says is the nearest day that was measured, never a value between two.
    const nearest = part > 0.5 ? k + 1 : k;

    const typical = chart.querySelector(".hp-typical");
    if (typical && over) {
      let clip = over.querySelector("#hp-replay rect");
      if (!clip) {
        const holder = IPO.svg("clipPath", { id: "hp-replay" }, IPO.svg("rect", { x: 0, y: -80, width, height: plot.height + 160 }));
        (over.querySelector("defs") || over).append(holder);
        clip = holder.firstChild;
        all("path", typical).forEach((stroke) => stroke.setAttribute("clip-path", "url(#hp-replay)"));
      }
      clip.setAttribute("width", whole ? width : x.toFixed(1));
      const cy = y(value);
      const dot = typical.querySelector("circle.last");
      const label = typical.querySelector("text.worth");
      const tag = typical.querySelector("text.last:not(.worth)");
      if (dot) {
        dot.setAttribute("cx", x.toFixed(1));
        dot.setAttribute("cy", cy.toFixed(1));
      }
      if (label) {
        label.setAttribute("x", (x + 10).toFixed(1));
        label.setAttribute("y", (cy + 4).toFixed(1));
        label.textContent = IPO.format.worth(valueAt(nearest));
      }
      if (tag) {
        tag.setAttribute("x", (x + 10).toFixed(1));
        tag.setAttribute("y", (cy + 18).toFixed(1));
      }
      all(".first", typical).forEach((mark) => (mark.style.opacity = x >= xs[1] - 0.5 ? "" : "0"));
    }

    // The handle and what it reads.
    const parts = replay.parts;
    if (!parts) return;
    if (!replay.shares) replay.shares = sharesAbove(plot);
    const day = nearest === 0 ? 0 : IPO.days[nearest - 1];
    const when = nearest === 0 ? "IPO price" : IPO.dayLabel(day).replace(" after listing", "");
    const share = replay.shares[nearest];
    const said = share == null ? "all level" : IPO.format.share(share) + " above";
    if (whole && !replay.used) {
      parts.when.textContent = "Drag";
      parts.share.textContent = "to replay the year";
    } else {
      parts.when.textContent = when;
      parts.share.textContent = said;
    }
    // What the handle reads stands beside it, on whichever side has the room.
    parts.handle.classList.toggle("at-end", f * zoom > 0.5);
    parts.handle.setAttribute("aria-valuenow", nearest === 0 ? 0 : day);
    parts.handle.setAttribute("aria-valuetext", `${when}: ${share == null ? "every IPO at its IPO price" : said + " the IPO price"}, median ${IPO.format.worth(valueAt(nearest))}`);
    if (!replay.held) gsap.set(parts.handle, { x: f * replay.span * zoom });
  }

  /** Line the handle's track up with the chart's first year. */
  function layReplay() {
    const chart = document.getElementById("fig-hero");
    const plot = chart && chart.plot;
    const parts = replay.parts;
    if (!plot || !parts) return;
    const end = plot.median.length;
    const reach = parts.handle.offsetWidth || 30;
    replay.span = plot.xs[end] - plot.xs[0];
    replay.shares = null;
    gsap.set(parts.track, {
      left: chart.offsetLeft + plot.xs[0] - reach / 2,
      top: chart.offsetTop + plot.bottom - reach / 2,
      width: replay.span + reach,
    });
    if (replay.drag) replay.drag.applyBounds(parts.track);
    showReplay();
  }

  /** A handle under the hero chart. Drag it, throw it, or use the arrow keys, and the first year replays to that day. */
  function scrubber() {
    const chart = document.getElementById("fig-hero");
    const figure = chart && chart.closest(".hero-figure");
    if (!figure || !chart.plot) return;
    const el = IPO.el;
    const when = el("b");
    const share = el("span");
    const handle = el("button", {
      class: "hp-handle",
      type: "button",
      role: "slider",
      "aria-label": "Replay the first year. Arrow keys move one step, Enter plays it through.",
      "aria-valuemin": 0,
      "aria-valuemax": 365,
    }, el("span", { class: "hp-grip", "aria-hidden": "true" }), el("span", { class: "hp-readout", "aria-hidden": "true" }, when, share));
    const track = el("div", { class: "hp-track" }, handle);
    figure.append(track);
    replay.parts = { track, handle, when, share };
    tidy.push(() => {
      // Hand the chart back whole.
      gsap.killTweensOf(replay);
      replay.f = 1;
      replay.line = 0;
      replay.lens = 1;
      showReplay();
      if (replay.drag) replay.drag.kill();
      replay.drag = null;
      replay.parts = null;
      track.remove();
      all("#fig-hero [clip-path='url(#hp-replay)']").forEach((stroke) => stroke.removeAttribute("clip-path"));
      all("#hp-replay").forEach((clip) => clip.remove());
    });

    // A held key repeats faster than one step glides, so key steps count from where the last one was headed.
    let aim = null;
    const glide = (f, duration) => {
      replay.used = true;
      replay.held = false;
      replay.line = 0;
      replay.lens = 1; // by hand, the whole chart stays in the frame
      return gsap.to(replay, {
        f,
        duration,
        ease: duration > 1 ? "power1.inOut" : "power2.out",
        overwrite: true,
        onUpdate: showReplay,
        onComplete: () => (aim = null),
      });
    };
    const playThrough = () => {
      gsap.killTweensOf(replay);
      aim = null;
      replay.f = 0;
      glide(1, 2.6);
    };

    if (Draggable) {
      const follow = function () {
        replay.f = replay.span ? this.x / replay.span : 1;
        showReplay();
      };
      replay.drag = Draggable.create(handle, {
        type: "x",
        bounds: track,
        inertia: Boolean(Inertia),
        edgeResistance: 0.9,
        throwResistance: 2600,
        cursor: "ew-resize",
        activeCursor: "ew-resize",
        zIndexBoost: false,
        onPress() {
          gsap.killTweensOf(replay);
          aim = null;
          replay.used = true;
          replay.held = true;
          replay.line = 0;
          replay.lens = 1;
          figure.classList.add("scrubbing");
        },
        onDrag: follow,
        onThrowUpdate: follow,
        onRelease() {
          if (!this.isThrowing) replay.held = false;
          figure.classList.remove("scrubbing");
        },
        onThrowComplete() {
          replay.held = false;
          showReplay();
        },
      })[0];
    }

    listen(handle, "keydown", (event) => {
      const plot = chart.plot;
      if (!plot) return;
      const end = plot.median.length;
      const x = plot.xs[0] + replay.f * (plot.xs[end] - plot.xs[0]);
      let at = 0;
      for (let position = 1; position <= end; position++) if (Math.abs(plot.xs[position] - x) < Math.abs(plot.xs[at] - x)) at = position;
      if (aim != null) at = Math.min(end, aim);
      const moves = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -6, PageUp: 6 };
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        playThrough();
        return;
      }
      if (event.key === "Home") at = 0;
      else if (event.key === "End") at = end;
      else if (moves[event.key]) at = Math.max(0, Math.min(end, at + moves[event.key]));
      else return;
      event.preventDefault();
      aim = at;
      glide((plot.xs[at] - plot.xs[0]) / (plot.xs[end] - plot.xs[0]), 0.3);
    });
    listen(handle, "dblclick", playThrough);
    layReplay();
  }

  /** Depth at the top of the page. As the reader scrolls away, the headline leaves a little faster than the
      standfirst, and both leave faster than the chart, so the chart reads as the layer behind them.
      Transforms only, tied to the scroll, and sized from the section so a phone gets a smaller shift. */
  function depth() {
    const hero = document.querySelector(".hero");
    const title = hero && hero.querySelector("h1");
    const text = hero && hero.querySelector(".standfirst");
    if (!title) return;
    const tied = () => ({ trigger: hero, start: 0, end: () => "+=" + hero.offsetHeight, scrub: true, invalidateOnRefresh: true });
    gsap.to(title, { y: () => -0.1 * hero.offsetHeight, ease: "none", scrollTrigger: tied() });
    if (text) gsap.to(text, { y: () => -0.05 * hero.offsetHeight, ease: "none", scrollTrigger: tied() });
  }

  /** The ticker tape: one seamless loop that eases to a stop under the pointer or the pause button. */
  function tape() {
    const band = document.getElementById("tape");
    const run = document.getElementById("tape-run");
    const toggle = document.getElementById("tape-toggle");
    if (!band || !run || run.children.length < 2) return;

    const loop = gsap.to(run, { xPercent: -50, duration: (run.children.length / 2) * (IPO.TAPE_SECONDS_EACH || 1.5), ease: "none", repeat: -1 });
    loop.totalTime(loop.duration() * 40); // far enough in that it can also run backwards
    let over = false;
    const stopped = () => over || band.classList.contains("paused");
    const pace = () => {
      gsap.to(loop, { timeScale: stopped() ? 0 : 1, duration: stopped() ? 0.5 : 0.9, ease: "power2.out", overwrite: true });
    };
    // The tape feels the scroll: it races ahead on the way down and runs backwards on the way up.
    const calm = gsap.delayedCall(0.2, pace).pause();
    ScrollTrigger.create({
      trigger: band,
      start: "top bottom",
      end: "bottom top",
      onUpdate: (self) => {
        const push = gsap.utils.clamp(-9, 9, self.getVelocity() / 240);
        if (stopped() || Math.abs(push) < 0.5) return;
        gsap.to(loop, { timeScale: push > 0 ? 1 + push : push, duration: 0.25, ease: "power2.out", overwrite: true });
        calm.restart(true);
      },
    });
    listen(band, "pointerenter", (event) => {
      if (event.pointerType !== "mouse") return; // a finger has no "leave", so a tap would stop the tape for good
      over = true;
      pace();
    });
    listen(band, "pointerleave", () => {
      over = false;
      pace();
    });
    if (toggle) listen(toggle, "click", pace); // the page flips the "paused" class first
    pace();

    // The tape can be pulled along by hand. Let go and it keeps the speed of the pull for a moment.
    const view = band.querySelector(".tape-view");
    if (Observer && view) {
      let pulled = false;
      const pull = Observer.create({
        target: view,
        type: "touch,pointer",
        dragMinimum: 4,
        onPress: () => (pulled = false),
        onDrag: (self) => {
          const span = run.scrollWidth / 2;
          if (!span) return;
          pulled = true;
          loop.totalTime(loop.totalTime() - (self.deltaX / span) * loop.duration());
        },
        onDragEnd: (self) => {
          const span = run.scrollWidth / 2;
          if (!span || band.classList.contains("paused")) return;
          const push = gsap.utils.clamp(-14, 14, -self.velocityX / (span / loop.duration()));
          gsap.to(loop, { timeScale: push, duration: 0.15, ease: "power2.out", overwrite: true });
          calm.restart(true);
        },
      });
      tidy.push(() => pull.kill());
      // A pull that ends on a ticker must not also open that company.
      listen(view, "click", (event) => {
        if (!pulled) return;
        pulled = false;
        event.preventDefault();
        event.stopPropagation();
      }, true);
    }

    // Nothing runs while the tape is off screen.
    ScrollTrigger.create({
      trigger: band,
      start: "top bottom",
      end: "bottom top",
      onToggle: (self) => (self.isActive ? loop.play() : loop.pause()),
    });
  }

  /** The reading bar follows the scroll with a short lag. */
  function progress() {
    const bar = document.querySelector(".progress i");
    if (!bar) return;
    gsap.fromTo(bar, { scaleX: 0 }, { scaleX: 1, ease: "none", scrollTrigger: { start: 0, end: "max", scrub: 0.4 } });
  }

  /** A marker under the masthead link for the part of the page being read. */
  function nav() {
    const bar = document.querySelector(".masthead nav");
    if (!bar) return;
    const marker = document.createElement("i");
    marker.className = "nav-here";
    marker.setAttribute("aria-hidden", "true");
    bar.append(marker);
    tidy.push(() => marker.remove());

    const stops = [
      ["#the-pop", ".chapter.blue", ".chapter.red"],
      ["#the-fade", ".chapter.red", ".chapter.yellow"],
      ["#the-few", ".chapter.yellow", ".chapter.ink"],
      ["#the-list", ".chapter.ink", "#method"],
      ["#method", "#method", "footer"],
    ];
    let current = null;
    const point = (link, quick) => {
      current = link;
      all("a", bar).forEach((other) => {
        if (other === link) other.setAttribute("aria-current", "location");
        else other.removeAttribute("aria-current");
      });
      if (!link || !link.offsetWidth) return gsap.to(marker, { autoAlpha: 0, duration: 0.25, overwrite: true });
      return gsap.to(marker, {
        x: link.offsetLeft + 11,
        width: link.offsetWidth - 22,
        autoAlpha: 1,
        duration: quick ? 0 : 0.5,
        ease: EASE,
        overwrite: true,
      });
    };
    tidy.push(() => all("a", bar).forEach((link) => link.removeAttribute("aria-current")));

    // Under the pointer a link reshuffles its letters and settles again.
    if (Scramble) {
      all("a", bar).forEach((link) => {
        const text = link.textContent;
        listen(link, "pointerenter", (event) => {
          if (event.pointerType !== "mouse") return;
          gsap.to(link, { scrambleText: { text, chars: "lowerCase", speed: 0.9, tweenLength: false }, duration: 0.45, ease: "none", overwrite: true });
        });
        tidy.push(() => {
          gsap.killTweensOf(link);
          link.textContent = text;
        });
      });
    }

    for (const [href, from, to] of stops) {
      const link = bar.querySelector(`a[href="${href}"]`);
      const first = document.querySelector(from);
      const next = document.querySelector(to);
      if (!link || !first || !next) continue;
      ScrollTrigger.create({
        trigger: first,
        start: "top 50%",
        endTrigger: next,
        end: to === "footer" ? "bottom top" : "top 50%",
        onToggle: (self) => {
          if (self.isActive) point(link);
          else if (current === link) point(null);
        },
      });
    }
    listen(window, "resize", () => current && point(current, true));
  }

  /** A link to a place on this page travels there, instead of jumping. */
  function jumps() {
    if (!ScrollTo) return;
    const mast = document.querySelector(".masthead");
    listen(document, "click", (event) => {
      const link = event.target.closest ? event.target.closest('a[href^="#"]') : null;
      if (!link || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const name = link.getAttribute("href").slice(1);
      const target = name ? document.getElementById(name) : null;
      if (!target) return;
      event.preventDefault();
      rest();
      const room = (mast ? mast.offsetHeight : 0) + (target.classList.contains("chapter-anchor") ? 0 : 12);
      const y = name === "top" ? 0 : Math.max(0, target.getBoundingClientRect().top + window.scrollY - room);
      gsap.to(window, {
        scrollTo: { y, autoKill: true },
        duration: gsap.utils.clamp(0.6, 1.5, Math.abs(y - window.scrollY) / 4200),
        ease: SWAP,
        overwrite: true,
      });
      history.pushState(null, "", "#" + name);
      if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
      target.focus({ preventScroll: true });
    });
  }

  /** The wheel, smoothed. A mouse wheel moves a page a hundred pixels at a time, and every scene tied to the
      scroll would move in the same jolts. This takes each turn of the wheel as a place to get to and carries
      the page there over a few frames, so a held scene plays as one movement. The page still scrolls the
      browser's own way: keys, the scroll bar, touch and links are left alone, and any of them takes over at once. */
  function glide() {
    if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    let goal = 0;
    let at = 0;
    let seen = 0;
    let moving = false;
    rest = () => {
      moving = false;
    };
    /** Something inside the page that scrolls by itself keeps its wheel. */
    const owns = (node, dy) => {
      for (let part = node; part && part !== document.body && part !== root; part = part.parentElement) {
        if (part.scrollHeight <= part.clientHeight + 1) continue;
        const flow = getComputedStyle(part).overflowY;
        if (flow !== "auto" && flow !== "scroll") continue;
        if (dy < 0 ? part.scrollTop > 0 : part.scrollTop + part.clientHeight < part.scrollHeight - 1) return true;
      }
      return false;
    };
    listen(window, "wheel", (event) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY) || !event.deltaY) return;
      if (document.querySelector("dialog[open]") || (event.target.nodeType === 1 && owns(event.target, event.deltaY))) return;
      event.preventDefault();
      if (!moving) {
        goal = at = seen = window.scrollY;
        moving = true;
        gsap.killTweensOf(window); // a link's journey gives way to the wheel
      }
      const unit = event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? window.innerHeight : 1;
      goal = gsap.utils.clamp(0, Math.max(0, root.scrollHeight - window.innerHeight), goal + event.deltaY * unit);
    }, { passive: false });
    const step = (time, elapsed) => {
      if (!moving) return;
      // Something else moved the page since the last frame: a key, the scroll bar, a link. It takes over.
      if (Math.abs(window.scrollY - seen) > 2) {
        moving = false;
        return;
      }
      const gap = goal - at;
      if (Math.abs(gap) < 0.5) {
        at = goal;
        moving = false;
      } else {
        at += gap * (1 - Math.exp(-Math.min(elapsed, 50) / 135));
      }
      window.scrollTo(0, at);
      seen = window.scrollY;
      // Every held scene takes its place in the same frame as the page.
      ScrollTrigger.update();
    };
    gsap.ticker.add(step, false, true);
    tidy.push(() => {
      gsap.ticker.remove(step);
      rest = () => {};
    });
  }

  /** Exhibit 1 in a window too small for its two columns. The chart holds the screen and the scroll steps it
      through the first year, a stretch of scroll for each step of the story. The tabs over it still work:
      choosing one walks the page to that step. */
  function story() {
    const stage = document.querySelector("#dots-scrolly .scrolly-stage");
    const told = IPO.story;
    if (!stage || !told || !told.keys.length) return;
    const mast = document.querySelector(".masthead");
    const room = () => window.innerHeight - (mast ? mast.offsetHeight : 0);
    const last = told.keys.length - 1;
    fitted(
      () => {
        if (told.active()) return false;
        // Held, the block is more compact. Measure it that way.
        stage.classList.add("held");
        const fits = stage.offsetHeight + 16 <= room();
        if (!fits) stage.classList.remove("held");
        return fits;
      },
      (held) => {
        if (!held) return null;
        stage.classList.add("held");
        const trigger = ScrollTrigger.create({
          trigger: stage,
          start: () => "top " + Math.round((mast ? mast.offsetHeight : 0) + Math.max(8, (room() - stage.offsetHeight) / 2)),
          end: () => "+=" + Math.round(Math.max(260, window.innerHeight * 0.5) * last),
          pin: true,
          anticipatePin: 1,
          onUpdate: (self) => told.show(told.keys[Math.round(self.progress * last)]),
        });
        told.hold((key) => {
          const share = Math.max(0, told.keys.indexOf(key)) / last;
          rest();
          gsap.to(window, { scrollTo: { y: trigger.start + share * (trigger.end - trigger.start), autoKill: true }, duration: 0.7, ease: SWAP, overwrite: true });
          return true;
        });
        return () => {
          told.hold(null);
          trigger.kill();
          stage.classList.remove("held");
        };
      });
  }

  /** The finding in four sentences, as a film. The block holds the screen and shows one sentence at a time.
      Under it stands a dot for every IPO, and the scroll walks the dots to wherever the sentence puts them:
      along the IPO price line, then above or below it after the first day, then after a year, then spread
      along their one-year returns, then the same with the ten best set aside. charts.js says where each dot
      stands in each arrangement. This only moves them, so every figure on screen is the true one throughout. */
  const FILM_SCREENS = 4.3; // how many screens of scroll the film takes

  function statement() {
    const block = document.getElementById("statement");
    const text = block && block.querySelector(".statement-text");
    if (!text || !IPO.film) return;
    const mast = document.querySelector(".masthead");
    const mastHeight = () => (mast ? mast.offsetHeight : 0);
    const said = all(".s-line", text);
    const lead = IPO.el("span", { class: "s-line s-lead", "aria-hidden": "true",
      text: IPO.format.count(IPO.ipos.length) + " IPOs. One dot each, standing on the IPO price." });
    const field = IPO.el("div", { class: "film-field", "aria-hidden": "true" });
    const bar = IPO.el("span", { class: "film-bar", "aria-hidden": "true" });
    text.prepend(lead);
    text.after(field);
    block.append(bar);
    block.classList.add("film");
    const captions = [lead, ...said];

    const make = () => {
      const cover = sheet(block);
      const splits = SplitText ? captions.map((caption) => SplitText.create(caption, { type: "lines", mask: "lines", aria: "none" })) : [];
      // Room for descenders, on one side only, as for every masked line on the page.
      splits.forEach((split) => gsap.set(split.masks, { paddingBottom: "0.14em", marginBottom: "-0.14em" }));
      // Splitting a line leaves an empty copy beside each figure and each coloured phrase. They go, so a
      // figure is in the page once. The sentence gets its own markup back when the split is undone.
      captions.forEach((caption) => all("b:empty, em:empty", caption).forEach((shell) => shell.remove()));
      const parts = captions.map((caption, index) => (splits[index] ? splits[index].lines : [caption]));
      const plot = IPO.film(field, Math.round(field.clientWidth), Math.round(field.clientHeight));
      const clear = () => {
        if (cover) cover();
        splits.forEach((split) => split.revert());
        gsap.set([field, bar, ...captions], { clearProps: "all" });
      };
      if (!plot) return clear;

      const dots = all(".film-dot", field);
      const [onLine, firstDay, yearOn, spread, without] = plot.states;
      const tokens = getComputedStyle(field);
      const tones = { wait: "--ink", up: "--up", down: "--down", flat: "--flat" };
      for (const name of Object.keys(tones)) tones[name] = tokens.getPropertyValue(tones[name]).trim() || "#888";
      const across = (state) => ({
        x: (index) => state[index].x,
        scale: (index) => state[index].s,
        color: (index) => tones[state[index].tone],
        fillOpacity: (index) => 1 - state[index].ring,
        strokeOpacity: (index) => state[index].ring,
        opacity: (index) => state[index].show,
      });
      const upDown = (state) => ({ y: (index) => state[index].y });
      const note = (name) => all(`.film-note[data-for="${name}"]`, field);
      const mark = (name) => field.querySelector(`.film-marker[data-for="${name}"]`);
      const median = mark("median");
      const mean = mark("mean");
      const meanAll = mean.querySelector('[data-for="all"]');
      const meanRest = mean.querySelector('[data-for="rest"]');
      const price = field.querySelector(".film-line");

      gsap.set(dots, { ...across(onLine), ...upDown(onLine) });
      gsap.set(parts.slice(1).flat(), { yPercent: 118 });
      gsap.set([note("day"), note("year"), note("axis"), note("aside"), median, mean, meanRest], { autoAlpha: 0 });
      gsap.set(median, { x: plot.marks.median });
      gsap.set(mean, { x: plot.marks.mean });

      // On the way up the screen the line draws itself, oldest IPO first.
      const arrive = gsap.fromTo(field, { clipPath: "inset(-12% 100% -12% -4%)" }, {
        clipPath: "inset(-12% -4% -12% -4%)",
        ease: "power1.inOut",
        scrollTrigger: { trigger: block, start: "top 86%", end: () => "top " + (mastHeight() + 1), scrub: 0.4 },
      });

      const timeline = gsap.timeline({
        defaults: { ease: "none" },
        scrollTrigger: {
          trigger: block,
          start: () => "top " + mastHeight(),
          // The film, then one more screen while the scorecard comes up over it.
          end: () => "+=" + Math.round(window.innerHeight * FILM_SCREENS + (cover ? block.offsetHeight : 0)),
          pin: true,
          anticipatePin: 1,
          scrub: 0.4,
        },
      });
      const later = { immediateRender: false };
      // A sentence rises out of its mask line by line, and leaves through the top of it.
      const show = (index, at) => timeline.fromTo(parts[index], { yPercent: 118 },
        { yPercent: 0, duration: 0.55, ease: "power3.out", stagger: 0.08, ...later }, at);
      const hide = (index, at) => timeline.fromTo(parts[index], { yPercent: 0 },
        { yPercent: -118, duration: 0.36, ease: "power2.in", stagger: 0.05, ...later }, at);
      const fade = (targets, to, at, span) => timeline.fromTo(targets, { autoAlpha: 1 - to },
        { autoAlpha: to, duration: span || 0.26, ease: "power1.inOut", ...later }, at);
      /** Walk every dot from one arrangement to the next. Sideways and up-and-down run on different curves,
          so a dot travels on an arc. `order` says how far into the move each dot sets off. */
      const move = (a, b, at, span, wave, order, lift) => {
        const wait = (index) => order[index] * wave;
        timeline.fromTo(dots, across(a), { ...across(b), duration: span, ease: "power2.inOut", stagger: wait, ...later }, at);
        timeline.fromTo(dots, upDown(a), { ...upDown(b), duration: span, ease: lift, stagger: wait, ...later }, at);
      };

      // The first day: each dot leaves the line for its side of it.
      hide(0, 0);
      fade(note("line"), 0, 0, 0.3);
      show(1, 0.3);
      move(onLine, firstDay, 0.1, 0.8, 0.55, plot.order.listed, "back.out(1.25)");
      fade(note("day"), 1, 1.3);

      // A year on: most of the dots above the line fall through it.
      hide(1, 2.5);
      fade(note("day"), 0, 2.5);
      show(2, 2.8);
      move(firstDay, yearOn, 2.7, 0.9, 0.5, plot.order.listed, "power3.inOut");
      fade(note("year"), 1, 3.95);

      // Every one-year return: the line turns upright and the dots stand along it, by how far they went.
      hide(2, 5.1);
      fade(note("year"), 0, 5.1);
      show(3, 5.4);
      timeline.fromTo(price, { attr: plot.line.flat }, { attr: plot.line.upright, duration: 1.2, ease: SWAP, ...later }, 5.25);
      move(yearOn, spread, 5.3, 1, 0.5, plot.order.returns, "power3.inOut");
      fade(note("axis"), 1, 6.4);
      fade(median, 1, 6.6);
      fade(mean, 1, 6.8);
      if (DrawSVG) {
        timeline.fromTo(median.querySelector("line"), { drawSVG: "0%" }, { drawSVG: "100%", duration: 0.4, ease: "power2.out", ...later }, 6.6);
        timeline.fromTo(mean.querySelector("line"), { drawSVG: "0%" }, { drawSVG: "100%", duration: 0.4, ease: "power2.out", ...later }, 6.8);
      }

      // Without the ten best: they leave the count, and the average comes back to the crowd.
      hide(3, 8);
      show(4, 8.3);
      move(spread, without, 8.2, 0.7, 0.4, plot.order.last, "power2.inOut");
      fade(note("aside"), 1, 9.1);
      fade(meanAll, 0, 8.55, 0.2);
      timeline.fromTo(mean, { x: plot.marks.mean }, { x: plot.marks.rest, duration: 0.9, ease: SWAP, ...later }, 8.7);
      fade(meanRest, 1, 9.5, 0.3);
      timeline.to({}, { duration: 0.9 }, 9.8);

      // A hairline along the bottom says how far through the film the reader is.
      const length = timeline.duration();
      timeline.fromTo(bar, { scaleX: 0 }, { scaleX: 1, duration: length, ease: "none" }, 0);
      // Nothing more happens in the film while the sheet covers it.
      if (cover) timeline.to({}, { duration: (length * block.offsetHeight) / (window.innerHeight * FILM_SCREENS) }, length);

      return () => {
        [arrive, timeline].forEach((tween) => {
          if (tween.scrollTrigger) tween.scrollTrigger.kill();
          tween.kill();
        });
        clear();
      };
    };

    // The film is drawn for the room it has, so a window of another size gets another drawing.
    let undo = make();
    let wide = window.innerWidth;
    const again = gsap.delayedCall(0.3, () => {
      if (!ctx) return;
      if (undo) undo();
      undo = null;
      ctx.add(() => {
        undo = make();
      });
      ScrollTrigger.sort();
      ScrollTrigger.refresh();
    }).pause();
    listen(window, "resize", () => {
      // A phone's toolbar sliding away changes the height and nothing else. That is not a new screen.
      if (window.innerWidth === wide && ScrollTrigger.isTouch === 1) return;
      wide = window.innerWidth;
      again.restart(true);
    });
    tidy.push(() => {
      again.kill();
      if (undo) undo();
      block.classList.remove("film");
      lead.remove();
      field.remove();
      bar.remove();
    });
  }

  // ---------- Blocks coming into view ----------

  /** Exhibit headers: the rule draws across, the heading rises line by line out of a mask, the text follows.
      Figures and tables get no entrance of their own. A chart builds its own marks, and that is the motion. */
  function heads() {
    all(".ex-head[data-reveal]").forEach((head) => {
      const eyebrow = head.querySelector(".eyebrow");
      const title = head.querySelector("h2");
      const text = all(".ex-text > *", head);
      gsap.set(head, { autoAlpha: 0 });
      enter(head, () => {
        const timeline = gsap.timeline({ defaults: { ease: EASE } });
        timeline.set(head, { autoAlpha: 1 }, 0);
        if (eyebrow) {
          timeline.fromTo(eyebrow,
            { clipPath: "inset(0% 100% 0% 0%)" },
            { clipPath: "inset(0% 0% 0% 0%)", duration: 0.95, ease: SWAP, clearProps: "clipPath" }, 0);
        }
        if (title) timeline.add(lines(title), 0.12);
        if (text.length) timeline.from(text, { autoAlpha: 0, y: 12, duration: 0.7, stagger: 0.08, clearProps: CLEAR }, 0.4);
        return timeline;
      });
    });
  }

  /** The scorecard: rows arrive in order, each bar fills from the split and its share rises into place. */
  function scorecard() {
    const grid = document.querySelector(".board-grid");
    if (!grid) return;
    gsap.set(grid, { autoAlpha: 0 });
    enter(grid, () => {
      const rows = all("#board tbody tr", grid);
      const timeline = gsap.timeline({ defaults: { ease: EASE } });
      timeline
        .set(grid, { autoAlpha: 1 }, 0)
        .from(all(".board-intro > *", grid), { autoAlpha: 0, y: 18, duration: 0.7, stagger: 0.08, clearProps: CLEAR }, 0)
        .from(all("#board thead", grid), { autoAlpha: 0, duration: 0.5, clearProps: CLEAR }, 0.1);
      from(timeline, rows, { autoAlpha: 0, duration: 0.5, stagger: 0.07, clearProps: CLEAR }, 0.15);
      rows.forEach((row, index) => {
        const at = 0.2 + index * 0.07;
        const [up, down] = all(".sharebar i", row);
        const share = row.querySelector(".share > span");
        if (up) timeline.from(up, { scaleX: 0, transformOrigin: "0% 50%", duration: 1.1, ease: EASE, clearProps: "transform" }, at);
        if (down) timeline.from(down, { scaleX: 0, transformOrigin: "100% 50%", duration: 1.1, ease: EASE, clearProps: "transform" }, at);
        if (share) timeline.add(rise(share, { duration: 0.9 }), at + 0.05);
      });
      return timeline;
    }, "top 86%");
  }

  /** A chapter opener: the word lands letter by letter, the sentence follows.
      The three openers with a crowd under the word then hold the screen while the scroll moves the crowd. */
  function chapters() {
    const mast = document.querySelector(".masthead");
    all(".chapter").forEach((chapter) => {
      const kicker = chapter.querySelector(".chapter-kicker");
      const word = chapter.querySelector(".chapter-word");
      const line = chapter.querySelector(".chapter-line");
      if (!word || !line) return;
      const numeral = line.querySelector(".led");
      const figure = chapter.querySelector(".crowd-figure");
      const host = figure && figure.querySelector(".crowd");

      let letters = null;
      if (host && SplitText) {
        chapter.classList.add("staged");
        tidy.push(() => chapter.classList.remove("staged"));
        const split = SplitText.create(word, { type: "chars" });
        letters = split.chars;
        tidy.push(() => split.revert());
      }

      gsap.set([kicker, word, line, figure].filter(Boolean), { autoAlpha: 0 });
      enter(chapter, () => {
        const timeline = gsap.timeline({ defaults: { ease: EASE } });
        timeline.set(word, { autoAlpha: 1 }, 0.05);
        if (kicker) timeline.to(kicker, { autoAlpha: 1, duration: 0.4, ease: "power1.out" }, 0);
        if (kicker && Scramble) {
          timeline.to(kicker, { scrambleText: { text: "{original}", chars: "lowerCase", speed: 0.5, tweenLength: false }, duration: 0.7, ease: "none" }, 0.05);
        }
        if (letters) {
          timeline.from(letters, {
            yPercent: 55,
            autoAlpha: 0,
            rotation: () => gsap.utils.random(-7, 7),
            duration: 0.9,
            // Only "The pop" overshoots. The other words land on the page's own curve.
            ease: chapter.classList.contains("blue") ? "back.out(1.7)" : EASE,
            stagger: 0.055,
          }, 0.05);
        } else {
          timeline.add(words(word), 0.05);
        }
        timeline.fromTo(line, { y: 26 }, { autoAlpha: 1, y: 0, duration: 0.8, clearProps: CLEAR }, 0.45);
        if (figure) {
          timeline.fromTo(figure, { clipPath: "inset(0% 100% 0% 0%)" },
            { autoAlpha: 1, clipPath: "inset(0% 0% 0% 0%)", duration: 1.1, ease: SWAP, clearProps: "clipPath,opacity,visibility" }, 0.5);
        }
        if (numeral) timeline.add(rise(numeral, { duration: 1.1 }), 0.5);
        return timeline;
      }, "top 74%");

      if (letters) {
        stage(chapter, host, figure, { letters, mast });
      } else {
        gsap.fromTo(word, { xPercent: 2.5 }, {
          xPercent: -2.5,
          ease: "none",
          scrollTrigger: { trigger: chapter, start: "top bottom", end: "bottom top", scrub: 0.6 },
        });
      }
    });
  }

  // How far each held scene runs, in screen heights of scroll. The one with two camera moves gets the most.
  const SCENE_SCREENS = { pop: 1.3, fade: 1.2, few: 1.5 }; // screens of scroll each crowd's scene takes

  /** Hold a chapter on screen and hand its scene to the scroll. The chapter sizes itself by the height of
      the screen, so it fits nearly every one. On a screen it cannot fit, the scene still follows the scroll, without the hold. */
  function stage(chapter, host, figure, parts) {
    // A readout that travels with the crowd. Whatever it says is true of the dots at that moment.
    const live = IPO.el("span", { class: "crowd-live", "aria-hidden": "true" });
    figure.append(live);
    const scene = { chapter, host, parts, live, mode: host.id.replace("crowd-", ""), timeline: null, at: 0 };
    scenes.set(host, scene);
    tidy.push(() => {
      scenes.delete(host);
      live.remove();
      // The camera gives the strip back whole.
      const chart = host.querySelector("svg");
      if (chart) shoot(chart, { zoom: 1 });
    });
    const mastHeight = () => (parts.mast ? parts.mast.offsetHeight : 0);
    compose(scene);
    fitted(
      () => chapter.offsetHeight <= window.innerHeight - mastHeight() + 6,
      (held) => {
        // A held chapter stays one more screen after its scene, while the exhibit comes up over it.
        const cover = held ? sheet(chapter) : null;
        const play = () => window.innerHeight * (SCENE_SCREENS[scene.mode] || 1.2);
        const whole = () => play() + (cover ? chapter.offsetHeight : 0);
        const part = (progress) => (held ? Math.min(1, (progress * whole()) / play()) : progress);
        const trigger = ScrollTrigger.create({
          trigger: chapter,
          start: held ? () => "top " + mastHeight() : "top 58%",
          end: held ? () => "+=" + Math.round(whole()) : "bottom 62%",
          pin: held,
          anticipatePin: held ? 1 : 0,
          onUpdate: (self) => chase(scene, part(self.progress)),
          onRefresh: (self) => chase(scene, part(self.progress), true),
        });
        return () => {
          trigger.kill();
          if (cover) cover();
        };
      });
  }

  /** Move a scene toward where the scroll is. It trails a little, so a notchy wheel still reads as one movement. */
  function chase(scene, progress, now) {
    scene.at = progress;
    if (!scene.timeline) return;
    if (now) {
      gsap.killTweensOf(scene.timeline);
      scene.timeline.progress(progress);
      return;
    }
    gsap.to(scene.timeline, { progress, duration: 0.55, ease: "power3.out", overwrite: true });
  }

  /** Build the scene for a crowd strip, from the marks the chart has just drawn.
      Every mark that stood somewhere else a moment earlier says how far away in data-from.
      Two of the scenes also move a camera over the strip. It only changes what is in the frame. */
  function compose(scene) {
    if (scene.timeline) scene.timeline.kill();
    const { chapter, host, mode, parts, live } = scene;
    const chart = host.querySelector("svg");
    const dots = all("circle.dot", host);
    const total = dots.length || 1;
    const shift = (node) => Number(node.dataset.from || 0);
    const late = all(".late", host);
    const timeline = gsap.timeline({ paused: true, defaults: { ease: "none" } });

    // ups[n] is how many of the first n IPOs to list end up above the IPO price.
    const ups = [0];
    dots.forEach((dot) => ups.push(ups[ups.length - 1] + (dot.classList.contains("up") ? 1 : 0)));
    const width = host.clientWidth;
    const height = (chart && Number(chart.getAttribute("height"))) || host.clientHeight;
    // What the camera has in the frame. A scene without a camera keeps the whole strip.
    let frame = { left: 0, top: 0, zoom: 1 };
    const film = (view) => {
      if (chart) frame = shoot(chart, view) || frame;
    };
    // The readout stands over the strip, at the place in the frame where the mark it speaks for is.
    const say = (x, text) => {
      const at = Math.max(0, Math.min(width, (x - frame.left) * frame.zoom));
      if (live.textContent !== text) live.textContent = text;
      gsap.set(live, { x: at, xPercent: width ? -100 * (at / width) : 0 });
    };
    // How many dots have set off by now, when dot i sets off at `first + spread * i / total` and is counted `lag` later.
    const setOff = (first, spread, lag) => Math.max(0, Math.min(total, Math.floor(((timeline.time() - first - lag) / spread) * total) + 1));
    let read = () => {};

    if (mode === "pop") {
      // The first day, in listing order. Every dot leaves the IPO price line for where it closed.
      dots.forEach((dot, position) => {
        timeline.fromTo(dot, { y: shift(dot) }, { y: 0, duration: 0.2, ease: "back.out(2.6)" }, 0.05 + 0.55 * (position / total));
      });
      // The camera opens close on the first IPOs to list. It walks along the crowd with the day-one closes,
      // keeping the newest of them in the middle of the frame, and pulls back until every IPO is in it.
      const close = width < 640 ? 1.5 : 1.8;
      const look = () => {
        const front = gsap.utils.clamp(0, 1, (timeline.time() - 0.05) / 0.55);
        const back = gsap.utils.clamp(0, 1, (front - 0.5) / 0.5);
        const zoom = close + (1 - close) * back * back * (3 - 2 * back);
        return { zoom, x: front * width, y: height / zoom / 2 };
      };
      read = () => {
        film(look());
        const n = setOff(0.05, 0.55, 0.1);
        say((n - 0.5) * (width / total), n ? `${ups[n]} of ${n} closed above` : "Before the first day");
      };
      // The word jumps with them, one letter after another.
      timeline.to(parts.letters, { y: "-0.07em", duration: 0.05, ease: "power2.out", stagger: { each: 0.075, repeat: 1, yoyo: true } }, 0.12);
      // The dots that stopped at a price ceiling rattle against it as the ceilings are named.
      if (late.length) timeline.fromTo(late, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.08, stagger: 0.03 }, 0.8);
      const pinned = all("circle.at-limit", host);
      if (pinned.length && CustomWiggle) {
        const rattle = gsap.timeline({ defaults: { ease: "rattle" } });
        rattle.to(pinned, { x: 2.4, duration: 0.14, stagger: { amount: 0.03, from: "random" } }, 0);
        timeline.add(rattle, 0.8);
      }
    } else if (mode === "fade") {
      // A year on. Each dot sinks from its first-day height to where it stood twelve months later,
      // and takes the colour of the side it ends on. The camera stands still here: the crowd does the moving.
      const style = getComputedStyle(chapter);
      const tint = { up: style.getPropertyValue("--dot-up").trim(), down: style.getPropertyValue("--dot-down").trim() };
      dots.forEach((dot, position) => {
        const at = 0.05 + 0.4 * (position / total);
        timeline.fromTo(dot, { y: shift(dot) }, { y: 0, duration: 0.4, ease: "power2.inOut" }, at);
        const was = dot.dataset.was;
        if (was && tint.up && tint.down) {
          timeline.fromTo(dot, { fill: tint[was] }, { fill: tint[was === "up" ? "down" : "up"], duration: 0.22, ease: "power1.inOut" }, at + 0.1);
        }
      });
      read = () => {
        const n = setOff(0.05, 0.4, 0.2);
        say((n - 0.5) * (width / total), n ? `${ups[n]} of ${n} still above` : "After the first day");
      };
      // The word does what it says: its last four letters dim and sink.
      const fading = parts.letters.slice(-4);
      timeline.to(fading, {
        opacity: (position) => [0.9, 0.74, 0.58, 0.42][position],
        y: (position) => `${(position + 1) * 0.022}em`,
        duration: 0.5,
        ease: "power1.inOut",
        stagger: 0.07,
      }, 0.2);
    } else {
      // The same year, with the scale opened up until the best IPO fits. Everything slides to its true height:
      // most of the crowd collapses onto the line and a handful are left standing.
      const movers = all("[data-from]", host);
      const open = gsap.fromTo(movers.length ? movers : {}, { y: (position, node) => shift(node) }, { y: 0, duration: 0.5, ease: "power3.inOut" });
      timeline.add(open, 0.06);
      if (late.length) timeline.fromTo(late, { autoAlpha: 0, x: -8 }, { autoAlpha: 1, x: 0, duration: 0.1, ease: "power2.out", stagger: 0.03 }, 0.5);
      // Then the camera goes in on the one that stands tallest, holds on its name, and comes back out.
      const camera = { zoom: 1, x: width / 2, y: height / 2 };
      const tallest = dots.reduce((best, dot) => (!best || Number(dot.getAttribute("cy")) < Number(best.getAttribute("cy")) ? dot : best), null);
      if (tallest) {
        const near = width < 640 ? 1.6 : 2.1;
        timeline
          .to(camera, { zoom: near, x: Number(tallest.getAttribute("cx")), y: height / near / 2, duration: 0.17, ease: "power2.inOut" }, 0.6)
          .to(camera, { zoom: 1, x: width / 2, y: height / 2, duration: 0.14, ease: "power2.inOut" }, 0.85);
        // The names of the reference heights stand at the left edge, where a close frame would cut them in half.
        // They step out while the camera is in and come back as it leaves.
        const marks = all(".guide text", host);
        if (marks.length) {
          const full = Number(getComputedStyle(marks[0]).opacity) || 1;
          timeline
            .to(marks, { opacity: 0, duration: 0.04 }, 0.6)
            .to(marks, { opacity: full, duration: 0.05 }, 0.94);
        }
      }
      timeline.to({}, { duration: 0.01 }, 0.99);
      // Halfway between two straight scales is still a straight scale. This is the return at its top edge.
      const scale = host.plot || { cap: 1.5, best: 1.5 };
      read = () => {
        film(camera);
        const part = open.ratio || 0;
        const top = 1 / ((1 - part) / (scale.cap + 1) + part / (scale.best + 1)) - 1;
        say(width, "Scale tops out at " + IPO.format.pct(top, 0));
      };
    }

    timeline.eventCallback("onUpdate", read);
    scene.timeline = timeline;
    timeline.progress(scene.at);
    read();
  }

  // The top edge of each colour chapter, as it comes up the screen. Each outline is a small chart of its chapter:
  // a jump on day one, a slide through the year, a flat crowd with a few towers.
  const EDGES = {
    blue: "M0 100 L0 88 L90 86 L150 10 L215 44 L330 58 L520 66 L760 73 L1000 78 L1000 100 Z",
    red: "M0 100 L0 12 L140 20 L300 40 L470 58 L660 74 L840 86 L1000 95 L1000 100 Z",
    yellow: "M0 100 L0 90 L170 90 L196 28 L222 90 L500 90 L530 4 L560 90 L790 90 L808 54 L826 90 L1000 90 L1000 100 Z",
  };

  /** A colour chapter's top edge takes the outline of its story on the way up the screen and lies flat as it arrives. */
  function edges() {
    if (!MorphSVG) return;
    all(".chapter-anchor").forEach((anchor) => {
      // A held chapter sits inside a spacer that ScrollTrigger put around it.
      const next = anchor.nextElementSibling;
      const chapter = next && (next.matches(".chapter") ? next : next.querySelector(".chapter"));
      const name = chapter && Object.keys(EDGES).find((key) => chapter.classList.contains(key));
      if (!name) return;
      // The flat edge has the same points as the outline, all on the baseline, so each point only moves up and down.
      const flat = EDGES[name].replace(/([ML]\s*[\d.]+)\s+[\d.]+/g, "$1 100");
      const outline = IPO.svg("path", { d: flat });
      const edge = IPO.svg("svg", { class: "chapter-edge " + name, viewBox: "0 0 1000 100", preserveAspectRatio: "none", "aria-hidden": "true" }, outline);
      anchor.append(edge);
      tidy.push(() => edge.remove());
      gsap.timeline({
        defaults: { ease: "none" },
        scrollTrigger: { trigger: anchor, start: "top bottom", end: "top 22%", scrub: 0.4 },
      })
        .to(outline, { morphSVG: { shape: EDGES[name], shapeIndex: 0 }, duration: 0.4, ease: "power2.out" })
        .to(outline, { morphSVG: { shape: flat, shapeIndex: 0 }, duration: 0.6, ease: "power2.inOut" });
    });
  }

  /** Exhibit 9's row of year cards. The block holds still and the scroll walks along the row, on a phone as
      on a desk. Only a screen too short for a card leaves the row to scroll sideways by hand. Either way a
      card's figures build as it comes into view. */
  function walk() {
    const block = document.getElementById("years");
    const view = block && block.querySelector(".years-view");
    const track = document.getElementById("years-track");
    if (!view || !track || !track.children.length) return;
    const cards = Array.from(track.children);
    const mast = document.querySelector(".masthead");

    const played = new WeakSet();
    const cardIn = (card) => {
      if (played.has(card) || !ctx) return;
      played.add(card);
      ctx.add(() => {
        const share = card.querySelector(".year-share");
        const strokes = all(".year-path path", card);
        const notes = all(".year-path text", card);
        const timeline = gsap.timeline({ defaults: { ease: EASE } });
        if (share) timeline.add(rise(share, { duration: 1 }), 0);
        if (strokes.length && DrawSVG) timeline.from(strokes, { drawSVG: 0, duration: 1.3, ease: "power2.inOut" }, 0.05);
        from(timeline, all(".year-path circle", card), { scale: 0, transformOrigin: "50% 50%", duration: 0.4, ease: "back.out(2.6)" }, 1.2);
        from(timeline, notes, { autoAlpha: 0, duration: 0.4, ease: "power1.out" }, 1.25);
      });
    };
    if ("IntersectionObserver" in window) {
      const seen = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          seen.unobserve(entry.target);
          cardIn(entry.target);
        }
      }, { threshold: 0.35 });
      cards.forEach((card) => seen.observe(card));
      tidy.push(() => seen.disconnect());
    }

    const sizes = gsap.matchMedia();
    tidy.push(() => {
      sizes.revert();
      gsap.set(track, { clearProps: "all" }); // the row goes back to scrolling sideways by itself
    });
    let settled = false;
    sizes.add("(min-height: 380px)", () => {
      const far = () => Math.max(0, track.scrollWidth - view.clientWidth);
      view.scrollLeft = 0;
      block.classList.add("walk");
      if (far() < 80) {
        block.classList.remove("walk");
        return undefined;
      }
      const slide = gsap.to(track, {
        x: () => -far(),
        ease: "none",
        scrollTrigger: {
          trigger: block,
          start: () => "top " + (mast ? mast.offsetHeight : 0),
          end: () => "+=" + far(),
          pin: true,
          scrub: 0.7,
          anticipatePin: 1,
          invalidateOnRefresh: true,
          // The row is lifted onto its own layer only for as long as it is moving.
          onToggle: (self) => (track.style.willChange = self.isActive ? "transform" : ""),
        },
      });
      // A card reached with the Tab key is brought into view by walking the page there. Left to itself the
      // browser would shift the row inside its window, and the walk would lose its place.
      const reach = (event) => {
        view.scrollLeft = 0;
        const card = event.target.closest ? event.target.closest(".year-card") : null;
        const trigger = slide.scrollTrigger;
        if (!card || !trigger) return;
        const box = card.getBoundingClientRect();
        if (box.left >= 0 && box.right <= window.innerWidth) return;
        const along = box.left - track.getBoundingClientRect().left - (view.clientWidth - box.width) / 2;
        const share = gsap.utils.clamp(0, 1, along / (far() || 1));
        window.scrollTo(0, trigger.start + share * (trigger.end - trigger.start));
      };
      const level = () => {
        if (view.scrollLeft) view.scrollLeft = 0;
      };
      track.addEventListener("focusin", reach);
      view.addEventListener("scroll", level);
      // The year on each card drifts across it, a little slower than the card crosses the screen.
      cards.forEach((card) => {
        const year = card.querySelector(".year-num");
        if (!year) return;
        gsap.fromTo(year, { x: 46 }, {
          x: -46,
          ease: "none",
          scrollTrigger: { trigger: card, containerAnimation: slide, start: "left right", end: "right left", scrub: true },
        });
      });
      // A sideways swipe or a sideways wheel walks the row too.
      const swipe = Observer ? Observer.create({
        target: view,
        type: "wheel,touch",
        onChangeX: (self) => {
          if (Math.abs(self.deltaX) <= Math.abs(self.deltaY)) return;
          window.scrollBy(0, self.event.type === "wheel" ? self.deltaX : -self.deltaX);
        },
      }) : null;
      if (settled) {
        ScrollTrigger.sort();
        ScrollTrigger.refresh();
      }
      return () => {
        if (swipe) swipe.kill();
        track.removeEventListener("focusin", reach);
        view.removeEventListener("scroll", level);
        track.style.willChange = "";
        block.classList.remove("walk");
      };
    });
    settled = true;
  }

  /** A marker rides the median line of exhibit 3 as the chart crosses the screen. Its label reads the
      nearest day that was measured, so it never shows a value between two of them. */
  function ride(host) {
    if (!host || !MotionPath) return;
    const old = riders.get(host);
    if (old) old.kill();
    riders.delete(host);
    const line = host.querySelector("path.line.up");
    const chart = host.querySelector("svg");
    const median = IPO.summary.path && IPO.summary.path.median;
    if (!line || !chart || !median) return;
    const numbers = (line.getAttribute("d").match(/-?\d+(\.\d+)?/g) || []).map(Number);
    const xs = numbers.filter((value, position) => position % 2 === 0);
    const values = [1, ...median];
    if (xs.length < 3 || xs.length > values.length) return;

    const worth = IPO.svg("text", { class: "worth", y: -25, "text-anchor": "middle" });
    const when = IPO.svg("text", { y: -11, "text-anchor": "middle" });
    const rider = IPO.svg("g", { class: "rider", "aria-hidden": "true" }, IPO.svg("circle", { r: 6 }), worth, when);
    chart.append(rider);
    const read = () => {
      const x = Number(gsap.getProperty(rider, "x"));
      let nearest = 0;
      for (let position = 1; position < xs.length; position++) if (Math.abs(xs[position] - x) < Math.abs(xs[nearest] - x)) nearest = position;
      worth.textContent = IPO.format.worth(values[nearest]);
      when.textContent = nearest === 0 ? "IPO price" : IPO.dayLabel(IPO.days[nearest - 1]).replace(" after listing", "");
    };
    const timeline = gsap.timeline({
      defaults: { ease: "none" },
      scrollTrigger: { trigger: host, start: "top 58%", end: "bottom 46%", scrub: 0.6 },
      onUpdate: read,
    });
    timeline
      .fromTo(rider, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.05 }, 0.02)
      .to(rider, { motionPath: { path: line }, duration: 1 }, 0)
      .to(rider, { autoAlpha: 0, duration: 0.05 }, 0.93);
    read();
    riders.set(host, timeline);
  }

  /** Rows of bars: each bar grows to its length, then its figures appear. A name can hold a button,
      so names are dimmed and never hidden. A hidden button could not be reached with the Tab key. */
  function bars(id) {
    const host = document.getElementById(id);
    if (!host) return;
    const marks = all(".bar", host);
    const spreads = all(".spread", host);
    const values = all(".value", host);
    const names = all(".name", host);
    if (!marks.length) return;
    gsap.set(marks, { scaleX: 0 });
    if (spreads.length) gsap.set(spreads, { scaleX: 0, transformOrigin: "0% 50%" });
    gsap.set([...values, ...names], { opacity: 0 });
    enter(host, () => {
      const timeline = gsap.timeline();
      timeline
        .to(names, { opacity: 1, duration: 0.4, ease: "power1.out", stagger: 0.05, clearProps: "opacity" }, 0)
        .to(marks, { scaleX: 1, duration: 0.95, stagger: 0.06, clearProps: "transform" }, 0.05)
        .fromTo(values, { x: -10 }, { opacity: 1, x: 0, duration: 0.5, stagger: 0.06, clearProps: "transform,opacity" }, 0.4);
      // The thin line for the middle half is drawn out after its bar has landed.
      if (spreads.length) timeline.to(spreads, { scaleX: 1, duration: 0.7, stagger: 0.06, clearProps: "transform" }, 0.5);
      return timeline;
    });
  }

  /** The money as one pot: in each row the money raised is laid out first, what it is worth now follows a beat
      behind, and the change between the two rises into place. */
  function pots() {
    const host = document.getElementById("fig-pots");
    const rows = host ? all(".pot", host) : [];
    if (!rows.length) return;
    gsap.set(all(".pot-bar i", host), { scaleX: 0 });
    gsap.set(all(".pot-name, .pot-bar span", host), { opacity: 0 });
    gsap.set(all(".pot-change", host), { ...SUNK });
    enter(host, () => {
      const timeline = gsap.timeline();
      rows.forEach((row, index) => {
        const at = index * 0.18;
        timeline
          .to(all(".pot-name, .pot-bar span", row), { opacity: 1, duration: 0.5, ease: "power1.out", clearProps: "opacity" }, at)
          .to(all(".pot-bar i", row), { scaleX: 1, duration: 1, stagger: 0.2, clearProps: "transform" }, at + 0.05);
        const change = row.querySelector(".pot-change");
        if (change) timeline.add(rise(change, { duration: 0.9 }), at + 0.55);
      });
      return timeline;
    });
  }

  /** "In short". The five findings land one after another as they are reached: each figure rises over its
      rule and its sentence follows. The links under them are dimmed until then and never hidden, so the
      Tab key still finds them. */
  function closing() {
    const block = document.getElementById("takeaways");
    if (!block) return;
    const eyebrow = block.querySelector(".eyebrow");
    const title = block.querySelector("h2");
    const head = [eyebrow, title].filter(Boolean);
    if (head.length) {
      gsap.set(head, { autoAlpha: 0 });
      enter(head[0], () => {
        const timeline = gsap.timeline().set(head, { autoAlpha: 1 }, 0);
        if (eyebrow) {
          timeline.fromTo(eyebrow, { clipPath: "inset(0% 100% 0% 0%)" },
            { clipPath: "inset(0% 0% 0% 0%)", duration: 0.95, ease: SWAP, clearProps: "clipPath" }, 0);
        }
        if (title) timeline.add(lines(title), 0.12);
        return timeline;
      });
    }

    // Findings that come into view together take turns, a beat apart.
    let free = 0;
    const turn = () => {
      const now = gsap.ticker.time;
      const wait = Math.max(0, free - now);
      free = now + wait + 0.14;
      return wait;
    };
    all(".takeaways li", block).forEach((item) => {
      const figure = item.querySelector(".led");
      const words = all("h3, p", item);
      if (figure) gsap.set(figure, { ...SUNK });
      gsap.set(words, { opacity: 0 });
      enter(item, () => {
        const timeline = gsap.timeline({ delay: turn() });
        if (figure) timeline.add(rise(figure, { duration: 1.05 }), 0);
        timeline.fromTo(words, { y: 14 }, { opacity: 1, y: 0, duration: 0.7, stagger: 0.07, clearProps: "transform,opacity" }, 0.12);
        return timeline;
      }, "top 88%");
    });

    const after = all(".closing-links, .how", block);
    if (!after.length) return;
    gsap.set(after, { opacity: 0 });
    enter(after[0], () => gsap.to(after, { opacity: 1, duration: 0.7, ease: "power1.out", stagger: 0.1, clearProps: "opacity" }), "top 94%");
  }

  /** The wordmark in the footer. Its letters drop in and bounce to rest. With a mouse, each one can be
      picked up and thrown, and it springs back to its place. */
  function footer() {
    const word = document.querySelector(".footer-word");
    const base = word && word.closest("footer");
    if (!base || !SplitText) return;
    const split = SplitText.create(word, { type: "chars", aria: "none" });
    const letters = split.chars;
    let drags = [];
    tidy.push(() => {
      drags.forEach((drag) => drag.kill());
      word.classList.remove("loose");
      gsap.killTweensOf(letters);
      split.revert();
    });
    if (!letters.length) return;

    // Letters can be picked up once they have landed. Before that they are not where they belong,
    // and Draggable would hold each one to wherever it found it.
    const loosen = () => {
      if (drags.length || !ctx || !Draggable || !window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
      word.classList.add("loose");
      const home = (letter) => gsap.to(letter, { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, duration: 1.1, ease: "elastic.out(1, 0.42)", overwrite: true });
      drags = Draggable.create(letters, {
        type: "x,y",
        bounds: base,
        inertia: Boolean(Inertia),
        edgeResistance: 0.8,
        throwResistance: 1400,
        onPress() {
          gsap.killTweensOf(this.target);
          gsap.to(this.target, { rotation: gsap.utils.random(-16, 16), scaleX: 1, scaleY: 1, duration: 0.25 });
        },
        onRelease() {
          if (!this.isThrowing) home(this.target);
        },
        onThrowComplete() {
          home(this.target);
        },
      });
    };

    const waits = letters.map(() => gsap.utils.random(0, 0.45));
    const wait = (position) => waits[position];
    gsap.set(letters, { autoAlpha: 0 });
    enter(word, () => {
      const drop = { duration: 1.3, ease: CustomBounce ? "drop" : "bounce.out", stagger: wait };
      const timeline = gsap.timeline({ onComplete: loosen });
      timeline
        .set(letters, { autoAlpha: 1 }, 0)
        .from(letters, { y: () => -(word.offsetHeight * 1.5 + 80), rotation: () => gsap.utils.random(-24, 24), ...drop, clearProps: "transform" }, 0);
      // Each letter flattens a little every time it lands.
      if (CustomBounce) timeline.to(letters, { scaleX: 1.2, scaleY: 0.74, transformOrigin: "50% 100%", ...drop, ease: "drop-squash" }, 0);
      return timeline;
    }, "top 94%");
  }

  // ---------- Charts ----------

  /** One dot per IPO. The crowd fills in from the worst first day to the best. */
  function dotsIn(host) {
    const dots = all("circle.dot", host)
      .sort((a, b) => Number(a.style.getPropertyValue("--i")) - Number(b.style.getPropertyValue("--i")));
    if (!dots.length) return null;
    const timeline = gsap.timeline({ paused: true });
    timeline.from(dots, { attr: { r: 0 }, duration: 0.5, ease: "back.out(2.2)", stagger: { amount: 1.1 } }, 0);
    // The chart shows and hides each note itself, by its group. Only the words inside are held back here.
    from(timeline, all(".note text", host), { autoAlpha: 0, duration: 0.45, stagger: 0.05, clearProps: "opacity,visibility" }, 1.15);
    return from(timeline, all(".marker", host), { autoAlpha: 0, duration: 0.5, clearProps: "opacity,visibility" }, 0.95);
  }

  /** How first days ended: each block rises from the baseline. */
  function segmentsIn(host) {
    const blocks = all(".seg i", host);
    if (!blocks.length) return null;
    const timeline = gsap.timeline({ paused: true });
    timeline.from(blocks, { scaleY: 0, transformOrigin: "50% 100%", duration: 0.95, stagger: 0.09, clearProps: "transform" }, 0);
    return from(timeline, all(".seg b", host), { autoAlpha: 0, y: 8, duration: 0.5, stagger: 0.09, clearProps: CLEAR }, 0.3);
  }

  /** Value of Rp 100: the lines draw from the IPO price to the end of the year. */
  function pathIn(host) {
    const strokes = all("path.line", host);
    if (!strokes.length) return null;
    const fills = all("path.area, path.band", host);
    const timeline = gsap.timeline({ paused: true });
    if (DrawSVG) timeline.from(strokes, { drawSVG: 0, duration: 1.5, ease: "power2.inOut" }, 0);
    else timeline.from(strokes, { autoAlpha: 0, duration: 0.8 }, 0);
    from(timeline, fills, { autoAlpha: 0, duration: 0.9, ease: "power1.out", clearProps: "opacity,visibility" }, 0.75);
    from(timeline, all(".first-close circle", host), { scale: 0, transformOrigin: "50% 50%", duration: 0.4, ease: "back.out(2.6)" }, 0.3);
    from(timeline, all(".first-close text", host), { autoAlpha: 0, duration: 0.4 }, 0.4);
    from(timeline, all(".ends circle", host), { scale: 0, transformOrigin: "50% 50%", duration: 0.45, ease: "back.out(2.6)", stagger: 0.08 }, 1.3);
    from(timeline, all(".ends text", host), { autoAlpha: 0, x: -6, duration: 0.45, stagger: 0.05 }, 1.38);
    return timeline;
  }

  /** Three buyers for each holding period. The buyer at the IPO price lands first, the gap opens,
      then the buyer at the first close and the buyer at the first close below the ceiling land in turn. */
  function flipIn(host) {
    const columns = all("g.col", host);
    if (!columns.length) return null;
    const timeline = gsap.timeline({ paused: true });
    columns.forEach((column, index) => {
      const at = index * 0.09;
      const guide = column.querySelector("line.guide");
      const pop = { scale: 0, transformOrigin: "50% 50%", duration: 0.42, ease: "back.out(2.4)" };
      from(timeline, all("circle.halo", column), { ...pop }, at);
      if (guide) timeline.from(guide, { attr: { y2: guide.getAttribute("y1") }, duration: 0.5, ease: "power2.out" }, at + 0.12);
      from(timeline, all("circle.hollow", column), { ...pop }, at + 0.4);
      from(timeline, all("path.diamond", column), { ...pop }, at + 0.52);
      from(timeline, all("text.val", column), { autoAlpha: 0, duration: 0.4, ease: "power1.out" }, at + 0.34);
    });
    return timeline;
  }

  /** When each IPO made its high: the towers build from listing day to the end of the year, so the first
      week's stands before anything else does. Then the day half of them had peaked by is marked. */
  function highIn(host) {
    const dots = all("g.dots circle", host);
    if (!dots.length) return null;
    const timeline = gsap.timeline({ paused: true });
    timeline.from(dots, { y: -16, autoAlpha: 0, duration: 0.45, ease: "power2.out", stagger: { amount: 1.3 }, clearProps: CLEAR }, 0);
    from(timeline, all(".marker", host), { autoAlpha: 0, y: -8, duration: 0.5, clearProps: CLEAR }, 1.05);
    return from(timeline, all(".note text", host), { autoAlpha: 0, duration: 0.45, ease: "power1.out", stagger: 0.07, clearProps: "opacity,visibility" }, 1.25);
  }

  /** Trading by month: the bars grow from the axis in order, and the ones that carry a figure get it as they land. */
  function monthsIn(host) {
    const months = all("path.bar-plain", host);
    if (!months.length) return null;
    const timeline = gsap.timeline({ paused: true });
    timeline.from(months, { scaleY: 0, transformOrigin: "50% 100%", duration: 0.8, stagger: 0.05, clearProps: "transform" }, 0);
    return from(timeline, all("text.val", host), { autoAlpha: 0, y: 6, duration: 0.45, stagger: 0.25, clearProps: CLEAR }, 0.45);
  }

  /** Every one-year return: the bars grow away from zero, worst to best. Then the two reference lines. */
  function skewIn(host) {
    const zero = host.querySelector("line.baseline");
    const bars = all("svg > path.up, svg > path.down", host);
    if (!zero || !bars.length) return null;
    const timeline = gsap.timeline({ paused: true });
    timeline.from(bars, { scaleY: 0, svgOrigin: "0 " + zero.getAttribute("y1"), duration: 0.7, ease: EASE, stagger: { amount: 1.1 } }, 0);
    all("line.guide", host).forEach((guide, index) => {
      timeline.from(guide, { attr: { x2: guide.getAttribute("x1") }, duration: 0.8, ease: "power2.inOut" }, 1.1 + index * 0.15);
    });
    from(timeline, all("rect.off", host), { autoAlpha: 0, duration: 0.3, stagger: 0.03 }, 1.5);
    from(timeline, all("text.ref", host), { autoAlpha: 0, duration: 0.5, stagger: 0.12 }, 1.45);
    return timeline;
  }

  /** Deal size: the dots start on the IPO price line and travel out to their one-year value. */
  function sizeIn(host) {
    const start = host.querySelector("line.baseline");
    const dots = all("svg > circle:not(.ring)", host);
    if (!start || !dots.length) return null;
    const timeline = gsap.timeline({ paused: true });
    from(timeline, all("text.lab", host), { autoAlpha: 0, duration: 0.5, stagger: 0.06 }, 0);
    timeline.from(dots, { attr: { cx: start.getAttribute("x1") }, autoAlpha: 0, duration: 0.95, ease: EASE, stagger: { amount: 0.55 } }, 0.05);
    return from(timeline, all("line.median-tick", host), { scaleY: 0, transformOrigin: "50% 50%", duration: 0.5, ease: "back.out(2)", stagger: 0.07 }, 0.85);
  }

  /** Every IPO by date: the bubbles appear in the order the companies listed. Then each year's median. */
  function timelineIn(host) {
    const bubbles = all("circle.bubble", host)
      .sort((a, b) => Number(a.getAttribute("cx")) - Number(b.getAttribute("cx")));
    if (!bubbles.length) return null;
    const timeline = gsap.timeline({ paused: true });
    timeline.from(bubbles, { scale: 0, transformOrigin: "50% 50%", duration: 0.6, ease: "back.out(1.7)", stagger: { amount: 1.3 } }, 0);
    all("line.median-tick", host).forEach((bar) => {
      timeline.from(bar, { attr: { x2: bar.getAttribute("x1") }, duration: 0.7, ease: "power2.out" }, 1.15);
    });
    // The index under the bubbles is drawn across the same five years while they arrive.
    const index = all("path.index", host);
    if (index.length && DrawSVG) timeline.from(index, { drawSVG: 0, duration: 1.6, ease: "power1.inOut" }, 0.1);
    from(timeline, all("circle.index-dot", host), { scale: 0, transformOrigin: "50% 50%", duration: 0.4, ease: "back.out(2.6)" }, 1.65);
    return from(timeline, all("text.lab", host), { autoAlpha: 0, duration: 0.4, stagger: 0.04 }, 1.35);
  }

  /** Where the money went: the blocks arrive from the largest deal down. */
  function treemapIn(host) {
    const cells = all("g.cell", host);
    if (!cells.length) return null;
    // The big blocks scale in one by one. The small ones only fade, which costs far less to draw.
    const big = cells.slice(0, 36);
    const small = cells.slice(36);
    const timeline = gsap.timeline({ paused: true });
    timeline.from(big, { autoAlpha: 0, scale: 0.82, transformOrigin: "50% 50%", duration: 0.55, ease: EASE, stagger: { amount: 0.75 }, clearProps: CLEAR }, 0);
    if (small.length) timeline.from(small, { autoAlpha: 0, duration: 0.4, ease: "power1.out", stagger: { amount: 0.7 }, clearProps: "opacity,visibility" }, 0.45);
    return timeline;
  }

  const ENTRANCES = {
    "fig-dots": dotsIn,
    "fig-outcomes": segmentsIn,
    "fig-fade": pathIn,
    "fig-high": highIn,
    "fig-liquidity": monthsIn,
    "fig-flip": flipIn,
    "fig-skew": skewIn,
    "fig-size": sizeIn,
    "fig-timeline": timelineIn,
    "fig-treemap": treemapIn,
  };

  function entranceFor(host) {
    if (ENTRANCES[host.id]) return ENTRANCES[host.id];
    if (host.closest("#fig-debuts, dialog")) return pathIn;
    return null;
  }

  /** Get a chart ready to build when it scrolls into view. A chart that has already played
      and is drawn again, after a resize, is left exactly as drawn. */
  function arm(host) {
    const state = states.get(host);
    const build = entranceFor(host);
    if (!state || !build) return;
    if (state.live) state.live.kill();
    state.live = null;
    if (state.played || !host.isConnected) return;
    const timeline = build(host);
    if (!timeline) return;
    // The block around the chart fades in first. The marks start a beat later, so the build is seen.
    const play = () => {
      state.played = true;
      gsap.delayedCall(0.2, () => timeline.play());
      return timeline;
    };
    if (host.closest("dialog")) {
      // The company panel is already on screen. Its line draws as the panel settles.
      gsap.delayedCall(0.15, play);
      return;
    }
    const item = enter(host, play, "top 80%");
    state.live = {
      kill() {
        item.kill();
        if (!state.played) timeline.kill();
      },
    };
  }

  /** core.js calls this after every chart drawing. */
  function drawn(host) {
    if (!states.has(host)) states.set(host, { played: false, live: null });
    if (ctx) {
      ctx.add(() => {
        try {
          arm(host);
          const scene = scenes.get(host);
          if (scene) compose(scene);
          if (host.id === "fig-hero") layReplay();
          if (host.id === "fig-fade") ride(host);
        } catch (error) {
          fail(error);
        }
      });
    } else if (early) {
      early.push(host);
    }
  }

  // ---------- Small moments the page asks for ----------

  /** The company panel slides in and its contents follow. Closing stays instant.
      Nothing in it is hidden on the way, only dimmed, so the Close button keeps the focus it was given. */
  function panel(dialog, body, wasOpen) {
    if (!ctx) return;
    if (!wasOpen) {
      gsap.fromTo(dialog, { xPercent: 10, opacity: 0 }, { xPercent: 0, opacity: 1, duration: 0.55, ease: EASE, clearProps: "transform,opacity" });
    }
    gsap.from(Array.from(body.children), { opacity: 0, y: 16, duration: 0.5, ease: EASE, stagger: 0.035, delay: wasOpen ? 0 : 0.12, clearProps: "transform,opacity" });
  }

  /** Remember where the rows of the big table are, just before it is drawn again. */
  function before(table) {
    if (!ctx || !table.tBodies[0]) return null;
    const tops = new Map();
    Array.from(table.tBodies[0].rows).slice(0, 80).forEach((row) => tops.set(row, row.getBoundingClientRect().top));
    return tops.size ? { tops, scroll: window.scrollY } : null;
  }

  /** Rows of the big table, after a filter, a sort or "show more".
      After a sort or a filter, a row that was on screen and still is travels from where it was.
      A row that comes from further away fades up in its place, so the table is never an empty grid mid-move.
      (Flip would be the tool for this, but it measures through a helper it cannot place inside a table.) */
  function rows(table, from, was) {
    if (!ctx || !table.tBodies[0]) return;
    const list = Array.from(table.tBodies[0].rows);
    const fade = (fresh, rise, wait) => gsap.fromTo(fresh, { autoAlpha: 0, y: rise },
      { autoAlpha: 1, y: 0, duration: 0.4, ease: "power2.out", stagger: 0.022, delay: wait, clearProps: CLEAR, overwrite: true });
    if (was && !from) {
      const drift = window.scrollY - was.scroll;
      const view = window.innerHeight;
      const arrived = [];
      let moved = 0;
      for (const row of list.slice(0, 80)) {
        const top = row.getBoundingClientRect().top;
        if (top > view) break;
        if (top < -80) continue;
        const old = was.tops.has(row) ? was.tops.get(row) - drift : null;
        if (old == null || old < -80 || old > view) {
          arrived.push(row);
          continue;
        }
        const gap = old - top;
        if (Math.abs(gap) < 1) continue;
        gsap.fromTo(row, { y: gap, autoAlpha: 1 },
          { y: 0, duration: 0.6, ease: SWAP, delay: Math.min(moved, 20) * 0.01, clearProps: CLEAR, overwrite: true });
        moved += 1;
      }
      if (arrived.length) fade(arrived, 16, moved ? 0.12 : 0);
      return;
    }
    const fresh = list.slice(from || 0, (from || 0) + 16);
    if (fresh.length) fade(fresh, 0, 0);
  }

  /** The marker behind the chosen tab slides to the next one, by Flip. */
  function tabs() {
    if (!Flip) return;
    all(".segmented").forEach((group) => {
      const glide = IPO.el("i", { class: "seg-glide", "aria-hidden": "true" });
      group.classList.add("glides");
      group.prepend(glide);
      let shown = false;
      const place = (quick) => {
        const chosen = group.querySelector('button[aria-pressed="true"]');
        if (!chosen || !chosen.offsetWidth) {
          shown = false;
          return gsap.set(glide, { autoAlpha: 0 });
        }
        gsap.set(glide, { autoAlpha: 1 });
        Flip.fit(glide, chosen, { duration: quick || !shown ? 0 : 0.5, ease: EASE, overwrite: true });
        shown = true;
        return null;
      };
      // Only the pressed state is watched. Flip puts a helper of its own inside the group while it measures,
      // and watching for new children would answer that with another measurement, without end.
      const watcher = new MutationObserver(() => ctx && ctx.add(() => place(false)));
      watcher.observe(group, { subtree: true, attributes: true, attributeFilter: ["aria-pressed"] });
      const sizer = "ResizeObserver" in window ? new ResizeObserver(() => ctx && ctx.add(() => place(true))) : null;
      if (sizer) sizer.observe(group);
      place(true);
      tidy.push(() => {
        watcher.disconnect();
        if (sizer) sizer.disconnect();
        glide.remove();
        group.classList.remove("glides");
      });
    });
  }

  const rolling = new WeakMap();

  /** A share changes from one step of the story to the next. The new figure rises into place.
      It is not run through the numbers in between, which no step of the story ever showed. */
  function roll(node, from, to) {
    if (!node) return;
    const running = rolling.get(node);
    if (running) running.kill();
    rolling.delete(node);
    node.textContent = to;
    if (!ctx || from === to) {
      gsap.set(node, { clearProps: "transform,clipPath" });
      return;
    }
    ctx.add(() => rolling.set(node, rise(node, { duration: 0.6 })));
  }

  // ---------- Starting and stopping ----------

  /** A browser rations frames for a page it thinks nobody is watching closely: an embedded view, a window
      behind another. GSAP reads each long gap as a hiccup and gives it 33 ms, so an entrance crawls while the
      content behind it stays hidden. When frames are scarce and the page says it is in view, keep real time
      instead. A hidden tab gets no frames at all, so it still starts from the beginning when it is opened. */
  function keepTime() {
    let last = performance.now();
    let scarce = 0;
    let plenty = 0;
    let real = false;
    const check = () => {
      const now = performance.now();
      const gap = now - last;
      last = now;
      if (document.visibilityState !== "visible") {
        scarce = 0;
        return;
      }
      if (gap > 250) {
        scarce += 1;
        plenty = 0;
      } else {
        plenty += 1;
        if (plenty > 4) scarce = 0;
      }
      if (!real && scarce >= 2) {
        real = true;
        gsap.ticker.lagSmoothing(0);
      } else if (real && plenty >= 30) {
        real = false;
        gsap.ticker.lagSmoothing(500, 33);
      }
    };
    gsap.ticker.add(check);
    tidy.push(() => {
      gsap.ticker.remove(check);
      gsap.ticker.lagSmoothing(500, 33);
    });
  }

  function build() {
    keepTime();

    if ("IntersectionObserver" in window) {
      backstop = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting || entry.intersectionRatio < 0.4) continue;
          const item = backstopItems.get(entry.target);
          if (item) item.run(false);
        }
      }, { threshold: 0.4 });
      tidy.push(() => {
        backstop.disconnect();
        backstop = null;
      });
    }

    tape();
    progress();
    nav();
    jumps();
    glide();
    scrubber();
    depth();
    tabs();
    statement();
    story();
    scorecard();
    chapters();
    edges();
    heads();
    bars("fig-streaks");
    bars("fig-turnover");
    walk();
    pots();
    closing();
    footer();
    (early || []).forEach(arm);
    early = null;
    ride(document.getElementById("fig-fade"));
    tidy.push(() => all(".rider").forEach((rider) => rider.remove()));
    // A held block adds to the page's length. Work out every position in page order.
    ScrollTrigger.sort();

    // The cover and the headline wait for the typeface, for a moment at most, so neither changes face mid-move.
    let begun = false;
    const begin = () => {
      if (begun || !ctx) return;
      begun = true;
      ctx.add(() => {
        try {
          intro();
        } catch (error) {
          fail(error);
        }
      });
    };
    const opening = cover(begin);
    const open = () => (opening ? opening.play() : begin());
    const faces = document.fonts && document.fonts.load ? document.fonts.load("900 1em Archivo") : Promise.resolve();
    faces.then(open, open);
    const latest = setTimeout(open, 1200);
    tidy.push(() => clearTimeout(latest));

    // Positions are measured once. Measure again whenever the page changes height:
    // a typeface arriving, "show more", a filter, a table opened.
    const measure = gsap.delayedCall(0.3, () => ScrollTrigger.refresh()).pause();
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => ctx && measure.restart(true));
    if ("ResizeObserver" in window) {
      let height = document.body.offsetHeight;
      const watcher = new ResizeObserver(() => {
        const now = document.body.offsetHeight;
        if (Math.abs(now - height) < 2) return;
        height = now;
        measure.restart(true);
      });
      watcher.observe(document.body);
      tidy.push(() => watcher.disconnect());
    }

    // Paper gets the finished page: motion goes off and every mark is where the charts drew it.
    listen(window, "beforeprint", () => media && media.revert());
    tidy.push(() => all(".pop-bit").forEach((bit) => bit.remove()));
  }

  function stop() {
    ctx = null;
    tidy.splice(0).forEach((undo) => undo());
    waiting.clear();
    root.classList.remove("motion", "motion-ready", "motion-intro");
    root.style.scrollBehavior = "";
  }

  /** Runs once, when this file has loaded. The page has drawn itself by then. Says whether motion is running. */
  function start() {
    if (!gsap || !ScrollTrigger || !IPO.ready || !root.classList.contains("motion")) {
      root.classList.remove("motion");
      return false;
    }
    gsap.registerPlugin(...[ScrollTrigger, SplitText, DrawSVG, Flip, Draggable, Inertia, Scramble, Physics, CustomEase, CustomWiggle,
      CustomBounce, MotionPath, MorphSVG, ScrollTo, Observer].filter(Boolean));
    if (CustomEase) {
      // The page's two curves. "arrive" sets off fast and takes a long, soft landing. "swap" is its mirror
      // image on both ends, for things that leave one place and settle in another.
      CustomEase.create("arrive", "0.16, 1, 0.3, 1");
      CustomEase.create("swap", "0.76, 0, 0.24, 1");
      EASE = "arrive";
      SWAP = "swap";
    }
    if (CustomWiggle) CustomWiggle.create("rattle", { wiggles: 7, type: "easeOut" });
    if (CustomBounce) CustomBounce.create("drop", { strength: 0.55, squash: 2.5, squashID: "drop-squash" });
    gsap.defaults({ ease: EASE, duration: 0.8 });
    ScrollTrigger.config({ ignoreMobileResize: true });

    // Every chart the page has drawn so far gets its entrance.
    (IPO.charts || []).forEach((host) => {
      if (!states.has(host)) states.set(host, { played: false, live: null });
      if (early && !early.includes(host)) early.push(host);
    });

    media = gsap.matchMedia();
    media.add("(prefers-reduced-motion: no-preference)", (context) => {
      ctx = context;
      root.classList.add("motion");
      const began = performance.now();
      try {
        build();
      } catch (error) {
        fail(error);
      }
      root.classList.add("motion-ready");
      // How long the setup held the page, for anyone checking with performance.getEntriesByName("motion setup").
      try {
        performance.measure("motion setup", { start: began, end: performance.now() });
      } catch (error) { /* the measurement is optional */ }
      return stop;
    });
    return Boolean(ctx);
  }

  IPO.motion = { start, drawn, panel, before, rows, roll, get on() { return Boolean(ctx); } };
  // The page loads this file after it has drawn itself, so motion starts as soon as the file arrives.
  start();
})();
