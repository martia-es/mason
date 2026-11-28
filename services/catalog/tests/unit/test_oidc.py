import base64
import hashlib
import hmac
import json

import pytest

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
