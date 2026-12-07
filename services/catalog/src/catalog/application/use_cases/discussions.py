import uuid
from datetime import UTC, datetime

from catalog.application.errors import ApiNotFound, Forbidden
from catalog.application.ports.outbound.api_repository import ApiRepository
from catalog.application.ports.outbound.discussion_repository import DiscussionRepository
from catalog.application.ports.outbound.notification_repository import NotificationRepository
from catalog.application.use_cases.access import AccessPolicy
from catalog.domain.entities.discussion import Audience, DiscussionThread
from catalog.domain.entities.notification import Notification
from catalog.domain.entities.principal import Principal


class Discussions:
    def __init__(
        self,
        apis: ApiRepository,
        repo: DiscussionRepository,
        notifications: NotificationRepository,
        access: AccessPolicy,
    ) -> None:
        self._apis, self._repo, self._notifications, self._access = (
            apis,
            repo,
            notifications,
            access,
        )

    def _notify(
        self, recipients: set[str], api_name: str, thread: DiscussionThread, actor: str, body: str
    ) -> None:
        now = datetime.now(UTC)
        clean_body = " ".join(body.split())
        self._notifications.add_many(
            [
                Notification(
                    id=str(uuid.uuid4()),
                    recipient=recipient,
                    kind="discussion",
                    api_slug=thread.api_slug,
                    thread_id=thread.id,
                    audience=thread.audience,
                    actor=actor,
                    title=f"New activity on {api_name}",
                    body=f"{thread.title}: {clean_body[:240]}{'…' if len(clean_body) > 240 else ''}",
                    created_at=now,
                )
                for recipient in recipients
                if recipient != actor
            ]
        )

    def list(self, who: Principal, api_slug: str, audience: Audience) -> list[DiscussionThread]:
        api = self._access.require_api_visible(who, api_slug)
        threads = self._repo.list_for_api(api_slug, audience)
        if audience == "team":
            member = self._access.is_team_member(who, api.owner_team_id)
            threads = [t for t in threads if member or t.created_by == who.subject]
        return threads

    def create(
        self, who: Principal, api_slug: str, audience: Audience, title: str, body: str
    ) -> DiscussionThread:
        api = self._access.require_api_visible(who, api_slug)
        thread = self._repo.create(
            api.slug,
            audience,
            title.strip(),
            body.strip(),
            who.subject,
            who.name or who.email or who.subject,
        )
        recipients = {member.subject for member in self._access.team_members(api.owner_team_id)}
        self._notify(recipients, api.name, thread, who.subject, body)
        return thread

    def reply(self, who: Principal, api_slug: str, thread_id: str, body: str) -> DiscussionThread:
        api = self._access.require_api_visible(who, api_slug)
        threads = self._repo.list_for_api(api_slug, "team") + self._repo.list_for_api(
            api_slug, "open"
        )
        thread = next((t for t in threads if t.id == thread_id), None)
        if thread is None:
            raise ApiNotFound(api_slug)
        if thread.audience == "team":
            member = self._access.is_team_member(who, api.owner_team_id)
            if not member and thread.created_by != who.subject:
                raise Forbidden(
                    "This conversation is only visible to its author and the owner team"
                )
        updated = self._repo.reply(
            thread_id, body.strip(), who.subject, who.name or who.email or who.subject
        )
        if updated is None:
            raise ApiNotFound(api_slug)
        recipients = {member.subject for member in self._access.team_members(api.owner_team_id)}
        recipients.add(thread.created_by)
        self._notify(recipients, api.name, thread, who.subject, body)
        return updated
