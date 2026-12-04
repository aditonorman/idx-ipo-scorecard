"""Motion is an extra on this page. These tests hold it to that.

The charts and numbers must be complete without the motion script, GSAP must be
the pinned copy that ships with the site, only readers who get motion may be
asked to download it, and nothing may be hidden by a rule that only a script
can undo.
"""

import json
import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "site"
GSAP_VERSION = "3.15.1"
GSAP_FILES = ["gsap.min.js", "ScrollTrigger.min.js", "SplitText.min.js", "DrawSVGPlugin.min.js", "Flip.min.js",
              "Draggable.min.js", "InertiaPlugin.min.js", "ScrambleTextPlugin.min.js", "Physics2DPlugin.min.js",
              "CustomEase.min.js", "CustomWiggle.min.js", "CustomBounce.min.js", "MotionPathPlugin.min.js",
              "MorphSVGPlugin.min.js", "ScrollToPlugin.min.js", "Observer.min.js"]


@pytest.fixture(scope="module")
def page():
    return (SITE / "index.html").read_text(encoding="utf-8")


@pytest.fixture(scope="module")
def styles():
    return (SITE / "styles.css").read_text(encoding="utf-8")


@pytest.fixture(scope="module")
def motion():
    return (SITE / "js" / "motion.js").read_text(encoding="utf-8")


MOTION_FILES = [*(f"vendor/gsap/{name}" for name in GSAP_FILES), "js/motion.js"]


def script_tags(page):
    """Scripts the page always runs, in order."""
    return re.findall(r'<script src="([^"]+)"', page)


def loader(page):
    """The inline script that fetches the motion files, and the files it names, in order."""
    found = re.search(r"<script>(?:(?!</script>).)*?var files = \[(.*?)\];.*?</script>", page, flags=re.DOTALL)
    assert found, "the page has no loader for the motion files"
    return found.group(0), re.findall(r'"([^"]+)"', found.group(1))


@pytest.mark.parametrize("name", GSAP_FILES)
def test_gsap_ships_with_the_site_at_the_pinned_version(name):
    """GSAP is served from this site, not a CDN, and every file is the same release."""
    head = (SITE / "vendor" / "gsap" / name).read_text(encoding="utf-8")[:600]
    assert GSAP_VERSION in head
    assert "gsap.com/standard-license" in head


def test_every_script_is_served_by_the_site(page):
    sources = script_tags(page) + loader(page)[1]
    assert len(sources) > len(MOTION_FILES), "the page loads no scripts of its own"
    for source in sources:
        assert not source.startswith(("http:", "https:", "//")), f"{source} is loaded from another site"
        assert (SITE / source).is_file(), f"{source} is missing"


def test_scripts_load_in_the_order_they_depend_on(page):
    """The page draws itself first: data, helpers, charts, page. Then GSAP, its plugins and the motion script."""
    assert script_tags(page) == ["data.js", "js/core.js", "js/charts.js", "js/page.js"]
    assert loader(page)[1] == MOTION_FILES


def test_the_animation_files_are_fetched_only_for_readers_who_get_motion(page, motion):
    """A reader who asked for less motion downloads none of GSAP. A failed file ends the wait at once."""
    code, _ = loader(page)
    assert 'classList.contains("motion")' in code, "the loader fetches the files for everyone"
    assert "async = false" in code, "the files could run out of order"
    assert "onerror" in code and 'classList.remove("motion")' in code
    # The loader runs after the page has drawn itself, and the motion script starts on its own.
    assert page.index('<script src="js/page.js">') < page.index(code)
    assert "IPO.ready" in motion and "IPO.ready = true" in (SITE / "js" / "page.js").read_text(encoding="utf-8")
    # Fetching early is allowed, under the same condition.
    preloads = re.findall(r'<link rel="preload" as="script" href="([^"]+)"([^>]*)>', page)
    assert [href for href, _ in preloads] == MOTION_FILES
    assert all('media="(prefers-reduced-motion: no-preference)"' in rest for _, rest in preloads)


def test_the_page_names_the_gsap_release_it_ships(page):
    assert f"GSAP {GSAP_VERSION}" in page
    assert "https://gsap.com/standard-license" in page


def test_motion_is_switched_on_only_for_readers_who_have_not_asked_for_less(page):
    head = page.split("</head>")[0]
    assert '(prefers-reduced-motion: reduce)' in head
    assert 'rootClasses.add("motion")' in head
    # The mark comes off by itself if the motion script never starts.
    assert 'rootClasses.remove("motion")' in head


def test_nothing_is_hidden_unless_motion_is_on(styles):
    """A rule that holds content back must depend on the "motion" mark.

    The old stylesheet hid every [data-reveal] block for anyone with JavaScript
    and relied on a script to show it again. A failed script meant a blank page.
    """
    assert ".js [data-reveal]" not in styles
    rules = re.sub(r"/\*.*?\*/", "", styles, flags=re.DOTALL)
    for selector in re.findall(r"([^{}]+)\{[^{}]*visibility:\s*hidden[^{}]*\}", rules):
        for part in selector.split(","):
            part = part.strip()
            if "[data-reveal]" in part or ".chapter" in part or ".hero" in part:
                assert part.startswith(".motion"), f"{part} hides content without the motion mark"


def test_the_motion_script_respects_reduced_motion_and_leaves_no_debug_markers(motion):
    assert 'gsap.matchMedia()' in motion
    assert '"(prefers-reduced-motion: no-preference)"' in motion
    assert "markers:" not in motion


def test_entrances_keep_real_time_when_the_browser_rations_frames(motion):
    """Content waits behind its entrance, so an entrance must not crawl in a view that gets few frames."""
    assert "gsap.ticker.lagSmoothing(0)" in motion
    assert 'document.visibilityState !== "visible"' in motion


def test_the_motion_script_does_not_load_or_draw_data(motion):
    """It may read the summary for one label. It must not build charts or fetch anything."""
    for word in ("fetch(", "XMLHttpRequest", "innerHTML", "document.write"):
        assert word not in motion


def test_no_number_is_counted_up_and_no_letter_changes_weight(motion):
    """A figure counting up from zero shows numbers that never were. Tweening a font weight moves the layout."""
    assert "function rise(" in motion
    assert "function count(" not in motion and "toLocaleString" not in motion
    assert "fontWeight" not in motion


def test_a_camera_move_only_changes_the_frame(motion):
    """The camera works through the viewBox, and every chart gets its own frame back when motion goes off."""
    camera = motion.split("function shoot(")[1].split("function fitted(")[0]
    assert '"viewBox"' in camera
    for mark in ("cx", "cy", "textContent"):
        assert mark not in camera, f"the camera touches {mark}"
    assert "shoot(chart, { zoom: 1 })" in motion
    assert "replay.lens = 1" in motion


def test_nothing_that_can_take_the_focus_is_hidden_while_it_waits(motion):
    """A hidden button is skipped by the Tab key. Blocks that hold one are dimmed until they arrive."""
    for name in ("function bars(", "function closing(", "function panel("):
        body = motion.split(name)[1].split("\n  }\n")[0]
        assert "autoAlpha: 0" not in body.replace("gsap.set(head, { autoAlpha: 0 })", ""), f"{name} hides what it holds"


def test_every_shipped_plugin_is_used(motion):
    """No plugin rides along unused. Each file the page loads is one the motion script calls."""
    for name in ("ScrollTrigger", "SplitText", "DrawSVGPlugin", "Flip", "Draggable", "InertiaPlugin",
                 "ScrambleTextPlugin", "Physics2DPlugin", "CustomEase", "CustomWiggle", "CustomBounce",
                 "MotionPathPlugin", "MorphSVGPlugin", "ScrollToPlugin", "Observer"):
        assert f"window.{name}" in motion, f"{name} is loaded but never used"
    for call in ("Flip.fit(", "Draggable.create(", "scrambleText:", "physics2D:", "CustomWiggle.create(", "SplitText.create(",
                 "CustomBounce.create(", "motionPath:", "morphSVG:", "scrollTo:", "Observer.create(", "drawSVG:",
                 "containerAnimation:"):
        assert call in motion


def test_the_cover_is_short_and_can_be_skipped(motion, styles):
    """The opening cover must never stand between a reader and the page for long."""
    cover = motion.split("function cover(")[1].split("function intro(")[0]
    for event in ("keydown", "pointerdown", "wheel", "touchstart"):
        assert f'"{event}"' in cover, f"the cover ignores {event}"
    assert "sessionStorage" in cover, "the cover shows again on every page of one visit"
    # It also leaves by the clock, so a browser that hands out few frames cannot stretch it.
    assert "setTimeout(" in cover and "timeline.progress(1)" in cover
    assert "window.scrollY" in cover and "location.hash" in cover
    # The screen it leaves behind before the script starts depends on the motion mark too.
    assert ".motion:not(.motion-ready) body::before" in styles


def test_the_statement_and_the_year_cards_are_whole_without_motion(page, styles):
    """Both new blocks are plain markup. Motion only decides how they arrive."""
    assert 'id="statement"' in page and 'class="statement-text"' in page
    assert 'id="years-track"' in page
    rules = re.sub(r"/\*.*?\*/", "", styles, flags=re.DOTALL)
    # Without the walk the row of years scrolls sideways by itself.
    assert re.search(r"\.years-view\s*\{[^}]*overflow-x:\s*auto", rules)
    assert re.search(r"\.years\.walk \.years-view\s*\{[^}]*overflow:\s*hidden", rules)


def test_labels_are_plain(page, styles):
    """No monospace face, no tracked capitals on small labels, no dash or slash dressing."""
    assert "Mono" not in page and "font-mono" not in styles
    for mark in ("—", "–", "−", "·", "→"):
        assert mark not in page, f"{mark!r} is in the page"
    rules = re.sub(r"/\*.*?\*/", "", styles, flags=re.DOTALL)
    for selector, body in re.findall(r"([^{}]+)\{([^{}]*)\}", rules):
        if "text-transform: uppercase" in body:
            names = [part.strip() for part in selector.split(",")]
            assert all(name in (".wordmark", "h1", ".chapter-word", ".footer-word") for name in names), names
    assert "backdrop-filter" not in styles


def test_chapter_openers_carry_their_crowd_without_motion(page):
    """The three dot strips are drawn by the charts, so they are there with motion off."""
    for name in ("crowd-pop", "crowd-fade", "crowd-few"):
        assert f'id="{name}"' in page
    charts = (SITE / "js" / "charts.js").read_text(encoding="utf-8")
    assert "function crowd(" in charts


def test_menu_links_point_at_marks_the_motion_script_never_holds(page):
    """A held chapter cannot be a link target: the browser would land wherever it is held."""
    for name in ("the-pop", "the-fade", "the-few", "the-list"):
        assert f'href="#{name}"' in page
        assert f'<div class="chapter-anchor" id="{name}"></div>' in page


def test_the_replay_handle_is_a_real_slider(motion):
    """Dragging is not the only way to replay the first year."""
    assert 'role: "slider"' in motion
    for key in ("ArrowLeft", "ArrowRight", "Home", "End", "Enter"):
        assert key in motion


def test_the_ticker_tape_can_be_paused(page, styles):
    """Motion that runs for more than five seconds needs a way to stop it (WCAG 2.2.2)."""
    assert 'id="tape-toggle"' in page
    assert 'aria-label="Pause the moving ticker"' in page
    assert ".tape.paused .tape-run" in styles


# ---------- The film, the wheel and the held scenes ----------


def body_of(source, name):
    """One function of a script, from its name to the next function at the same depth."""
    return source.split(f"function {name}(")[1].split("\n  }\n")[0]


def test_the_film_is_drawn_by_the_charts_and_only_moved_by_the_motion_script(page, motion):
    """The statement under the hero is four sentences in the page. With motion it becomes a film of dots.

    Where a dot stands is data, so charts.js decides it. The motion script walks the dots between arrangements
    and writes no figure of its own apart from the count of IPOs in the opening line.
    """
    charts = (SITE / "js" / "charts.js").read_text(encoding="utf-8")
    assert "function film(" in charts and re.search(r"Object\.assign\(IPO, \{[^}]*\bfilm\b", charts)
    film = body_of(motion, "statement")
    assert "IPO.film(field" in film
    for mark in ("createElementNS", "svg(", "summary", "pct("):
        assert mark not in film, f"the motion script draws or computes with {mark}"
    # The page itself carries no film. Without motion the four sentences are the whole block.
    assert "film-field" not in page and page.count('class="s-line"') == 4
    # Every arrangement comes from the same list of IPOs, so a dot is the same company throughout.
    drawing = body_of(charts, "film")
    assert "const states = [line, day, year, sorted, without].map((spots) => listed.map((ipo) => spots.get(ipo.ticker)));" in drawing


def test_the_film_counts_every_ipo_once():
    """The labels beside the dots are read from the summary. They have to add up to the dots on screen."""
    text = (SITE / "data.js").read_text(encoding="utf-8")
    data = json.loads(text[text.index("{"):text.rindex("}") + 1])
    ipos, measures = data["ipos"], data["summary"]["measures"]
    first, later = measures["day_1"], measures["year_1"]
    assert first["n"] == len(ipos), "an IPO has no first day, and the film would lose its dot"
    assert first["up"] == sum(1 for ipo in ipos if ipo["day_1"] > 0)
    aged = [ipo for ipo in ipos if ipo["year_1"] is not None]
    assert later["n"] == len(aged) and later["up"] == sum(1 for ipo in aged if ipo["year_1"] > 0)
    # The ten the last sentence takes out are ten different companies with a one-year return.
    assert len({ipo["ticker"] for ipo in sorted(aged, key=lambda ipo: -ipo["year_1"])[:10]}) == 10
    skew = data["summary"]["skew"]
    assert skew["median"] < 0 < skew["mean_without_best_10"] < skew["mean"], "the last two sentences no longer describe the data"


def test_the_wheel_glide_leaves_every_other_way_of_scrolling_alone(motion):
    """Smoothing the wheel must not take the page away from the keyboard, the scroll bar, touch or zoom."""
    glide = body_of(motion, "glide")
    assert '"(hover: hover) and (pointer: fine)"' in glide, "the glide runs on touch screens"
    assert "passive: false" in glide and "event.preventDefault()" in glide
    for guard in ("event.ctrlKey", "event.shiftKey", "event.defaultPrevented", 'dialog[open]', "owns(event.target"):
        assert guard in glide, f"the glide does not step aside for {guard}"
    # The page is moved by the browser's own scroll, so sticky blocks, anchors and the scroll bar keep working.
    assert "window.scrollTo(0, at)" in glide and "ScrollTrigger.update()" in glide
    for key in ("keydown", "touchstart", "pointerdown"):
        assert f'"{key}"' not in glide, f"the glide listens for {key}"
    # A link's own journey stops the glide first.
    assert "rest();" in body_of(motion, "jumps")


def test_scenes_hold_in_a_small_window(motion, styles):
    """A window that is not full screen still gets the held scenes. Only a very short one falls back."""
    assert "innerHeight >= 540" not in motion and "(min-width: 760px)" not in motion
    assert 'sizes.add("(min-height: 380px)"' in motion
    rules = re.sub(r"/\*.*?\*/", "", styles, flags=re.DOTALL)
    # A held chapter and a held year card are sized by the height of the screen.
    assert re.search(r"\.chapter\.staged \.crowd\s*\{[^}]*svh", rules)
    assert re.search(r"\.years\.walk \.year-card\s*\{[^}]*100svh - var\(--mast\)", rules)
    # The film fills the screen under the masthead whatever its size.
    assert re.search(r"\.statement\.film\s*\{[^}]*height:\s*calc\(100svh - var\(--mast\)\)", rules)


def test_exhibit_one_follows_the_scroll_in_a_small_window(motion, styles):
    """Where the two columns do not fit, the chart is held and the scroll steps it through the year."""
    script = (SITE / "js" / "page.js").read_text(encoding="utf-8")
    assert "IPO.story = {" in script
    story = body_of(motion, "story")
    assert "told.active()" in story and "pin: true" in story and "told.show(" in story
    # The tabs stay real buttons. Choosing one walks the page to that step.
    assert "told.hold(" in story and "scrollTo:" in story
    assert ".scrolly-stage.held .play" in styles


def test_a_sheet_is_only_ever_laid_by_the_motion_script(page, motion, styles):
    """The rule pulls a block up over the one before it. Without the held scene under it that would hide content."""
    assert 'class="sheet"' not in page and "sheet" not in re.findall(r'class="([^"]*)"', page)
    rules = re.sub(r"/\*.*?\*/", "", styles, flags=re.DOTALL)
    assert re.search(r"(?m)^\.sheet\s*\{[^}]*margin-top:\s*calc\(var\(--mast\) - 100svh\)", rules)
    sheet = body_of(motion, "sheet")
    assert 'over.classList.add("sheet")' in sheet and 'over.classList.remove("sheet")' in sheet
