"""Proxy configuration from environment variables. Invalid values fail at startup, not at first use."""

import os
import re
from collections.abc import Mapping
from dataclasses import dataclass

from catalog.adapters.outbound.http.ssrf import IPNetwork, parse_networks
from catalog.application.use_cases.proxy import ProxyPolicy


@dataclass(frozen=True)
class ProxySettings:
    policy: ProxyPolicy
    allowed_networks: list[IPNetwork]
    redis_url: str | None = None
    audit_retention_days: int | None = None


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
        rate_per_contract_fetch_per_minute=_int(env, "MASON_CONTRACT_FETCH_RATE_PER_MINUTE", 10),
        timeout_s=float(_int(env, "MASON_PROXY_TIMEOUT_S", 10)),
        max_response_bytes=_int(env, "MASON_PROXY_MAX_RESPONSE_BYTES", 1_048_576),
        max_request_bytes=_int(env, "MASON_PROXY_MAX_REQUEST_BYTES", 262_144),
        stream_max_seconds=float(_int(env, "MASON_PROXY_STREAM_MAX_SECONDS", 60)),
        stream_max_bytes=_int(env, "MASON_PROXY_STREAM_MAX_BYTES", 10_485_760),
    )
    redis_url = env.get("MASON_REDIS_URL", "").strip() or None
    if redis_url and not redis_url.startswith(("redis://", "rediss://", "unix://")):
        raise ValueError("MASON_REDIS_URL must start with redis://, rediss:// or unix://")
    retention_raw = env.get("MASON_AUDIT_RETENTION_DAYS", "").strip()
    retention_days = _int(env, "MASON_AUDIT_RETENTION_DAYS", 0) if retention_raw else None
    return ProxySettings(policy, networks, redis_url, retention_days)


@dataclass(frozen=True)
class AuthSettings:
    enabled: bool
    issuer: str = ""
    audience: str = ""
    jwks_url: str = ""
    admin_role: str = ""
    roles_claim: str = "realm_access.roles"
    provider: str = "generic"
    issuer_aliases: tuple[str, ...] = ()
    admin_emails: tuple[str, ...] = ()
    allowed_domains: tuple[str, ...] = ()
    domain_claim: str = (
        ""  # claim that holds the account's domain ("hd" on Google); empty = email domain
    )
    browser: "BrowserSignIn | None" = None  # None: only bearer tokens (scripts, CI)


@dataclass(frozen=True)
class BrowserSignIn:
    """Mason as Backend for Frontend: a confidential client that keeps tokens off the browser."""

    client_id: str
    client_secret: str
    redirect_uri: str  # https://<mason>/api/auth/callback, registered in the IdP
    scope: str
    principal_token: str  # "access" or "id": which token says who the user is
    session_idle_minutes: int = 60
    session_max_hours: int = 8
    extra_params: tuple[tuple[str, str], ...] = ()

    @property
    def secure_cookie(self) -> bool:
        return self.redirect_uri.startswith("https://")

    @property
    def app_origin(self) -> str:
        """Where the UI lives: the redirect URI's scheme and host."""
        scheme, _, rest = self.redirect_uri.partition("://")
        return f"{scheme}://{rest.split('/', 1)[0]}"


PROVIDERS = ("generic", "keycloak", "entra", "okta", "google")
_TENANT = re.compile(r"^[A-Za-z0-9.-]+$")


def _csv(raw: str) -> tuple[str, ...]:
    return tuple(x.strip().lower() for x in raw.split(",") if x.strip())


def _provider_defaults(provider: str, env: Mapping[str, str], issuer: str) -> dict[str, object]:
    """What each identity provider needs, so a customer only supplies tenant/issuer and audience.

    Anything set explicitly through MASON_OIDC_* wins over these defaults.
    """
    if provider == "entra":
        tenant = env.get("MASON_OIDC_TENANT", "").strip()
        if not issuer:
            if not tenant:
                raise ValueError(
                    "MASON_OIDC_PROVIDER=entra requires MASON_OIDC_TENANT (directory id)"
                )
            if tenant.lower() in ("common", "organizations", "consumers") or not _TENANT.match(
                tenant
            ):
                raise ValueError(
                    "MASON_OIDC_TENANT must be one tenant's id or domain: multi-tenant aliases "
                    "(common, organizations, consumers) issue tokens with a different issuer per tenant"
                )
            issuer = f"https://login.microsoftonline.com/{tenant}/v2.0"
        base = issuer.removesuffix("/v2.0")
        return {"issuer": issuer, "jwks_url": f"{base}/discovery/v2.0/keys", "roles_claim": "roles"}
    if provider == "okta":
        if not issuer:
            raise ValueError(
                "MASON_OIDC_PROVIDER=okta requires MASON_OIDC_ISSUER (the authorization server URL)"
            )
        return {
            "jwks_url": issuer.rstrip("/") + "/v1/keys",
            "audience": "api://default",
            "roles_claim": "groups",
        }
    if provider == "google":
        return {
            "issuer": "https://accounts.google.com",
            "issuer_aliases": ("accounts.google.com",),
            "jwks_url": "https://www.googleapis.com/oauth2/v3/certs",
            "roles_claim": "",
            "domain_claim": "hd",
        }
    if provider == "keycloak" and issuer:
        return {"jwks_url": issuer.rstrip("/") + "/protocol/openid-connect/certs"}
    return {}


def load_auth_settings(env: Mapping[str, str] | None = None) -> AuthSettings:
    env = env if env is not None else os.environ
    mode = env.get("MASON_AUTH_MODE", "off").strip().lower()
    if mode not in ("off", "oidc"):
        raise ValueError(f"MASON_AUTH_MODE must be 'off' or 'oidc', got {mode!r}")
    if mode == "off":
        return AuthSettings(enabled=False)
    provider = env.get("MASON_OIDC_PROVIDER", "generic").strip().lower() or "generic"
    if provider not in PROVIDERS:
        raise ValueError(
            f"MASON_OIDC_PROVIDER must be one of {', '.join(PROVIDERS)}, got {provider!r}"
        )
    given = {
        "issuer": env.get("MASON_OIDC_ISSUER", "").strip(),
        "audience": env.get("MASON_OIDC_AUDIENCE", "").strip(),
        "jwks_url": env.get("MASON_OIDC_JWKS_URL", "").strip(),
    }
    defaults = _provider_defaults(provider, env, given["issuer"])
    values = {k: v or str(defaults.get(k, "")) for k, v in given.items()}
    missing = [f"MASON_OIDC_{k.upper()}" for k, v in values.items() if not v]
    if missing:
        raise ValueError("MASON_AUTH_MODE=oidc requires " + ", ".join(missing))
    insecure_ok = env.get("MASON_INSECURE_DEV", "").strip().lower() in ("1", "true", "yes")
    local = values["jwks_url"].startswith(("http://localhost", "http://127.0.0.1"))
    if not (values["jwks_url"].startswith("https://") or local or insecure_ok):
        raise ValueError(
            "MASON_OIDC_JWKS_URL must be https (http only for localhost or MASON_INSECURE_DEV)"
        )
    roles_claim = env.get("MASON_OIDC_ROLES_CLAIM", "").strip() or str(
        defaults.get("roles_claim", "realm_access.roles")
    )
    allowed_domains = _csv(env.get("MASON_OIDC_ALLOWED_DOMAINS", ""))
    if provider == "google" and not allowed_domains:
        # Any Google account can obtain a token for your client id: the domain is the only gate.
        raise ValueError(
            "MASON_OIDC_PROVIDER=google requires MASON_OIDC_ALLOWED_DOMAINS (your Workspace domain)"
        )
    aliases = defaults.get("issuer_aliases", ())
    browser = _browser_sign_in(env, provider, values["audience"], insecure_ok)
    return AuthSettings(
        enabled=True,
        admin_role=env.get("MASON_OIDC_ADMIN_ROLE", "").strip(),
        roles_claim=roles_claim,
        provider=provider,
        issuer_aliases=aliases if isinstance(aliases, tuple) else (),
        admin_emails=_csv(env.get("MASON_OIDC_ADMIN_EMAILS", "")),
        allowed_domains=allowed_domains,
        domain_claim=str(defaults.get("domain_claim", "")),
        browser=browser,
        **values,
    )


def _browser_sign_in(
    env: Mapping[str, str], provider: str, audience: str, insecure_ok: bool
) -> BrowserSignIn | None:
    """All three of client id, secret and redirect URI, or none (bearer tokens only)."""
    given = {
        "MASON_OIDC_CLIENT_ID": env.get("MASON_OIDC_CLIENT_ID", "").strip(),
        "MASON_OIDC_CLIENT_SECRET": env.get("MASON_OIDC_CLIENT_SECRET", "").strip(),
        "MASON_OIDC_REDIRECT_URI": env.get("MASON_OIDC_REDIRECT_URI", "").strip(),
    }
    if not any(given.values()):
        return None
    missing = [k for k, v in given.items() if not v]
    if missing:
        raise ValueError("Browser sign-in also needs " + ", ".join(missing))
    redirect = given["MASON_OIDC_REDIRECT_URI"]
    local = redirect.startswith(("http://localhost", "http://127.0.0.1"))
    if not (redirect.startswith("https://") or local or insecure_ok):
        raise ValueError(
            "MASON_OIDC_REDIRECT_URI must be https (http only for localhost or MASON_INSECURE_DEV): "
            "the session cookie is only Secure over https"
        )
    scope = "openid profile email"
    if provider == "entra":  # the API scope is what makes Entra issue an access token for Mason
        scope += f" api://{audience}/access_as_user"
    return BrowserSignIn(
        client_id=given["MASON_OIDC_CLIENT_ID"],
        client_secret=given["MASON_OIDC_CLIENT_SECRET"],
        redirect_uri=redirect,
        scope=env.get("MASON_OIDC_SCOPE", "").strip() or scope,
        principal_token="id" if provider == "google" else "access",
        session_idle_minutes=_int(env, "MASON_SESSION_IDLE_MINUTES", 60),
        session_max_hours=_int(env, "MASON_SESSION_MAX_HOURS", 8),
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
