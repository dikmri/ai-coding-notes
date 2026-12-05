#!/usr/bin/env python3
"""Validate reports/catalog.ini and the human index."""
from __future__ import annotations

import configparser
import re
import sys
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urljoin

ROOT = Path(__file__).resolve().parent.parent
REPORTS = ROOT / "reports"
CATALOG = REPORTS / "catalog.ini"
INDEX = REPORTS / "index.html"
THEME = REPORTS / "monochrome.css"
# These catalog links launch standalone games, not reading surfaces.
CATALOG_GAMES = {ROOT / "dedama/index.html", ROOT / "kanenaki/index.html"}


class ThemeLink(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.in_head = False
        self.base_href: str | None = None
        self.stylesheets: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag == "head":
            self.in_head = True
        if not self.in_head:
            return
        values = dict(attrs)
        href = values.get("href")
        if tag == "base" and href is not None and self.base_href is None:
            self.base_href = href
        if tag == "link" and href:
            rel = (values.get("rel") or "").lower().split()
            media = (values.get("media") or "").strip().lower()
            if (
                "stylesheet" in rel
                and "alternate" not in rel
                and "disabled" not in values
                and media in ("", "all", "screen")
            ):
                self.stylesheets.append(href)

    def handle_endtag(self, tag: str) -> None:
        if tag == "head":
            self.in_head = False


def check_theme(page: Path, html: str, errors: list[str]) -> None:
    links = ThemeLink()
    links.feed(html)
    links.close()
    base = urljoin(page.as_uri(), links.base_href or "")
    if not any(urljoin(base, href) == THEME.as_uri() for href in links.stylesheets):
        errors.append(f"{page.relative_to(ROOT)}: missing active stylesheet link to reports/monochrome.css")


def main() -> int:
    errors: list[str] = []
    if not CATALOG.exists():
        print(f"missing {CATALOG}")
        return 1
    cfg = configparser.ConfigParser(interpolation=None)
    cfg.read(CATALOG, encoding="utf-8")
    html = INDEX.read_text(encoding="utf-8")
    if not THEME.is_file():
        errors.append(f"missing {THEME}")
    check_theme(INDEX, html, errors)
    seen: set[str] = set()
    count = 0
    for section in cfg.sections():
        if not section.startswith("report."):
            continue
        count += 1
        slug = section.removeprefix("report.")
        if slug in seen:
            errors.append(f"{section}: duplicate id")
        seen.add(slug)
        for key in ("title", "date", "summary", "url"):
            if not cfg.get(section, key, fallback="").strip():
                errors.append(f"{section}: missing {key}")
        url = cfg.get(section, "url", fallback="")
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", cfg.get(section, "date", fallback="")):
            errors.append(f"{section}: date is not YYYY-MM-DD")
        time = cfg.get(section, "time", fallback="")
        if time and not re.fullmatch(r"\d{2}:\d{2}(:\d{2})?", time):
            errors.append(f"{section}: time is not HH:MM or HH:MM:SS")
        if url.startswith(("http://", "https://", "file://")):
            target = None
        else:
            target = (REPORTS / unquote(url)).resolve()
            if url.endswith("/"):
                target = target / "index.html"
            if not target.is_file():
                errors.append(f"{section}: url does not exist: {target}")
            elif (
                target.is_relative_to(ROOT)
                and target not in CATALOG_GAMES
                and target.suffix.lower() in {".html", ".htm"}
            ):
                check_theme(target, target.read_text(encoding="utf-8"), errors)
        if f'href="{url}"' not in html:
            errors.append(f"{section}: reports/index.html has no href=\"{url}\"")
        cover = cfg.get(section, "cover", fallback="")
        if cover:
            cover_path = (REPORTS / unquote(cover)).resolve()
            if not cover_path.exists():
                errors.append(f"{section}: cover does not exist: {cover_path}")
    # Every report directory with an index.html must be in the catalog.
    for directory in sorted(REPORTS.iterdir()):
        if not directory.is_dir() or not (directory / "index.html").exists():
            continue
        slug = directory.name
        section = f"report.{slug}"
        if not cfg.has_section(section):
            errors.append(f"{slug}/index.html exists but {section} is missing")
            continue
        url = cfg.get(section, "url", fallback="")
        if url != f"{slug}/":
            errors.append(f"{section}: url should be {slug}/ (got {url})")
    print(f"{count} report(s) in catalog")
    if errors:
        print(f"{len(errors)} problem(s)")
        for error in errors:
            print(f" - {error}")
        return 1
    print("ok")
    return 0

if __name__ == "__main__":
    sys.exit(main())
