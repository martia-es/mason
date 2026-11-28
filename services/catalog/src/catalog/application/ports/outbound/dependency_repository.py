from typing import Protocol

from catalog.domain.entities.dependency import Dependency


class DependencyRepository(Protocol):
    def put(self, dep: Dependency) -> None:
        """Insert or replace. Both APIs must exist."""
        ...

    def delete(self, api_slug: str, depends_on_slug: str) -> bool: ...
    def dependencies_of(self, api_slug: str) -> list[Dependency]:
        """What `api_slug` depends on, ordered by target slug."""
        ...

    def dependents_of(self, api_slug: str) -> list[Dependency]:
        """Who depends on `api_slug`, ordered by dependent slug."""
        ...
