from datetime import UTC, datetime

from sqlalchemy import Engine, delete, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session, sessionmaker

from catalog.adapters.outbound.persistence.models import ApiRow, ExampleSetRow
from catalog.domain.entities.example_set import ExampleSet


def _domain(slug: str, row: ExampleSetRow) -> ExampleSet:
    req = row.request or {}
    return ExampleSet(
        id=row.id,
        api_slug=slug,
        environment=row.environment,
        method=row.method,
        path=row.path,
        name=row.name,
        description=row.description,
        path_params=req.get("path_params") or {},
        query=req.get("query") or {},
        headers=req.get("headers") or {},
        body=req.get("body"),
        updated_by=row.updated_by,
        updated_at=row.updated_at,
    )


class SqlExampleSetRepository:
    def __init__(self, engine: Engine) -> None:
        self._factory: sessionmaker[Session] = sessionmaker(engine, expire_on_commit=False)

    def list_for_api(self, api_slug: str) -> list[ExampleSet]:
        with self._factory() as s:
            rows = s.execute(
                select(ExampleSetRow)
                .join(ApiRow, ApiRow.id == ExampleSetRow.api_id)
                .where(ApiRow.slug == api_slug)
                .order_by(
                    ExampleSetRow.method,
                    ExampleSetRow.path,
                    ExampleSetRow.environment,
                    ExampleSetRow.name,
                )
            ).scalars()
            return [_domain(api_slug, r) for r in rows]

    def get(self, set_id: str) -> ExampleSet | None:
        with self._factory() as s:
            found = s.execute(
                select(ExampleSetRow, ApiRow.slug)
                .join(ApiRow, ApiRow.id == ExampleSetRow.api_id)
                .where(ExampleSetRow.id == set_id)
            ).one_or_none()
            return _domain(found[1], found[0]) if found else None

    def put(self, example: ExampleSet) -> None:
        with self._factory.begin() as s:
            api_id = s.execute(
                select(ApiRow.id).where(ApiRow.slug == example.api_slug)
            ).scalar_one()
            values = {
                "environment": example.environment,
                "method": example.method,
                "path": example.path,
                "name": example.name,
                "description": example.description,
                "request": example.request(),
                "updated_by": example.updated_by,
                "updated_at": example.updated_at or datetime.now(UTC),
            }
            stmt = insert(ExampleSetRow).values(id=example.id, api_id=api_id, **values)
            s.execute(stmt.on_conflict_do_update(index_elements=["id"], set_=values))

    def delete(self, set_id: str) -> bool:
        with self._factory.begin() as s:
            result = s.execute(delete(ExampleSetRow).where(ExampleSetRow.id == set_id))
            return bool(result.rowcount)  # type: ignore[attr-defined]
