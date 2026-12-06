from dataclasses import dataclass
from datetime import datetime

from catalog.domain.entities.principal import Principal


@dataclass(frozen=True)
class WebSession:
    """A signed-in browser. Only the hash of the cookie value is ever stored."""

    id_hash: str
    principal: Principal
    created_at: datetime
    last_seen_at: datetime
    expires_at: datetime  # absolute end, whatever the activity
    id_token: str = ""  # hint for the identity provider's logout; never sent to the browser


@dataclass(frozen=True)
class LoginAttempt:
    """A sign-in on its way through the identity provider (Authorization Code + PKCE)."""

    state_hash: str
    code_verifier: str
    nonce: str
    return_to: str
    created_at: datetime
