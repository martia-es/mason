from typing import Any, Protocol


class ContractValidator(Protocol):
    def validate(self, contract: dict[str, Any]) -> list[str]:
        """Return validation errors; empty list means a valid OpenAPI 3.1 document."""
        ...
