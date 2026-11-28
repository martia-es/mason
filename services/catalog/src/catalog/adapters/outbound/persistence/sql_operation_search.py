from sqlalchemy import ColumnElement, Engine, any_, func, literal, or_, select
from sqlalchemy.dialects.postgresql import distinct_on
from sqlalchemy.orm import Session, sessionmaker

from catalog.adapters.outbound.persistence.models import ApiRow, ApiVersionRow, OperationRow
from catalog.adapters.outbound.persistence.sql_repository import escape_like
from catalog.application.ports.outbound.operation_search import (
    OperationHit,
    OperationPage,
    OperationQuery,
)
from catalog.domain.entities.api import Lifecycle


class SqlOperationSearch:
    def __init__(self, engine: Engine) -> None:
        self._factory: sessionmaker[Session] = sessionmaker(engine, expire_on_commit=False)

    def search(self, query: OperationQuery) -> OperationPage:
        latest_published = (
            select(ApiVersionRow.id)
            .where(ApiVersionRow.lifecycle == Lifecycle.PUBLISHED.value)
            .ext(distinct_on(ApiVersionRow.api_id))
            .order_by(
                ApiVersionRow.api_id, ApiVersionRow.created_at.desc(), ApiVersionRow.version.desc()
            )
        )
        conditions: list[ColumnElement[bool]] = [OperationRow.api_version_id.in_(latest_published)]
        if query.text:
            pattern = f"%{escape_like(query.text)}%"
            conditions.append(
                or_(
                    OperationRow.path.ilike(pattern, escape="\\"),
                    func.coalesce(OperationRow.operation_id, "").ilike(pattern, escape="\\"),
                    OperationRow.summary.ilike(pattern, escape="\\"),
                    OperationRow.description.ilike(pattern, escape="\\"),
                    func.array_to_string(OperationRow.tags, " ").ilike(pattern, escape="\\"),
                )
            )
        if query.method:
            conditions.append(OperationRow.method == query.method.upper())
        if query.tag:
            conditions.append(literal(query.tag) == any_(OperationRow.tags))
        if query.api_slug:
            conditions.append(ApiRow.slug == query.api_slug)
        if query.visibility.teams is not None:
            conditions.append(
                or_(
                    ApiRow.lifecycle != Lifecycle.DRAFT.value,
                    ApiRow.owner_team_id.in_(query.visibility.teams),
                )
            )

        base = (
            select(OperationRow, ApiRow.slug, ApiRow.name, ApiVersionRow.version)
            .join(ApiVersionRow, ApiVersionRow.id == OperationRow.api_version_id)
            .join(ApiRow, ApiRow.id == ApiVersionRow.api_id)
            .where(*conditions)
        )
        with self._factory() as s:
            total = s.execute(
                select(func.count()).select_from(base.order_by(None).subquery())
            ).scalar_one()
            rows = s.execute(
                base.order_by(ApiRow.slug, OperationRow.path, OperationRow.method)
                .limit(query.limit)
                .offset(query.offset)
            ).all()
        return OperationPage(
            [
                OperationHit(
                    api_slug=slug,
                    api_name=name,
                    version=version,
                    method=op.method,
                    path=op.path,
                    operation_id=op.operation_id,
                    summary=op.summary,
                    tags=list(op.tags),
                    deprecated=op.deprecated,
                )
                for op, slug, name, version in rows
            ],
            total,
        )
