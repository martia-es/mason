from catalog.domain.services.compat import Change


class ApiAlreadyExists(Exception):
    pass


class ApiNotFound(Exception):
    pass


class VersionAlreadyExists(Exception):
    pass


class VersionNotFound(Exception):
    pass


class InvalidContract(Exception):
    def __init__(self, errors: list[str]) -> None:
        super().__init__("; ".join(errors))
        self.errors = errors


class EnvironmentNotFound(Exception):
    pass


class ProxyDisabled(Exception):
    pass


class RateLimited(Exception):
    def __init__(self, retry_after_s: int) -> None:
        super().__init__(f"rate limited, retry in {retry_after_s}s")
        self.retry_after_s = retry_after_s


class InvalidProxyRequest(Exception):
    """The request cannot be proxied as asked (unknown operation, missing path param, too big...)."""


class MissingCredentials(Exception):
    def __init__(self, schemes: list[str]) -> None:
        super().__init__("no credential configured for: " + ", ".join(schemes))
        self.schemes = schemes


class SecretUnavailable(Exception):
    pass


class DestinationBlocked(Exception):
    pass


class UpstreamTimeout(Exception):
    pass


class UpstreamError(Exception):
    pass


class RateLimiterUnavailable(Exception):
    """The rate-limit backend cannot be reached. The proxy fails closed."""


class NotAuthenticated(Exception):
    pass


class Forbidden(Exception):
    pass


class TeamAlreadyExists(Exception):
    pass


class TeamNotFound(Exception):
    pass


class UserUnknown(Exception):
    """The subject has never signed in, so Mason cannot add them to a team yet."""


class LastOwner(Exception):
    """A team must keep at least one owner."""


class BreakingChange(Exception):
    """The new version breaks the previous one without a version bump that allows it."""

    def __init__(self, against: str, version: str, changes: list["Change"]) -> None:
        super().__init__(f"{version} breaks {against}")
        self.against = against
        self.version = version
        self.changes = changes


class DependencyNotFound(Exception):
    pass
