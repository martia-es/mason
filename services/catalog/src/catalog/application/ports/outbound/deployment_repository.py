from typing import Protocol

from catalog.domain.entities.deployment import Deployment


class DeploymentRepository(Protocol):
    def add(self, deployment: Deployment) -> None: ...

    def current(self, api_slug: str, environment: str) -> Deployment | None: ...

    def list_current(self, api_slug: str) -> list[Deployment]:
        """The version in force in each environment, ordered by environment name."""
        ...

    def history(self, api_slug: str, environment: str, limit: int = 50) -> list[Deployment]:
        """Newest first."""
        ...

    def was_deployed(self, api_slug: str, environment: str, version: str) -> bool: ...
