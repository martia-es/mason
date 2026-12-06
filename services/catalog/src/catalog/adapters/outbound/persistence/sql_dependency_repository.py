from sqlalchemy import Engine, delete, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session, aliased, sessionmaker

from catalog.adapters.outbound.persistence.models import ApiDependencyRow, ApiRow
from catalog.domain.entities.dependency import Dependency


class SqlDependencyRepository:
    def __init__(self, engine: Engine) -> None:
        self._factory: sessionmaker[Session] = sessionmaker(engine, expire_on_commit=False)

    def put(self, dep: Dependency) -> None:
        with self._factory.begin() as s:
            src = s.execute(select(ApiRow.id).where(ApiRow.slug == dep.api_slug)).scalar_one()
            dst = s.execute(
                select(ApiRow.id).where(ApiRow.slug == dep.depends_on_slug)
            ).scalar_one()
            stmt = insert(ApiDependencyRow).values(
                api_id=src, depends_on_id=dst, note=dep.note, source="declared"
            )
            s.execute(
                stmt.on_conflict_do_update(
                    index_elements=["api_id", "depends_on_id"],
                    set_={"note": stmt.excluded.note, "source": "declared"},
                )
            )

    def observe(self, dep: Dependency) -> None:
        with self._factory.begin() as s:
            src = s.execute(select(ApiRow.id).where(ApiRow.slug == dep.api_slug)).scalar_one()
            dst = s.execute(
                select(ApiRow.id).where(ApiRow.slug == dep.depends_on_slug)
            ).scalar_one()
            stmt = insert(ApiDependencyRow).values(
                api_id=src,
                depends_on_id=dst,
                note=dep.note,
                source="observed",
                last_seen=dep.last_seen,
            )
            s.execute(
                stmt.on_conflict_do_update(
                    index_elements=["api_id", "depends_on_id"],
                    set_={"last_seen": stmt.excluded.last_seen},  # declared edges keep their note
                )
            )

    def delete(self, api_slug: str, depends_on_slug: str) -> bool:
        src, dst = aliased(ApiRow), aliased(ApiRow)
        with self._factory.begin() as s:
            ids = s.execute(
                select(src.id, dst.id).where(src.slug == api_slug, dst.slug == depends_on_slug)
            ).one_or_none()
            if ids is None:
                return False
            result = s.execute(
                delete(ApiDependencyRow).where(
                    ApiDependencyRow.api_id == ids[0], ApiDependencyRow.depends_on_id == ids[1]
                )
            )
            return bool(result.rowcount)  # type: ignore[attr-defined]

    def _query(self, anchor_is_source: bool, slug: str) -> list[Dependency]:
        src, dst = aliased(ApiRow), aliased(ApiRow)
        anchor, order = (src, dst.slug) if anchor_is_source else (dst, src.slug)
        with self._factory() as s:
            rows = s.execute(
                select(
                    src.slug,
                    dst.slug,
                    ApiDependencyRow.note,
                    ApiDependencyRow.source,
                    ApiDependencyRow.last_seen,
                )
                .join(ApiDependencyRow, ApiDependencyRow.api_id == src.id)
                .join(dst, dst.id == ApiDependencyRow.depends_on_id)
                .where(anchor.slug == slug)
                .order_by(order)
            ).all()
        return [Dependency(a, b, note, source, seen) for a, b, note, source, seen in rows]

    def dependencies_of(self, api_slug: str) -> list[Dependency]:
        return self._query(True, api_slug)

    def dependents_of(self, api_slug: str) -> list[Dependency]:
        return self._query(False, api_slug)
