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


class AuditUnavailable(Exception):
    """The audit trail cannot be written, so the audited action is not performed."""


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


class EnvironmentInUse(Exception):
    def __init__(self, name: str, apis: int) -> None:
        super().__init__(f"Environment '{name}' is linked to {apis} API(s)")
        self.apis = apis


class VariableNotFound(Exception):
    pass


class UnresolvedVariable(Exception):
    def __init__(self, keys: list[str], environment: str) -> None:
        super().__init__(f"No value in '{environment}' for variable(s): " + ", ".join(keys))
        self.keys = keys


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


class ContractFetchFailed(Exception):
    """The URL could not be turned into an OpenAPI document. `errors` is user-facing."""

    def __init__(self, errors: list[str]) -> None:
        super().__init__("; ".join(errors))
        self.errors = errors


class ConsoleReadOnly(DestinationBlocked):
    """The environment's console rule is `readonly` and the method may change state."""


class DraftNotFound(Exception):
    pass


class PromotionRefused(Exception):
    """The environment's rules do not allow deploying that version."""


class ExampleSetNotFound(Exception):
    pass


class ExampleSetConflict(Exception):
    """Another set already has this name for the same operation and environment."""


class ExampleSetsNotAllowed(Exception):
    """The environment does not allow example data (e.g. production)."""


class WorkflowNotFound(Exception):
    pass


class InvalidWorkflowRun(Exception):
    """The workflow cannot be started as it is (unknown operation, version or environment)."""


class TooManyRuns(Exception):
    pass
