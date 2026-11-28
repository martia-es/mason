from dataclasses import dataclass, field
from datetime import UTC, datetime


@dataclass(frozen=True)
class AuditEvent:
    """What happened, never the payload: no bodies, headers, query values or secrets."""

    action: str  # e.g. "proxy.request"
    outcome: str  # ok | upstream_error | rate_limited | blocked | rejected | disabled
    actor: str  # client address until authentication exists
    api_slug: str | None = None
    version: str | None = None
    environment: str | None = None
    method: str | None = None
    path: str | None = None  # path *template* from the contract, not the concrete URL
    status: int | None = None
    duration_ms: int | None = None
    detail: str | None = None
    at: datetime = field(default_factory=lambda: datetime.now(UTC))
