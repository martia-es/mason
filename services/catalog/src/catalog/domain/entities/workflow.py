from dataclasses import dataclass, field
from datetime import datetime
from typing import Any


@dataclass
class Workflow:
    """A named sequence of API operations. Definition only: nothing here executes it."""

    id: str
    name: str
    description: str = ""
    steps: list[dict[str, Any]] = field(default_factory=list)
    status: str = "draft"
    created_by: str = ""
    created_at: datetime | None = None
    updated_at: datetime | None = None
