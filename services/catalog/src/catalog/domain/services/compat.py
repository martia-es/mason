"""Semantic diff between two OpenAPI contracts, classified by what it does to existing clients.

The question for every change is: can a client written against the OLD contract still work
against a server implementing the NEW one? Requests and responses are not symmetric:

- a *request* may become more permissive (new optional field, wider type) but not stricter;
- a *response* may gain information (new field) but must not lose or widen what clients rely on.

Anything this module cannot judge with confidence is reported as a warning, never as safe.
"""

from dataclasses import dataclass
from enum import StrEnum
from typing import Any

from catalog.domain.services.operations import HTTP_METHODS
from catalog.domain.services.schema_tools import resolve_refs


class Severity(StrEnum):
    BREAKING = "breaking"
    WARNING = "warning"  # may break clients; needs a human decision
    NON_BREAKING = "non_breaking"


@dataclass(frozen=True)
class Change:
    rule: str
    severity: Severity
    location: str  # e.g. "GET /orders/{id} > response 200"
    message: str


_ORDER = {Severity.BREAKING: 0, Severity.WARNING: 1, Severity.NON_BREAKING: 2}


def diff(old: dict[str, Any], new: dict[str, Any]) -> list[Change]:
    """Changes needed to go from `old` to `new`, most severe first."""
    changes: list[Change] = []
    old_paths = resolve_refs(old, old.get("paths") or {})
    new_paths = resolve_refs(new, new.get("paths") or {})
    old_ops, new_ops = _operations(old_paths), _operations(new_paths)

    for key in sorted(old_ops.keys() - new_ops.keys()):
        changes.append(Change("operation-removed", Severity.BREAKING, key, "Operation removed"))
    for key in sorted(new_ops.keys() - old_ops.keys()):
        changes.append(Change("operation-added", Severity.NON_BREAKING, key, "Operation added"))
    for key in sorted(old_ops.keys() & new_ops.keys()):
        o_item, o_op = old_ops[key]
        n_item, n_op = new_ops[key]
        _operation(
            changes,
            key,
            (o_item, o_op, _security(old, o_op)),
            (n_item, n_op, _security(new, n_op)),
        )
    changes.sort(key=lambda c: (_ORDER[c.severity], c.location, c.rule, c.message))
    return changes


def breaking(changes: list[Change]) -> list[Change]:
    return [c for c in changes if c.severity is Severity.BREAKING]


# ---------------------------------------------------------------- operations


def _operations(paths: Any) -> dict[str, tuple[dict[str, Any], dict[str, Any]]]:
    out: dict[str, tuple[dict[str, Any], dict[str, Any]]] = {}
    if not isinstance(paths, dict):
        return out
    for path, item in paths.items():
        if not isinstance(item, dict):
            continue
        for method in HTTP_METHODS:
            op = item.get(method)
            if isinstance(op, dict):
                out[f"{method.upper()} {path}"] = (item, op)
    return out


def _security(contract: dict[str, Any], op: dict[str, Any]) -> list[list[str]]:
    reqs = op.get("security", contract.get("security") or [])
    return [sorted(r) for r in reqs if isinstance(r, dict) and r]  # [] = public


def _operation(
    out: list[Change],
    loc: str,
    old: tuple[dict[str, Any], dict[str, Any], list[list[str]]],
    new: tuple[dict[str, Any], dict[str, Any], list[list[str]]],
) -> None:
    (o_item, o_op, o_sec), (n_item, n_op, n_sec) = old, new
    _parameters(out, loc, _params(o_item, o_op), _params(n_item, n_op))
    _request_body(out, loc, o_op.get("requestBody"), n_op.get("requestBody"))
    _responses(out, loc, o_op.get("responses") or {}, n_op.get("responses") or {})
    _security_change(out, loc, o_sec, n_sec)
    if not o_op.get("deprecated") and n_op.get("deprecated"):
        out.append(
            Change("operation-deprecated", Severity.NON_BREAKING, loc, "Operation deprecated")
        )


def _security_change(
    out: list[Change], loc: str, old: list[list[str]], new: list[list[str]]
) -> None:
    if not old and new:
        out.append(Change("security-added", Severity.BREAKING, loc, "Operation now requires auth"))
    elif old and not new:
        out.append(Change("security-removed", Severity.NON_BREAKING, loc, "Operation now public"))
    elif old != new:
        removed = [alt for alt in old if alt not in new]
        if removed:  # an alternative clients used is gone
            out.append(
                Change(
                    "security-alternative-removed",
                    Severity.BREAKING,
                    loc,
                    f"Security alternative(s) no longer accepted: {removed}",
                )
            )
        else:
            out.append(
                Change(
                    "security-alternative-added", Severity.NON_BREAKING, loc, "More auth options"
                )
            )


# ---------------------------------------------------------------- parameters


def _params(item: dict[str, Any], op: dict[str, Any]) -> dict[tuple[str, str], dict[str, Any]]:
    merged: dict[tuple[str, str], dict[str, Any]] = {}
    for source in (item.get("parameters"), op.get("parameters")):  # operation overrides path
        for p in source or []:
            if isinstance(p, dict) and "name" in p and "in" in p:
                merged[(str(p["name"]), str(p["in"]))] = p
    return merged


def _parameters(
    out: list[Change],
    loc: str,
    old: dict[tuple[str, str], dict[str, Any]],
    new: dict[tuple[str, str], dict[str, Any]],
) -> None:
    for name, where in sorted(old.keys() - new.keys()):
        out.append(
            Change("param-removed", Severity.BREAKING, loc, f"{where} parameter '{name}' removed")
        )
    for name, where in sorted(new.keys() - old.keys()):
        required = bool(new[(name, where)].get("required")) or where == "path"
        out.append(
            Change(
                "param-added-required" if required else "param-added-optional",
                Severity.BREAKING if required else Severity.NON_BREAKING,
                loc,
                f"{'Required' if required else 'Optional'} {where} parameter '{name}' added",
            )
        )
    for key in sorted(old.keys() & new.keys()):
        name, where = key
        o, n = old[key], new[key]
        if not (o.get("required") or where == "path") and (n.get("required") or where == "path"):
            out.append(
                Change(
                    "param-became-required",
                    Severity.BREAKING,
                    loc,
                    f"{where} parameter '{name}' is now required",
                )
            )
        _schema(
            out, f"{loc} > {where} parameter '{name}'", o.get("schema"), n.get("schema"), "request"
        )


# ---------------------------------------------------------------- bodies


def _content(node: Any) -> dict[str, Any]:
    content = node.get("content") if isinstance(node, dict) else None
    return content if isinstance(content, dict) else {}


def _request_body(out: list[Change], loc: str, old: Any, new: Any) -> None:
    here = f"{loc} > request body"
    if old is None and new is not None:
        if new.get("required"):
            out.append(
                Change(
                    "request-body-added-required", Severity.BREAKING, here, "Required body added"
                )
            )
        else:
            out.append(
                Change("request-body-added", Severity.NON_BREAKING, here, "Optional body added")
            )
        return
    if old is not None and new is None:
        out.append(
            Change("request-body-removed", Severity.WARNING, here, "Body no longer declared")
        )
        return
    if old is None:
        return
    if not old.get("required") and new.get("required"):
        out.append(
            Change("request-body-became-required", Severity.BREAKING, here, "Body is now required")
        )
    o_c, n_c = _content(old), _content(new)
    for media in sorted(o_c.keys() - n_c.keys()):
        out.append(
            Change(
                "request-media-type-removed",
                Severity.BREAKING,
                here,
                f"'{media}' no longer accepted",
            )
        )
    for media in sorted(o_c.keys() & n_c.keys()):
        _schema(
            out,
            f"{here} ({media})",
            (o_c[media] or {}).get("schema"),
            (n_c[media] or {}).get("schema"),
            "request",
        )


def _responses(out: list[Change], loc: str, old: dict[str, Any], new: dict[str, Any]) -> None:
    for code in sorted(old.keys() - new.keys(), key=str):
        out.append(
            Change(
                "response-removed",
                Severity.BREAKING,
                f"{loc} > response {code}",
                "Response removed",
            )
        )
    for code in sorted(new.keys() - old.keys(), key=str):
        out.append(
            Change(
                "response-added",
                Severity.NON_BREAKING,
                f"{loc} > response {code}",
                "Response added",
            )
        )
    for code in sorted(old.keys() & new.keys(), key=str):
        here = f"{loc} > response {code}"
        _headers(out, here, old[code], new[code])
        o_c, n_c = _content(old[code]), _content(new[code])
        for media in sorted(o_c.keys() - n_c.keys()):
            out.append(
                Change(
                    "response-media-type-removed",
                    Severity.BREAKING,
                    here,
                    f"'{media}' no longer returned",
                )
            )
        for media in sorted(o_c.keys() & n_c.keys()):
            _schema(
                out,
                f"{here} ({media})",
                (o_c[media] or {}).get("schema"),
                (n_c[media] or {}).get("schema"),
                "response",
            )


def _header_map(response: Any) -> dict[str, dict[str, Any]]:
    headers = response.get("headers") if isinstance(response, dict) else None
    if not isinstance(headers, dict):
        return {}
    # header names are case-insensitive; Content-Type is described by `content`, not here
    return {
        str(k).lower(): (v if isinstance(v, dict) else {})
        for k, v in headers.items()
        if str(k).lower() != "content-type"
    }


def _headers(out: list[Change], loc: str, old: Any, new: Any) -> None:
    o_h, n_h = _header_map(old), _header_map(new)
    for name in sorted(o_h.keys() - n_h.keys()):
        out.append(
            Change(
                "response-header-removed", Severity.BREAKING, loc, f"header '{name}' no longer sent"
            )
        )
    for name in sorted(n_h.keys() - o_h.keys()):
        out.append(
            Change("response-header-added", Severity.NON_BREAKING, loc, f"header '{name}' added")
        )
    for name in sorted(o_h.keys() & n_h.keys()):
        o, n = o_h[name], n_h[name]
        if o.get("required") and not n.get("required"):
            out.append(
                Change(
                    "response-header-became-optional",
                    Severity.BREAKING,
                    loc,
                    f"header '{name}' may now be absent",
                )
            )
        _schema(out, f"{loc} > header '{name}'", o.get("schema"), n.get("schema"), "response")


# ---------------------------------------------------------------- schemas

_COMPOSITION = ("oneOf", "anyOf", "allOf")
_WIDER = {"integer": {"number"}}  # integer values are valid numbers


def _types(schema: dict[str, Any]) -> set[str] | None:
    t = schema.get("type")
    if isinstance(t, str):
        return {t}
    if isinstance(t, list):
        return {str(x) for x in t}
    return None


def _accepts(wide: set[str], narrow: set[str]) -> bool:
    return all(t in wide or any(t in _WIDER and w in _WIDER[t] for w in wide) for t in narrow)


def _schema(
    out: list[Change], loc: str, old: Any, new: Any, direction: str, depth: int = 0
) -> None:
    """`direction` is who PRODUCES the data: 'request' (client) or 'response' (server)."""
    if not isinstance(old, dict) or not isinstance(new, dict) or depth > 12:
        return
    if old.get("discriminator") != new.get("discriminator"):
        out.append(
            Change(
                "discriminator-changed",
                Severity.WARNING,
                loc,
                "discriminator changed: review how clients pick the subtype",
            )
        )
    if any(k in old or k in new for k in _COMPOSITION):
        if {k: old.get(k) for k in _COMPOSITION} != {k: new.get(k) for k in _COMPOSITION}:
            out.append(
                Change(
                    "schema-composition-changed",
                    Severity.WARNING,
                    loc,
                    "oneOf/anyOf/allOf changed: review by hand",
                )
            )
        return

    o_t, n_t = _types(old), _types(new)
    if o_t is not None and n_t is not None and o_t != n_t:
        # request: server must still accept everything clients sent -> new type must be wider.
        # response: client must still understand everything server sends -> new type must be narrower.
        ok = _accepts(n_t, o_t) if direction == "request" else _accepts(o_t, n_t)
        out.append(
            Change(
                "type-changed"
                if not ok
                else "type-widened"
                if direction == "request"
                else "type-narrowed",
                Severity.BREAKING if not ok else Severity.NON_BREAKING,
                loc,
                f"type {sorted(o_t)} -> {sorted(n_t)}",
            )
        )
        return

    _enum(out, loc, old.get("enum"), new.get("enum"), direction)
    _constraints(out, loc, old, new, direction)
    _additional_properties(out, loc, old, new, direction, depth)

    if _types(new) == {"array"} or "items" in new:
        _schema(out, f"{loc} > items", old.get("items"), new.get("items"), direction, depth + 1)

    o_props: dict[str, Any] = _props(old)
    n_props: dict[str, Any] = _props(new)
    o_req = set(old.get("required") or [])
    n_req = set(new.get("required") or [])

    for name in sorted(o_props.keys() - n_props.keys()):
        if direction == "response":
            out.append(
                Change(
                    "response-prop-removed", Severity.BREAKING, loc, f"property '{name}' removed"
                )
            )
        else:
            out.append(
                Change(
                    "request-prop-removed",
                    Severity.WARNING,
                    loc,
                    f"property '{name}' no longer declared",
                )
            )
    for name in sorted(n_props.keys() - o_props.keys()):
        if direction == "request" and name in n_req:
            out.append(
                Change(
                    "request-prop-added-required",
                    Severity.BREAKING,
                    loc,
                    f"required property '{name}' added",
                )
            )
        else:
            out.append(
                Change(
                    f"{direction}-prop-added",
                    Severity.NON_BREAKING,
                    loc,
                    f"property '{name}' added",
                )
            )
    for name in sorted(o_props.keys() & n_props.keys()):
        if direction == "request" and name in n_req and name not in o_req:
            out.append(
                Change(
                    "request-prop-became-required",
                    Severity.BREAKING,
                    loc,
                    f"property '{name}' is now required",
                )
            )
        if direction == "response" and name in o_req and name not in n_req:
            out.append(
                Change(
                    "response-prop-became-optional",
                    Severity.BREAKING,
                    loc,
                    f"property '{name}' may now be absent",
                )
            )
        _schema(out, f"{loc} > {name}", o_props[name], n_props[name], direction, depth + 1)


def _props(schema: dict[str, Any]) -> dict[str, Any]:
    props = schema.get("properties")
    return props if isinstance(props, dict) else {}


def _enum(out: list[Change], loc: str, old: Any, new: Any, direction: str) -> None:
    if direction == "request":
        if old is None and isinstance(new, list):
            out.append(
                Change("enum-added", Severity.BREAKING, loc, "values are now restricted to an enum")
            )
        elif isinstance(old, list) and isinstance(new, list):
            gone = [v for v in old if v not in new]
            if gone:
                out.append(
                    Change(
                        "request-enum-value-removed",
                        Severity.BREAKING,
                        loc,
                        f"no longer accepted: {gone}",
                    )
                )
            if [v for v in new if v not in old]:
                out.append(
                    Change(
                        "request-enum-value-added",
                        Severity.NON_BREAKING,
                        loc,
                        "enum value(s) added",
                    )
                )
    else:
        if isinstance(old, list) and isinstance(new, list):
            extra = [v for v in new if v not in old]
            if extra:  # clients written against the old enum may not handle a new value
                out.append(
                    Change(
                        "response-enum-value-added",
                        Severity.BREAKING,
                        loc,
                        f"may now return: {extra}",
                    )
                )
            if [v for v in old if v not in new]:
                out.append(
                    Change(
                        "response-enum-value-removed",
                        Severity.NON_BREAKING,
                        loc,
                        "enum value(s) no longer returned",
                    )
                )
        elif old is None and isinstance(new, list):
            out.append(
                Change("response-enum-added", Severity.NON_BREAKING, loc, "values are now an enum")
            )
        elif isinstance(old, list) and new is None:
            out.append(
                Change(
                    "response-enum-removed",
                    Severity.BREAKING,
                    loc,
                    "values no longer restricted: clients may meet unknown ones",
                )
            )


# Numeric bounds: a larger lower bound (or a smaller upper bound) is a stricter schema.
_LOWER_BOUNDS = ("minLength", "minimum", "exclusiveMinimum", "minItems", "minProperties")
_UPPER_BOUNDS = ("maxLength", "maximum", "exclusiveMaximum", "maxItems", "maxProperties")
# Constraints that cannot be compared (two regexes, two formats): only presence is judged.
_OPAQUE = ("pattern", "format", "multipleOf")


def _number(value: Any) -> float | None:
    ok = isinstance(value, int | float) and not isinstance(value, bool)
    return value if ok else None


def _shown(value: Any) -> str:
    return "none" if value is None else str(value)


def _constraints(
    out: list[Change], loc: str, old: dict[str, Any], new: dict[str, Any], direction: str
) -> None:
    """Value constraints. The side that validates is the consumer of the data: the server for
    requests (stricter = breaking), the client for responses (looser = clients may be surprised).
    """
    for key in (*_LOWER_BOUNDS, *_UPPER_BOUNDS):
        o, n = _number(old.get(key)), _number(new.get(key))
        if o == n:
            continue
        if o is None or n is None:
            stricter = n is not None  # added = stricter, removed = looser
        else:
            stricter = n > o if key in _LOWER_BOUNDS else n < o
        text = f"{key}: {_shown(o)} -> {_shown(n)}"
        if direction == "request":
            rule, sev = (
                ("request-constraint-tightened", Severity.BREAKING)
                if stricter
                else ("request-constraint-relaxed", Severity.NON_BREAKING)
            )
        else:
            rule, sev = (
                ("response-constraint-tightened", Severity.NON_BREAKING)
                if stricter
                else ("response-constraint-relaxed", Severity.WARNING)
            )
        out.append(Change(rule, sev, loc, text))

    for key in _OPAQUE:
        o, n = old.get(key), new.get(key)
        if o == n:
            continue
        kind = "added" if o is None else "removed" if n is None else "changed"
        text = f"{key}: {_shown(o)} -> {_shown(n)}"
        if direction == "request":
            sev = (
                Severity.BREAKING
                if kind == "added"
                else Severity.NON_BREAKING
                if kind == "removed"
                else Severity.WARNING  # two different patterns: cannot tell which is stricter
            )
        else:
            sev = Severity.NON_BREAKING if kind == "added" else Severity.WARNING
        out.append(Change(f"{direction}-{key}-{kind}", sev, loc, text))


def _additional_properties(
    out: list[Change],
    loc: str,
    old: dict[str, Any],
    new: dict[str, Any],
    direction: str,
    depth: int,
) -> None:
    o, n = old.get("additionalProperties"), new.get("additionalProperties")
    if direction == "request":
        if n is False and o is not False:
            out.append(
                Change(
                    "request-additional-properties-closed",
                    Severity.BREAKING,
                    loc,
                    "properties other than the declared ones are no longer accepted",
                )
            )
            return
        if o is False and n is not False:
            out.append(
                Change(
                    "request-additional-properties-opened",
                    Severity.NON_BREAKING,
                    loc,
                    "additional properties are now accepted",
                )
            )
            return
        if isinstance(n, dict) and o in (None, True):
            out.append(
                Change(
                    "request-additional-properties-restricted",
                    Severity.WARNING,
                    loc,
                    "additional properties must now match a schema",
                )
            )
            return
    if isinstance(o, dict) and isinstance(n, dict):  # values of a map
        _schema(out, f"{loc} > additionalProperties", o, n, direction, depth + 1)
