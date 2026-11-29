from dataclasses import dataclass
from enum import StrEnum

from catalog.domain.entities.environment import NAME_PATTERN
from catalog.domain.exceptions import InvalidEnvironment

MAX_DESCRIPTION = 500


class ConsoleRule(StrEnum):
    """How the test console treats an environment.

    `readonly` is enforced by the proxy (only GET/HEAD); `confirm` is a UI-only safeguard.
    """

    OPEN = "open"
    CONFIRM = "confirm"
    READONLY = "readonly"


@dataclass
class GlobalEnvironment:
    """An environment shared by the whole organisation (dev, staging, prod...), managed by admins."""

    name: str
    description: str = ""
    console_rule: ConsoleRule = ConsoleRule.OPEN

    def __post_init__(self) -> None:
        if not NAME_PATTERN.match(self.name):
            raise InvalidEnvironment("Environment name must match [a-z0-9][a-z0-9-]{0,31}")
        if len(self.description) > MAX_DESCRIPTION:
            raise InvalidEnvironment(f"Description exceeds {MAX_DESCRIPTION} characters")
        try:
            self.console_rule = ConsoleRule(self.console_rule)
        except ValueError as e:
            raise InvalidEnvironment("console_rule must be open, confirm or readonly") from e
