from datetime import UTC, datetime

from sqlalchemy import Engine, delete, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session, sessionmaker

from catalog.adapters.outbound.persistence.models import WorkflowRow
from catalog.domain.entities.workflow import Workflow


def _domain(r: WorkflowRow) -> Workflow:
    return Workflow(
        id=r.id,
        name=r.name,
        description=r.description,
        steps=r.steps,
        status=r.status,
        owner_team_id=r.owner_team_id,
        created_by=r.created_by,
        created_at=r.created_at,
        updated_at=r.updated_at,
    )


class SqlWorkflowRepository:
    def __init__(self, engine: Engine) -> None:
        self._factory: sessionmaker[Session] = sessionmaker(engine, expire_on_commit=False)

    def list(self) -> list[Workflow]:
        with self._factory() as s:
            rows = s.execute(select(WorkflowRow).order_by(WorkflowRow.created_at, WorkflowRow.id))
            return [_domain(r) for r in rows.scalars()]

    def get(self, workflow_id: str) -> Workflow | None:
        with self._factory() as s:
            r = s.get(WorkflowRow, workflow_id)
            return _domain(r) if r else None

    def put(self, workflow: Workflow) -> None:
        now = datetime.now(UTC)
        values = {
            "name": workflow.name,
            "description": workflow.description,
            "steps": workflow.steps,
            "status": workflow.status,
            "updated_at": workflow.updated_at or now,
        }
        with self._factory.begin() as s:
            stmt = insert(WorkflowRow).values(
                id=workflow.id,
                owner_team_id=workflow.owner_team_id,
                created_by=workflow.created_by,
                created_at=workflow.created_at or now,
                **values,
            )
            s.execute(stmt.on_conflict_do_update(index_elements=["id"], set_=values))

    def delete(self, workflow_id: str) -> bool:
        with self._factory.begin() as s:
            result = s.execute(delete(WorkflowRow).where(WorkflowRow.id == workflow_id))
            return bool(result.rowcount)  # type: ignore[attr-defined]
