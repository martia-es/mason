from dataclasses import dataclass, field
from datetime import datetime
from enum import StrEnum
from urllib.parse import urlsplit

from catalog.domain.exceptions import (
    ApiNotDeletable,
    InvalidApi,
    InvalidLifecycleTransition,
    OwnerRequired,
)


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
    repo_url: str | None = None  # git repository holding the API's contract and code
    deleted_at: datetime | None = None  # soft delete: hidden everywhere, slug stays reserved
    deleted_by: str | None = None

    def __post_init__(self) -> None:
        if not self.owner_team_id.strip():
            raise OwnerRequired("An API must have an owner team")
        if self.repo_url is not None:
            self.repo_url = validate_repo_url(self.repo_url)

    def update(
        self,
        *,
        name: str | None = None,
        description: str | None = None,
        tags: list[str] | None = None,
        repo_url: str | None = None,
        clear_repo: bool = False,
    ) -> None:
        """Change descriptive metadata. Validates everything before changing anything."""
        if name is not None and not name.strip():
            raise InvalidApi("Name cannot be empty")
        new_repo = (
            None
            if clear_repo
            else (validate_repo_url(repo_url) if repo_url is not None else self.repo_url)
        )
        clean_tags = sorted({t.strip() for t in tags if t.strip()}) if tags is not None else None
        if name is not None:
            self.name = name.strip()
        if description is not None:
            self.description = description
        if clean_tags is not None:
            self.tags = clean_tags
        self.repo_url = new_repo

    @property
    def is_deleted(self) -> bool:
        return self.deleted_at is not None

    def soft_delete(self, by: str, at: datetime) -> None:
        if self.is_deleted:
            raise ApiNotDeletable("API is already deleted")
        if self.lifecycle is Lifecycle.PUBLISHED:
            raise ApiNotDeletable("A published API has consumers: deprecate it first")
        self.deleted_at, self.deleted_by = at, by

    def restore(self) -> None:
        self.deleted_at = self.deleted_by = None

    def transition_to(self, target: Lifecycle) -> None:
        if target not in ALLOWED_TRANSITIONS[self.lifecycle]:
            raise InvalidLifecycleTransition(f"{self.lifecycle} -> {target} is not allowed")
        self.lifecycle = target


def validate_repo_url(url: str) -> str:
    """http(s) only, no embedded credentials: this is shown to every consumer."""
    url = url.strip()
    parts = urlsplit(url)
    if parts.scheme not in ("https", "http") or not parts.hostname:
        raise InvalidApi("repo_url must be an http(s) URL")
    if parts.username or parts.password:
        raise InvalidApi("repo_url must not contain credentials")
    if len(url) > 500:
        raise InvalidApi("repo_url is too long")
    return url
