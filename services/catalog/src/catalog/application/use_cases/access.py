from catalog.application.errors import ApiNotFound, Forbidden, TeamNotFound, VersionNotFound
from catalog.application.ports.outbound.api_repository import ApiRepository
from catalog.application.ports.outbound.api_version_repository import ApiVersionRepository
from catalog.application.ports.outbound.team_repository import TeamRepository
from catalog.domain.entities.api import Api
from catalog.domain.entities.api_version import ApiVersion
from catalog.domain.entities.principal import Principal
from catalog.domain.entities.team import Member, TeamRole
from catalog.domain.services.visibility import SEES_EVERYTHING, Visibility


class AccessPolicy:
    """Who may change what. With `enabled=False` (local development) everything is allowed.

    Rule: whoever belongs to an API's owner team can change it; team owners also manage the
    team's members; platform admins can do both on every team.
    """

    def __init__(
        self,
        enabled: bool,
        teams: TeamRepository,
        apis: ApiRepository,
        versions: ApiVersionRepository,
    ) -> None:
        self.enabled = enabled
        self._teams = teams
        self._apis = apis
        self._versions = versions

    # --- reading: drafts belong to their team ---

    def visibility(self, who: Principal) -> Visibility:
        if not self.enabled or who.is_admin:
            return SEES_EVERYTHING
        return Visibility(self._teams.teams_of(who.subject))

    def require_api_visible(self, who: Principal, slug: str) -> Api:
        """The API, or ApiNotFound: an invisible API is indistinguishable from a missing one."""
        api = self._apis.get_by_slug(slug)
        if api is None or not self.visibility(who).can_see(api.owner_team_id, api.lifecycle):
            raise ApiNotFound(slug)
        return api

    def require_version_visible(self, who: Principal, slug: str, version: str) -> ApiVersion:
        api = self.require_api_visible(who, slug)
        found = self._versions.get(slug, version)
        if found is None or not self.visibility(who).can_see(api.owner_team_id, found.lifecycle):
            raise VersionNotFound(f"{slug}@{version}")
        return found

    def ensure_version_visible(self, who: Principal, slug: str, version: str) -> None:
        """Like require_version_visible, without touching the database when nothing is hidden."""
        if self.visibility(who).teams is not None:
            self.require_version_visible(who, slug, version)

    # --- writing ---

    def require_admin(self, who: Principal) -> None:
        if self.enabled and not who.is_admin:
            raise Forbidden("Only platform admins can do this")

    def require_team_writer(self, who: Principal, team_slug: str) -> None:
        if not self.enabled or who.is_admin:
            return
        if self._teams.role_of(team_slug, who.subject) is None:
            raise Forbidden(f"You are not a member of team '{team_slug}'")

    def is_team_member(self, who: Principal, team_slug: str) -> bool:
        return (
            not self.enabled
            or who.is_admin
            or self._teams.role_of(team_slug, who.subject) is not None
        )

    def team_members(self, team_slug: str) -> list[Member]:
        return self._teams.members(team_slug)

    def require_team_owner(self, who: Principal, team_slug: str) -> None:
        if not self.enabled or who.is_admin:
            return
        if self._teams.role_of(team_slug, who.subject) is not TeamRole.OWNER:
            raise Forbidden(f"You are not an owner of team '{team_slug}'")

    def require_api_writer(self, who: Principal, api_slug: str) -> None:
        api = self.require_api_visible(who, api_slug)  # a hidden draft is a 404, not a 403
        self.require_team_writer(who, api.owner_team_id)

    def require_api_team_member(self, who: Principal, api_slug: str) -> Api:
        """Require membership in the owner team before exposing environment configuration."""
        api = self.require_api_visible(who, api_slug)
        self.require_team_writer(who, api.owner_team_id)
        return api

    def authorize_publish(self, who: Principal, api_slug: str, owner_team_id: str) -> None:
        """Import a contract: onto an existing API (its team decides) or as a new one."""
        existing = self._apis.get_by_slug(api_slug)
        if existing is not None:
            self.require_team_writer(who, existing.owner_team_id)
            return
        self.authorize_new_api(who, owner_team_id)

    def authorize_new_api(self, who: Principal, owner_team_id: str) -> None:
        if not self.enabled:
            return
        if self._teams.get(owner_team_id) is None:
            raise TeamNotFound(owner_team_id)
        self.require_team_writer(who, owner_team_id)
