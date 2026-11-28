"""Relevance of a search hit. The SQL adapter mirrors these tiers; tests keep both in step.

A match in an identifier beats a match in prose: `payments` the API outranks an API that merely
mentions payments in its description. Ties are broken by slug (then path and method).
"""

API_EXACT_SLUG = 100
API_SLUG_PREFIX = 80
API_SLUG_CONTAINS = 60
API_NAME = 40
API_TAGS = 30
API_DESCRIPTION = 10

OP_EXACT_PATH = 100
OP_EXACT_ID = 90
OP_PATH = 60
OP_ID = 50
OP_SUMMARY = 40
OP_TAGS = 30
OP_DESCRIPTION = 10


def api_score(needle: str, slug: str, name: str, tags: list[str], description: str) -> int:
    n, s = needle.lower(), slug.lower()
    if s == n:
        return API_EXACT_SLUG
    if s.startswith(n):
        return API_SLUG_PREFIX
    if n in s:
        return API_SLUG_CONTAINS
    if n in name.lower():
        return API_NAME
    if n in " ".join(tags).lower():
        return API_TAGS
    if n in description.lower():
        return API_DESCRIPTION
    return 0


def operation_score(
    needle: str,
    path: str,
    operation_id: str | None,
    summary: str,
    tags: list[str],
    description: str,
) -> int:
    n, p, oid = needle.lower(), path.lower(), (operation_id or "").lower()
    if p == n:
        return OP_EXACT_PATH
    if oid == n:
        return OP_EXACT_ID
    if n in p:
        return OP_PATH
    if n in oid:
        return OP_ID
    if n in summary.lower():
        return OP_SUMMARY
    if n in " ".join(tags).lower():
        return OP_TAGS
    if n in description.lower():
        return OP_DESCRIPTION
    return 0
