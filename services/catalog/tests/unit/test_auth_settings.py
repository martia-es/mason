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
