from catalog.application.errors import ApiNotFound, DependencyNotFound
from catalog.application.ports.outbound.api_repository import ApiRepository
from catalog.application.ports.outbound.dependency_repository import DependencyRepository
from catalog.application.use_cases.access import AccessPolicy
from catalog.domain.entities.dependency import Dependency
from catalog.domain.entities.principal import Principal


class PutDependency:
    def __init__(
        self, apis: ApiRepository, deps: DependencyRepository, policy: AccessPolicy
    ) -> None:
        self._apis = apis
        self._deps = deps
        self._policy = policy

    def execute(self, who: Principal, slug: str, target: str, note: str = "") -> Dependency:
        self._policy.require_api_writer(who, slug)  # the dependent API's team declares it
        self._policy.require_api_visible(who, target)  # ...on something it is allowed to see
        dep = Dependency(slug, target, note)
        self._deps.put(dep)
        return dep


class DeleteDependency:
    def __init__(self, deps: DependencyRepository, policy: AccessPolicy) -> None:
        self._deps = deps
        self._policy = policy

    def execute(self, who: Principal, slug: str, target: str) -> None:
        self._policy.require_api_writer(who, slug)
        if not self._deps.delete(slug, target):
            raise DependencyNotFound(f"{slug} -> {target}")


class ListDependencies:
    """What an API depends on, and who depends on it. Hidden (draft) APIs are left out."""

    def __init__(
        self, apis: ApiRepository, deps: DependencyRepository, policy: AccessPolicy
    ) -> None:
        self._apis = apis
        self._deps = deps
        self._policy = policy

    def _visible(self, who: Principal, slugs: list[str]) -> set[str]:
        see = self._policy.visibility(who)
        out = set()
        for slug in slugs:
            api = self._apis.get_by_slug(slug)
            if api is not None and see.can_see(api.owner_team_id, api.lifecycle):
                out.add(slug)
        return out

    def dependencies(self, who: Principal, slug: str) -> list[Dependency]:
        self._policy.require_api_visible(who, slug)
        found = self._deps.dependencies_of(slug)
        ok = self._visible(who, [d.depends_on_slug for d in found])
        return [d for d in found if d.depends_on_slug in ok]

    def dependents(self, who: Principal, slug: str) -> list[Dependency]:
        self._policy.require_api_visible(who, slug)
        found = self._deps.dependents_of(slug)
        ok = self._visible(who, [d.api_slug for d in found])
        return [d for d in found if d.api_slug in ok]


__all__ = ["ApiNotFound", "DeleteDependency", "ListDependencies", "PutDependency"]
