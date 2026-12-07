from __future__ import annotations

from datetime import UTC, datetime
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, sessionmaker

from catalog.adapters.outbound.persistence.models import (
    ApiRow,
    ConsumerTestCaseRow,
    ConsumerTestSampleRow,
)
from catalog.domain.entities.consumer_test_case import ConsumerTestCase, ConsumerTestSample


def _domain(slug: str, row: ConsumerTestCaseRow) -> ConsumerTestCase:
    return ConsumerTestCase(
        id=row.id,
        api_slug=slug,
        submitted_by=row.submitted_by,
        method=row.method,
        path=row.path,
        request=row.request,
        expected_status=row.expected_status,
        expected_body=row.expected_body,
        approved=row.approved,
        created_at=row.created_at,
    )


class SqlConsumerTestCaseRepository:
    def __init__(self, engine: Engine) -> None:
        self._factory: sessionmaker[Session] = sessionmaker(engine, expire_on_commit=False)

    def add(self, case: ConsumerTestCase) -> None:
        with self._factory.begin() as s:
            api_id = s.execute(select(ApiRow.id).where(ApiRow.slug == case.api_slug)).scalar_one()
            s.add(
                ConsumerTestCaseRow(
                    id=case.id,
                    api_id=api_id,
                    submitted_by=case.submitted_by,
                    method=case.method,
                    path=case.path,
                    request=case.request,
                    expected_status=case.expected_status,
                    expected_body=case.expected_body,
                    approved=case.approved,
                    created_at=case.created_at or datetime.now(UTC),
                )
            )

    def get(self, case_id: str) -> ConsumerTestCase | None:
        with self._factory() as s:
            row = s.get(ConsumerTestCaseRow, case_id)
            if row is None:
                return None
            slug = s.execute(select(ApiRow.slug).where(ApiRow.id == row.api_id)).scalar_one()
            return _domain(slug, row)

    def list_for_api(self, api_slug: str, *, approved_only: bool = False) -> list[ConsumerTestCase]:
        stmt = (
            select(ApiRow.slug, ConsumerTestCaseRow)
            .join(ConsumerTestCaseRow, ConsumerTestCaseRow.api_id == ApiRow.id)
            .where(ApiRow.slug == api_slug)
            .order_by(ConsumerTestCaseRow.created_at, ConsumerTestCaseRow.id)
        )
        if approved_only:
            stmt = stmt.where(ConsumerTestCaseRow.approved.is_(True))
        with self._factory() as s:
            return [_domain(slug, row) for slug, row in s.execute(stmt).all()]

    def save(self, case: ConsumerTestCase) -> None:
        with self._factory.begin() as s:
            row = s.get(ConsumerTestCaseRow, case.id)
            if row is not None:
                row.approved = case.approved

    def delete(self, case_id: str) -> bool:
        with self._factory.begin() as s:
            row = s.get(ConsumerTestCaseRow, case_id)
            if row is None:
                return False
            s.delete(row)
            return True

    def create_sample(
        self, api_slug: str, version: str, contract_sha256: str, case_ids: list[str]
    ) -> ConsumerTestSample:
        sample = ConsumerTestSample(
            id=str(uuid4()),
            api_slug=api_slug,
            version=version,
            contract_sha256=contract_sha256,
            case_ids=sorted(case_ids),
            created_at=datetime.now(UTC),
        )
        with self._factory.begin() as s:
            api_id = s.execute(select(ApiRow.id).where(ApiRow.slug == api_slug)).scalar_one()
            s.add(
                ConsumerTestSampleRow(
                    id=sample.id,
                    api_id=api_id,
                    version=version,
                    contract_sha256=contract_sha256,
                    case_ids=sample.case_ids,
                    created_at=sample.created_at,
                    consumed=False,
                )
            )
        return sample

    def consume_sample(
        self,
        sample_id: str,
        api_slug: str,
        version: str,
        contract_sha256: str,
        case_ids: list[str],
    ) -> bool:
        with self._factory.begin() as s:
            row = s.execute(
                select(ConsumerTestSampleRow)
                .join(ApiRow, ApiRow.id == ConsumerTestSampleRow.api_id)
                .where(
                    ConsumerTestSampleRow.id == sample_id,
                    ApiRow.slug == api_slug,
                    ConsumerTestSampleRow.version == version,
                    ConsumerTestSampleRow.contract_sha256 == contract_sha256,
                )
                .with_for_update()
            ).scalar_one_or_none()
            if row is None or row.consumed or row.case_ids != sorted(case_ids):
                return False
            row.consumed = True
            return True
