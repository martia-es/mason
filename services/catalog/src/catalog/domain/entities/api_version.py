from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from typing import Any

from catalog.domain.entities.api import ALLOWED_TRANSITIONS, Lifecycle
from catalog.domain.exceptions import (
    InvalidDeprecation,
    InvalidLifecycleTransition,
    SunsetNotReached,
)


@dataclass(frozen=True)
class LintFinding:
    rule: str
    severity: str
    location: str
    message: str


@dataclass
class ApiVersion:
    """A published contract is immutable; draft contracts may be revised before publication."""

    api_slug: str
    version: str
    contract: dict[str, Any]
    contract_sha256: str
    lint_findings: list[LintFinding] = field(default_factory=list)
    lint_score: int = 100
    lifecycle: Lifecycle = Lifecycle.DRAFT
    created_at: datetime = field(default_factory=lambda: datetime.now(UTC))
    deprecated_at: datetime | None = None
    sunset: date | None = None  # last day clients can rely on it
    successor: str | None = None  # version consumers should migrate to
    test_evidence: dict[str, Any] | None = None

    def deprecate(
        self, *, today: date, sunset: date | None = None, successor: str | None = None
    ) -> None:
        if sunset is not None and sunset <= today:
            raise InvalidDeprecation("The sunset date must be in the future")
        if successor is not None and successor == self.version:
            raise InvalidDeprecation("A version cannot be its own successor")
        self.transition_to(Lifecycle.DEPRECATED)
        self.deprecated_at = datetime.now(UTC)
        self.sunset = sunset
        self.successor = successor

    def retire(self, *, today: date, force: bool = False) -> None:
        """Clients were promised the version until `sunset`: retiring earlier needs `force`."""
        if self.sunset is not None and today < self.sunset and not force:
            raise SunsetNotReached(
                f"{self.version} is supported until {self.sunset.isoformat()}; "
                "retire it after that date"
            )
        self.transition_to(Lifecycle.RETIRED)

    def transition_to(self, target: Lifecycle) -> None:
        if target not in ALLOWED_TRANSITIONS[self.lifecycle]:
            raise InvalidLifecycleTransition(f"{self.lifecycle} -> {target} is not allowed")
        self.lifecycle = target
