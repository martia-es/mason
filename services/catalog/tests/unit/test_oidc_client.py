import time
from typing import Any
from urllib.parse import parse_qs, urlparse

import httpx
import jwt
import pytest

from catalog.adapters.outbound.auth.oidc_client import HttpOidcClient
from catalog.application.ports.outbound.oidc_client import SignInFailed
from tests import auth_support as a

META = {
    "issuer": a.ISSUER,
    "authorization_endpoint": f"{a.ISSUER}/protocol/openid-connect/auth",
    "token_endpoint": f"{a.ISSUER}/protocol/openid-connect/token",
    "end_session_endpoint": f"{a.ISSUER}/protocol/openid-connect/logout",
}


def id_token(nonce: str = "n-1", aud: str = a.CLIENT_ID, **claims: Any) -> str:
    payload = {
        "sub": "alice",
        "iss": a.ISSUER,
        "aud": aud,
        "exp": int(time.time()) + 300,
        "nonce": nonce,
    }
    return jwt.encode({**payload, **claims}, a.KEY, algorithm="RS256")


def client(
    token_response: dict[str, Any], status: int = 200, meta: dict[str, Any] = META
) -> tuple[HttpOidcClient, list[dict[str, str]]]:
    posts: list[dict[str, str]] = []

    def get(url: str) -> httpx.Response:
        assert url == f"{a.ISSUER}/.well-known/openid-configuration"
        return httpx.Response(200, json=meta)

    def post(url: str, data: dict[str, str]) -> httpx.Response:
        assert url == META["token_endpoint"]
        posts.append(data)
        return httpx.Response(status, json=token_response)

    c = HttpOidcClient(
        a.ISSUER,
        a.CLIENT_ID,
        "s3cret",
        "https://mason.example.com/api/auth/callback",
        "openid profile email",
        lambda _t: a.KEY.public_key(),
        post_logout_redirect_uri="https://mason.example.com/",
        http_get=get,
        http_post=post,
    )
    return c, posts


def test_authorization_url_uses_pkce_s256_state_and_nonce() -> None:
    c, _ = client({})
    url = urlparse(c.authorization_url("st", "n-1", "challenge"))
    q = {k: v[0] for k, v in parse_qs(url.query).items()}
    assert f"{url.scheme}://{url.netloc}{url.path}" == META["authorization_endpoint"]
    assert q == {
        "response_type": "code",
        "client_id": a.CLIENT_ID,
        "redirect_uri": "https://mason.example.com/api/auth/callback",
        "scope": "openid profile email",
        "state": "st",
        "nonce": "n-1",
        "code_challenge": "challenge",
        "code_challenge_method": "S256",
    }


def test_exchange_sends_the_secret_and_verifier_and_checks_the_id_token() -> None:
    c, posts = client({"access_token": "at", "id_token": id_token()})
    tokens = c.exchange("the-code", "the-verifier", "n-1")
    assert (tokens.access_token, tokens.id_token.count(".")) == ("at", 2)
    assert posts[0]["client_secret"] == "s3cret" and posts[0]["code_verifier"] == "the-verifier"
    assert posts[0]["grant_type"] == "authorization_code" and posts[0]["code"] == "the-code"


@pytest.mark.parametrize(
    "bad",
    [
        id_token(nonce="replayed"),
        id_token(aud="another-app"),
        id_token(iss="https://evil.example.com"),
        jwt.encode(
            {
                "sub": "alice",
                "iss": a.ISSUER,
                "aud": a.CLIENT_ID,
                "exp": int(time.time()) + 300,
                "nonce": "n-1",
            },
            a.OTHER_KEY,
            algorithm="RS256",
        ),
    ],
)
def test_untrustworthy_id_tokens_are_refused(bad: str) -> None:
    c, _ = client({"access_token": "at", "id_token": bad})
    with pytest.raises(SignInFailed):
        c.exchange("code", "verifier", "n-1")


def test_refused_code_is_a_failed_sign_in() -> None:
    c, _ = client({"error": "invalid_grant"}, status=400)
    with pytest.raises(SignInFailed, match="invalid_grant"):
        c.exchange("code", "verifier", "n-1")


def test_logout_url_carries_the_hint_and_where_to_come_back() -> None:
    c, _ = client({})
    q = parse_qs(urlparse(c.logout_url("idt") or "").query)
    assert q["id_token_hint"] == ["idt"] and q["post_logout_redirect_uri"] == [
        "https://mason.example.com/"
    ]


def test_provider_without_logout_endpoint_has_no_logout_url() -> None:
    meta = {k: v for k, v in META.items() if k != "end_session_endpoint"}
    c, _ = client({}, meta=meta)
    assert c.logout_url("idt") is None
