import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from catalog.application.errors import (
    ExampleSetConflict,
    ExampleSetNotFound,
    ExampleSetsNotAllowed,
)
from catalog.application.ports.outbound.api_version_repository import ApiVersionRepository
from catalog.application.ports.outbound.example_set_repository import ExampleSetRepository
from catalog.application.ports.outbound.global_environment_repository import (
    GlobalEnvironmentRepository,
)
from catalog.application.use_cases.access import AccessPolicy
from catalog.domain.entities.example_set import ExampleSet
from catalog.domain.entities.principal import Principal
from catalog.domain.exceptions import InvalidExampleSet
from catalog.domain.services.operations import extract_operations


@dataclass(frozen=True)
class ExampleSetInput:
    environment: str
    method: str
    path: str
    name: str
    description: str = ""
    path_params: dict[str, str] | None = None
    query: dict[str, str] | None = None
    headers: dict[str, str] | None = None
    body: Any = None


class ExampleSets:
    """Example request data for the test console.

    Every viewer of the API reads them; only its owner team writes them; and they exist only in
    environments an admin marked `allows_example_sets` (never production). Turning the switch off
    hides the sets of that environment at once, without deleting them.
    """

    def __init__(
        self,
        sets: ExampleSetRepository,
        versions: ApiVersionRepository,
        globals_: GlobalEnvironmentRepository,
        access: AccessPolicy,
    ) -> None:
        self._sets, self._versions, self._globals, self._access = sets, versions, globals_, access

    def _allowed(self) -> set[str]:
        return {e.name for e in self._globals.list() if e.allows_example_sets}

    def list(
        self,
        who: Principal,
        slug: str,
        environment: str | None = None,
        method: str | None = None,
        path: str | None = None,
    ) -> list[ExampleSet]:
        self._access.require_api_visible(who, slug)
        allowed = self._allowed()
        return [
            e
            for e in self._sets.list_for_api(slug)
            if e.environment in allowed
            and (environment is None or e.environment == environment)
            and (method is None or e.method == method.upper())
            and (path is None or e.path == path)
        ]

    def create(self, who: Principal, slug: str, data: ExampleSetInput) -> ExampleSet:
        self._access.require_api_writer(who, slug)
        return self._save(who, slug, str(uuid.uuid4()), data)

    def update(self, who: Principal, slug: str, set_id: str, data: ExampleSetInput) -> ExampleSet:
        self._access.require_api_writer(who, slug)
        self._existing(slug, set_id)
        return self._save(who, slug, set_id, data)

    def delete(self, who: Principal, slug: str, set_id: str) -> None:
        self._access.require_api_writer(who, slug)
        self._existing(slug, set_id)
        self._sets.delete(set_id)

    def _existing(self, slug: str, set_id: str) -> ExampleSet:
        found = self._sets.get(set_id)
        if found is None or found.api_slug != slug:
            raise ExampleSetNotFound(set_id)
        return found

    def _save(self, who: Principal, slug: str, set_id: str, data: ExampleSetInput) -> ExampleSet:
        example = ExampleSet(
            id=set_id,
            api_slug=slug,
            environment=data.environment,
            method=data.method,
            path=data.path,
            name=data.name,
            description=data.description,
            path_params=data.path_params or {},
            query=data.query or {},
            headers=data.headers or {},
            body=data.body,
            updated_by=who.name or who.email or who.subject,
            updated_at=datetime.now(UTC),
        )
        if example.environment not in self._allowed():
            raise ExampleSetsNotAllowed(example.environment)
        operations = {
            (op.method, op.path)
            for v in self._versions.list(slug)
            for op in extract_operations(v.contract)
        }
        if (example.method, example.path) not in operations:
            raise InvalidExampleSet("The method and path must exist in a version of the API")
        clash = any(
            e.id != set_id
            and (e.environment, e.method, e.path, e.name.lower())
            == (example.environment, example.method, example.path, example.name.lower())
            for e in self._sets.list_for_api(slug)
        )
        if clash:
            raise ExampleSetConflict(example.name)
        self._sets.put(example)
        return example
