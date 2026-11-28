from dataclasses import dataclass

from catalog.application.errors import ApiNotFound, VersionNotFound
from catalog.application.ports.outbound.api_repository import ApiRepository
from catalog.application.ports.outbound.api_version_repository import ApiVersionRepository
from catalog.domain.entities.api import Api, Lifecycle
from catalog.domain.entities.api_version import ApiVersion
from catalog.domain.services.docs import ApiDocs, build_docs


@dataclass(frozen=True)
class DocsResult:
    api: Api
    version: ApiVersion
    docs: ApiDocs


class GetApiDocs:
    """Documentation of one version, or of the latest published one when `version` is None."""

    def __init__(self, apis: ApiRepository, versions: ApiVersionRepository) -> None:
        self._apis = apis
        self._versions = versions

    def execute(self, slug: str, version: str | None = None) -> DocsResult:
        api = self._apis.get_by_slug(slug)
        if api is None:
            raise ApiNotFound(slug)
        if version is None:
            published = [v for v in self._versions.list(slug) if v.lifecycle is Lifecycle.PUBLISHED]
            if not published:
                raise VersionNotFound(f"{slug}: no published version")
            chosen = published[-1]
        else:
            found = self._versions.get(slug, version)
            if found is None:
                raise VersionNotFound(f"{slug}@{version}")
            chosen = found
        return DocsResult(api, chosen, build_docs(chosen.contract))
