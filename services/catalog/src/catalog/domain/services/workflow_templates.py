"""References between workflow steps: `{{input.x}}` and `{{steps.<id>.status|headers.h|body.a.b[0]}}`.

Only `input.` and `steps.` references are ours. Any other `{{KEY}}` is left alone: it is an
environment variable that the proxy expands when the request is sent.
"""

import json
import re
from typing import Any

_REF = re.compile(r"\{\{\s*((?:input|steps)\.[^{}]*?)\s*\}\}")
_TOKEN = re.compile(r"\[\d+\]|[^.\[\]]+")


class UnresolvedReference(ValueError):
    """A reference points at something that does not exist (yet)."""


def references(value: Any) -> list[str]:
    """Every `input.…` / `steps.…` path used anywhere inside `value`."""
    if isinstance(value, str):
        return _REF.findall(value)
    if isinstance(value, dict):
        return [r for v in value.values() for r in references(v)]
    if isinstance(value, list):
        return [r for v in value for r in references(v)]
    return []


def step_of(path: str) -> str | None:
    """The step id a `steps.<id>…` path refers to, else None."""
    parts = path.split(".")
    return parts[1].split("[")[0] if parts[0] == "steps" and len(parts) > 1 else None


def lookup(path: str, context: dict[str, Any]) -> Any:
    node: Any = context
    for token in _TOKEN.findall(path):
        try:
            if token.startswith("["):
                node = node[int(token[1:-1])]
            elif isinstance(node, dict):
                node = node[token]
            else:
                raise KeyError(token)
        except (KeyError, IndexError, TypeError):
            raise UnresolvedReference(f"Cannot resolve '{path}'") from None
    return node


def _text(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, dict | list):
        return json.dumps(value, ensure_ascii=False)
    return str(value)


def render(value: Any, context: dict[str, Any]) -> Any:
    """Replace references. A string that is exactly one reference keeps the value's type."""
    if isinstance(value, str):
        whole = _REF.fullmatch(value.strip())
        if whole:
            return lookup(whole.group(1), context)
        return _REF.sub(lambda m: _text(lookup(m.group(1), context)), value)
    if isinstance(value, dict):
        return {k: render(v, context) for k, v in value.items()}
    if isinstance(value, list):
        return [render(v, context) for v in value]
    return value
