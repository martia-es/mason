"""Builds consumer-facing documentation from an OpenAPI 3.1 contract. Pure, deterministic, no I/O."""

import json
from dataclasses import dataclass, field
from typing import Any

from catalog.domain.services.schema_tools import (
    FieldRow,
    describe_schema,
    example_for,
    has_explicit_example,
    resolve_refs,
    schema_fields,
)

METHOD_ORDER = ["get", "post", "put", "patch", "delete", "head", "options", "trace"]
PLACEHOLDER_BASE_URL = "{BASE_URL}"


@dataclass(frozen=True)
class ParameterDoc:
    name: str
    location: str
    required: bool
    description: str
    type: str
    example: Any


@dataclass(frozen=True)
class BodyDoc:
    media_type: str
    media_types: list[str]
    required: bool
    schema: Any
    example: Any
    example_source: str  # "contract" | "generated"
    fields: list[FieldRow] = field(default_factory=list)


@dataclass(frozen=True)
class ResponseDoc:
    status: str
    description: str
    media_type: str | None
    schema: Any
    example: Any
    example_source: str | None
    fields: list[FieldRow] = field(default_factory=list)


@dataclass(frozen=True)
class OperationDoc:
    method: str
    path: str
    operation_id: str | None
    summary: str
    description: str
    tags: list[str]
    deprecated: bool
    parameters: list[ParameterDoc]
    request_body: BodyDoc | None
    responses: list[ResponseDoc]
    security: list[list[str]]
    public: bool
    curl: str


@dataclass(frozen=True)
class AuthSchemeDoc:
    name: str
    type: str
    description: str
    how_to: str


@dataclass(frozen=True)
class TagDoc:
    name: str
    description: str


@dataclass(frozen=True)
class ApiDocs:
    title: str
    version: str
    description: str
    base_url: str
    tags: list[TagDoc]
    auth_schemes: list[AuthSchemeDoc]
    operations: list[OperationDoc] = field(default_factory=list)


def build_docs(contract: dict[str, Any]) -> ApiDocs:
    info = contract.get("info") or {}
    servers = contract.get("servers") or []
    base_url = str(servers[0].get("url")) if servers and isinstance(servers[0], dict) else ""
    base = base_url.rstrip("/") or PLACEHOLDER_BASE_URL

    schemes = (contract.get("components") or {}).get("securitySchemes") or {}
    scheme_index = {n: resolve_refs(contract, s) for n, s in schemes.items()}
    global_security = contract.get("security") or []

    operations: list[OperationDoc] = []
    for path in sorted((contract.get("paths") or {}).keys()):
        item = resolve_refs(contract, contract["paths"][path])
        if not isinstance(item, dict):
            continue
        methods = sorted(
            (m for m in item if m in METHOD_ORDER), key=lambda m: METHOD_ORDER.index(m)
        )
        for method in methods:
            op = item[method]
            if isinstance(op, dict):
                operations.append(
                    _operation(method, path, op, item, base, scheme_index, global_security)
                )

    tags = [
        TagDoc(str(t.get("name", "")), str(t.get("description", "")))
        for t in (contract.get("tags") or [])
        if isinstance(t, dict) and t.get("name")
    ]
    return ApiDocs(
        title=str(info.get("title", "")),
        version=str(info.get("version", "")),
        description=str(info.get("description", "")),
        base_url=base_url,
        tags=tags,
        auth_schemes=[_auth_doc(n, s) for n, s in sorted(scheme_index.items())],
        operations=operations,
    )


def _operation(
    method: str,
    path: str,
    op: dict[str, Any],
    path_item: dict[str, Any],
    base: str,
    schemes: dict[str, Any],
    global_security: list[Any],
) -> OperationDoc:
    params = _parameters(path_item.get("parameters") or [], op.get("parameters") or [])
    body = _request_body(op.get("requestBody"))
    responses = _responses(op.get("responses") or {})
    requirements = op.get("security", global_security)
    security = [sorted(r.keys()) for r in requirements if isinstance(r, dict) and r]
    public = not security
    return OperationDoc(
        method=method.upper(),
        path=path,
        operation_id=op.get("operationId"),
        summary=str(op.get("summary", "")),
        description=str(op.get("description", "")),
        tags=[str(t) for t in op.get("tags") or []],
        deprecated=bool(op.get("deprecated", False)),
        parameters=params,
        request_body=body,
        responses=responses,
        security=security,
        public=public,
        curl=_curl(method, path, base, params, body, security, schemes),
    )


def _parameters(path_level: list[Any], op_level: list[Any]) -> list[ParameterDoc]:
    merged: dict[tuple[str, str], dict[str, Any]] = {}
    for p in [*path_level, *op_level]:  # operation-level overrides path-level
        if isinstance(p, dict) and p.get("name"):
            merged[(str(p["name"]), str(p.get("in", "query")))] = p
    order = {"path": 0, "query": 1, "header": 2, "cookie": 3}
    docs = [
        ParameterDoc(
            name=name,
            location=loc,
            required=bool(p.get("required", loc == "path")),
            description=str(p.get("description", "")),
            type=describe_schema(p.get("schema")),
            example=_param_example(p),
        )
        for (name, loc), p in merged.items()
    ]
    return sorted(docs, key=lambda d: (order.get(d.location, 9), d.name))


def _param_example(p: dict[str, Any]) -> Any:
    if "example" in p:
        return p["example"]
    examples = p.get("examples")
    if isinstance(examples, dict) and examples:
        first = next(iter(examples.values()))
        if isinstance(first, dict) and "value" in first:
            return first["value"]
    return example_for(p.get("schema"))


def _pick_media(content: dict[str, Any]) -> tuple[str, dict[str, Any]] | None:
    media = {k: v for k, v in content.items() if isinstance(v, dict)}
    if not media:
        return None
    key = "application/json" if "application/json" in media else min(media)
    return key, media[key]


def _media_example(media: dict[str, Any]) -> tuple[Any, str]:
    if "example" in media:
        return media["example"], "contract"
    examples = media.get("examples")
    if isinstance(examples, dict) and examples:
        first = next(iter(examples.values()))
        if isinstance(first, dict) and "value" in first:
            return first["value"], "contract"
    schema = media.get("schema")
    explicit = isinstance(schema, dict) and has_explicit_example(schema)
    return example_for(schema), "contract" if explicit else "generated"


def _request_body(body: Any) -> BodyDoc | None:
    if not isinstance(body, dict):
        return None
    content = body.get("content") or {}
    picked = _pick_media(content)
    if picked is None:
        return None
    media_type, media = picked
    example, source = _media_example(media)
    return BodyDoc(
        media_type=media_type,
        media_types=sorted(content),
        required=bool(body.get("required", False)),
        schema=media.get("schema"),
        example=example,
        example_source=source,
        fields=schema_fields(media.get("schema")),
    )


def _responses(responses: dict[str, Any]) -> list[ResponseDoc]:
    docs: list[ResponseDoc] = []
    for status in sorted(responses, key=str):
        r = responses[status]
        if not isinstance(r, dict):
            continue
        picked = _pick_media(r.get("content") or {})
        if picked is None:
            docs.append(
                ResponseDoc(str(status), str(r.get("description", "")), None, None, None, None)
            )
            continue
        media_type, media = picked
        example, source = _media_example(media)
        docs.append(
            ResponseDoc(
                str(status),
                str(r.get("description", "")),
                media_type,
                media.get("schema"),
                example,
                source,
                schema_fields(media.get("schema")),
            )
        )
    return docs


def _auth_doc(name: str, scheme: Any) -> AuthSchemeDoc:
    if not isinstance(scheme, dict):
        return AuthSchemeDoc(name, "unknown", "", "")
    kind = str(scheme.get("type", "unknown"))
    description = str(scheme.get("description", ""))
    how_to = ""
    if kind == "apiKey":
        where = scheme.get("in", "header")
        key = scheme.get("name", "")
        how_to = f"Envía tu clave en el {_where_es(where)} `{key}`."
    elif kind == "http":
        http = str(scheme.get("scheme", "")).lower()
        if http == "bearer":
            how_to = "Envía `Authorization: Bearer <token>`."
        elif http == "basic":
            how_to = "Usa autenticación HTTP Basic (`Authorization: Basic <usuario:contraseña en base64>`)."
        else:
            how_to = f"Esquema HTTP `{http}` en la cabecera `Authorization`."
    elif kind == "oauth2":
        flows = scheme.get("flows") or {}
        parts = []
        for flow_name, flow in sorted(flows.items()):
            if not isinstance(flow, dict):
                continue
            url = flow.get("tokenUrl") or flow.get("authorizationUrl") or ""
            scopes = ", ".join(sorted((flow.get("scopes") or {}).keys())) or "sin scopes"
            parts.append(f"flujo `{flow_name}` ({url}; scopes: {scopes})")
        how_to = (
            "Obtén un access token OAuth2 ("
            + "; ".join(parts)
            + ") y envía `Authorization: Bearer <token>`."
        )
    elif kind == "openIdConnect":
        how_to = f"Obtén un token mediante OpenID Connect ({scheme.get('openIdConnectUrl', '')}) y envía `Authorization: Bearer <token>`."
    elif kind == "mutualTLS":
        how_to = "Presenta un certificado de cliente válido (mTLS)."
    return AuthSchemeDoc(name, kind, description, how_to)


def _where_es(where: Any) -> str:
    return {"header": "header", "query": "parámetro de query", "cookie": "cookie"}.get(
        str(where), "header"
    )


def _shell_quote(text: str) -> str:
    return "'" + text.replace("'", "'\\''") + "'"


def _curl(
    method: str,
    path: str,
    base: str,
    params: list[ParameterDoc],
    body: BodyDoc | None,
    security: list[list[str]],
    schemes: dict[str, Any],
) -> str:
    query = [p for p in params if p.location == "query" and p.required]
    auth_headers: list[str] = []
    auth_query: list[str] = []
    basic = False
    for name in security[0] if security else []:
        s = schemes.get(name)
        if not isinstance(s, dict):
            continue
        kind = s.get("type")
        if kind == "apiKey":
            key = str(s.get("name", "api_key"))
            where = s.get("in", "header")
            if where == "query":
                auth_query.append(f"{key}=$API_KEY")
            elif where == "cookie":
                auth_headers.append(f"Cookie: {key}=$API_KEY")
            else:
                auth_headers.append(f"{key}: $API_KEY")
        elif kind == "http" and str(s.get("scheme", "")).lower() == "basic":
            basic = True
        elif kind in ("http", "oauth2", "openIdConnect"):
            auth_headers.append("Authorization: Bearer $ACCESS_TOKEN")

    qs = "&".join([f"{p.name}={_scalar(p.example)}" for p in query] + auth_query)
    url = f"{base}{path}" + (f"?{qs}" if qs else "")
    parts = [f'curl -X {method.upper()} "{url}"']
    parts.append("-H 'Accept: application/json'")
    for h in auth_headers:
        parts.append(f'-H "{h}"')
    if basic:
        parts.append('-u "$USERNAME:$PASSWORD"')
    if body is not None and body.example is not None:
        parts.append(f"-H 'Content-Type: {body.media_type}'")
        parts.append(
            f"-d {_shell_quote(json.dumps(body.example, separators=(',', ':'), ensure_ascii=False))}"
        )
    return " \\\n  ".join(parts)


def _scalar(value: Any) -> str:
    if value is None:
        return "VALUE"
    if isinstance(value, bool):
        return "true" if value else "false"
    return str(value)
