from dataclasses import dataclass, field

from catalog.application.errors import ApiAlreadyExists, ApiNotFound
from catalog.application.ports.outbound.api_repository import ApiPage, ApiQuery, ApiRepository
from catalog.domain.entities.api import Api, Lifecycle


@dataclass(frozen=True)
class RegisterApiCommand:
    slug: str
    name: str
    owner_team_id: str
    description: str = ""
    tags: list[str] = field(default_factory=list)


class RegisterApi:
    def __init__(self, repo: ApiRepository) -> None:
        self._repo = repo

    def execute(self, cmd: RegisterApiCommand) -> Api:
        if self._repo.get_by_slug(cmd.slug):
            raise ApiAlreadyExists(cmd.slug)
        api = Api(
            slug=cmd.slug,
            name=cmd.name,
            owner_team_id=cmd.owner_team_id,
            description=cmd.description,
            tags=cmd.tags,
        )
        self._repo.add(api)
        return api


class GetApi:
    def __init__(self, repo: ApiRepository) -> None:
        self._repo = repo

    def execute(self, slug: str) -> Api:
        api = self._repo.get_by_slug(slug)
        if api is None:
            raise ApiNotFound(slug)
        return api


class SearchApis:
    def __init__(self, repo: ApiRepository) -> None:
        self._repo = repo

    def execute(self, query: ApiQuery) -> ApiPage:
        return self._repo.search(query)


class TransitionApi:
    def __init__(self, repo: ApiRepository) -> None:
        self._repo = repo

    def execute(self, slug: str, target: Lifecycle) -> Api:
        api = GetApi(self._repo).execute(slug)
        api.transition_to(target)
        self._repo.save(api)
        return api
