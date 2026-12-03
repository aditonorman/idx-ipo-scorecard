/* Motion, run by GSAP: how the page arrives, how each chart builds, and the pieces tied to scrolling.

   Nothing here draws data. The page is finished before this file runs, and it stays finished when
   GSAP is missing, when the reader asks for less motion, or when anything in here fails. In those
   cases every mark is simply where the charts put it.

   Rules this file keeps:
   - one timeline per entrance, each played once when its block scrolls into view
   - a scene tied to the scroll shows real numbers at every point of it, not only at the end
   - entrances move transforms, opacity and SVG attributes, never layout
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

  const EASE = "power3.out";
  const TEXT_EASE = "power4.out";
  const CLEAR = "transform,opacity,visibility";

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
  // The hero chart's replay: f runs from the IPO price (0) to a year after listing (1).
  const replay = { f: 1, line: 0, held: false, used: false, span: 0, shares: null, parts: null, drag: null };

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
      ease: TEXT_EASE,
      stagger: 0.09,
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
      ease: TEXT_EASE,
      stagger: 0.13,
      ...vars,
      onComplete: () => split.revert(),
    });
  }

  /** Count a whole number up to the one written in `node`. Whatever surrounds the number stays. */
  function count(node, vars) {
    const text = node.textContent;
    const match = /^(\D*?)(\d[\d,]*)(.*)$/.exec(text.trim());
    if (!match) return gsap.to({}, { duration: 0.01 });
    const grouped = match[2].includes(",");
    const target = Number(match[2].replace(/,/g, ""));
    const state = { value: 0 };
    const write = () => {
      const whole = Math.round(state.value);
      node.textContent = match[1] + (grouped ? whole.toLocaleString("en-US") : whole) + match[3];
    };
    write();
    return gsap.to(state, {
      value: target,
      duration: 1.2,
      ease: "power2.out",
      ...vars,
      onUpdate: write,
      onComplete: () => (node.textContent = text),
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
        lift();
      }, null, "lift")
      .to(face, { yPercent: -100, duration: 0.85, ease: "power4.inOut" }, "lift")
      .to(sheet, { yPercent: -100, duration: 0.85, ease: "power4.inOut" }, "lift+=0.12")
      .call(() => box.remove());
    // Anyone in a hurry goes straight to the page.
    const hurry = () => {
      if (!lifted && timeline.isActive()) timeline.seek("lift", false);
    };
    for (const type of ["keydown", "pointerdown", "wheel", "touchstart"]) listen(window, type, hurry, { passive: true });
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
      .from(".h1-in", { yPercent: 132, duration: 1.1, ease: TEXT_EASE, stagger: 0.13, clearProps: "transform" }, 0.1)
      // "Pop" jumps past its line and settles.
      .from("h1 .pop", { yPercent: 44, scale: 0.84, transformOrigin: "0% 100%", duration: 0.8, ease: "back.out(2.8)", clearProps: "transform" }, 0.62)
      // "Fade" starts solid and level. Each letter then thins, dims and sinks to where the stylesheet keeps it.
      .from("h1 .fade i", { y: 0, opacity: 1, fontWeight: 900, duration: 0.85, ease: "power2.inOut", stagger: 0.11, clearProps: "transform,opacity,fontWeight" }, 1.0)
      .add(lines(".standfirst", { stagger: 0.08 }), 0.8)
      .from(".hero-figure", { autoAlpha: 0, duration: 0.8, ease: "power1.out", clearProps: CLEAR }, 0.5);

    // Every IPO's first year, replayed from the IPO price to day 365. The handle under the chart rides along,
    // the median is drawn as the day passes, and its label reads the value on that day.
    replay.f = 0;
    replay.line = 0.9;
    showReplay();
    from(timeline, all(".hp-track"), { autoAlpha: 0, duration: 0.4, clearProps: "opacity,visibility" }, 0.9);
    timeline
      .to(replay, { f: 1, duration: 2.5, ease: "power1.inOut", onUpdate: showReplay }, 0.9)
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
    const { xs, y, median, width } = plot;
    const end = median.length; // xs[end] is day 365
    const f = Math.max(0, Math.min(1, replay.f));
    const x = xs[0] + f * (xs[end] - xs[0]);
    const whole = f > 0.9995;

    const layer = chart.querySelector(".hp-lines");
    if (layer) layer.style.clipPath = whole ? "none" : `inset(0 ${(100 - (x / width) * 100).toFixed(2)}% 0 0)`;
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

    const typical = chart.querySelector(".hp-typical");
    const over = chart.querySelector(".hp-over");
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
        label.textContent = IPO.format.worth(value);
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
    const nearest = part > 0.5 ? k + 1 : k;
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
    parts.handle.classList.toggle("at-end", f > 0.82);
    parts.handle.classList.toggle("at-start", f < 0.1);
    parts.handle.setAttribute("aria-valuenow", nearest === 0 ? 0 : day);
    parts.handle.setAttribute("aria-valuetext", `${when}: ${share == null ? "every IPO at its IPO price" : said + " the IPO price"}, median ${IPO.format.worth(value)}`);
    if (!replay.held) gsap.set(parts.handle, { x: f * replay.span });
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

  /** The ticker tape: one seamless loop that eases to a stop under the pointer or the pause button. */
  function tape() {
    const band = document.getElementById("tape");
    const run = document.getElementById("tape-run");
    const toggle = document.getElementById("tape-toggle");
    if (!band || !run || run.children.length < 2) return;

    const loop = gsap.to(run, { xPercent: -50, duration: (run.children.length / 2) * 1.5, ease: "none", repeat: -1 });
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
      const room = (mast ? mast.offsetHeight : 0) + (target.classList.contains("chapter-anchor") ? 0 : 12);
      const y = name === "top" ? 0 : Math.max(0, target.getBoundingClientRect().top + window.scrollY - room);
      gsap.to(window, {
        scrollTo: { y, autoKill: true },
        duration: gsap.utils.clamp(0.6, 1.5, Math.abs(y - window.scrollY) / 4200),
        ease: "power3.inOut",
        overwrite: true,
      });
      history.pushState(null, "", "#" + name);
      if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
      target.focus({ preventScroll: true });
    });
  }

  /** The finding in four sentences. The words are dim until the scroll reaches them, and on a screen
      that fits the block it holds still while they fill in. Every figure is the true one throughout. */
  function statement() {
    const block = document.getElementById("statement");
    const text = block && block.querySelector(".statement-text");
    if (!text || !SplitText) return;
    const mast = document.querySelector(".masthead");
    const mastHeight = () => (mast ? mast.offsetHeight : 0);
    const split = SplitText.create(all(".s-line", text), { type: "words", aria: "none" });
    block.classList.add("staged");
    const held = window.innerHeight >= 540 && text.offsetHeight + 48 <= window.innerHeight - mastHeight();
    if (!held) block.classList.remove("staged");
    tidy.push(() => {
      block.classList.remove("staged");
      split.revert();
    });
    gsap.timeline({
      defaults: { ease: "none" },
      scrollTrigger: {
        trigger: block,
        start: held ? () => "top " + mastHeight() : "top 64%",
        end: held ? "+=150%" : "bottom 58%",
        pin: held,
        anticipatePin: held ? 1 : 0,
        scrub: 0.5,
      },
    })
      .fromTo(split.words, { opacity: 0.16 }, { opacity: 1, duration: 0.25, stagger: 0.1 })
      .to({}, { duration: held ? 0.6 : 0.1 });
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
            { clipPath: "inset(0% 0% 0% 0%)", duration: 0.95, ease: "power2.inOut", clearProps: "clipPath" }, 0);
        }
        if (title) timeline.add(lines(title), 0.12);
        if (text.length) timeline.from(text, { autoAlpha: 0, duration: 0.6, ease: "power1.out", stagger: 0.08, clearProps: CLEAR }, 0.4);
        return timeline;
      });
    });
  }

  /** The scorecard: rows arrive in order, each bar fills from the split and its share counts up. */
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
        if (up) timeline.from(up, { scaleX: 0, transformOrigin: "0% 50%", duration: 1.1, ease: TEXT_EASE, clearProps: "transform" }, at);
        if (down) timeline.from(down, { scaleX: 0, transformOrigin: "100% 50%", duration: 1.1, ease: TEXT_EASE, clearProps: "transform" }, at);
        if (share) timeline.add(count(share, { duration: 1.1 }), at);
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
            ease: "back.out(1.7)",
            stagger: 0.055,
          }, 0.05);
        } else {
          timeline.add(words(word), 0.05);
        }
        timeline.fromTo(line, { y: 26 }, { autoAlpha: 1, y: 0, duration: 0.8, clearProps: CLEAR }, 0.45);
        if (figure) {
          timeline.fromTo(figure, { clipPath: "inset(0% 100% 0% 0%)" },
            { autoAlpha: 1, clipPath: "inset(0% 0% 0% 0%)", duration: 1.1, ease: "power2.inOut", clearProps: "clipPath,opacity,visibility" }, 0.5);
        }
        if (numeral) timeline.add(count(numeral, { duration: 1.4 }), 0.45);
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

  /** Hold a chapter on screen and hand its scene to the scroll. On a screen too short to hold it,
      the scene still follows the scroll, without the hold. */
  function stage(chapter, host, figure, parts) {
    // A readout that travels with the crowd. Whatever it says is true of the dots at that moment.
    const live = IPO.el("span", { class: "crowd-live", "aria-hidden": "true" });
    figure.append(live);
    const scene = { chapter, host, parts, live, mode: host.id.replace("crowd-", ""), timeline: null, at: 0 };
    scenes.set(host, scene);
    tidy.push(() => {
      scenes.delete(host);
      live.remove();
    });
    const mastHeight = () => (parts.mast ? parts.mast.offsetHeight : 0);
    const held = window.innerHeight >= 540 && chapter.offsetHeight <= window.innerHeight - mastHeight() + 6;
    compose(scene);
    ScrollTrigger.create({
      trigger: chapter,
      start: held ? () => "top " + mastHeight() : "top 58%",
      end: held ? "+=120%" : "bottom 62%",
      pin: held,
      anticipatePin: held ? 1 : 0,
      onUpdate: (self) => chase(scene, self.progress),
      onRefresh: (self) => chase(scene, self.progress, true),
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
      Every mark that stood somewhere else a moment earlier says how far away in data-from. */
  function compose(scene) {
    if (scene.timeline) scene.timeline.kill();
    const { chapter, host, mode, parts, live } = scene;
    const dots = all("circle.dot", host);
    const total = dots.length || 1;
    const shift = (node) => Number(node.dataset.from || 0);
    const late = all(".late", host);
    const timeline = gsap.timeline({ paused: true, defaults: { ease: "none" } });

    // ups[n] is how many of the first n IPOs to list end up above the IPO price.
    const ups = [0];
    dots.forEach((dot) => ups.push(ups[ups.length - 1] + (dot.classList.contains("up") ? 1 : 0)));
    const width = host.clientWidth;
    const say = (x, text) => {
      const at = Math.max(0, Math.min(width, x));
      live.textContent = text;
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
      read = () => {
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
      // and takes the colour of the side it ends on.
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
      // The word does what it says: its last four letters thin, dim and sink.
      const fading = parts.letters.slice(-4);
      timeline.to(fading, {
        fontWeight: (position) => [780, 620, 440, 260][position],
        opacity: (position) => [0.95, 0.82, 0.66, 0.5][position],
        y: (position) => `${(position + 1) * 0.018}em`,
        duration: 0.5,
        ease: "power1.inOut",
        stagger: 0.07,
      }, 0.2);
    } else {
      // The same year, with the scale opened up until the best IPO fits. Everything slides to its true height:
      // most of the crowd collapses onto the line and a handful are left standing.
      const movers = all("[data-from]", host);
      const zoom = gsap.fromTo(movers.length ? movers : {}, { y: (position, node) => shift(node) }, { y: 0, duration: 0.62, ease: "power3.inOut" });
      timeline.add(zoom, 0.08);
      // Halfway between two straight scales is still a straight scale. This is the return at its top edge.
      const scale = host.plot || { cap: 1.5, best: 1.5 };
      read = () => {
        const open = zoom.ratio || 0;
        const top = 1 / ((1 - open) / (scale.cap + 1) + open / (scale.best + 1)) - 1;
        say(width, "Scale tops out at " + IPO.format.pct(top, 0));
      };
      if (late.length) timeline.fromTo(late, { autoAlpha: 0, x: -8 }, { autoAlpha: 1, x: 0, duration: 0.14, ease: "power2.out", stagger: 0.05 }, 0.7);
      timeline.to({}, { duration: 0.08 }, 0.92);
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

  /** Exhibit 8's row of year cards. On a wide screen the block holds still and the scroll walks along the row.
      On a phone the row scrolls sideways by hand. Either way a card's figures build as it comes into view. */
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
        if (share && /^\d/.test(share.textContent.trim())) timeline.add(count(share, { duration: 1.1 }), 0);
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
    sizes.add("(min-width: 760px) and (min-height: 600px)", () => {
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
        },
      });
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
          window.scrollBy({ top: self.event.type === "wheel" ? self.deltaX : -self.deltaX, behavior: "instant" });
        },
      }) : null;
      if (settled) {
        ScrollTrigger.sort();
        ScrollTrigger.refresh();
      }
      return () => {
        if (swipe) swipe.kill();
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

  /** The longest runs at the ceiling: each bar grows to its length, then its figures appear. */
  function streaks() {
    const host = document.getElementById("fig-streaks");
    if (!host) return;
    const bars = all(".bar", host);
    const values = all(".value", host);
    const names = all(".name", host);
    if (!bars.length) return;
    gsap.set(bars, { scaleX: 0 });
    gsap.set([...values, ...names], { autoAlpha: 0 });
    enter(host, () => gsap.timeline()
      .to(names, { autoAlpha: 1, duration: 0.4, stagger: 0.05, clearProps: CLEAR }, 0)
      .to(bars, { scaleX: 1, duration: 0.95, ease: TEXT_EASE, stagger: 0.06, clearProps: "transform" }, 0.05)
      .fromTo(values, { x: -10 }, { autoAlpha: 1, x: 0, duration: 0.5, stagger: 0.06, clearProps: CLEAR }, 0.4));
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
    timeline.from(blocks, { scaleY: 0, transformOrigin: "50% 100%", duration: 0.95, ease: TEXT_EASE, stagger: 0.09, clearProps: "transform" }, 0);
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

  /** IPO price against first close: for each holding period the first mark lands,
      the gap opens, then the second mark lands. */
  function flipIn(host) {
    const columns = all("g.col", host);
    if (!columns.length) return null;
    const timeline = gsap.timeline({ paused: true });
    columns.forEach((column, index) => {
      const at = index * 0.09;
      const guide = column.querySelector("line.guide");
      const pop = { scale: 0, transformOrigin: "50% 50%", duration: 0.42, ease: "back.out(2.4)" };
      from(timeline, all("circle.halo", column), pop, at);
      if (guide) timeline.from(guide, { attr: { y2: guide.getAttribute("y1") }, duration: 0.5, ease: "power2.out" }, at + 0.12);
      from(timeline, all("circle.hollow", column), pop, at + 0.4);
      from(timeline, all("text.val", column), { autoAlpha: 0, duration: 0.4 }, at + 0.34);
    });
    return timeline;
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

  /** The company panel slides in and its contents follow. Closing stays instant. */
  function panel(dialog, body, wasOpen) {
    if (!ctx) return;
    if (!wasOpen) {
      gsap.fromTo(dialog, { xPercent: 10, autoAlpha: 0 }, { xPercent: 0, autoAlpha: 1, duration: 0.55, ease: TEXT_EASE, clearProps: CLEAR });
    }
    gsap.from(Array.from(body.children), { autoAlpha: 0, y: 16, duration: 0.5, ease: EASE, stagger: 0.035, delay: wasOpen ? 0 : 0.12, clearProps: CLEAR });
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
          { y: 0, duration: 0.6, ease: "power3.inOut", delay: Math.min(moved, 20) * 0.01, clearProps: CLEAR, overwrite: true });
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
        Flip.fit(glide, chosen, { duration: quick || !shown ? 0 : 0.5, ease: "power3.out", overwrite: true });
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

  /** Run a share of IPOs from one step of the story to the next, so the fall can be seen. */
  function roll(node, from, to) {
    if (!node) return;
    const running = rolling.get(node);
    if (running) running.kill();
    node.textContent = to;
    const a = parseInt(from, 10);
    const b = parseInt(to, 10);
    if (!ctx || !Number.isFinite(a) || !Number.isFinite(b) || a === b) return;
    const tail = to.replace(/^\d+/, "");
    const state = { value: a };
    rolling.set(node, gsap.to(state, {
      value: b,
      duration: 0.75,
      ease: "power2.out",
      onUpdate: () => (node.textContent = Math.round(state.value) + tail),
      onComplete: () => (node.textContent = to),
    }));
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
    scrubber();
    tabs();
    statement();
    scorecard();
    chapters();
    edges();
    heads();
    streaks();
    walk();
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

  /** Called once by page.js after the page is drawn. Says whether motion is running. */
  function start() {
    if (!gsap || !ScrollTrigger || !root.classList.contains("motion")) {
      root.classList.remove("motion");
      return false;
    }
    gsap.registerPlugin(...[ScrollTrigger, SplitText, DrawSVG, Flip, Draggable, Inertia, Scramble, Physics, CustomEase, CustomWiggle,
      CustomBounce, MotionPath, MorphSVG, ScrollTo, Observer].filter(Boolean));
    if (CustomWiggle) CustomWiggle.create("rattle", { wiggles: 7, type: "easeOut" });
    if (CustomBounce) CustomBounce.create("drop", { strength: 0.55, squash: 2.5, squashID: "drop-squash" });
    gsap.defaults({ ease: EASE, duration: 0.8 });
    ScrollTrigger.config({ ignoreMobileResize: true });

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
      if (performance.measure) performance.measure("motion setup", { start: began, end: performance.now() });
      return stop;
    });
    return Boolean(ctx);
  }

  IPO.motion = { start, drawn, panel, before, rows, roll, get on() { return Boolean(ctx); } };
})();
