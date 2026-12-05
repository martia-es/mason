from sqlalchemy import Engine, select
from sqlalchemy.dialects.postgresql import distinct_on
from sqlalchemy.orm import Session, sessionmaker

from catalog.adapters.outbound.persistence.models import ApiRow, DeploymentRow
from catalog.domain.entities.deployment import Deployment


def _to_domain(slug: str, row: DeploymentRow) -> Deployment:
    return Deployment(slug, row.environment, row.version, row.by, row.at)


class SqlDeploymentRepository:
    def __init__(self, engine: Engine) -> None:
        self._factory: sessionmaker[Session] = sessionmaker(engine, expire_on_commit=False)

    def add(self, deployment: Deployment) -> None:
        with self._factory.begin() as s:
            api_id = s.execute(
                select(ApiRow.id).where(ApiRow.slug == deployment.api_slug)
            ).scalar_one()
            s.add(
                DeploymentRow(
                    api_id=api_id,
                    environment=deployment.environment,
                    version=deployment.version,
                    by=deployment.by,
                    at=deployment.at,
                )
            )

    @staticmethod
    def _of(api_slug: str):  # type: ignore[no-untyped-def]
        return (
            select(DeploymentRow)
            .join(ApiRow, ApiRow.id == DeploymentRow.api_id)
            .where(ApiRow.slug == api_slug)
        )

    def history(self, api_slug: str, environment: str, limit: int = 50) -> list[Deployment]:
        with self._factory() as s:
            rows = s.execute(
                self._of(api_slug)
                .where(DeploymentRow.environment == environment)
                .order_by(DeploymentRow.at.desc())
                .limit(limit)
            ).scalars()
            return [_to_domain(api_slug, r) for r in rows]

    def current(self, api_slug: str, environment: str) -> Deployment | None:
        found = self.history(api_slug, environment, 1)
        return found[0] if found else None

    def list_current(self, api_slug: str) -> list[Deployment]:
        with self._factory() as s:
            rows = s.execute(
                self._of(api_slug)
                .ext(distinct_on(DeploymentRow.environment))
                .order_by(DeploymentRow.environment, DeploymentRow.at.desc())
            ).scalars()
            return [_to_domain(api_slug, r) for r in rows]

    def was_deployed(self, api_slug: str, environment: str, version: str) -> bool:
        with self._factory() as s:
            return (
                s.execute(
                    self._of(api_slug)
                    .where(
                        DeploymentRow.environment == environment, DeploymentRow.version == version
                    )
                    .limit(1)
                ).first()
                is not None
            )
