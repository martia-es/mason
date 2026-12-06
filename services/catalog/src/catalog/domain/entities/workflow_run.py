from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

# running | succeeded | failed | partial (some steps failed with on_error=continue)
# | compensated (failed, then undone) | interrupted (the executor stopped answering)
RUNNING = "running"


@dataclass
class WorkflowRun:
    """One execution of a workflow. Keeps what happened to each step, never payloads."""

    id: str
    workflow_id: str
    workflow_name: str
    environment: str
    started_by: str
    started_at: datetime
    heartbeat_at: datetime
    status: str = RUNNING
    finished_at: datetime | None = None
    input_keys: list[str] = field(default_factory=list)  # names only: values may be sensitive
    results: list[dict[str, Any]] = field(default_factory=list)
