from sqlalchemy import Engine, delete, select
from sqlalchemy.orm import Session, sessionmaker

from catalog.adapters.outbound.persistence.models import (
    ApiRow,
    VariableRow,
    VariableValueRow,
)
from catalog.domain.entities.variable import Variable


class SqlVariableRepository:
    def __init__(self, engine: Engine) -> None:
        self._factory: sessionmaker[Session] = sessionmaker(engine, expire_on_commit=False)

    @staticmethod
    def _scope(api_slug: str | None):  # type: ignore[no-untyped-def]
        if api_slug is None:
            return VariableRow.api_id.is_(None)
        return (
            VariableRow.api_id == select(ApiRow.id).where(ApiRow.slug == api_slug).scalar_subquery()
        )

    @staticmethod
    def _load(s: Session, rows: list[VariableRow], api_slug: str | None) -> list[Variable]:
        values: dict[object, dict[str, str]] = {r.id: {} for r in rows}
        if rows:
            for v in s.execute(
                select(VariableValueRow).where(VariableValueRow.variable_id.in_(list(values)))
            ).scalars():
                values[v.variable_id][v.environment] = v.value
        return [Variable(r.key, r.is_secret, values[r.id], api_slug) for r in rows]

    def list(self, api_slug: str | None) -> list[Variable]:
        with self._factory() as s:
            rows = list(
                s.execute(
                    select(VariableRow).where(self._scope(api_slug)).order_by(VariableRow.key)
                ).scalars()
            )
            return self._load(s, rows, api_slug)

    def get(self, api_slug: str | None, key: str) -> Variable | None:
        with self._factory() as s:
            row = s.execute(
                select(VariableRow).where(self._scope(api_slug), VariableRow.key == key)
            ).scalar_one_or_none()
            return self._load(s, [row], api_slug)[0] if row else None

    def put(self, var: Variable) -> None:
        with self._factory.begin() as s:
            api_id = None
            if var.api_slug is not None:
                api_id = s.execute(
                    select(ApiRow.id).where(ApiRow.slug == var.api_slug)
                ).scalar_one()
            row = s.execute(
                select(VariableRow)
                .where(
                    VariableRow.api_id.is_(None) if api_id is None else VariableRow.api_id == api_id
                )
                .where(VariableRow.key == var.key)
                .with_for_update()
            ).scalar_one_or_none()
            if row is None:
                row = VariableRow(api_id=api_id, key=var.key, is_secret=var.is_secret)
                s.add(row)
                s.flush()
            else:
                row.is_secret = var.is_secret
                s.execute(delete(VariableValueRow).where(VariableValueRow.variable_id == row.id))
            s.add_all(
                VariableValueRow(variable_id=row.id, environment=env, value=value)
                for env, value in var.values.items()
            )

    def delete(self, api_slug: str | None, key: str) -> bool:
        with self._factory.begin() as s:
            result = s.execute(
                delete(VariableRow).where(self._scope(api_slug), VariableRow.key == key)
            )
            return bool(result.rowcount)  # type: ignore[attr-defined]

    def drop_environment(self, name: str) -> None:
        with self._factory.begin() as s:
            s.execute(delete(VariableValueRow).where(VariableValueRow.environment == name))
