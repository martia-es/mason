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
    owner_team_id: str = ""  # members of this team (and platform admins) may change it
    created_by: str = ""
    created_at: datetime | None = None
    updated_at: datetime | None = None
