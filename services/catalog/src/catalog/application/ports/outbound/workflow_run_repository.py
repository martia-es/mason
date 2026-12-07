from datetime import datetime
from typing import Protocol

from catalog.domain.entities.workflow_run import WorkflowRun


class WorkflowRunRepository(Protocol):
    def add(self, run: WorkflowRun) -> None: ...

    def save(self, run: WorkflowRun) -> None:
        """Replace the stored run (status, results, heartbeat)."""
        ...

    def get(self, run_id: str) -> WorkflowRun | None: ...

    def list_for_workflow(self, workflow_id: str, limit: int = 20) -> list[WorkflowRun]:
        """Newest first."""
        ...

    def count_running(self) -> int: ...

    def mark_stale(self, heartbeat_before: datetime, now: datetime) -> int:
        """Running runs whose executor went silent become `interrupted`; returns how many."""
        ...
