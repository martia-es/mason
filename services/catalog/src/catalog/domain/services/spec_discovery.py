"""Pure helpers to turn a "docs page" URL into the URL of the OpenAPI document behind it.

Swagger UI, Redoc and friends are HTML pages that point to the real spec. We look for that
pointer in the page; if there is none, we try the conventional locations next to the page.
"""

import json
import re
from urllib.parse import urljoin, urlsplit

import yaml

# Swagger UI: `url: "/openapi.json"` / `"url": "..."`; Redoc: `<redoc spec-url="...">`,
# `Redoc.init("...")`; generic: `<link rel="openapi|describedby" href="...">`.
_PATTERNS = (
    re.compile(r"""spec-url\s*=\s*["']([^"']+)["']""", re.IGNORECASE),
    re.compile(r"""Redoc\.init\(\s*["']([^"']+)["']""", re.IGNORECASE),
    re.compile(r"""["']?\burl["']?\s*:\s*["']([^"']+\.(?:json|ya?ml)[^"']*)["']""", re.IGNORECASE),
    re.compile(
        r"""["']?\burls["']?\s*:\s*\[\s*\{[^}]*?\burl["']?\s*:\s*["']([^"']+)["']""", re.IGNORECASE
    ),
    re.compile(
        r"""<link[^>]+rel=["'](?:openapi|describedby|service-desc)["'][^>]*href=["']([^"']+)["']""",
        re.IGNORECASE,
    ),
)

# Tried (in order) when the page gives no hint. Relative to the page and to the site root.
CONVENTIONAL_PATHS = (
    "openapi.json",
    "openapi.yaml",
    "swagger.json",
    "swagger.yaml",
    "v3/api-docs",  # springdoc
    "api-docs",
    "/openapi.json",
    "/swagger.json",
    "/v3/api-docs",
    "/api/v3/openapi.json",
    "/api/openapi.json",
)


def looks_like_html(content_type: str, body: bytes) -> bool:
    if "html" in content_type.lower():
        return True
    return body.lstrip()[:15].lower().startswith((b"<!doctype html", b"<html"))


def parse_spec(body: bytes) -> dict | None:  # type: ignore[type-arg]
    """A mapping that looks like an OpenAPI/Swagger document, or None (JSON or YAML)."""
    try:
        text = body.decode("utf-8-sig")
        doc = json.loads(text) if text.lstrip().startswith("{") else yaml.safe_load(text)
    except (UnicodeDecodeError, ValueError, yaml.YAMLError):
        return None
    if isinstance(doc, dict) and ("openapi" in doc or "swagger" in doc):
        return doc
    return None


def spec_urls_from_html(page_url: str, html: str) -> list[str]:
    """Absolute http(s) URLs the page declares as its spec, in order of appearance, no repeats."""
    found: list[str] = []
    for pattern in _PATTERNS:
        for m in pattern.finditer(html):
            absolute = urljoin(page_url, m.group(1).strip())
            if urlsplit(absolute).scheme in ("http", "https") and absolute not in found:
                found.append(absolute)
    return found


def conventional_candidates(page_url: str) -> list[str]:
    parts = urlsplit(page_url)
    base = parts._replace(query="", fragment="").geturl()
    if not base.endswith("/"):
        base += "/"
    out: list[str] = []
    for p in CONVENTIONAL_PATHS:
        url = urljoin(base, p)
        if url not in out:
            out.append(url)
    return out
