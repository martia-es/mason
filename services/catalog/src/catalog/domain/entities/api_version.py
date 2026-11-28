from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

from catalog.domain.entities.api import ALLOWED_TRANSITIONS, Lifecycle
from catalog.domain.exceptions import InvalidLifecycleTransition


@dataclass(frozen=True)
class LintFinding:
    rule: str
    severity: str
    location: str
    message: str


@dataclass
class ApiVersion:
    """A version's contract is never modified after creation; only its lifecycle moves."""

    api_slug: str
    version: str
    contract: dict[str, Any]
    contract_sha256: str
    lint_findings: list[LintFinding] = field(default_factory=list)
    lint_score: int = 100
    lifecycle: Lifecycle = Lifecycle.DRAFT
    created_at: datetime = field(default_factory=lambda: datetime.now(UTC))

    def transition_to(self, target: Lifecycle) -> None:
        if target not in ALLOWED_TRANSITIONS[self.lifecycle]:
            raise InvalidLifecycleTransition(f"{self.lifecycle} -> {target} is not allowed")
        self.lifecycle = target
