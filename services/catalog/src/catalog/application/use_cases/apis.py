from dataclasses import dataclass, field
from datetime import UTC, datetime

from catalog.application.errors import ApiAlreadyExists, ApiNotFound
from catalog.application.ports.outbound.api_repository import ApiPage, ApiQuery, ApiRepository
from catalog.application.ports.outbound.api_version_repository import ApiVersionRepository
from catalog.application.ports.outbound.audit_log import AuditLog
from catalog.application.use_cases.access import AccessPolicy
from catalog.domain.entities.api import Api, Lifecycle
from catalog.domain.entities.audit_event import AuditEvent
from catalog.domain.entities.principal import Principal
from catalog.domain.exceptions import InvalidLifecycleTransition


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
        if self._repo.get_by_slug(cmd.slug, include_deleted=True):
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
    def __init__(self, repo: ApiRepository, versions: ApiVersionRepository) -> None:
        self._repo = repo
        self._versions = versions

    def execute(self, slug: str, target: Lifecycle) -> Api:
        api = GetApi(self._repo).execute(slug)
        if target is Lifecycle.PUBLISHED and not any(
            v.lifecycle is Lifecycle.PUBLISHED for v in self._versions.list(slug)
        ):
            raise InvalidLifecycleTransition(
                "Publish a version first: an API with no published version has nothing to offer"
            )
        api.transition_to(target)
        self._repo.save(api)
        return api


class DeleteApi:
    """Soft delete: the API and its versions disappear from every listing, search and
    the console, but nothing is destroyed and the slug stays reserved. Restorable and audited."""

    def __init__(self, repo: ApiRepository, audit: AuditLog, policy: AccessPolicy) -> None:
        self._repo = repo
        self._audit = audit
        self._policy = policy

    def execute(self, who: Principal, slug: str) -> Api:
        self._policy.require_api_writer(who, slug)
        api = GetApi(self._repo).execute(slug)
        api.soft_delete(by=who.subject, at=datetime.now(UTC))
        self._repo.save(api)
        self._audit.record(
            AuditEvent(
                "api.delete", "ok", who.subject, api_slug=slug, detail=f"lifecycle={api.lifecycle}"
            )
        )
        return api


class RestoreApi:
    def __init__(self, repo: ApiRepository, audit: AuditLog, policy: AccessPolicy) -> None:
        self._repo = repo
        self._audit = audit
        self._policy = policy

    def execute(self, who: Principal, slug: str) -> Api:
        api = self._repo.get_by_slug(slug, include_deleted=True)
        if (
            api is None
            or not api.is_deleted
            or not self._policy.visibility(who).can_see(api.owner_team_id, api.lifecycle)
        ):
            raise ApiNotFound(slug)
        self._policy.require_team_writer(who, api.owner_team_id)
        api.restore()
        self._repo.save(api)
        self._audit.record(AuditEvent("api.restore", "ok", who.subject, api_slug=slug))
        return api
