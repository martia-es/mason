from collections.abc import Iterator
from contextlib import contextmanager

from sqlalchemy import ColumnElement, any_, case, func, literal, or_, select
from sqlalchemy.engine import Engine
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from catalog.adapters.outbound.persistence.models import ApiRow
from catalog.application.errors import ApiAlreadyExists
from catalog.application.ports.outbound.api_repository import ApiPage, ApiQuery
from catalog.domain.entities.api import Api, Lifecycle
from catalog.domain.services import relevance as rel

UNIQUE_VIOLATION = "23505"


def is_unique_violation(e: IntegrityError) -> bool:
    return getattr(e.orig, "sqlstate", None) == UNIQUE_VIOLATION


def escape_like(text: str) -> str:
    return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _to_domain(row: ApiRow) -> Api:
    return Api(
        slug=row.slug,
        name=row.name,
        owner_team_id=row.owner_team_id,
        description=row.description,
        lifecycle=Lifecycle(row.lifecycle),
        tags=list(row.tags),
        repo_url=row.repo_url,
        deleted_at=row.deleted_at,
        deleted_by=row.deleted_by,
    )


def _ranking(text: str | None) -> list[ColumnElement[int]]:
    """Most relevant first (same tiers as domain.services.relevance); nothing without a query."""
    if not text:
        return []
    exact = text.lower()
    like = escape_like(text)
    tags = func.array_to_string(ApiRow.tags, " ")
    score = case(
        (func.lower(ApiRow.slug) == exact, rel.API_EXACT_SLUG),
        (ApiRow.slug.ilike(f"{like}%", escape="\\"), rel.API_SLUG_PREFIX),
        (ApiRow.slug.ilike(f"%{like}%", escape="\\"), rel.API_SLUG_CONTAINS),
        (ApiRow.name.ilike(f"%{like}%", escape="\\"), rel.API_NAME),
        (tags.ilike(f"%{like}%", escape="\\"), rel.API_TAGS),
        (ApiRow.description.ilike(f"%{like}%", escape="\\"), rel.API_DESCRIPTION),
        else_=0,
    )
    return [score.desc()]


class SqlApiRepository:
    """With `session`, it joins the caller's transaction (UnitOfWork); without, each call commits."""

    def __init__(self, engine: Engine, session: Session | None = None) -> None:
        self._factory: sessionmaker[Session] = sessionmaker(engine, expire_on_commit=False)
        self._bound = session

    @contextmanager
    def _scope(self) -> Iterator[Session]:
        if self._bound is not None:
            yield self._bound
        else:
            with self._factory.begin() as s:
                yield s

    def add(self, api: Api) -> None:
        with self._scope() as s:
            s.add(
                ApiRow(
                    slug=api.slug,
                    name=api.name,
                    owner_team_id=api.owner_team_id,
                    description=api.description,
                    lifecycle=api.lifecycle.value,
                    tags=api.tags,
                    repo_url=api.repo_url,
                    deleted_at=api.deleted_at,
                    deleted_by=api.deleted_by,
                )
            )
            try:
                s.flush()
            except IntegrityError as e:
                if is_unique_violation(e):
                    raise ApiAlreadyExists(api.slug) from e
                raise

    def save(self, api: Api) -> None:
        with self._scope() as s:
            row = s.execute(select(ApiRow).where(ApiRow.slug == api.slug)).scalar_one()
            row.name = api.name
            row.description = api.description
            row.owner_team_id = api.owner_team_id
            row.lifecycle = api.lifecycle.value
            row.tags = api.tags
            row.repo_url = api.repo_url
            row.deleted_at = api.deleted_at
            row.deleted_by = api.deleted_by

    def get_by_slug(self, slug: str, *, include_deleted: bool = False) -> Api | None:
        with self._scope() as s:
            row = s.execute(select(ApiRow).where(ApiRow.slug == slug)).scalar_one_or_none()
            if row is None or (row.deleted_at is not None and not include_deleted):
                return None
            return _to_domain(row)

    def search(self, query: ApiQuery) -> ApiPage:
        conditions: list[ColumnElement[bool]] = [
            ApiRow.deleted_at.is_not(None) if query.deleted else ApiRow.deleted_at.is_(None)
        ]
        if query.text:
            pattern = f"%{escape_like(query.text)}%"
            conditions.append(
                or_(
                    ApiRow.slug.ilike(pattern, escape="\\"),
                    ApiRow.name.ilike(pattern, escape="\\"),
                    ApiRow.description.ilike(pattern, escape="\\"),
                    func.array_to_string(ApiRow.tags, " ").ilike(pattern, escape="\\"),
                )
            )
        if query.tag:
            conditions.append(literal(query.tag) == any_(ApiRow.tags))
        if query.owner_team_id:
            conditions.append(ApiRow.owner_team_id == query.owner_team_id)
        if query.visibility.teams is not None:
            conditions.append(
                or_(
                    ApiRow.lifecycle != Lifecycle.DRAFT.value,
                    ApiRow.owner_team_id.in_(query.visibility.teams),
                )
            )
        with self._scope() as s:
            if query.lifecycle:
                conditions.append(ApiRow.lifecycle == query.lifecycle.value)
            total = s.execute(
                select(func.count()).select_from(ApiRow).where(*conditions)
            ).scalar_one()
            rows = (
                s.execute(
                    select(ApiRow)
                    .where(*conditions)
                    .order_by(*_ranking(query.text), ApiRow.slug)
                    .limit(query.limit)
                    .offset(query.offset)
                )
                .scalars()
                .all()
            )
            return ApiPage([_to_domain(r) for r in rows], total)
