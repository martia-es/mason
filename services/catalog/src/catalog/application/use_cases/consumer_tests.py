import uuid
from datetime import UTC, datetime

from catalog.application.ports.outbound.notification_repository import NotificationRepository
from catalog.application.use_cases.access import AccessPolicy
from catalog.domain.entities.api import Api
from catalog.domain.entities.consumer_test_case import ConsumerTestCase
from catalog.domain.entities.notification import Notification
from catalog.domain.entities.principal import Principal


class ConsumerTestReviews:
    """Tells the owner team that consumer tests are waiting for their approval."""

    def __init__(self, notifications: NotificationRepository, access: AccessPolicy) -> None:
        self._notifications, self._access = notifications, access

    def submitted(self, who: Principal, api: Api, case: ConsumerTestCase) -> None:
        now = datetime.now(UTC)
        actor = who.name or who.email or who.subject
        self._notifications.add_many(
            [
                Notification(
                    id=str(uuid.uuid4()),
                    recipient=member.subject,
                    kind="consumer_test",
                    api_slug=api.slug,
                    thread_id=case.id,
                    audience="team",
                    actor=actor,
                    title=f"Consumer tests to review on {api.name}",
                    body=f"{case.method} {case.path} → {case.expected_status}. "
                    "Approve it so CI replays it before each release.",
                    created_at=now,
                )
                for member in self._access.team_members(api.owner_team_id)
                # The submitter needs no reminder, and one unread reminder per API is enough:
                # a consumer saving twenty tests at once must not bury the bell.
                if member.subject != who.subject
                and not self._notifications.has_unread(member.subject, "consumer_test", api.slug)
            ]
        )
