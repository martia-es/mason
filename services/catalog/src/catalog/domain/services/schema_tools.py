"""Pure helpers over OpenAPI/JSON Schema fragments: $ref resolution, examples, short descriptions."""

from dataclasses import dataclass
from typing import Any

MAX_REF_DEPTH = 20
NODE_BUDGET = 20_000
MAX_EXAMPLE_DEPTH = 6

_FORMAT_EXAMPLES: dict[str, str] = {
    "date-time": "2026-01-01T00:00:00Z",
    "date": "2026-01-01",
    "time": "00:00:00Z",
    "uuid": "00000000-0000-0000-0000-000000000000",
    "email": "user@example.com",
    "uri": "https://example.com",
    "hostname": "example.com",
    "ipv4": "192.0.2.1",
}


class _Resolver:
    """Inlines local `#/...` references. Guards against cycles and exponential expansion."""

    def __init__(self, contract: dict[str, Any]) -> None:
        self._contract = contract
        self._budget = NODE_BUDGET

    def resolve(self, node: Any, stack: tuple[str, ...] = ()) -> Any:
        self._budget -= 1
        if self._budget < 0:
            return {"description": "(contenido omitido: el contrato es demasiado grande)"}
        if isinstance(node, list):
            return [self.resolve(x, stack) for x in node]
        if not isinstance(node, dict):
            return node
        ref = node.get("$ref")
        if isinstance(ref, str) and ref.startswith("#/"):
            if ref in stack or len(stack) >= MAX_REF_DEPTH:
                return {"description": f"(referencia circular a {ref})"}
            target = self._lookup(ref)
            if target is None:
                return {"description": f"(referencia no resuelta: {ref})"}
            resolved = self.resolve(target, (*stack, ref))
            extra = {k: self.resolve(v, stack) for k, v in node.items() if k != "$ref"}
            return {**resolved, **extra} if isinstance(resolved, dict) else resolved
        return {k: self.resolve(v, stack) for k, v in node.items()}

    def _lookup(self, ref: str) -> Any:
        current: Any = self._contract
        for part in ref[2:].split("/"):
            key = part.replace("~1", "/").replace("~0", "~")
            if not isinstance(current, dict) or key not in current:
                return None
            current = current[key]
        return current


def resolve_refs(contract: dict[str, Any], node: Any) -> Any:
    return _Resolver(contract).resolve(node)


def has_explicit_example(schema: dict[str, Any]) -> bool:
    return any(k in schema for k in ("example", "examples", "default", "const"))


def _main_type(schema: dict[str, Any]) -> str | None:
    t = schema.get("type")
    if isinstance(t, list):
        t = next((x for x in t if x != "null"), None)
    if isinstance(t, str):
        return t
    if "properties" in schema:
        return "object"
    if "items" in schema:
        return "array"
    return None


def example_for(schema: Any, depth: int = 0) -> Any:
    """Deterministic example. Explicit examples win; otherwise synthesized from the schema."""
    if not isinstance(schema, dict) or depth > MAX_EXAMPLE_DEPTH:
        return None
    if "example" in schema:
        return schema["example"]
    examples = schema.get("examples")
    if isinstance(examples, list) and examples:
        return examples[0]
    for key in ("const", "default"):
        if key in schema:
            return schema[key]
    enum = schema.get("enum")
    if isinstance(enum, list) and enum:
        return enum[0]
    if isinstance(schema.get("allOf"), list):
        merged: dict[str, Any] = {}
        for part in schema["allOf"]:
            value = example_for(part, depth + 1)
            if isinstance(value, dict):
                merged.update(value)
        if merged:
            return merged
    for key in ("oneOf", "anyOf"):
        options = schema.get(key)
        if isinstance(options, list) and options:
            return example_for(options[0], depth + 1)

    kind = _main_type(schema)
    if kind == "object":
        props = schema.get("properties") or {}
        return {name: example_for(sub, depth + 1) for name, sub in props.items()}
    if kind == "array":
        item = example_for(schema.get("items"), depth + 1)
        return [] if item is None else [item]
    if kind == "string":
        return _FORMAT_EXAMPLES.get(str(schema.get("format", "")), "string")
    if kind == "integer":
        return 0
    if kind == "number":
        return 0.0
    if kind == "boolean":
        return True
    return None


def describe_schema(schema: Any) -> str:
    """Short human-readable type, e.g. `array<string>`, `integer (int32)`, `enum(a, b)`."""
    if not isinstance(schema, dict):
        return "any"
    enum = schema.get("enum")
    if isinstance(enum, list) and enum:
        return "enum(" + ", ".join(str(e) for e in enum) + ")"
    for key in ("oneOf", "anyOf"):
        options = schema.get(key)
        if isinstance(options, list) and options:
            return " | ".join(describe_schema(o) for o in options)
    kind = _main_type(schema)
    if kind == "array":
        return f"array<{describe_schema(schema.get('items'))}>"
    if kind is None:
        return "any"
    fmt = schema.get("format")
    return f"{kind} ({fmt})" if fmt else kind


MAX_FIELD_DEPTH = 5
MAX_FIELDS = 200


@dataclass(frozen=True)
class FieldRow:
    """One line of a schema's field table: `address.street`, `items[].id`…"""

    path: str
    type: str
    required: bool
    description: str
    constraints: list[str]


_CONSTRAINT_KEYS = (
    ("minimum", "min"),
    ("maximum", "max"),
    ("exclusiveMinimum", "> "),
    ("exclusiveMaximum", "< "),
    ("minLength", "min length"),
    ("maxLength", "max length"),
    ("minItems", "min items"),
    ("maxItems", "max items"),
    ("pattern", "pattern"),
    ("default", "default"),
)


def _constraints(schema: dict[str, Any]) -> list[str]:
    found = []
    for key, label in _CONSTRAINT_KEYS:
        if key in schema and not isinstance(schema[key], dict | list):
            found.append(f"{label}{'' if label.endswith(' ') else ' '}{schema[key]}")
    if schema.get("nullable") is True or (
        isinstance(schema.get("type"), list) and "null" in schema["type"]
    ):
        found.append("nullable")
    for key in ("readOnly", "writeOnly", "deprecated"):
        if schema.get(key) is True:
            found.append(key)
    return found


def _merge_all_of(schema: dict[str, Any]) -> dict[str, Any]:
    """Flattens `allOf` into one object schema (properties and required are unioned)."""
    parts = schema.get("allOf")
    if not isinstance(parts, list):
        return schema
    merged: dict[str, Any] = {k: v for k, v in schema.items() if k != "allOf"}
    props = dict(merged.get("properties") or {})
    required = list(merged.get("required") or [])
    for part in parts:
        if not isinstance(part, dict):
            continue
        part = _merge_all_of(part)
        props.update(part.get("properties") or {})
        required.extend(part.get("required") or [])
        for k, v in part.items():
            if k not in ("properties", "required", "allOf"):
                merged.setdefault(k, v)
    if props:
        merged["properties"] = props
        merged.setdefault("type", "object")
    if required:
        merged["required"] = required
    return merged


def schema_fields(schema: Any) -> list[FieldRow]:
    """Flattens a (reference-resolved) schema into table rows, depth- and size-limited."""
    rows: list[FieldRow] = []

    def walk(node: Any, prefix: str, required: bool, depth: int, row: bool = True) -> None:
        if len(rows) >= MAX_FIELDS or not isinstance(node, dict):
            return
        node = _merge_all_of(node)
        kind = _main_type(node)
        if prefix and row:
            rows.append(
                FieldRow(
                    prefix,
                    describe_schema(node),
                    required,
                    str(node.get("description", "")),
                    _constraints(node),
                )
            )
        if depth >= MAX_FIELD_DEPTH:
            return
        if kind == "object":
            req = set(node.get("required") or [])
            for name, sub in (node.get("properties") or {}).items():
                walk(sub, f"{prefix}.{name}" if prefix else str(name), name in req, depth + 1)
        elif kind == "array":
            items = node.get("items")
            if isinstance(items, dict) and _main_type(_merge_all_of(items)) == "object":
                # the array row already says "array<object>": list the item's fields as `x[].id`
                walk(items, f"{prefix}[]" if prefix else "[]", True, depth + 1, row=False)

    walk(schema, "", False, 0)
    return rows
