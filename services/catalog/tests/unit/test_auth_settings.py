import pytest

from catalog.bootstrap.settings import (
    check_proxy_needs_auth,
    load_auth_settings,
    load_proxy_settings,
)

OIDC = {
    "MASON_AUTH_MODE": "oidc",
    "MASON_OIDC_ISSUER": "https://sso.example.com/realms/acme",
    "MASON_OIDC_AUDIENCE": "mason",
    "MASON_OIDC_JWKS_URL": "https://sso.example.com/realms/acme/protocol/openid-connect/certs",
}


def test_auth_is_off_by_default() -> None:
    assert load_auth_settings({}).enabled is False


def test_oidc_settings_load() -> None:
    s = load_auth_settings({**OIDC, "MASON_OIDC_ADMIN_ROLE": "mason-admin"})
    assert s.enabled and s.admin_role == "mason-admin" and s.audience == "mason"


@pytest.mark.parametrize(
    "missing", ["MASON_OIDC_ISSUER", "MASON_OIDC_AUDIENCE", "MASON_OIDC_JWKS_URL"]
)
def test_oidc_requires_every_setting(missing: str) -> None:
    env = {k: v for k, v in OIDC.items() if k != missing}
    with pytest.raises(ValueError, match=missing):
        load_auth_settings(env)


def test_unknown_mode_fails_closed_at_startup() -> None:
    with pytest.raises(ValueError, match="MASON_AUTH_MODE"):
        load_auth_settings({"MASON_AUTH_MODE": "none"})


def test_jwks_over_plain_http_is_refused_except_localhost() -> None:
    bad = {**OIDC, "MASON_OIDC_JWKS_URL": "http://sso.example.com/certs"}
    with pytest.raises(ValueError, match="https"):
        load_auth_settings(bad)
    local = {**OIDC, "MASON_OIDC_JWKS_URL": "http://localhost:8080/certs"}
    assert load_auth_settings(local).enabled


def test_proxy_without_auth_refuses_to_start() -> None:
    proxy = load_proxy_settings({"MASON_PROXY_ENABLED": "true"})
    with pytest.raises(ValueError, match="MASON_AUTH_MODE=oidc"):
        check_proxy_needs_auth(proxy, load_auth_settings({}), {})


def test_proxy_without_auth_allowed_only_with_explicit_insecure_flag() -> None:
    proxy = load_proxy_settings({"MASON_PROXY_ENABLED": "true"})
    check_proxy_needs_auth(proxy, load_auth_settings({}), {"MASON_INSECURE_DEV": "true"})


def test_proxy_with_auth_starts() -> None:
    proxy = load_proxy_settings({"MASON_PROXY_ENABLED": "true"})
    check_proxy_needs_auth(proxy, load_auth_settings(OIDC), {})


def test_disabled_proxy_never_needs_auth() -> None:
    check_proxy_needs_auth(load_proxy_settings({}), load_auth_settings({}), {})


# ---- identity-provider profiles ----

BASE = {"MASON_AUTH_MODE": "oidc"}


def test_entra_profile_derives_issuer_jwks_and_roles() -> None:
    s = load_auth_settings(
        {
            **BASE,
            "MASON_OIDC_PROVIDER": "entra",
            "MASON_OIDC_TENANT": "1111-2222",
            "MASON_OIDC_AUDIENCE": "client-id",
        }
    )
    assert s.issuer == "https://login.microsoftonline.com/1111-2222/v2.0"
    assert s.jwks_url == "https://login.microsoftonline.com/1111-2222/discovery/v2.0/keys"
    assert s.roles_claim == "roles" and s.audience == "client-id"


@pytest.mark.parametrize("tenant", ["common", "organizations", "consumers", "a/b", ""])
def test_entra_rejects_multi_tenant_aliases_and_junk(tenant: str) -> None:
    env = {
        **BASE,
        "MASON_OIDC_PROVIDER": "entra",
        "MASON_OIDC_TENANT": tenant,
        "MASON_OIDC_AUDIENCE": "c",
    }
    with pytest.raises(ValueError, match="TENANT"):
        load_auth_settings(env)


def test_okta_profile_derives_jwks_audience_and_groups() -> None:
    s = load_auth_settings(
        {
            **BASE,
            "MASON_OIDC_PROVIDER": "okta",
            "MASON_OIDC_ISSUER": "https://acme.okta.com/oauth2/default/",
        }
    )
    assert s.jwks_url == "https://acme.okta.com/oauth2/default/v1/keys"
    assert s.audience == "api://default" and s.roles_claim == "groups"


def test_okta_needs_its_authorization_server() -> None:
    with pytest.raises(ValueError, match="ISSUER"):
        load_auth_settings({**BASE, "MASON_OIDC_PROVIDER": "okta"})


def test_google_profile_and_mandatory_domain() -> None:
    env = {
        **BASE,
        "MASON_OIDC_PROVIDER": "google",
        "MASON_OIDC_AUDIENCE": "123.apps.googleusercontent.com",
    }
    with pytest.raises(ValueError, match="ALLOWED_DOMAINS"):
        load_auth_settings(env)
    s = load_auth_settings({**env, "MASON_OIDC_ALLOWED_DOMAINS": "Acme.com, acme.io"})
    assert s.issuer == "https://accounts.google.com" and s.issuer_aliases == (
        "accounts.google.com",
    )
    assert s.allowed_domains == ("acme.com", "acme.io") and s.domain_claim == "hd"


def test_keycloak_profile_derives_jwks_and_explicit_values_win() -> None:
    env = {
        **BASE,
        "MASON_OIDC_PROVIDER": "keycloak",
        "MASON_OIDC_ISSUER": "https://kc.example.com/realms/acme",
        "MASON_OIDC_AUDIENCE": "mason",
    }
    assert (
        load_auth_settings(env).jwks_url
        == "https://kc.example.com/realms/acme/protocol/openid-connect/certs"
    )
    custom = {
        **env,
        "MASON_OIDC_JWKS_URL": "https://other.example.com/keys",
        "MASON_OIDC_ROLES_CLAIM": "x.y",
    }
    s = load_auth_settings(custom)
    assert s.jwks_url == "https://other.example.com/keys" and s.roles_claim == "x.y"


def test_unknown_provider_is_rejected() -> None:
    with pytest.raises(ValueError, match="MASON_OIDC_PROVIDER"):
        load_auth_settings({**OIDC, "MASON_OIDC_PROVIDER": "auth1"})
