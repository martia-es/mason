from dataclasses import dataclass
from datetime import datetime
from typing import Literal

from catalog.domain.entities.discussion import Audience

NotificationKind = Literal["discussion", "consumer_test"]


@dataclass(frozen=True)
class Notification:
    id: str
    recipient: str
    kind: NotificationKind
    api_slug: str
    # What the notification points at: a discussion thread, or a consumer test case.
    thread_id: str
    audience: Audience
    actor: str
    title: str
    body: str
    created_at: datetime
    read_at: datetime | None = None
