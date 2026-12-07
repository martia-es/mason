from sqlalchemy import ColumnElement, Engine, any_, case, func, literal, or_, select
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
from catalog.domain.services import relevance as rel


def _ranking(text: str | None) -> list[ColumnElement[int]]:
    if not text:
        return []
    exact = text.lower()
    like = f"%{escape_like(text)}%"
    op_id = func.coalesce(OperationRow.operation_id, "")
    tags = func.array_to_string(OperationRow.tags, " ")
    score = case(
        (func.lower(OperationRow.path) == exact, rel.OP_EXACT_PATH),
        (func.lower(op_id) == exact, rel.OP_EXACT_ID),
        (OperationRow.path.ilike(like, escape="\\"), rel.OP_PATH),
        (op_id.ilike(like, escape="\\"), rel.OP_ID),
        (OperationRow.summary.ilike(like, escape="\\"), rel.OP_SUMMARY),
        (tags.ilike(like, escape="\\"), rel.OP_TAGS),
        (OperationRow.description.ilike(like, escape="\\"), rel.OP_DESCRIPTION),
        else_=0,
    )
    return [score.desc()]


class SqlOperationSearch:
    def __init__(self, engine: Engine) -> None:
        self._factory: sessionmaker[Session] = sessionmaker(engine, expire_on_commit=False)

    def search(self, query: OperationQuery) -> OperationPage:
        eligible = (Lifecycle.PUBLISHED.value, Lifecycle.DEPRECATED.value)
        latest_published = (
            select(ApiVersionRow.id)
            .where(ApiVersionRow.lifecycle.in_(eligible))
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
        conditions.append(ApiRow.deleted_at.is_(None))
        if query.visibility.teams is not None:
            conditions.append(
                or_(
                    ApiRow.lifecycle != Lifecycle.DRAFT.value,
                    ApiRow.owner_team_id.in_(query.visibility.teams),
                )
            )

        base = (
            select(
                OperationRow,
                ApiRow.slug,
                ApiRow.name,
                ApiVersionRow.version,
                ApiVersionRow.lifecycle,
            )
            .join(ApiVersionRow, ApiVersionRow.id == OperationRow.api_version_id)
            .join(ApiRow, ApiRow.id == ApiVersionRow.api_id)
            .where(*conditions)
        )
        with self._factory() as s:
            total = s.execute(
                select(func.count()).select_from(base.order_by(None).subquery())
            ).scalar_one()
            rows = s.execute(
                base.order_by(
                    *_ranking(query.text), ApiRow.slug, OperationRow.path, OperationRow.method
                )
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
                    deprecated=op.deprecated or lifecycle == Lifecycle.DEPRECATED.value,
                )
                for op, slug, name, version, lifecycle in rows
            ],
            total,
        )
