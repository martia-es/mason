from dataclasses import dataclass
from datetime import date

from catalog.application.ports.outbound.api_repository import ApiQuery, ApiRepository
from catalog.application.ports.outbound.api_version_repository import ApiVersionRepository
from catalog.application.ports.outbound.dependency_repository import DependencyRepository
from catalog.application.use_cases.access import AccessPolicy
from catalog.domain.entities.api import Api, Lifecycle
from catalog.domain.entities.principal import Principal


@dataclass(frozen=True)
class MigrationItem:
    api_slug: str  # the caller's API...
    depends_on_slug: str  # ...which depends on this one
    version: str | None  # None: the whole API is deprecated or retired
    status: str  # "deprecated" | "retired"
    sunset: date | None
    successor: str | None


_PHASING_OUT = (Lifecycle.DEPRECATED, Lifecycle.RETIRED)


class ListMigrations:
    """What a team must migrate: its APIs' dependencies that are being phased out.

    Dependencies are declared per API, not per version, so every deprecated or retired version of
    a dependency is listed; the team knows which one it calls. Earliest sunset first.
    """

    def __init__(
        self,
        apis: ApiRepository,
        versions: ApiVersionRepository,
        deps: DependencyRepository,
        policy: AccessPolicy,
    ) -> None:
        self._apis = apis
        self._versions = versions
        self._deps = deps
        self._policy = policy

    def _my_apis(self, who: Principal) -> list[Api]:
        teams = self._policy.visibility(who).teams  # None: everything (admin / auth off)
        owners: list[str | None] = [None] if teams is None else [*sorted(teams)]
        found: dict[str, Api] = {}
        for owner in owners:
            offset = 0
            while True:
                page = self._apis.search(ApiQuery(owner_team_id=owner, limit=100, offset=offset))
                found.update({a.slug: a for a in page.items})
                offset += 100
                if offset >= page.total:
                    break
        return [found[k] for k in sorted(found)]

    def execute(self, who: Principal) -> list[MigrationItem]:
        see = self._policy.visibility(who)
        items: list[MigrationItem] = []
        for mine in self._my_apis(who):
            for dep in self._deps.dependencies_of(mine.slug):
                target = self._apis.get_by_slug(dep.depends_on_slug)
                if target is None or not see.can_see(target.owner_team_id, target.lifecycle):
                    continue
                if target.lifecycle in _PHASING_OUT:
                    items.append(
                        MigrationItem(
                            mine.slug, target.slug, None, target.lifecycle.value, None, None
                        )
                    )
                for v in self._versions.list(target.slug):
                    if v.lifecycle in _PHASING_OUT and see.can_see(
                        target.owner_team_id, v.lifecycle
                    ):
                        items.append(
                            MigrationItem(
                                mine.slug,
                                target.slug,
                                v.version,
                                v.lifecycle.value,
                                v.sunset,
                                v.successor,
                            )
                        )
        items.sort(
            key=lambda i: (i.sunset is None, i.sunset or date.max, i.api_slug, i.depends_on_slug)
        )
        return items
