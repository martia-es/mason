from dataclasses import dataclass

from catalog.domain.exceptions import InvalidDependency


@dataclass(frozen=True)
class Dependency:
    """`api_slug` calls `depends_on_slug`."""

    api_slug: str
    depends_on_slug: str
    note: str = ""

    def __post_init__(self) -> None:
        if self.api_slug == self.depends_on_slug:
            raise InvalidDependency("An API cannot depend on itself")
        if len(self.note) > 500:
            raise InvalidDependency("Note is too long (max 500 characters)")
