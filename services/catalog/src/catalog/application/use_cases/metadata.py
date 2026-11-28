from dataclasses import dataclass

from catalog.application.ports.outbound.api_repository import ApiRepository
from catalog.application.use_cases.access import AccessPolicy
from catalog.domain.entities.api import Api
from catalog.domain.entities.principal import Principal


@dataclass(frozen=True)
class UpdateApiCommand:
    name: str | None = None
    description: str | None = None
    tags: list[str] | None = None
    repo_url: str | None = None
    clear_repo: bool = False


class UpdateApi:
    """Descriptive metadata only: slug, owner team and lifecycle have their own rules."""

    def __init__(self, apis: ApiRepository, policy: AccessPolicy) -> None:
        self._apis = apis
        self._policy = policy

    def execute(self, who: Principal, slug: str, cmd: UpdateApiCommand) -> Api:
        api = self._policy.require_api_visible(who, slug)
        self._policy.require_team_writer(who, api.owner_team_id)
        api.update(
            name=cmd.name,
            description=cmd.description,
            tags=cmd.tags,
            repo_url=cmd.repo_url,
            clear_repo=cmd.clear_repo,
        )
        self._apis.save(api)
        return api
