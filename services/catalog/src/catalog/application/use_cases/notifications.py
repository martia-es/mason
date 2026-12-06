from catalog.application.ports.outbound.notification_repository import NotificationRepository
from catalog.domain.entities.notification import Notification
from catalog.domain.entities.principal import Principal


class Notifications:
    def __init__(self, repository: NotificationRepository) -> None:
        self._repository = repository

    def list(self, who: Principal) -> tuple[list[Notification], int]:
        return self._repository.list_for_user(who.subject), self._repository.unread_count(
            who.subject
        )

    def mark_read(self, who: Principal, notification_id: str) -> bool:
        return self._repository.mark_read(notification_id, who.subject)
