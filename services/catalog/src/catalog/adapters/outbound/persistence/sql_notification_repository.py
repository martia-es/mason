import uuid
from datetime import UTC, datetime
from typing import cast

from sqlalchemy import Engine, func, select, update
from sqlalchemy.orm import Session, sessionmaker

from catalog.adapters.outbound.persistence.models import NotificationRow
from catalog.domain.entities.discussion import Audience
from catalog.domain.entities.notification import Notification, NotificationKind


class SqlNotificationRepository:
    def __init__(self, engine: Engine) -> None:
        self._factory: sessionmaker[Session] = sessionmaker(engine, expire_on_commit=False)

    @staticmethod
    def _domain(row: NotificationRow) -> Notification:
        return Notification(
            id=str(row.id),
            recipient=row.recipient,
            kind=cast(NotificationKind, row.kind),
            api_slug=row.api_slug,
            thread_id=row.thread_id,
            audience=cast(Audience, row.audience),
            actor=row.actor,
            title=row.title,
            body=row.body,
            created_at=row.created_at,
            read_at=row.read_at,
        )

    def add_many(self, notifications: list[Notification]) -> None:
        if not notifications:
            return
        with self._factory.begin() as session:
            session.add_all(
                [
                    NotificationRow(
                        id=uuid.UUID(item.id),
                        recipient=item.recipient,
                        kind=item.kind,
                        api_slug=item.api_slug,
                        thread_id=item.thread_id,
                        audience=item.audience,
                        actor=item.actor,
                        title=item.title,
                        body=item.body,
                        created_at=item.created_at,
                        read_at=item.read_at,
                    )
                    for item in notifications
                ]
            )

    def list_for_user(self, subject: str, limit: int = 50) -> list[Notification]:
        with self._factory() as session:
            rows = (
                session.execute(
                    select(NotificationRow)
                    .where(NotificationRow.recipient == subject)
                    .order_by(NotificationRow.created_at.desc())
                    .limit(limit)
                )
                .scalars()
                .all()
            )
            return [self._domain(row) for row in rows]

    def unread_count(self, subject: str) -> int:
        with self._factory() as session:
            return int(
                session.execute(
                    select(func.count())
                    .select_from(NotificationRow)
                    .where(NotificationRow.recipient == subject, NotificationRow.read_at.is_(None))
                ).scalar_one()
            )

    def has_unread(self, subject: str, kind: NotificationKind, api_slug: str) -> bool:
        with self._factory() as session:
            return (
                session.execute(
                    select(NotificationRow.id)
                    .where(
                        NotificationRow.recipient == subject,
                        NotificationRow.kind == kind,
                        NotificationRow.api_slug == api_slug,
                        NotificationRow.read_at.is_(None),
                    )
                    .limit(1)
                ).first()
                is not None
            )

    def mark_read(self, notification_id: str, subject: str) -> bool:
        try:
            identifier = uuid.UUID(notification_id)
        except ValueError:
            return False
        with self._factory.begin() as session:
            result = session.execute(
                update(NotificationRow)
                .where(
                    NotificationRow.id == identifier,
                    NotificationRow.recipient == subject,
                    NotificationRow.read_at.is_(None),
                )
                .values(read_at=datetime.now(UTC))
                .returning(NotificationRow.id)
            )
            return result.scalar_one_or_none() is not None
