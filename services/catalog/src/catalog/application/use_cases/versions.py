from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, date, datetime
from typing import Any

from catalog.application.errors import (
    ApiNotFound,
    BreakingChange,
    InvalidContract,
    VersionAlreadyExists,
    VersionNotFound,
)
from catalog.application.ports.outbound.api_repository import ApiRepository
from catalog.application.ports.outbound.api_version_repository import ApiVersionRepository
from catalog.application.ports.outbound.contract_validator import ContractValidator
from catalog.application.ports.outbound.unit_of_work import UnitOfWorkFactory
from catalog.domain.entities.api import Api, Lifecycle
from catalog.domain.entities.api_version import ApiVersion
from catalog.domain.exceptions import InvalidDeprecation
from catalog.domain.services import compat, linter
from catalog.domain.services.hashing import contract_sha256
from catalog.domain.services.lint_policy import LintPolicies
from catalog.domain.services.semver import SemVer


@dataclass(frozen=True)
class ImportOpenApiCommand:
    slug: str
    owner_team_id: str
    contract: dict[str, Any]


@dataclass(frozen=True)
class Compatibility:
    """How the new version relates to the one it succeeds (None when it is the first)."""

    against: str
    changes: list[compat.Change]


@dataclass(frozen=True)
class ImportResult:
    api: Api
    version: ApiVersion
    api_created: bool
    compatibility: Compatibility | None = None


def predecessor(existing: list[ApiVersion], new: SemVer) -> tuple[ApiVersion, SemVer] | None:
    """The highest version below `new` that consumers can rely on (published or deprecated)."""
    candidates: list[tuple[SemVer, ApiVersion]] = []
    for v in existing:
        parsed = SemVer.parse(v.version)
        if (
            parsed is not None
            and parsed < new
            and v.lifecycle
            in (
                Lifecycle.PUBLISHED,
                Lifecycle.DEPRECATED,
            )
        ):
            candidates.append((parsed, v))
    if not candidates:
        return None
    best = max(candidates, key=lambda pair: pair[0])
    return best[1], best[0]


class ImportOpenApi:
    """Validate -> lint -> create the API if needed -> add an immutable version, atomically."""

    def __init__(
        self,
        uow_factory: UnitOfWorkFactory,
        validator: ContractValidator,
        policies: LintPolicies | None = None,
    ) -> None:
        self._uow_factory = uow_factory
        self._validator = validator
        self._policies = policies

    def execute(self, cmd: ImportOpenApiCommand) -> ImportResult:
        errors = self._validator.validate(cmd.contract)
        if errors:
            raise InvalidContract(errors)
        info = cmd.contract["info"]
        version_label = str(info["version"])
        semver = SemVer.parse(version_label)
        if semver is None:
            raise InvalidContract(
                [f"info.version '{version_label}' must be semantic versioning (MAJOR.MINOR.PATCH)"]
            )
        findings = linter.lint(cmd.contract)
        lint_score = linter.score(findings)
        block_below: int | None = None
        if self._policies is not None:
            findings, lint_score, block_below = self._policies.evaluate(cmd.owner_team_id, findings)
        if block_below is not None and lint_score < block_below:
            raise InvalidContract(
                [
                    (
                        f"Lint score {lint_score} is below the organization policy threshold "
                        f"of {block_below} for team '{cmd.owner_team_id}'"
                    )
                ]
            )

        with self._uow_factory() as uow:
            if uow.versions.get(cmd.slug, version_label):
                raise VersionAlreadyExists(f"{cmd.slug}@{version_label}")

            compatibility: Compatibility | None = None
            before = predecessor(uow.versions.list(cmd.slug), semver)
            if before is not None:
                previous, previous_semver = before
                changes = compat.diff(previous.contract, cmd.contract)
                if compat.breaking(changes) and not semver.allows_breaking_over(previous_semver):
                    raise BreakingChange(previous.version, version_label, compat.breaking(changes))
                compatibility = Compatibility(previous.version, changes)

            api = uow.apis.get_by_slug(cmd.slug)
            created = api is None
            if api is None:
                api = Api(
                    slug=cmd.slug,
                    name=str(info["title"]),
                    owner_team_id=cmd.owner_team_id,
                    description=str(info.get("description", "")),
                    tags=_tag_names(cmd.contract),
                )
                uow.apis.add(api)

            version = ApiVersion(
                api_slug=cmd.slug,
                version=version_label,
                contract=cmd.contract,
                contract_sha256=contract_sha256(cmd.contract),
                lint_findings=findings,
                lint_score=lint_score,
            )
            uow.versions.add(version)
            uow.commit()
        return ImportResult(api, version, created, compatibility)


def _tag_names(contract: dict[str, Any]) -> list[str]:
    names = [t["name"] for t in contract.get("tags") or [] if isinstance(t, dict) and t.get("name")]
    return sorted({str(n) for n in names})


class ListVersions:
    def __init__(self, apis: ApiRepository, versions: ApiVersionRepository) -> None:
        self._apis = apis
        self._versions = versions

    def execute(self, slug: str) -> list[ApiVersion]:
        if self._apis.get_by_slug(slug) is None:
            raise ApiNotFound(slug)
        return self._versions.list(slug)


class GetVersion:
    def __init__(self, versions: ApiVersionRepository) -> None:
        self._versions = versions

    def execute(self, slug: str, version: str) -> ApiVersion:
        found = self._versions.get(slug, version)
        if found is None:
            raise VersionNotFound(f"{slug}@{version}")
        return found


def _today() -> date:
    return datetime.now(UTC).date()


@dataclass(frozen=True)
class TransitionOptions:
    sunset: date | None = None  # only when deprecating
    successor: str | None = None  # only when deprecating
    force: bool = False  # only when retiring before the sunset date


class TransitionVersion:
    def __init__(self, versions: ApiVersionRepository, today: Callable[[], date] = _today) -> None:
        self._versions = versions
        self._today = today

    def execute(
        self,
        slug: str,
        version: str,
        target: Lifecycle,
        options: TransitionOptions = TransitionOptions(),
    ) -> ApiVersion:
        found = GetVersion(self._versions).execute(slug, version)
        if target is not Lifecycle.DEPRECATED and (options.sunset or options.successor):
            raise InvalidDeprecation("sunset and successor only apply when deprecating")
        if target is not Lifecycle.RETIRED and options.force:
            raise InvalidDeprecation("force only applies when retiring")
        if target is Lifecycle.DEPRECATED:
            if options.successor is not None:
                nxt = self._versions.get(slug, options.successor)
                if nxt is None:
                    raise InvalidDeprecation(f"Successor '{options.successor}' does not exist")
                if nxt.lifecycle is not Lifecycle.PUBLISHED:
                    raise InvalidDeprecation(f"Successor '{options.successor}' is not published")
            found.deprecate(today=self._today(), sunset=options.sunset, successor=options.successor)
        elif target is Lifecycle.RETIRED:
            found.retire(today=self._today(), force=options.force)
        else:
            found.transition_to(target)
        self._versions.save_lifecycle(found)
        return found


class CompareVersions:
    """What changes for clients going from one version to another."""

    def __init__(self, versions: ApiVersionRepository) -> None:
        self._versions = versions

    def execute(self, slug: str, old: str, new: str) -> list[compat.Change]:
        a = GetVersion(self._versions).execute(slug, old)
        b = GetVersion(self._versions).execute(slug, new)
        return compat.diff(a.contract, b.contract)
