from collections.abc import Iterator
from contextlib import contextmanager

from sqlalchemy import select
from sqlalchemy.engine import Engine
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from catalog.adapters.outbound.persistence.models import (
    ApiRow,
    ApiVersionRow,
    LintReportRow,
    OperationRow,
)
from catalog.adapters.outbound.persistence.sql_repository import is_unique_violation
from catalog.application.errors import VersionAlreadyExists
from catalog.domain.entities.api import Lifecycle
from catalog.domain.entities.api_version import ApiVersion, LintFinding
from catalog.domain.services.operations import extract_operations


def _to_domain(slug: str, row: ApiVersionRow, report: LintReportRow) -> ApiVersion:
    return ApiVersion(
        api_slug=slug,
        version=row.version,
        contract=row.contract,
        contract_sha256=row.contract_sha256,
        lint_findings=[LintFinding(**f) for f in report.findings],
        lint_score=report.score,
        lifecycle=Lifecycle(row.lifecycle),
        created_at=row.created_at,
        deprecated_at=row.deprecated_at,
        sunset=row.sunset,
        successor=row.successor,
        test_evidence=row.test_evidence,
    )


class SqlApiVersionRepository:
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

    def add(self, version: ApiVersion) -> None:
        with self._scope() as s:
            api_id = s.execute(
                select(ApiRow.id).where(ApiRow.slug == version.api_slug)
            ).scalar_one()
            row = ApiVersionRow(
                api_id=api_id,
                version=version.version,
                contract=version.contract,
                contract_sha256=version.contract_sha256,
                lifecycle=version.lifecycle.value,
                created_at=version.created_at,
            )
            s.add(row)
            try:
                s.flush()
            except IntegrityError as e:
                if is_unique_violation(e):
                    raise VersionAlreadyExists(f"{version.api_slug}@{version.version}") from e
                raise
            s.add(
                LintReportRow(
                    api_version_id=row.id,
                    findings=[vars(f) for f in version.lint_findings],
                    score=version.lint_score,
                )
            )
            s.add_all(
                OperationRow(
                    api_version_id=row.id,
                    method=op.method,
                    path=op.path,
                    operation_id=op.operation_id,
                    summary=op.summary,
                    description=op.description,
                    tags=op.tags,
                    deprecated=op.deprecated,
                )
                for op in extract_operations(version.contract)
            )
            s.flush()

    def save_lifecycle(self, version: ApiVersion) -> None:
        with self._scope() as s:
            row = self._row(s, version.api_slug, version.version)
            assert row is not None
            row.lifecycle = version.lifecycle.value
            row.deprecated_at = version.deprecated_at
            row.sunset = version.sunset
            row.successor = version.successor

    def save_test_evidence(self, version: ApiVersion) -> None:
        with self._scope() as s:
            row = self._row(s, version.api_slug, version.version)
            assert row is not None
            row.test_evidence = version.test_evidence

    def get(self, api_slug: str, version: str) -> ApiVersion | None:
        with self._scope() as s:
            row = self._row(s, api_slug, version)
            if row is None:
                return None
            return _to_domain(api_slug, row, s.get_one(LintReportRow, row.id))

    def list(self, api_slug: str) -> list[ApiVersion]:
        with self._scope() as s:
            rows = (
                s.execute(
                    select(ApiVersionRow)
                    .join(ApiRow, ApiRow.id == ApiVersionRow.api_id)
                    .where(ApiRow.slug == api_slug)
                    .order_by(ApiVersionRow.created_at, ApiVersionRow.version)
                )
                .scalars()
                .all()
            )
            return [_to_domain(api_slug, r, s.get_one(LintReportRow, r.id)) for r in rows]

    @staticmethod
    def _row(s: Session, slug: str, version: str) -> ApiVersionRow | None:
        return s.execute(
            select(ApiVersionRow)
            .join(ApiRow, ApiRow.id == ApiVersionRow.api_id)
            .where(ApiRow.slug == slug, ApiVersionRow.version == version)
        ).scalar_one_or_none()
