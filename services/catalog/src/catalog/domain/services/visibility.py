from dataclasses import dataclass

from catalog.domain.entities.api import Lifecycle


@dataclass(frozen=True)
class Visibility:
    """Unpublished (`draft`) work is visible only to the owner team.

    `teams=None` means no restriction: authentication is off, or the caller is a platform admin.
    """

    teams: frozenset[str] | None = None

    def can_see(self, owner_team_id: str, lifecycle: Lifecycle) -> bool:
        return lifecycle is not Lifecycle.DRAFT or self.teams is None or owner_team_id in self.teams


SEES_EVERYTHING = Visibility()
