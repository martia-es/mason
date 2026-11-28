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
