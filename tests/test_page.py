"""The page's own files. Everything it names must ship with it."""

import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "site"
LIVE = "https://aditonorman.github.io/idx-ipo-scorecard/"


@pytest.fixture(scope="module")
def page():
    return (SITE / "index.html").read_text(encoding="utf-8")


def test_every_file_the_page_names_is_in_the_site_folder(page):
    """A stylesheet, icon, script or download that is missing fails quietly in a browser. It fails loudly here."""
    names = set(re.findall(r'(?:href|src)="([^"#]+)"', page))
    local = {name for name in names if not name.startswith(("http:", "https:", "//", "mailto:"))}
    assert {"styles.css", "favicon.svg", "favicon.png", "apple-touch-icon.png", "scorecard.csv", "data.js"} <= local
    for name in sorted(local):
        assert (SITE / name).is_file(), f"{name} is named by the page and is not in site/"


def test_the_share_picture_and_the_address_point_at_the_live_page(page):
    assert f'<link rel="canonical" href="{LIVE}">' in page
    for image in re.findall(r'<meta (?:property="og:image"|name="twitter:image") content="([^"]+)"', page):
        assert image.startswith(LIVE)
        assert (SITE / image[len(LIVE):]).is_file(), f"{image} is not in site/"


def test_the_icons_use_the_colours_of_the_page(page):
    """The icon is the page in miniature: the night background, the blue of a gain and the red of a loss."""
    styles = (SITE / "styles.css").read_text(encoding="utf-8")
    icon = (SITE / "favicon.svg").read_text(encoding="utf-8")
    night = re.search(r"--night:\s*(#[0-9a-f]{6})", styles).group(1)
    # The night palette is the block the stylesheet opens with, before the light bands get their own.
    dark = styles.split("\n.paper {")[0]
    for token in ("--ink", "--up", "--down"):
        colour = re.search(token + r":\s*(#[0-9a-f]{6})", dark).group(1)
        assert colour in icon, f"the icon does not use {token} ({colour})"
    assert night in icon
    assert f'<meta name="theme-color" content="{night}">' in page


def test_the_downloadable_table_is_the_scorecard():
    """The copy readers download is the same file the build writes for the repository."""
    assert (SITE / "scorecard.csv").read_bytes() == (ROOT / "data" / "scorecard.csv").read_bytes()


def test_the_scheduled_refresh_commits_every_file_the_build_writes():
    """A file the build writes and the refresh forgets would drift from the page on every weekday run."""
    import build_dataset

    workflow = (ROOT / ".github" / "workflows" / "site.yml").read_text(encoding="utf-8")
    added = re.search(r"git add (.+)", workflow).group(1).split()
    written = [build_dataset.SCORECARD_FILE, build_dataset.SITE_DATA_FILE, build_dataset.SITE_TABLE_FILE,
               build_dataset.LEDGER_FILE, build_dataset.TICKER_FILE]
    assert sorted(added) == sorted(path.relative_to(ROOT).as_posix() for path in written)
