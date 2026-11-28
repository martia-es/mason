from dataclasses import dataclass
from typing import Protocol

from catalog.domain.services.visibility import SEES_EVERYTHING, Visibility


@dataclass(frozen=True)
class OperationQuery:
    """`text` is a case-insensitive substring over path, operationId, summary, description and tags."""

    text: str | None = None
    method: str | None = None
    tag: str | None = None
    api_slug: str | None = None
    limit: int = 20
    offset: int = 0
    visibility: Visibility = SEES_EVERYTHING


@dataclass(frozen=True)
class OperationHit:
    api_slug: str
    api_name: str
    version: str
    method: str
    path: str
    operation_id: str | None
    summary: str
    tags: list[str]
    deprecated: bool


@dataclass(frozen=True)
class OperationPage:
    items: list[OperationHit]
    total: int


class OperationSearch(Protocol):
    def search(self, query: OperationQuery) -> OperationPage:
        """Searches the latest PUBLISHED version of each API. Ordered by api slug, path, method."""
        ...
