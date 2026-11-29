import re
from dataclasses import dataclass, field
from urllib.parse import urlsplit

from catalog.domain.exceptions import InvalidEnvironment
from catalog.domain.services.placeholders import PLACEHOLDER

NAME_PATTERN = re.compile(r"^[a-z0-9][a-z0-9-]{0,31}$")
SCHEME_PATTERN = re.compile(r"^[A-Za-z0-9._-]{1,100}$")


@dataclass
class Environment:
    """Where an API runs (dev/staging/prod) and which secret *references* authenticate calls to it.

    Mason never stores secret values: `credentials` maps a security-scheme name of the
    contract to a reference such as `env://MASON_SECRET_ORDERS_PROD`.
    """

    api_slug: str
    name: str
    base_url: str
    credentials: dict[str, str] = field(default_factory=dict)

    def __post_init__(self) -> None:
        if not NAME_PATTERN.match(self.name):
            raise InvalidEnvironment("Environment name must match [a-z0-9][a-z0-9-]{0,31}")
        try:
            # {{KEY}} is resolved per request; validate the shape with a stand-in value
            parts = urlsplit(PLACEHOLDER.sub("1", self.base_url))
            port = parts.port  # raises ValueError when invalid
        except ValueError as e:
            raise InvalidEnvironment(f"Invalid base_url: {e}") from e
        if parts.scheme not in ("http", "https") or not parts.hostname:
            raise InvalidEnvironment("base_url must be an absolute http(s) URL")
        if parts.username or parts.password:
            raise InvalidEnvironment("base_url must not contain credentials")
        if parts.query or parts.fragment:
            raise InvalidEnvironment("base_url must not contain a query or fragment")
        if port == 0:
            raise InvalidEnvironment("Invalid port in base_url")
        self.base_url = self.base_url.rstrip("/")
        for scheme, ref in self.credentials.items():
            if not SCHEME_PATTERN.match(scheme) or not ref.strip():
                raise InvalidEnvironment(f"Invalid credential entry for scheme '{scheme}'")
