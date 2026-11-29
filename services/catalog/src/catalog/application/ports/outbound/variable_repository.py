from typing import Protocol

from catalog.domain.entities.variable import Variable


class VariableRepository(Protocol):
    def list(self, api_slug: str | None) -> list[Variable]:
        """Variables of one scope (`None` = global), ordered by key."""
        ...

    def get(self, api_slug: str | None, key: str) -> Variable | None: ...

    def put(self, var: Variable) -> None:
        """Insert or replace key, secrecy and all its values. The API must exist."""
        ...

    def delete(self, api_slug: str | None, key: str) -> bool: ...

    def drop_environment(self, name: str) -> None:
        """Forget every value stored for global environment `name`."""
        ...
