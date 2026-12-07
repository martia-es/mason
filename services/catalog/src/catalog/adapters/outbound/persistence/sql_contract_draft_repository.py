from sqlalchemy import Engine, delete, select
from sqlalchemy.orm import Session, sessionmaker

from catalog.adapters.outbound.persistence.models import ApiRow, ContractDraftRow
from catalog.domain.entities.contract_draft import ContractDraft


def _to_domain(slug: str, row: ContractDraftRow) -> ContractDraft:
    return ContractDraft(
        api_slug=slug,
        base_version=row.base_version,
        contract=row.contract,
        author=row.author,
        id=row.id,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


class SqlContractDraftRepository:
    def __init__(self, engine: Engine) -> None:
        self._factory: sessionmaker[Session] = sessionmaker(engine, expire_on_commit=False)

    def add(self, draft: ContractDraft) -> None:
        with self._factory.begin() as s:
            api_id = s.execute(select(ApiRow.id).where(ApiRow.slug == draft.api_slug)).scalar_one()
            s.add(
                ContractDraftRow(
                    id=draft.id,
                    api_id=api_id,
                    base_version=draft.base_version,
                    contract=draft.contract,
                    author=draft.author,
                    created_at=draft.created_at,
                    updated_at=draft.updated_at,
                )
            )

    def _row(self, s: Session, api_slug: str, draft_id: str) -> ContractDraftRow | None:
        return s.execute(
            select(ContractDraftRow)
            .join(ApiRow, ApiRow.id == ContractDraftRow.api_id)
            .where(ApiRow.slug == api_slug, ContractDraftRow.id == draft_id)
        ).scalar_one_or_none()

    def get(self, api_slug: str, draft_id: str) -> ContractDraft | None:
        with self._factory() as s:
            row = self._row(s, api_slug, draft_id)
            return _to_domain(api_slug, row) if row else None

    def save(self, draft: ContractDraft) -> None:
        with self._factory.begin() as s:
            row = self._row(s, draft.api_slug, draft.id)
            if row is not None:
                row.contract = draft.contract
                row.updated_at = draft.updated_at

    def list(self, api_slug: str) -> list[ContractDraft]:
        with self._factory() as s:
            rows = s.execute(
                select(ContractDraftRow)
                .join(ApiRow, ApiRow.id == ContractDraftRow.api_id)
                .where(ApiRow.slug == api_slug)
                .order_by(ContractDraftRow.updated_at.desc())
            ).scalars()
            return [_to_domain(api_slug, r) for r in rows]

    def delete(self, api_slug: str, draft_id: str) -> bool:
        with self._factory.begin() as s:
            api_id = s.execute(
                select(ApiRow.id).where(ApiRow.slug == api_slug)
            ).scalar_one_or_none()
            if api_id is None:
                return False
            result = s.execute(
                delete(ContractDraftRow).where(
                    ContractDraftRow.api_id == api_id, ContractDraftRow.id == draft_id
                )
            )
            return bool(result.rowcount)  # type: ignore[attr-defined]
