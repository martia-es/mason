import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

from catalog.domain.exceptions import InvalidDraft


def _now() -> datetime:
    return datetime.now(UTC)


@dataclass
class ContractDraft:
    """A mutable working copy of a published version's contract.

    Versions never change after creation; evolving a contract happens here. A draft is not a
    version: nobody depends on it, it is not listed in the catalog, and it may be invalid
    while being edited. Publishing it creates a new immutable `ApiVersion` and discards it.
    """

    api_slug: str
    base_version: str
    contract: dict[str, Any]
    author: str
    id: str = field(default_factory=lambda: uuid.uuid4().hex)
    created_at: datetime = field(default_factory=_now)
    updated_at: datetime = field(default_factory=_now)

    def replace_contract(self, contract: dict[str, Any]) -> None:
        if not isinstance(contract, dict):
            raise InvalidDraft("A contract must be a JSON object")
        self.contract = contract
        self.updated_at = _now()
