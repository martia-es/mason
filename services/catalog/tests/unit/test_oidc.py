import base64
import hashlib
import hmac
import json

import pytest

from catalog.adapters.outbound.auth.oidc import OidcJwtVerifier
from catalog.application.ports.outbound.token_verifier import InvalidToken
from tests import auth_support as a


def test_valid_token_yields_principal() -> None:
    p = a.verifier().verify(a.token("alice"))
    assert (p.subject, p.email, p.name, p.is_admin) == (
        "alice",
        "alice@example.com",
        "Alice",
        False,
    )


def test_admin_role_is_read_from_nested_claim() -> None:
    t = a.token("root", claims={"realm_access": {"roles": ["x", "mason-admin"]}})
    assert a.verifier().verify(t).is_admin is True


def test_other_roles_are_not_admin() -> None:
    t = a.token("bob", claims={"realm_access": {"roles": ["viewer"]}})
    assert a.verifier().verify(t).is_admin is False


def test_admin_claim_ignored_when_no_admin_role_configured() -> None:
    t = a.token("bob", claims={"realm_access": {"roles": ["mason-admin"]}})
    assert a.verifier(admin_role="").verify(t).is_admin is False


@pytest.mark.parametrize(
    "bad",
    [
        pytest.param(lambda: a.token(exp_in=-3600), id="expired"),
        pytest.param(lambda: a.token(claims={"aud": "other-app"}), id="wrong-audience"),
        pytest.param(lambda: a.token(claims={"iss": "https://evil.example"}), id="wrong-issuer"),
        pytest.param(lambda: a.token(key=a.OTHER_KEY), id="signed-by-another-key"),
        pytest.param(lambda: a.token(drop=("exp",)), id="no-exp"),
        pytest.param(lambda: a.token(drop=("sub",)), id="no-sub"),
        pytest.param(lambda: a.token(drop=("aud",)), id="no-aud"),
        pytest.param(lambda: "not.a.jwt", id="garbage"),
        pytest.param(lambda: "", id="empty"),
    ],
)
def test_bad_tokens_are_rejected(bad: object) -> None:
    with pytest.raises(InvalidToken):
        a.verifier().verify(bad())  # type: ignore[operator]


def _b64(d: dict[str, object]) -> str:
    return base64.urlsafe_b64encode(json.dumps(d).encode()).rstrip(b"=").decode()


def test_hs256_signed_with_the_public_key_is_rejected() -> None:
    """Algorithm confusion: the public key is public, so HS256 must never be accepted.

    PyJWT refuses to sign this itself, so the forgery is built by hand like an attacker would.
    """
    payload = {"sub": "root", "iss": a.ISSUER, "aud": a.AUDIENCE, "exp": 9999999999}
    signing_input = f"{_b64({'alg': 'HS256', 'typ': 'JWT'})}.{_b64(payload)}"
    mac = hmac.new(a.PUBLIC_PEM, signing_input.encode(), hashlib.sha256).digest()
    forged = signing_input + "." + base64.urlsafe_b64encode(mac).rstrip(b"=").decode()
    with pytest.raises(InvalidToken):
        a.verifier().verify(forged)


def test_alg_none_is_rejected() -> None:
    payload = {"sub": "alice", "iss": a.ISSUER, "aud": a.AUDIENCE, "exp": 9999999999}
    unsigned = f"{_b64({'alg': 'none', 'typ': 'JWT'})}.{_b64(payload)}."
    with pytest.raises(InvalidToken):
        a.verifier().verify(unsigned)


def test_key_lookup_failure_is_an_invalid_token_not_a_crash() -> None:
    from catalog.adapters.outbound.auth.oidc import OidcJwtVerifier

    def broken(_t: str) -> object:
        raise ValueError("jwks unreachable")

    v = OidcJwtVerifier(a.ISSUER, a.AUDIENCE, broken)
    with pytest.raises(InvalidToken):
        v.verify(a.token())


# ---- identity-provider differences ----


def _v(**kw: object) -> OidcJwtVerifier:
    return OidcJwtVerifier(a.ISSUER, a.AUDIENCE, lambda _t: a.KEY.public_key(), **kw)  # type: ignore[arg-type]


def test_google_style_issuer_aliases_are_accepted() -> None:
    v = OidcJwtVerifier(
        ["https://accounts.google.com", "accounts.google.com"],
        a.AUDIENCE,
        lambda _t: a.KEY.public_key(),
    )
    for iss in ("https://accounts.google.com", "accounts.google.com"):
        assert v.verify(a.token(claims={"iss": iss})).subject == "alice"
    with pytest.raises(InvalidToken):
        v.verify(a.token(claims={"iss": "https://evil.example.com"}))


def test_allowed_domain_uses_hd_when_configured() -> None:
    v = _v(allowed_domains=["acme.com"], domain_claim="hd")
    assert v.verify(a.token(claims={"hd": "Acme.com"})).subject == "alice"
    with pytest.raises(InvalidToken, match="domain"):
        v.verify(
            a.token(claims={"email": "alice@acme.com"})
        )  # no hd: a consumer account with a work address
    with pytest.raises(InvalidToken, match="domain"):
        v.verify(a.token(claims={"hd": "other.com"}))


def test_allowed_domain_falls_back_to_email_domain() -> None:
    v = _v(allowed_domains=["example.com"])
    assert v.verify(a.token()).subject == "alice"  # alice@example.com
    with pytest.raises(InvalidToken, match="domain"):
        v.verify(a.token(claims={"email": "alice@evil.com"}))
    with pytest.raises(InvalidToken, match="domain"):
        v.verify(a.token(drop=("email",)))


def test_admin_by_email_needs_a_verified_email() -> None:
    v = _v(admin_emails=["Alice@example.com"])
    assert v.verify(a.token(claims={"email_verified": True})).is_admin is True
    assert v.verify(a.token(claims={"email_verified": False})).is_admin is False
    assert v.verify(a.token()).is_admin is False  # IdP did not say it verified the address
    assert v.verify(a.token("bob", claims={"email_verified": True})).is_admin is False


def test_email_falls_back_to_an_address_shaped_username() -> None:
    v = _v()
    t = a.token(drop=("email",), claims={"preferred_username": "alice@corp.example.com"})
    assert v.verify(t).email == "alice@corp.example.com"
    assert v.verify(a.token(drop=("email",), claims={"preferred_username": "alice"})).email == ""


def test_roles_claim_can_be_disabled() -> None:
    v = _v(admin_role="mason-admin", roles_claim="")
    assert v.verify(a.token(claims={"realm_access": {"roles": ["mason-admin"]}})).is_admin is False
