import re
from typing import Any

from catalog.domain.entities.api_version import LintFinding
from catalog.domain.services.schema_tools import resolve_refs

HTTP_METHODS = {"get", "put", "post", "delete", "options", "head", "patch", "trace"}
CAMEL_CASE = re.compile(r"^[a-z][a-zA-Z0-9]*$")
PAGINATION_PARAMS = {"limit", "page", "offset", "cursor", "page_size", "pagesize", "per_page"}


def lint(contract: dict[str, Any]) -> list[LintFinding]:
    """Design linter. Local `#/...` references are resolved, so shared components count."""
    findings: list[LintFinding] = []
    global_security = bool(contract.get("security"))

    def warn(rule: str, loc: str, msg: str) -> None:
        findings.append(LintFinding(rule, "warning", loc, msg))

    for path, item in (contract.get("paths") or {}).items():
        if not isinstance(item, dict):
            continue
        if "$ref" in item:  # the whole path item lives in components
            item = resolve_refs(contract, item)
            if not isinstance(item, dict):
                continue
        shared_params = resolve_refs(contract, item.get("parameters") or [])
        for method, raw_op in item.items():
            if method not in HTTP_METHODS or not isinstance(raw_op, dict):
                continue
            op = resolve_refs(contract, raw_op)  # one budget per operation
            loc = f"{method.upper()} {path}"
            if not op.get("summary"):
                warn("operation-summary", loc, "Operation has no summary")
            op_id = op.get("operationId")
            if not op_id:
                warn("operation-id", loc, "Operation has no operationId")
            elif not CAMEL_CASE.match(str(op_id)):
                warn("operation-id", loc, f"operationId '{op_id}' is not camelCase")
            responses = op.get("responses") or {}
            if not any(str(c)[:1] in ("4", "5") or c == "default" for c in responses):
                warn("error-responses", loc, "No 4xx/5xx/default response declared")
            if "security" not in op and not global_security:
                warn("security", loc, "No security requirement (operation or global)")
            if method == "get" and _returns_array(responses):
                params = list(shared_params) + list(op.get("parameters") or [])
                names = {str(p.get("name", "")).lower() for p in params if isinstance(p, dict)}
                if not names & PAGINATION_PARAMS:
                    warn("pagination", loc, "List endpoint without pagination parameters")
            body = op.get("requestBody")
            if isinstance(body, dict) and not _has_example(body):
                warn("request-example", loc, "requestBody has no example")
    return findings


def score(findings: list[LintFinding]) -> int:
    return max(0, 100 - 5 * len(findings))


def _returns_array(responses: dict[str, Any]) -> bool:
    ok = responses.get("200")
    if not isinstance(ok, dict):
        return False
    for media in (ok.get("content") or {}).values():
        schema = media.get("schema") if isinstance(media, dict) else None
        if isinstance(schema, dict) and schema.get("type") == "array":
            return True
    return False


def _has_example(body: dict[str, Any]) -> bool:
    for media in (body.get("content") or {}).values():
        if not isinstance(media, dict):
            continue
        schema = media.get("schema")
        if "example" in media or "examples" in media:
            return True
        if isinstance(schema, dict) and ("example" in schema or "examples" in schema):
            return True
    return False
