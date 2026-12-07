"""API patterns: (pattern, parameters) -> OpenAPI 3.1 document.

Pure functions, no I/O. Each pattern is a template that expands into paths and schemas, so teams
start from a well-formed contract instead of a blank one. Only CRUD is implemented so far.
"""

import re
from dataclasses import dataclass, field
from typing import Any, Literal

FieldType = Literal["string", "integer", "number", "boolean", "date", "datetime", "uuid", "enum"]
CrudOperation = Literal["list", "get", "create", "update", "delete"]

ALL_CRUD: tuple[CrudOperation, ...] = ("list", "get", "create", "update", "delete")
_IDENT = re.compile(r"^[A-Za-z][A-Za-z0-9_]*$")


class InvalidPattern(ValueError):
    """The pattern parameters cannot produce a valid contract."""


@dataclass(frozen=True)
class FieldSpec:
    name: str
    type: FieldType = "string"
    required: bool = False
    enum: tuple[str, ...] = ()
    description: str = ""


@dataclass(frozen=True)
class CrudSpec:
    resource: str  # "Shipping Label"
    fields: tuple[FieldSpec, ...] = ()
    operations: tuple[CrudOperation, ...] = ALL_CRUD
    title: str = ""
    version: str = "1.0.0"
    description: str = ""
    tag: str = field(default="")


def _words(text: str) -> list[str]:
    return [w for w in re.split(r"[^A-Za-z0-9]+", text.strip()) if w]


def _plural(word: str) -> str:
    low = word.lower()
    if low.endswith("y") and len(low) > 1 and low[-2] not in "aeiou":
        return word[:-1] + "ies"
    if low.endswith(("s", "x", "z", "ch", "sh")):
        return word + "es"
    return word + "s"


def _names(resource: str) -> tuple[str, str, str]:
    """-> (SchemaName, path-segment, PluralSchemaName), e.g. ShippingLabel, shipping-labels."""
    words = _words(resource)
    if not words:
        raise InvalidPattern("resource name is required")
    singular = "".join(w[:1].upper() + w[1:] for w in words)
    plural_words = words[:-1] + [_plural(words[-1])]
    plural = "".join(w[:1].upper() + w[1:] for w in plural_words)
    return singular, "-".join(w.lower() for w in plural_words), plural


def _field_schema(f: FieldSpec) -> dict[str, Any]:
    if f.type == "enum":
        if not f.enum:
            raise InvalidPattern(f"field '{f.name}' is an enum but has no values")
        schema: dict[str, Any] = {"type": "string", "enum": list(f.enum)}
    elif f.type == "date":
        schema = {"type": "string", "format": "date"}
    elif f.type == "datetime":
        schema = {"type": "string", "format": "date-time"}
    elif f.type == "uuid":
        schema = {"type": "string", "format": "uuid"}
    else:
        schema = {"type": f.type}
    if f.description:
        schema["description"] = f.description
    return schema


def _error_ref() -> dict[str, Any]:
    return {"$ref": "#/components/schemas/Error"}


def _json(schema: dict[str, Any]) -> dict[str, Any]:
    return {"application/json": {"schema": schema}}


def _error_response(description: str) -> dict[str, Any]:
    return {"description": description, "content": _json(_error_ref())}


def generate_crud(spec: CrudSpec) -> dict[str, Any]:
    """OpenAPI 3.1 document for a resource with the selected CRUD operations."""
    if not spec.operations:
        raise InvalidPattern("select at least one operation")
    names = [f.name for f in spec.fields]
    for n in names:
        if not _IDENT.match(n):
            raise InvalidPattern(f"invalid field name '{n}'")
    if len(set(names)) != len(names):
        raise InvalidPattern("duplicate field names")
    if "id" in names:
        raise InvalidPattern("'id' is added automatically; remove it from the fields")

    singular, segment, plural = _names(spec.resource)
    ref = {"$ref": f"#/components/schemas/{singular}"}
    props: dict[str, Any] = {"id": {"type": "string", "readOnly": True}}
    props.update({f.name: _field_schema(f) for f in spec.fields})
    required = ["id", *[f.name for f in spec.fields if f.required]]
    tag = spec.tag or plural
    ops = set(spec.operations)
    id_param = {
        "name": "id",
        "in": "path",
        "required": True,
        "schema": {"type": "string"},
    }
    body = {"required": True, "content": _json(ref)}
    paths: dict[str, Any] = {}

    collection: dict[str, Any] = {}
    if "list" in ops:
        collection["get"] = {
            "operationId": f"list{plural}",
            "summary": f"List {plural}",
            "tags": [tag],
            "parameters": [
                {
                    "name": "limit",
                    "in": "query",
                    "schema": {"type": "integer", "minimum": 1, "maximum": 100, "default": 20},
                },
                {
                    "name": "offset",
                    "in": "query",
                    "schema": {"type": "integer", "minimum": 0, "default": 0},
                },
            ],
            "responses": {
                "200": {
                    "description": f"A page of {plural}",
                    "content": _json({"$ref": f"#/components/schemas/{singular}Page"}),
                },
                "400": _error_response("Invalid pagination parameters"),
            },
        }
    if "create" in ops:
        collection["post"] = {
            "operationId": f"create{singular}",
            "summary": f"Create a {singular}",
            "tags": [tag],
            "requestBody": body,
            "responses": {
                "201": {"description": f"{singular} created", "content": _json(ref)},
                "400": _error_response("Invalid request"),
            },
        }
    if collection:
        paths[f"/{segment}"] = collection

    item: dict[str, Any] = {}
    if ops & {"get", "update", "delete"}:
        item["parameters"] = [id_param]
    if "get" in ops:
        item["get"] = {
            "operationId": f"get{singular}",
            "summary": f"Get a {singular}",
            "tags": [tag],
            "responses": {
                "200": {"description": singular, "content": _json(ref)},
                "404": _error_response(f"{singular} not found"),
            },
        }
    if "update" in ops:
        item["put"] = {
            "operationId": f"update{singular}",
            "summary": f"Replace a {singular}",
            "tags": [tag],
            "requestBody": body,
            "responses": {
                "200": {"description": f"{singular} updated", "content": _json(ref)},
                "400": _error_response("Invalid request"),
                "404": _error_response(f"{singular} not found"),
            },
        }
    if "delete" in ops:
        item["delete"] = {
            "operationId": f"delete{singular}",
            "summary": f"Delete a {singular}",
            "tags": [tag],
            "responses": {
                "204": {"description": f"{singular} deleted"},
                "404": _error_response(f"{singular} not found"),
            },
        }
    if ops & {"get", "update", "delete"}:
        paths[f"/{segment}/{{id}}"] = item

    schemas: dict[str, Any] = {
        singular: {"type": "object", "required": required, "properties": props},
        "Error": {
            "type": "object",
            "required": ["code", "message"],
            "properties": {"code": {"type": "string"}, "message": {"type": "string"}},
        },
    }
    if "list" in ops:
        schemas[f"{singular}Page"] = {
            "type": "object",
            "required": ["items", "total", "limit", "offset"],
            "properties": {
                "items": {"type": "array", "items": ref},
                "total": {"type": "integer"},
                "limit": {"type": "integer"},
                "offset": {"type": "integer"},
            },
        }

    return {
        "openapi": "3.1.0",
        "info": {
            "title": spec.title or f"{singular} API",
            "version": spec.version,
            "description": spec.description or f"Manage {plural}.",
        },
        "tags": [{"name": tag}],
        "paths": paths,
        "components": {"schemas": schemas},
    }


def _object_schema(fields: tuple[FieldSpec, ...], reserved: tuple[str, ...] = ()) -> dict[str, Any]:
    names = [f.name for f in fields]
    for n in names:
        if not _IDENT.match(n):
            raise InvalidPattern(f"invalid field name '{n}'")
        if n in reserved:
            raise InvalidPattern(f"'{n}' is reserved by this pattern; remove it from the fields")
    if len(set(names)) != len(names):
        raise InvalidPattern("duplicate field names")
    schema: dict[str, Any] = {
        "type": "object",
        "properties": {f.name: _field_schema(f) for f in fields},
    }
    required = [f.name for f in fields if f.required]
    if required:
        schema["required"] = required
    return schema


def _document(
    spec_title: str, default_title: str, version: str, description: str
) -> dict[str, Any]:
    return {
        "openapi": "3.1.0",
        "info": {
            "title": spec_title or default_title,
            "version": version,
            "description": description,
        },
    }


_ERROR_SCHEMA: dict[str, Any] = {
    "type": "object",
    "required": ["code", "message"],
    "properties": {"code": {"type": "string"}, "message": {"type": "string"}},
}


@dataclass(frozen=True)
class AsyncJobSpec:
    resource: str  # "Label Export"
    input_fields: tuple[FieldSpec, ...] = ()
    result_fields: tuple[FieldSpec, ...] = ()
    cancellable: bool = True
    title: str = ""
    version: str = "1.0.0"
    description: str = ""


def generate_async_job(spec: AsyncJobSpec) -> dict[str, Any]:
    """Submit (`202` + `Location`) / poll status / optionally cancel."""
    singular, segment, plural = _names(spec.resource)
    job = {"$ref": f"#/components/schemas/{singular}"}
    result = {"$ref": f"#/components/schemas/{singular}Result"}
    input_ref = {"$ref": f"#/components/schemas/{singular}Input"}
    id_param = {"name": "id", "in": "path", "required": True, "schema": {"type": "string"}}
    has_input = bool(spec.input_fields)
    submit: dict[str, Any] = {
        "operationId": f"submit{singular}",
        "summary": f"Start a {singular}",
        "tags": [plural],
        "responses": {
            "202": {
                "description": f"{singular} accepted; poll the Location URL for its status",
                "headers": {
                    "Location": {
                        "description": f"URL of the {singular} status",
                        "schema": {"type": "string"},
                    }
                },
                "content": _json(job),
            },
            "400": _error_response("Invalid request"),
        },
    }
    if has_input:
        submit["requestBody"] = {"required": True, "content": _json(input_ref)}
    item: dict[str, Any] = {
        "parameters": [id_param],
        "get": {
            "operationId": f"get{singular}",
            "summary": f"Get the status of a {singular}",
            "tags": [plural],
            "responses": {
                "200": {"description": singular, "content": _json(job)},
                "404": _error_response(f"{singular} not found"),
            },
        },
    }
    if spec.cancellable:
        item["delete"] = {
            "operationId": f"cancel{singular}",
            "summary": f"Cancel a {singular}",
            "tags": [plural],
            "responses": {
                "204": {"description": f"{singular} cancelled"},
                "404": _error_response(f"{singular} not found"),
                "409": _error_response(f"{singular} already finished"),
            },
        }
    schemas: dict[str, Any] = {
        singular: {
            "type": "object",
            "required": ["id", "status"],
            "properties": {
                "id": {"type": "string", "readOnly": True},
                "status": {
                    "type": "string",
                    "enum": ["pending", "running", "done", "failed"]
                    + (["cancelled"] if spec.cancellable else []),
                },
                "result": result,
                "error": {"$ref": "#/components/schemas/Error"},
            },
        },
        f"{singular}Result": _object_schema(spec.result_fields),
        "Error": _ERROR_SCHEMA,
    }
    if has_input:
        schemas[f"{singular}Input"] = _object_schema(spec.input_fields)
    doc = _document(
        spec.title,
        f"{singular} API",
        spec.version,
        spec.description or f"Run {plural} asynchronously.",
    )
    doc.update(
        tags=[{"name": plural}],
        paths={f"/{segment}": {"post": submit}, f"/{segment}/{{id}}": item},
        components={"schemas": schemas},
    )
    return doc


@dataclass(frozen=True)
class ActionSpec:
    resource: str  # "Shipping Label"
    verb: str  # "cancel"
    input_fields: tuple[FieldSpec, ...] = ()
    result_fields: tuple[FieldSpec, ...] = ()
    title: str = ""
    version: str = "1.0.0"
    description: str = ""


def generate_action(spec: ActionSpec) -> dict[str, Any]:
    """`POST /{resource}/{id}:{verb}` for an operation that is not plain CRUD."""
    singular, segment, plural = _names(spec.resource)
    verb_words = _words(spec.verb)
    if not verb_words or not re.fullmatch(r"[A-Za-z][A-Za-z0-9 -]*", spec.verb.strip()):
        raise InvalidPattern(
            "verb must be letters, digits, spaces or hyphens, e.g. 'cancel' or 'mark as shipped'"
        )
    verb = "-".join(w.lower() for w in verb_words)
    camel = "".join(w[:1].upper() + w[1:] for w in verb_words)
    op_id = verb_words[0].lower() + camel[len(verb_words[0]) :] + singular
    id_param = {"name": "id", "in": "path", "required": True, "schema": {"type": "string"}}
    op: dict[str, Any] = {
        "operationId": op_id,
        "summary": f"{camel} a {singular}",
        "tags": [plural],
        "parameters": [id_param],
        "responses": {"404": _error_response(f"{singular} not found")},
    }
    schemas: dict[str, Any] = {"Error": _ERROR_SCHEMA}
    if spec.input_fields:
        schemas[f"{camel}{singular}Input"] = _object_schema(spec.input_fields)
        op["requestBody"] = {
            "required": True,
            "content": _json({"$ref": f"#/components/schemas/{camel}{singular}Input"}),
        }
        op["responses"]["400"] = _error_response("Invalid request")
    if spec.result_fields:
        schemas[f"{camel}{singular}Result"] = _object_schema(spec.result_fields)
        op["responses"]["200"] = {
            "description": f"{singular} {verb} done",
            "content": _json({"$ref": f"#/components/schemas/{camel}{singular}Result"}),
        }
    else:
        op["responses"]["204"] = {"description": f"{singular} {verb} done"}
    doc = _document(
        spec.title, f"{singular} API", spec.version, spec.description or f"{camel} a {singular}."
    )
    doc.update(
        tags=[{"name": plural}],
        paths={f"/{segment}/{{id}}:{verb}": {"post": op}},
        components={"schemas": schemas},
    )
    return doc
