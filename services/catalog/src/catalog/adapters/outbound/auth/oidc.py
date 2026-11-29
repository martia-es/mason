"""Validates OIDC access tokens (JWT) against the identity provider's published keys."""

from collections.abc import Callable, Sequence
from typing import Any

import jwt
from jwt import PyJWKClient

from catalog.application.ports.outbound.token_verifier import InvalidToken
from catalog.domain.entities.principal import Principal

# Asymmetric algorithms only: accepting HS* would let anyone sign with the public key.
ALLOWED_ALGORITHMS = ["RS256", "RS384", "RS512", "ES256", "ES384", "PS256"]

KeyResolver = Callable[[str], Any]  # token -> verification key


def jwks_key_resolver(jwks_url: str) -> KeyResolver:
    client = PyJWKClient(jwks_url, cache_keys=True, lifespan=300, timeout=5)

    def resolve(token: str) -> Any:
        return client.get_signing_key_from_jwt(token).key

    return resolve


def _dig(claims: dict[str, Any], path: str) -> Any:
    node: Any = claims
    for part in path.split("."):
        if not isinstance(node, dict) or part not in node:
            return None
        node = node[part]
    return node


def _email_of(claims: dict[str, Any]) -> str:
    """`email`, or the sign-in name when it is an address (Entra often omits `email`)."""
    for key in ("email", "preferred_username", "upn"):
        v = claims.get(key)
        if isinstance(v, str) and "@" in v:
            return v
    return ""


class OidcJwtVerifier:
    def __init__(
        self,
        issuer: str | Sequence[str],
        audience: str,
        key_resolver: KeyResolver,
        admin_role: str = "",
        roles_claim: str = "realm_access.roles",
        leeway_s: int = 30,
        admin_emails: Sequence[str] = (),
        allowed_domains: Sequence[str] = (),
        domain_claim: str = "",
    ) -> None:
        self._issuer = issuer if isinstance(issuer, str) else list(issuer)
        self._audience = audience
        self._keys = key_resolver
        self._admin_role = admin_role
        self._roles_claim = roles_claim
        self._leeway = leeway_s
        self._admin_emails = {e.lower() for e in admin_emails}
        self._allowed_domains = {d.lower() for d in allowed_domains}
        self._domain_claim = domain_claim

    def verify(self, token: str) -> Principal:
        try:
            claims = jwt.decode(
                token,
                key=self._keys(token),
                algorithms=ALLOWED_ALGORITHMS,
                audience=self._audience,
                issuer=self._issuer,
                leeway=self._leeway,
                options={"require": ["exp", "iss", "aud", "sub"]},
            )
        except (jwt.PyJWTError, ValueError) as e:  # includes key lookup failures
            raise InvalidToken(str(e)) from e
        subject = claims.get("sub")
        if not isinstance(subject, str) or not subject:
            raise InvalidToken("token has no subject")
        email = _email_of(claims)
        if self._allowed_domains:
            domain = (
                str(claims.get(self._domain_claim) or "")
                if self._domain_claim
                else email.rpartition("@")[2]
            )
            if domain.lower() not in self._allowed_domains:
                raise InvalidToken("account domain not allowed")
        roles = _dig(claims, self._roles_claim) if self._admin_role and self._roles_claim else None
        is_admin = isinstance(roles, list) and self._admin_role in roles
        # An email is only evidence of identity when the IdP says it verified it.
        verified = claims.get("email_verified") in (True, "true")
        if not is_admin and email and verified and email.lower() in self._admin_emails:
            is_admin = True
        return Principal(
            subject=subject,
            email=email,
            name=str(claims.get("name") or claims.get("preferred_username") or ""),
            is_admin=is_admin,
        )
