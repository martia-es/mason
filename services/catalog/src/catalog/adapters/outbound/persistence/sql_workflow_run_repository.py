from datetime import datetime

from sqlalchemy import Engine, func, select, update
from sqlalchemy.orm import Session, sessionmaker

from catalog.adapters.outbound.persistence.models import WorkflowRunRow
from catalog.domain.entities.workflow_run import RUNNING, WorkflowRun


def _domain(r: WorkflowRunRow) -> WorkflowRun:
    return WorkflowRun(
        id=r.id,
        workflow_id=r.workflow_id,
        workflow_name=r.workflow_name,
        environment=r.environment,
        started_by=r.started_by,
        started_at=r.started_at,
        heartbeat_at=r.heartbeat_at,
        status=r.status,
        finished_at=r.finished_at,
        input_keys=r.input_keys,
        results=r.results,
    )


class SqlWorkflowRunRepository:
    def __init__(self, engine: Engine) -> None:
        self._factory: sessionmaker[Session] = sessionmaker(engine, expire_on_commit=False)

    def add(self, run: WorkflowRun) -> None:
        with self._factory.begin() as s:
            s.add(
                WorkflowRunRow(
                    id=run.id,
                    workflow_id=run.workflow_id,
                    workflow_name=run.workflow_name,
                    environment=run.environment,
                    status=run.status,
                    started_by=run.started_by,
                    started_at=run.started_at,
                    heartbeat_at=run.heartbeat_at,
                    finished_at=run.finished_at,
                    input_keys=run.input_keys,
                    results=run.results,
                )
            )

    def save(self, run: WorkflowRun) -> None:
        with self._factory.begin() as s:
            s.execute(
                update(WorkflowRunRow)
                .where(WorkflowRunRow.id == run.id)
                .values(
                    status=run.status,
                    heartbeat_at=run.heartbeat_at,
                    finished_at=run.finished_at,
                    results=run.results,
                )
            )

    def get(self, run_id: str) -> WorkflowRun | None:
        with self._factory() as s:
            r = s.get(WorkflowRunRow, run_id)
            return _domain(r) if r else None

    def list_for_workflow(self, workflow_id: str, limit: int = 20) -> list[WorkflowRun]:
        with self._factory() as s:
            rows = s.execute(
                select(WorkflowRunRow)
                .where(WorkflowRunRow.workflow_id == workflow_id)
                .order_by(WorkflowRunRow.started_at.desc())
                .limit(limit)
            ).scalars()
            return [_domain(r) for r in rows]

    def count_running(self) -> int:
        with self._factory() as s:
            return int(
                s.execute(
                    select(func.count())
                    .select_from(WorkflowRunRow)
                    .where(WorkflowRunRow.status == RUNNING)
                ).scalar_one()
            )

    def mark_stale(self, heartbeat_before: datetime, now: datetime) -> int:
        with self._factory.begin() as s:
            result = s.execute(
                update(WorkflowRunRow)
                .where(
                    WorkflowRunRow.status == RUNNING,
                    WorkflowRunRow.heartbeat_at < heartbeat_before,
                )
                .values(status="interrupted", finished_at=now)
            )
            return int(result.rowcount or 0)  # type: ignore[attr-defined]
