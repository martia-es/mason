from typing import Protocol

from catalog.domain.entities.workflow import Workflow


class WorkflowRepository(Protocol):
    def list(self) -> list[Workflow]:
        """Every workflow, oldest first."""
        ...

    def get(self, workflow_id: str) -> Workflow | None: ...

    def put(self, workflow: Workflow) -> None:
        """Insert or replace by id; `created_at`/`created_by` are kept on replace."""
        ...

    def delete(self, workflow_id: str) -> bool: ...
