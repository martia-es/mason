"""Flat list of operations of a contract, used to index them for search."""

from dataclasses import dataclass
from typing import Any

HTTP_METHODS = ("get", "put", "post", "delete", "options", "head", "patch", "trace")


@dataclass(frozen=True)
class OperationEntry:
    method: str  # upper case
    path: str
    operation_id: str | None
    summary: str
    description: str
    tags: list[str]
    deprecated: bool


def extract_operations(contract: dict[str, Any]) -> list[OperationEntry]:
    entries: list[OperationEntry] = []
    for path, item in (contract.get("paths") or {}).items():
        if not isinstance(item, dict):
            continue
        for method in HTTP_METHODS:
            op = item.get(method)
            if not isinstance(op, dict):
                continue
            op_id = op.get("operationId")
            entries.append(
                OperationEntry(
                    method=method.upper(),
                    path=str(path),
                    operation_id=str(op_id) if op_id else None,
                    summary=str(op.get("summary", "")),
                    description=str(op.get("description", "")),
                    tags=sorted({str(t) for t in op.get("tags") or []}),
                    deprecated=bool(op.get("deprecated", False)),
                )
            )
    return entries


def find_operation(contract: dict[str, Any], method: str, path: str) -> dict[str, Any] | None:
    item = (contract.get("paths") or {}).get(path)
    op = item.get(method.lower()) if isinstance(item, dict) else None
    return op if isinstance(op, dict) else None


def operation_security(contract: dict[str, Any], op: dict[str, Any]) -> list[list[str]]:
    """Alternative security requirements of an operation ([] = public). Operation overrides global."""
    requirements = op.get("security", contract.get("security") or [])
    return [sorted(r) for r in requirements if isinstance(r, dict) and r]
