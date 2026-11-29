from catalog.application.errors import LastOwner, TeamAlreadyExists, TeamNotFound
from catalog.application.ports.outbound.team_repository import TeamRepository
from catalog.application.use_cases.access import AccessPolicy
from catalog.domain.entities.principal import Principal
from catalog.domain.entities.team import Member, Team, TeamRole, User


class CreateTeam:
    def __init__(self, teams: TeamRepository) -> None:
        self._teams = teams

    def execute(self, who: Principal, slug: str, name: str) -> Team:
        team = Team(slug, name)
        self._teams.touch_user(who)
        self._teams.add(team, who)  # raises TeamAlreadyExists
        return team


class GetTeam:
    def __init__(self, teams: TeamRepository) -> None:
        self._teams = teams

    def execute(self, slug: str) -> Team:
        team = self._teams.get(slug)
        if team is None:
            raise TeamNotFound(slug)
        return team


class ListTeams:
    def __init__(self, teams: TeamRepository) -> None:
        self._teams = teams

    def execute(self) -> list[Team]:
        return self._teams.list_all()


class ListUsers:
    """The people a team owner can pick when adding a member: anyone who has signed in once."""

    def __init__(self, teams: TeamRepository) -> None:
        self._teams = teams

    def execute(self, query: str = "", limit: int = 50) -> list[User]:
        return self._teams.list_users(query, limit)


class ListMembers:
    def __init__(self, teams: TeamRepository) -> None:
        self._teams = teams

    def execute(self, slug: str) -> list[Member]:
        GetTeam(self._teams).execute(slug)
        return self._teams.members(slug)


class SetMember:
    def __init__(self, teams: TeamRepository, policy: AccessPolicy) -> None:
        self._teams = teams
        self._policy = policy

    def execute(self, who: Principal, slug: str, subject: str, role: TeamRole) -> None:
        GetTeam(self._teams).execute(slug)
        self._policy.require_team_owner(who, slug)
        current = self._teams.role_of(slug, subject)
        if (
            current is TeamRole.OWNER
            and role is not TeamRole.OWNER
            and self._teams.owner_count(slug) <= 1
        ):
            raise LastOwner(slug)
        self._teams.set_member(slug, subject, role)  # raises UserUnknown


class RemoveMember:
    def __init__(self, teams: TeamRepository, policy: AccessPolicy) -> None:
        self._teams = teams
        self._policy = policy

    def execute(self, who: Principal, slug: str, subject: str) -> bool:
        GetTeam(self._teams).execute(slug)
        # Anyone may leave a team; removing someone else needs an owner.
        if subject != who.subject:
            self._policy.require_team_owner(who, slug)
        if self._teams.role_of(slug, subject) is TeamRole.OWNER and (
            self._teams.owner_count(slug) <= 1
        ):
            raise LastOwner(slug)
        return self._teams.remove_member(slug, subject)


class RecordSignIn:
    def __init__(self, teams: TeamRepository) -> None:
        self._teams = teams

    def execute(self, who: Principal) -> None:
        self._teams.touch_user(who)


__all__ = [
    "CreateTeam",
    "GetTeam",
    "ListMembers",
    "ListTeams",
    "RecordSignIn",
    "RemoveMember",
    "SetMember",
    "TeamAlreadyExists",
]
