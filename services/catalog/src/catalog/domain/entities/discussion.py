from dataclasses import dataclass
from datetime import datetime
from typing import Literal

Audience = Literal["team", "open"]


@dataclass(frozen=True)
class DiscussionMessage:
    id: str
    author: str
    author_name: str
    body: str
    created_at: datetime


@dataclass(frozen=True)
class DiscussionThread:
    id: str
    api_slug: str
    audience: Audience
    title: str
    created_by: str
    created_by_name: str
    created_at: datetime
    messages: tuple[DiscussionMessage, ...] = ()
