from dataclasses import dataclass
from typing import Protocol


class SignInFailed(Exception):
    """The identity provider refused the sign-in, or its answer could not be trusted."""


@dataclass(frozen=True)
class TokenSet:
    access_token: str
    id_token: str


class OidcClient(Protocol):
    """Mason's side of Authorization Code + PKCE as a confidential client (the BFF)."""

    def authorization_url(self, state: str, nonce: str, code_challenge: str) -> str: ...

    def exchange(self, code: str, code_verifier: str, nonce: str) -> TokenSet:
        """Redeem the code at the token endpoint. The ID token is verified, `nonce` included."""
        ...

    def logout_url(self, id_token_hint: str) -> str | None:
        """Where to send the browser to end the identity provider's own session, if it has one."""
        ...
