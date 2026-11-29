from typing import Protocol

from catalog.domain.entities.global_environment import GlobalEnvironment


class GlobalEnvironmentRepository(Protocol):
    def put(self, env: GlobalEnvironment) -> None:
        """Insert or replace by name."""
        ...

    def ensure(self, name: str) -> None:
        """Create `name` with defaults if missing; never overwrite an existing one."""
        ...

    def get(self, name: str) -> GlobalEnvironment | None: ...
    def list(self) -> list[GlobalEnvironment]: ...
    def delete(self, name: str) -> bool: ...
