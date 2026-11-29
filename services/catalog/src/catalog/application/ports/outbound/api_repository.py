from dataclasses import dataclass
from typing import Protocol

from catalog.domain.entities.api import Api, Lifecycle
from catalog.domain.services.visibility import SEES_EVERYTHING, Visibility


@dataclass(frozen=True)
class ApiQuery:
    """Case-insensitive substring `text` over slug, name, description and tags; other filters are exact."""

    text: str | None = None
    tag: str | None = None
    lifecycle: Lifecycle | None = None
    owner_team_id: str | None = None
    limit: int = 20
    offset: int = 0
    visibility: Visibility = SEES_EVERYTHING
    deleted: bool = False  # False: live APIs only; True: only the deleted ones (the trash)


@dataclass(frozen=True)
class ApiPage:
    items: list[Api]
    total: int


class ApiRepository(Protocol):
    def add(self, api: Api) -> None: ...
    def save(self, api: Api) -> None: ...
    def get_by_slug(self, slug: str, *, include_deleted: bool = False) -> Api | None:
        """Deleted APIs are invisible unless asked for; their slug stays taken."""
        ...

    def search(self, query: ApiQuery) -> ApiPage:
        """Results ordered by slug; `total` ignores limit/offset."""
        ...
