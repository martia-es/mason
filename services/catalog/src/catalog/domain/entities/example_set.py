import json
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

from catalog.domain.exceptions import InvalidExampleSet

MAX_NAME = 80
MAX_DESCRIPTION = 500
MAX_VALUE = 2000
MAX_BYTES = 64 * 1024
METHODS = {"GET", "PUT", "POST", "DELETE", "OPTIONS", "HEAD", "PATCH", "TRACE"}
# Credentials belong to the environment (secret references), never to data every consumer can read.
SENSITIVE_HEADERS = {
    "authorization",
    "proxy-authorization",
    "cookie",
    "x-api-key",
    "api-key",
    "x-auth-token",
}


@dataclass
class ExampleSet:
    """Known-good request values for one operation in one environment (e.g. "Existing order").

    The owner team curates them so consumers can try an endpoint without guessing ids. Values may
    use `{{KEY}}`, which the proxy expands as in any console request.
    """

    id: str
    api_slug: str
    environment: str
    method: str
    path: str  # contract template, e.g. /orders/{id}
    name: str
    description: str = ""
    path_params: dict[str, str] = field(default_factory=dict)
    query: dict[str, str] = field(default_factory=dict)
    headers: dict[str, str] = field(default_factory=dict)
    body: Any = None  # JSON value (object/list/number…) or raw text
    updated_by: str = ""
    updated_at: datetime | None = None

    def __post_init__(self) -> None:
        self.method = self.method.upper()
        self.name = self.name.strip()
        if self.method not in METHODS:
            raise InvalidExampleSet(f"Unknown method '{self.method}'")
        if not self.name or len(self.name) > MAX_NAME:
            raise InvalidExampleSet(f"Name must have 1 to {MAX_NAME} characters")
        if len(self.description) > MAX_DESCRIPTION:
            raise InvalidExampleSet(f"Description exceeds {MAX_DESCRIPTION} characters")
        for where, values in (
            ("path", self.path_params),
            ("query", self.query),
            ("header", self.headers),
        ):
            for k, v in values.items():
                if not k.strip() or len(v) > MAX_VALUE or any(c in v for c in "\r\n\0"):
                    raise InvalidExampleSet(f"Invalid {where} value for '{k}'")
        sensitive = sorted(h for h in self.headers if h.strip().lower() in SENSITIVE_HEADERS)
        if sensitive:
            raise InvalidExampleSet(
                "Credentials do not belong in example data (configure them in the environment): "
                + ", ".join(sensitive)
            )
        if len(json.dumps(self.request(), ensure_ascii=False).encode()) > MAX_BYTES:
            raise InvalidExampleSet(f"Example data exceeds {MAX_BYTES // 1024} KB")

    def request(self) -> dict[str, Any]:
        return {
            "path_params": self.path_params,
            "query": self.query,
            "headers": self.headers,
            "body": self.body,
        }
