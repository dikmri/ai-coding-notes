#!/usr/bin/env python3
"""Validate reports/catalog.ini and the human index."""
from __future__ import annotations

import configparser
import re
import sys
from pathlib import Path
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parent.parent
REPORTS = ROOT / "reports"
CATALOG = REPORTS / "catalog.ini"
INDEX = REPORTS / "index.html"

def main() -> int:
    errors: list[str] = []
    if not CATALOG.exists():
        print(f"missing {CATALOG}")
        return 1
    cfg = configparser.ConfigParser(interpolation=None)
    cfg.read(CATALOG, encoding="utf-8")
    html = INDEX.read_text(encoding="utf-8")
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
        if url.startswith(("http://", "https://", "file://")):
            target = None
        else:
            target = (REPORTS / unquote(url)).resolve()
            if url.endswith("/"):
                target = target / "index.html"
            if target is not None and not target.exists():
                errors.append(f"{section}: url does not exist: {target}")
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
