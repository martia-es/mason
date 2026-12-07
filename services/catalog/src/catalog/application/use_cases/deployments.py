from dataclasses import dataclass

from catalog.application.errors import (
    ApiNotFound,
    EnvironmentNotFound,
    PromotionRefused,
    VersionNotFound,
)
from catalog.application.ports.outbound.api_repository import ApiRepository
from catalog.application.ports.outbound.api_version_repository import ApiVersionRepository
from catalog.application.ports.outbound.audit_log import AuditLog
from catalog.application.ports.outbound.deployment_repository import DeploymentRepository
from catalog.application.ports.outbound.global_environment_repository import (
    GlobalEnvironmentRepository,
)
from catalog.domain.entities.api import Lifecycle
from catalog.domain.entities.audit_event import AuditEvent
from catalog.domain.entities.deployment import Deployment


@dataclass(frozen=True)
class Promotion:
    deployment: Deployment
    changed: bool  # False when that version was already the one in force
    previous: str | None


class PromoteVersion:
    """Make `version` the contract in force in `environment`, if the environment's rules allow it.

    Rules (set per global environment): `requires_published` and `requires_deployed_in`.
    A retired version is never deployable. Going back to an older version is a promotion too.
    """

    def __init__(
        self,
        apis: ApiRepository,
        versions: ApiVersionRepository,
        environments: GlobalEnvironmentRepository,
        deployments: DeploymentRepository,
        audit: AuditLog,
    ) -> None:
        self._apis = apis
        self._versions = versions
        self._environments = environments
        self._deployments = deployments
        self._audit = audit

    def execute(self, slug: str, environment: str, version: str, by: str) -> Promotion:
        if self._apis.get_by_slug(slug) is None:
            raise ApiNotFound(slug)
        env = self._environments.get(environment)
        if env is None:
            raise EnvironmentNotFound(environment)
        found = self._versions.get(slug, version)
        if found is None:
            raise VersionNotFound(f"{slug}@{version}")
        if found.lifecycle is Lifecycle.RETIRED:
            raise PromotionRefused(f"{version} is retired and cannot be deployed")
        if env.requires_published and found.lifecycle not in (
            Lifecycle.PUBLISHED,
            Lifecycle.DEPRECATED,
        ):
            raise PromotionRefused(
                f"'{environment}' only accepts published versions; {version} is '{found.lifecycle}'"
            )
        source = env.requires_deployed_in
        if source is not None and not self._deployments.was_deployed(slug, source, version):
            raise PromotionRefused(
                f"{version} must be deployed in '{source}' before '{environment}'"
            )
        current = self._deployments.current(slug, environment)
        if current is not None and current.version == version:
            return Promotion(current, False, current.version)
        deployment = Deployment(slug, environment, version, by)
        self._deployments.add(deployment)
        previous = current.version if current else None
        self._audit.record(
            AuditEvent(
                "deployment.promote",
                "ok",
                by,
                api_slug=slug,
                version=version,
                environment=environment,
                detail=f"previous={previous}",
            )
        )
        return Promotion(deployment, True, previous)


class ListDeployments:
    def __init__(self, apis: ApiRepository, deployments: DeploymentRepository) -> None:
        self._apis = apis
        self._deployments = deployments

    def current(self, slug: str) -> list[Deployment]:
        if self._apis.get_by_slug(slug) is None:
            raise ApiNotFound(slug)
        return self._deployments.list_current(slug)

    def history(self, slug: str, environment: str) -> list[Deployment]:
        if self._apis.get_by_slug(slug) is None:
            raise ApiNotFound(slug)
        return self._deployments.history(slug, environment)
