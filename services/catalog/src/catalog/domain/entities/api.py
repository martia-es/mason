from dataclasses import dataclass, field
from enum import StrEnum

from catalog.domain.exceptions import InvalidLifecycleTransition, OwnerRequired


class Lifecycle(StrEnum):
    DRAFT = "draft"
    PUBLISHED = "published"
    DEPRECATED = "deprecated"
    RETIRED = "retired"


ALLOWED_TRANSITIONS: dict[Lifecycle, set[Lifecycle]] = {
    Lifecycle.DRAFT: {Lifecycle.PUBLISHED},
    Lifecycle.PUBLISHED: {Lifecycle.DEPRECATED},
    Lifecycle.DEPRECATED: {Lifecycle.RETIRED},
    Lifecycle.RETIRED: set(),
}


@dataclass
class Api:
    slug: str
    name: str
    owner_team_id: str
    description: str = ""
    lifecycle: Lifecycle = Lifecycle.DRAFT
    tags: list[str] = field(default_factory=list)

    def __post_init__(self) -> None:
        if not self.owner_team_id.strip():
            raise OwnerRequired("An API must have an owner team")

    def transition_to(self, target: Lifecycle) -> None:
        if target not in ALLOWED_TRANSITIONS[self.lifecycle]:
            raise InvalidLifecycleTransition(f"{self.lifecycle} -> {target} is not allowed")
        self.lifecycle = target
