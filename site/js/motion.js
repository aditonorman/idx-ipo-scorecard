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
  let blocks = []; // figures and tables that rise into place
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

  /** The headline, the standfirst and the hero chart, in one sequence. */
  function intro() {
    const chart = document.getElementById("fig-hero");
    root.classList.add("motion-intro");

    const timeline = gsap.timeline({
      defaults: { ease: EASE },
      onComplete: () => chart.classList.add("played"),
    });

    timeline
      .from(".hero .eyebrow > *", { autoAlpha: 0, x: -14, duration: 0.6, stagger: 0.08, clearProps: CLEAR }, 0.05)
      .from(".h1-in", { yPercent: 132, duration: 1.1, ease: TEXT_EASE, stagger: 0.13, clearProps: "transform" }, 0.1)
      // "Pop" jumps past its line and settles.
      .from("h1 .pop", { yPercent: 44, scale: 0.84, transformOrigin: "0% 100%", duration: 0.8, ease: "back.out(2.8)", clearProps: "transform" }, 0.62)
      // "Fade" starts solid and level. Each letter then thins, dims and sinks to where the stylesheet keeps it.
      .from("h1 .fade i", { y: 0, opacity: 1, fontWeight: 900, duration: 0.85, ease: "power2.inOut", stagger: 0.11, clearProps: "transform,opacity,fontWeight" }, 1.0)
      .add(lines(".standfirst", { stagger: 0.08 }), 0.8)
      .from(".hero-facts > div", { autoAlpha: 0, y: 16, duration: 0.6, stagger: 0.09, clearProps: CLEAR }, 1.0)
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

    // The three figures under the standfirst settle out of noise.
    if (Scramble) {
      all(".hero-facts dd").forEach((node, position) => {
        timeline.to(node, { scrambleText: { text: "{original}", chars: "0123456789", speed: 0.7, tweenLength: false }, duration: 0.9, ease: "none" }, 1.1 + position * 0.1);
      });
    }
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
          gsap.to(link, { scrambleText: { text, chars: "upperCase", speed: 0.9, tweenLength: false }, duration: 0.45, ease: "none", overwrite: true });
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

  // ---------- Blocks coming into view ----------

  /** Exhibit headers: the rule and label wipe in, the heading rises line by line, the text follows. */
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
        if (text.length) timeline.from(text, { autoAlpha: 0, y: 22, duration: 0.8, stagger: 0.1, clearProps: CLEAR }, 0.32);
        return timeline;
      });
    });
  }

  /** Figures and tables rise into place. Blocks that arrive together follow one another. */
  function reveals() {
    blocks = all("[data-reveal]").filter((node) => !node.matches(".ex-head, .board-grid"));
    if (!blocks.length) return;
    gsap.set(blocks, { autoAlpha: 0, y: 30 });
    ScrollTrigger.batch(blocks, {
      start: "top 90%",
      once: true,
      onEnter: (batch) => {
        // After a jump down the page, the blocks that were passed must not hold up the ones in view.
        const passed = batch.filter((node) => node.getBoundingClientRect().bottom < 0);
        const seen = batch.filter((node) => !passed.includes(node));
        if (passed.length) gsap.set(passed, { clearProps: CLEAR });
        if (seen.length) gsap.to(seen, { autoAlpha: 1, y: 0, duration: 0.75, ease: EASE, stagger: 0.12, overwrite: true, clearProps: CLEAR });
      },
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

  /** A chapter opener: the rule draws, the word lands letter by letter, the sentence follows.
      The three openers with a crowd under the word then hold the screen while the scroll moves the crowd. */
  function chapters() {
    const mast = document.querySelector(".masthead");
    all(".chapter").forEach((chapter) => {
      const kicker = chapter.querySelector(".chapter-kicker");
      const word = chapter.querySelector(".chapter-word");
      const line = chapter.querySelector(".chapter-line");
      if (!kicker || !word || !line) return;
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
        timeline
          .fromTo(kicker, { "--rule": 0 }, { "--rule": 1, autoAlpha: 1, duration: 1, ease: "power2.inOut" }, 0)
          .set(word, { autoAlpha: 1 }, 0.05);
        if (Scramble) {
          timeline.to(kicker, { scrambleText: { text: "{original}", chars: "upperCase", speed: 0.5, tweenLength: false }, duration: 0.8, ease: "none" }, 0.1);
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

  /** The wordmark in the footer slides into place as the page ends. */
  function footer() {
    const word = document.querySelector(".footer-word");
    if (!word) return;
    gsap.from(word, {
      xPercent: -3,
      autoAlpha: 0,
      ease: "none",
      scrollTrigger: { trigger: word, start: "top bottom", end: "top 62%", scrub: 0.5 },
    });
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
    scrubber();
    tabs();
    scorecard();
    chapters();
    heads();
    reveals();
    streaks();
    footer();
    // A held chapter adds to the page's length. Work out every position in page order.
    ScrollTrigger.sort();
    (early || []).forEach(arm);
    early = null;

    // The headline waits for its typeface, for a moment at most, so it never changes face mid-move.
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
    const faces = document.fonts && document.fonts.load
      ? Promise.all([document.fonts.load("900 1em Archivo"), document.fonts.load("500 1em 'Martian Mono'")])
      : Promise.resolve();
    faces.then(begin, begin);
    const latest = setTimeout(begin, 1200);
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
    gsap.registerPlugin(...[ScrollTrigger, SplitText, DrawSVG, Flip, Draggable, Inertia, Scramble, Physics, CustomEase, CustomWiggle].filter(Boolean));
    if (CustomWiggle) CustomWiggle.create("rattle", { wiggles: 7, type: "easeOut" });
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
