"""Proxy configuration from environment variables. Invalid values fail at startup, not at first use."""

import os
from collections.abc import Mapping
from dataclasses import dataclass

from catalog.adapters.outbound.http.ssrf import IPNetwork, parse_networks
from catalog.application.use_cases.proxy import ProxyPolicy


@dataclass(frozen=True)
class ProxySettings:
    policy: ProxyPolicy
    allowed_networks: list[IPNetwork]
    redis_url: str | None = None


def _int(env: Mapping[str, str], name: str, default: int, minimum: int = 1) -> int:
    raw = env.get(name)
    if raw is None or raw == "":
        return default
    try:
        value = int(raw)
    except ValueError as e:
        raise ValueError(f"{name} must be an integer, got {raw!r}") from e
    if value < minimum:
        raise ValueError(f"{name} must be >= {minimum}, got {value}")
    return value


def load_proxy_settings(env: Mapping[str, str] | None = None) -> ProxySettings:
    env = env if env is not None else os.environ
    enabled = env.get("MASON_PROXY_ENABLED", "false").strip().lower() in ("1", "true", "yes", "on")
    try:
        networks = parse_networks(env.get("MASON_PROXY_ALLOWED_NETWORKS", ""))
    except ValueError as e:
        raise ValueError(f"MASON_PROXY_ALLOWED_NETWORKS is not a valid CIDR list: {e}") from e
    policy = ProxyPolicy(
        enabled=enabled,
        rate_per_api_per_minute=_int(env, "MASON_PROXY_RATE_PER_API", 60),
        rate_per_client_per_minute=_int(env, "MASON_PROXY_RATE_PER_CLIENT", 30),
        timeout_s=float(_int(env, "MASON_PROXY_TIMEOUT_S", 10)),
        max_response_bytes=_int(env, "MASON_PROXY_MAX_RESPONSE_BYTES", 1_048_576),
        max_request_bytes=_int(env, "MASON_PROXY_MAX_REQUEST_BYTES", 262_144),
        stream_max_seconds=float(_int(env, "MASON_PROXY_STREAM_MAX_SECONDS", 60)),
        stream_max_bytes=_int(env, "MASON_PROXY_STREAM_MAX_BYTES", 10_485_760),
    )
    redis_url = env.get("MASON_REDIS_URL", "").strip() or None
    if redis_url and not redis_url.startswith(("redis://", "rediss://", "unix://")):
        raise ValueError("MASON_REDIS_URL must start with redis://, rediss:// or unix://")
    return ProxySettings(policy, networks, redis_url)


@dataclass(frozen=True)
class AuthSettings:
    enabled: bool
    issuer: str = ""
    audience: str = ""
    jwks_url: str = ""
    admin_role: str = ""
    roles_claim: str = "realm_access.roles"


def load_auth_settings(env: Mapping[str, str] | None = None) -> AuthSettings:
    env = env if env is not None else os.environ
    mode = env.get("MASON_AUTH_MODE", "off").strip().lower()
    if mode not in ("off", "oidc"):
        raise ValueError(f"MASON_AUTH_MODE must be 'off' or 'oidc', got {mode!r}")
    if mode == "off":
        return AuthSettings(enabled=False)
    values = {
        "issuer": env.get("MASON_OIDC_ISSUER", "").strip(),
        "audience": env.get("MASON_OIDC_AUDIENCE", "").strip(),
        "jwks_url": env.get("MASON_OIDC_JWKS_URL", "").strip(),
    }
    missing = [f"MASON_OIDC_{k.upper()}" for k, v in values.items() if not v]
    if missing:
        raise ValueError("MASON_AUTH_MODE=oidc requires " + ", ".join(missing))
    insecure_ok = env.get("MASON_INSECURE_DEV", "").strip().lower() in ("1", "true", "yes")
    local = values["jwks_url"].startswith(("http://localhost", "http://127.0.0.1"))
    if not (values["jwks_url"].startswith("https://") or local or insecure_ok):
        raise ValueError(
            "MASON_OIDC_JWKS_URL must be https (http only for localhost or MASON_INSECURE_DEV)"
        )
    return AuthSettings(
        enabled=True,
        admin_role=env.get("MASON_OIDC_ADMIN_ROLE", "").strip(),
        roles_claim=env.get("MASON_OIDC_ROLES_CLAIM", "realm_access.roles").strip(),
        **values,
    )


def check_proxy_needs_auth(
    proxy: ProxySettings, auth: AuthSettings, env: Mapping[str, str] | None = None
) -> None:
    """The proxy injects credentials: never expose it without knowing who is calling."""
    env = env if env is not None else os.environ
    insecure_ok = env.get("MASON_INSECURE_DEV", "").strip().lower() in ("1", "true", "yes")
    if proxy.policy.enabled and not auth.enabled and not insecure_ok:
        raise ValueError(
            "MASON_PROXY_ENABLED=true requires MASON_AUTH_MODE=oidc "
            "(or MASON_INSECURE_DEV=true for local development only)"
        )


@dataclass(frozen=True)
class HttpSettings:
    max_body_bytes: int  # any request body
    trusted_proxy_hops: int  # reverse proxies in front of Mason that append to X-Forwarded-For


def load_http_settings(env: Mapping[str, str] | None = None) -> HttpSettings:
    env = env if env is not None else os.environ
    hops = _int(env, "MASON_TRUSTED_PROXY_HOPS", 0, minimum=0)
    return HttpSettings(
        max_body_bytes=_int(env, "MASON_MAX_BODY_BYTES", 5_242_880),
        trusted_proxy_hops=hops,
    )


@dataclass(frozen=True)
class VaultSettings:
    addr: str
    token: str
    prefix: str
    allow_insecure: bool = False


def load_vault_settings(env: Mapping[str, str] | None = None) -> VaultSettings | None:
    """None when Vault is not configured. Partial configuration is an error, not a silent skip."""
    env = env if env is not None else os.environ
    addr = env.get("MASON_VAULT_ADDR", "").strip()
    token = env.get("MASON_VAULT_TOKEN", "").strip()
    if not token and env.get("MASON_VAULT_TOKEN_FILE", "").strip():
        with open(env["MASON_VAULT_TOKEN_FILE"].strip(), encoding="utf-8") as f:
            token = f.read().strip()
    prefix = env.get("MASON_VAULT_PREFIX", "").strip()
    if not (addr or token or prefix):
        return None
    missing = [
        n
        for n, v in (
            ("MASON_VAULT_ADDR", addr),
            ("MASON_VAULT_TOKEN", token),
            ("MASON_VAULT_PREFIX", prefix),
        )
        if not v
    ]
    if missing:
        raise ValueError("Vault is partially configured; also set " + ", ".join(missing))
    insecure = env.get("MASON_INSECURE_DEV", "").strip().lower() in ("1", "true", "yes")
    return VaultSettings(addr, token, prefix, insecure)
