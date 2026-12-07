from sqlalchemy import Engine, delete, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session, sessionmaker

from catalog.adapters.outbound.persistence.models import (
    ApiRow,
    EnvironmentRow,
    GlobalEnvironmentRow,
)
from catalog.domain.entities.environment import Environment
from catalog.domain.entities.global_environment import GlobalEnvironment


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

    def count_by_name(self, name: str) -> int:
        with self._factory() as s:
            return s.execute(
                select(func.count()).select_from(EnvironmentRow).where(EnvironmentRow.name == name)
            ).scalar_one()


class SqlGlobalEnvironmentRepository:
    def __init__(self, engine: Engine) -> None:
        self._factory: sessionmaker[Session] = sessionmaker(engine, expire_on_commit=False)

    def put(self, env: GlobalEnvironment) -> None:
        with self._factory.begin() as s:
            stmt = insert(GlobalEnvironmentRow).values(
                name=env.name,
                description=env.description,
                console_rule=env.console_rule.value,
                requires_published=env.requires_published,
                requires_deployed_in=env.requires_deployed_in,
                allows_example_sets=env.allows_example_sets,
            )
            s.execute(
                stmt.on_conflict_do_update(
                    index_elements=["name"],
                    set_={
                        "description": stmt.excluded.description,
                        "console_rule": stmt.excluded.console_rule,
                        "requires_published": stmt.excluded.requires_published,
                        "requires_deployed_in": stmt.excluded.requires_deployed_in,
                        "allows_example_sets": stmt.excluded.allows_example_sets,
                    },
                )
            )

    def ensure(self, name: str) -> None:
        with self._factory.begin() as s:
            s.execute(
                insert(GlobalEnvironmentRow)
                .values(name=name, description="", console_rule="open")
                .on_conflict_do_nothing(index_elements=["name"])
            )

    def get(self, name: str) -> GlobalEnvironment | None:
        with self._factory() as s:
            row = s.get(GlobalEnvironmentRow, name)
            return _global(row) if row else None

    def list(self) -> list[GlobalEnvironment]:
        with self._factory() as s:
            rows = s.execute(
                select(GlobalEnvironmentRow).order_by(GlobalEnvironmentRow.name)
            ).scalars()
            return [_global(r) for r in rows]

    def delete(self, name: str) -> bool:
        with self._factory.begin() as s:
            result = s.execute(
                delete(GlobalEnvironmentRow).where(GlobalEnvironmentRow.name == name)
            )
            return bool(result.rowcount)  # type: ignore[attr-defined]


def _global(row: GlobalEnvironmentRow) -> GlobalEnvironment:
    return GlobalEnvironment(
        row.name,
        row.description,
        row.console_rule,  # type: ignore[arg-type]
        row.requires_published,
        row.requires_deployed_in,
        row.allows_example_sets,
    )
