import uuid
from collections.abc import Sequence
from datetime import UTC, datetime
from typing import cast

from sqlalchemy import Engine, select
from sqlalchemy.orm import Session, sessionmaker

from catalog.adapters.outbound.persistence.models import (
    ApiRow,
    DiscussionMessageRow,
    DiscussionThreadRow,
)
from catalog.domain.entities.discussion import Audience, DiscussionMessage, DiscussionThread


class SqlDiscussionRepository:
    def __init__(self, engine: Engine) -> None:
        self._factory: sessionmaker[Session] = sessionmaker(engine, expire_on_commit=False)

    @staticmethod
    def _thread(
        row: DiscussionThreadRow, api_slug: str, messages: Sequence[DiscussionMessageRow]
    ) -> DiscussionThread:
        return DiscussionThread(
            str(row.id),
            api_slug,
            cast(Audience, row.audience),
            row.title,
            row.created_by,
            row.created_by_name,
            row.created_at,
            tuple(
                DiscussionMessage(str(m.id), m.author, m.author_name, m.body, m.created_at)
                for m in messages
            ),
        )

    def list_for_api(self, api_slug: str, audience: Audience) -> list[DiscussionThread]:
        with self._factory() as session:
            rows = (
                session.execute(
                    select(DiscussionThreadRow)
                    .join(ApiRow, ApiRow.id == DiscussionThreadRow.api_id)
                    .where(ApiRow.slug == api_slug, DiscussionThreadRow.audience == audience)
                    .order_by(DiscussionThreadRow.created_at.desc())
                )
                .scalars()
                .all()
            )
            if not rows:
                return []
            found_slug = session.execute(
                select(ApiRow.slug).where(ApiRow.id == rows[0].api_id)
            ).scalar_one()
            messages = (
                session.execute(
                    select(DiscussionMessageRow)
                    .where(DiscussionMessageRow.thread_id.in_([r.id for r in rows]))
                    .order_by(DiscussionMessageRow.created_at)
                )
                .scalars()
                .all()
            )
            by_thread: dict[uuid.UUID, list[DiscussionMessageRow]] = {}
            for message in messages:
                by_thread.setdefault(message.thread_id, []).append(message)
            return [self._thread(row, found_slug, by_thread.get(row.id, [])) for row in rows]

    def create(
        self,
        api_slug: str,
        audience: Audience,
        title: str,
        body: str,
        author: str,
        author_name: str,
    ) -> DiscussionThread:
        now = datetime.now(UTC)
        with self._factory.begin() as session:
            api_id = session.execute(select(ApiRow.id).where(ApiRow.slug == api_slug)).scalar_one()
            row = DiscussionThreadRow(
                api_id=api_id,
                audience=audience,
                title=title,
                created_by=author,
                created_by_name=author_name,
                created_at=now,
            )
            session.add(row)
            session.flush()
            message = DiscussionMessageRow(
                thread_id=row.id, author=author, author_name=author_name, body=body, created_at=now
            )
            session.add(message)
            session.flush()
            result = DiscussionThread(
                str(row.id),
                api_slug,
                audience,
                title,
                author,
                author_name,
                now,
                (DiscussionMessage(str(message.id), author, author_name, body, now),),
            )
        return result

    def reply(
        self, thread_id: str, body: str, author: str, author_name: str
    ) -> DiscussionThread | None:
        now = datetime.now(UTC)
        with self._factory.begin() as session:
            try:
                identifier = uuid.UUID(thread_id)
            except ValueError:
                return None
            row = session.execute(
                select(DiscussionThreadRow).where(DiscussionThreadRow.id == identifier)
            ).scalar_one_or_none()
            if row is None:
                return None
            api_slug = session.execute(
                select(ApiRow.slug).where(ApiRow.id == row.api_id)
            ).scalar_one()
            message = DiscussionMessageRow(
                thread_id=row.id, author=author, author_name=author_name, body=body, created_at=now
            )
            session.add(message)
            session.flush()
            messages = (
                session.execute(
                    select(DiscussionMessageRow)
                    .where(DiscussionMessageRow.thread_id == row.id)
                    .order_by(DiscussionMessageRow.created_at)
                )
                .scalars()
                .all()
            )
            result = self._thread(row, api_slug, messages)
            result = DiscussionThread(
                result.id,
                api_slug,
                result.audience,
                result.title,
                result.created_by,
                result.created_by_name,
                result.created_at,
                result.messages,
            )
        return result
