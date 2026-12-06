from typing import Protocol

from catalog.domain.entities.discussion import Audience, DiscussionThread


class DiscussionRepository(Protocol):
    def list_for_api(self, api_slug: str, audience: Audience) -> list[DiscussionThread]: ...
    def create(
        self,
        api_slug: str,
        audience: Audience,
        title: str,
        body: str,
        author: str,
        author_name: str,
    ) -> DiscussionThread: ...
    def reply(
        self, thread_id: str, body: str, author: str, author_name: str
    ) -> DiscussionThread | None: ...
