from sqlalchemy import Engine, delete, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session, sessionmaker

from catalog.adapters.outbound.persistence.models import ApiRow, EnvironmentRow
from catalog.domain.entities.environment import Environment


def _to_domain(slug: str, row: EnvironmentRow) -> Environment:
    return Environment(slug, row.name, row.base_url, dict(row.credentials))


class SqlEnvironmentRepository:
    def __init__(self, engine: Engine) -> None:
        self._factory: sessionmaker[Session] = sessionmaker(engine, expire_on_commit=False)

    def put(self, env: Environment) -> None:
        with self._factory.begin() as s:
            api_id = s.execute(select(ApiRow.id).where(ApiRow.slug == env.api_slug)).scalar_one()
            stmt = insert(EnvironmentRow).values(
                api_id=api_id, name=env.name, base_url=env.base_url, credentials=env.credentials
            )
            s.execute(
                stmt.on_conflict_do_update(
                    index_elements=["api_id", "name"],
                    set_={
                        "base_url": stmt.excluded.base_url,
                        "credentials": stmt.excluded.credentials,
                    },
                )
            )

    def get(self, api_slug: str, name: str) -> Environment | None:
        with self._factory() as s:
            row = s.execute(
                select(EnvironmentRow)
                .join(ApiRow, ApiRow.id == EnvironmentRow.api_id)
                .where(ApiRow.slug == api_slug, EnvironmentRow.name == name)
            ).scalar_one_or_none()
            return _to_domain(api_slug, row) if row else None

    def list(self, api_slug: str) -> list[Environment]:
        with self._factory() as s:
            rows = s.execute(
                select(EnvironmentRow)
                .join(ApiRow, ApiRow.id == EnvironmentRow.api_id)
                .where(ApiRow.slug == api_slug)
                .order_by(EnvironmentRow.name)
            ).scalars()
            return [_to_domain(api_slug, r) for r in rows]

    def delete(self, api_slug: str, name: str) -> bool:
        with self._factory.begin() as s:
            api_id = s.execute(
                select(ApiRow.id).where(ApiRow.slug == api_slug)
            ).scalar_one_or_none()
            if api_id is None:
                return False
            result = s.execute(
                delete(EnvironmentRow).where(
                    EnvironmentRow.api_id == api_id, EnvironmentRow.name == name
                )
            )
            return bool(result.rowcount)  # type: ignore[attr-defined]
