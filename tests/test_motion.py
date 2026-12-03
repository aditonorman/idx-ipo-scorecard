"""Motion is an extra on this page. These tests hold it to that.

The charts and numbers must be complete without the motion script, GSAP must be
the pinned copy that ships with the site, and nothing may be hidden by a rule
that only a script can undo.
"""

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


@pytest.mark.parametrize("name", GSAP_FILES)
def test_gsap_ships_with_the_site_at_the_pinned_version(name):
    """GSAP is served from this site, not a CDN, and every file is the same release."""
    head = (SITE / "vendor" / "gsap" / name).read_text(encoding="utf-8")[:600]
    assert GSAP_VERSION in head
    assert "gsap.com/standard-license" in head


def test_every_script_is_served_by_the_site(page):
    sources = re.findall(r'<script src="([^"]+)"', page)
    assert sources, "the page loads no scripts"
    for source in sources:
        assert not source.startswith(("http:", "https:", "//")), f"{source} is loaded from another site"
        assert (SITE / source).is_file(), f"{source} is missing"


def test_scripts_load_in_the_order_they_depend_on(page):
    """Data, then the charts, then GSAP and its plugins, then the motion script. page.js runs last."""
    sources = re.findall(r'<script src="([^"]+)"', page)
    expected = ["data.js", "js/core.js", "js/charts.js", *(f"vendor/gsap/{name}" for name in GSAP_FILES),
                "js/motion.js", "js/page.js"]
    assert sources == expected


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
