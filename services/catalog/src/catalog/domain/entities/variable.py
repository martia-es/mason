import re
from dataclasses import dataclass, field

from catalog.domain.exceptions import InvalidVariable

KEY_PATTERN = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,63}$")
MAX_VALUE = 2000


@dataclass
class Variable:
    """A named value that differs per environment: `{{KEY}}` in an API's base URL.

    `api_slug=None` means global (every API); an API variable of the same key wins.
    A secret variable stores only a *reference* (`env://…`, `vault://…`), never the value.
    `values` is sparse: an environment without an entry has the empty value.
    """

    key: str
    is_secret: bool = False
    values: dict[str, str] = field(default_factory=dict)
    api_slug: str | None = None

    def __post_init__(self) -> None:
        if not KEY_PATTERN.match(self.key):
            raise InvalidVariable("Variable key must match [A-Za-z_][A-Za-z0-9_]{0,63}")
        self.values = {env: v for env, v in self.values.items() if v != ""}
        for env, value in self.values.items():
            if len(value) > MAX_VALUE or any(c in value for c in "\r\n\0"):
                raise InvalidVariable(f"Invalid value for environment '{env}'")
