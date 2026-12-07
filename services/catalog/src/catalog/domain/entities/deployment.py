from dataclasses import dataclass, field
from datetime import UTC, datetime


@dataclass(frozen=True)
class Deployment:
    """A version of an API's contract became the one in force in an environment.

    Mason does not deploy code: it records which contract an environment is meant to serve.
    Deployments are append-only; the current one of an environment is the latest.
    """

    api_slug: str
    environment: str
    version: str
    by: str
    at: datetime = field(default_factory=lambda: datetime.now(UTC))
