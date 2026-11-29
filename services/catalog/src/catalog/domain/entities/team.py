import re
from dataclasses import dataclass
from enum import StrEnum

from catalog.domain.exceptions import DomainError

_SLUG = re.compile(r"^[a-z0-9][a-z0-9-]{0,98}[a-z0-9]$|^[a-z0-9]$")


class InvalidTeam(DomainError):
    pass


class TeamRole(StrEnum):
    OWNER = "owner"  # manages members and the team's APIs
    MEMBER = "member"  # manages the team's APIs


@dataclass(frozen=True)
class User:
    """Someone who has signed in to Mason at least once (so they can be added to a team)."""

    subject: str
    email: str
    name: str


@dataclass(frozen=True)
class Team:
    slug: str
    name: str

    def __post_init__(self) -> None:
        if not _SLUG.match(self.slug):
            raise InvalidTeam("Team slug must be lowercase letters, digits and hyphens")
        if not self.name.strip():
            raise InvalidTeam("Team name is required")


@dataclass(frozen=True)
class Member:
    team_slug: str
    subject: str
    role: TeamRole
    email: str = ""
    name: str = ""
