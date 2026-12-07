from dataclasses import dataclass
from datetime import datetime
from typing import Any


@dataclass
class ConsumerTestCase:
    id: str
    api_slug: str
    submitted_by: str
    method: str
    path: str
    request: dict[str, Any]
    expected_status: int
    expected_body: Any
    approved: bool = False
    created_at: datetime | None = None


@dataclass
class ConsumerTestSample:
    id: str
    api_slug: str
    version: str
    contract_sha256: str
    case_ids: list[str]
    created_at: datetime
    consumed: bool = False
