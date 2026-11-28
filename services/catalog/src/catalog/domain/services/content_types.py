"""Is a response body text a human can read, or bytes that must travel as base64?"""

_TEXT_SUBTYPES = ("json", "xml", "javascript", "x-www-form-urlencoded", "x-ndjson", "yaml", "csv")


def media_type(content_type: str | None) -> str:
    return (content_type or "").split(";", 1)[0].strip().lower()


def is_textual(content_type: str | None) -> bool:
    """text/*, JSON, XML, JS, YAML, CSV, event streams and any `+json` / `+xml` type."""
    mt = media_type(content_type)
    if not mt or "/" not in mt:
        return True  # no declared type: assume text (same as before)
    major, _, sub = mt.partition("/")
    return (
        major == "text"
        or sub in _TEXT_SUBTYPES
        or sub.endswith(("+json", "+xml", "+yaml"))
        or sub in ("event-stream",)
    )
