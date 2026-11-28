"""Decides how credentials are attached to a proxied request. Pure: it never resolves secrets."""

import base64
from dataclasses import dataclass, field
from typing import Any


@dataclass(frozen=True)
class AuthInjection:
    headers: dict[str, str] = field(default_factory=dict)
    query: list[tuple[str, str]] = field(default_factory=list)
    redact: list[str] = field(default_factory=list)  # every string that must never be echoed back


def choose_requirement(security: list[list[str]], available: set[str]) -> list[str] | None:
    """First alternative fully covered by `available`; [] when the operation is public."""
    if not security:
        return []
    for requirement in security:
        if set(requirement) <= available:
            return requirement
    return None


def build_injection(
    scheme_names: list[str], schemes: dict[str, Any], secrets: dict[str, str]
) -> AuthInjection:
    headers: dict[str, str] = {}
    query: list[tuple[str, str]] = []
    redact: list[str] = []
    for name in scheme_names:
        scheme = schemes.get(name)
        secret = secrets[name]
        if not isinstance(scheme, dict):
            continue
        redact.append(secret)
        kind = scheme.get("type")
        if kind == "apiKey":
            key = str(scheme.get("name", "api_key"))
            where = scheme.get("in", "header")
            if where == "query":
                query.append((key, secret))
            elif where == "cookie":
                headers["Cookie"] = f"{key}={secret}"
            else:
                headers[key] = secret
        elif kind == "http" and str(scheme.get("scheme", "")).lower() == "basic":
            encoded = base64.b64encode(secret.encode()).decode()
            headers["Authorization"] = f"Basic {encoded}"
            redact.append(encoded)
        elif kind in ("http", "oauth2", "openIdConnect"):
            headers["Authorization"] = f"Bearer {secret}"
    return AuthInjection(headers, query, redact)
