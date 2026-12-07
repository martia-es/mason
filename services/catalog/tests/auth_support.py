"""Real RSA keys and signed JWTs for auth tests: no mocks of the verification itself."""

import time
from typing import Any

import jwt
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa

from catalog.adapters.outbound.auth.oidc import OidcJwtVerifier
from catalog.bootstrap.container import AuthWiring

ISSUER = "https://sso.example.com/realms/acme"
AUDIENCE = "mason"

KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
OTHER_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
PUBLIC_PEM = KEY.public_key().public_bytes(
    serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
)


def token(
    sub: str = "alice",
    *,
    key: Any = None,
    algorithm: str = "RS256",
    exp_in: int = 3600,
    claims: dict[str, Any] | None = None,
    drop: tuple[str, ...] = (),
) -> str:
    payload: dict[str, Any] = {
        "sub": sub,
        "iss": ISSUER,
        "aud": AUDIENCE,
        "exp": int(time.time()) + exp_in,
        "email": f"{sub}@example.com",
        "name": sub.title(),
    }
    payload.update(claims or {})
    for k in drop:
        payload.pop(k, None)
    return jwt.encode(payload, key or KEY, algorithm=algorithm)


def verifier(admin_role: str = "mason-admin") -> OidcJwtVerifier:
    return OidcJwtVerifier(ISSUER, AUDIENCE, lambda _t: KEY.public_key(), admin_role=admin_role)


def auth_wiring() -> AuthWiring:
    return AuthWiring(enabled=True, verifier=verifier())


def bearer(sub: str, **kw: Any) -> dict[str, str]:
    return {"Authorization": f"Bearer {token(sub, **kw)}"}


# ---------------- browser sign-in (BFF) ----------------

CLIENT_ID = "mason-portal"


class FakeIdp:
    """Stands in for the identity provider's front and back channel; tokens are really signed."""

    def __init__(self, sub: str = "alice", claims: dict[str, Any] | None = None) -> None:
        self.sub, self.claims = sub, claims or {}
        self.issued: dict[str, tuple[str, str]] = {}  # code -> (code_challenge, nonce)
        self.logged_out_with: str | None = None

    def authorization_url(self, state: str, nonce: str, code_challenge: str) -> str:
        code = f"code-{len(self.issued)}"
        self.issued[code] = (code_challenge, nonce)
        return f"https://idp.example.com/authorize?state={state}&code={code}"

    def exchange(self, code: str, code_verifier: str, nonce: str) -> Any:
        import base64
        import hashlib

        from catalog.application.ports.outbound.oidc_client import SignInFailed, TokenSet

        if code not in self.issued:
            raise SignInFailed("unknown code")
        challenge, issued_nonce = self.issued.pop(code)
        expected = base64.urlsafe_b64encode(hashlib.sha256(code_verifier.encode()).digest())
        if expected.rstrip(b"=").decode() != challenge or nonce != issued_nonce:
            raise SignInFailed("PKCE or nonce mismatch")
        return TokenSet(token(self.sub, claims=self.claims), f"id-token-of-{self.sub}")

    def logout_url(self, id_token_hint: str) -> str | None:
        self.logged_out_with = id_token_hint
        return "https://idp.example.com/logout"


def browser_wiring(idp: FakeIdp | None = None, **kw: Any) -> AuthWiring:
    return AuthWiring(
        enabled=True, verifier=verifier(), oidc_client=idp or FakeIdp(), secure_cookie=False, **kw
    )
