from typing import Protocol

from catalog.domain.entities.principal import Principal


class InvalidToken(Exception):
    """The bearer token is missing, malformed, expired or not meant for this service."""


class TokenVerifier(Protocol):
    def verify(self, token: str) -> Principal:
        """Return who the token belongs to, or raise InvalidToken."""
        ...
