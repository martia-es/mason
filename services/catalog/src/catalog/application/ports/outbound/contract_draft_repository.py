from typing import Protocol

from catalog.domain.entities.contract_draft import ContractDraft


class ContractDraftRepository(Protocol):
    def add(self, draft: ContractDraft) -> None: ...

    def get(self, api_slug: str, draft_id: str) -> ContractDraft | None: ...

    def save(self, draft: ContractDraft) -> None:
        """Replace the contract and `updated_at` of an existing draft."""
        ...

    def list(self, api_slug: str) -> list[ContractDraft]:
        """Drafts of one API, most recently edited first."""
        ...

    def delete(self, api_slug: str, draft_id: str) -> bool: ...
