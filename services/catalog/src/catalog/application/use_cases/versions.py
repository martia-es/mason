from collections.abc import Callable
from dataclasses import dataclass, replace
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
from catalog.application.ports.outbound.consumer_test_case_repository import (
    ConsumerTestCaseRepository,
)
from catalog.application.ports.outbound.contract_validator import ContractValidator
from catalog.application.ports.outbound.unit_of_work import UnitOfWorkFactory
from catalog.domain.entities.api import Api, Lifecycle
from catalog.domain.entities.api_version import ApiVersion, LintFinding
from catalog.domain.exceptions import InvalidDeprecation, InvalidDraft, TestEvidenceRequired
from catalog.domain.services import compat, linter
from catalog.domain.services.hashing import contract_sha256
from catalog.domain.services.lint_policy import LintPolicies
from catalog.domain.services.operations import extract_operations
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


def validate_import_contract(
    cmd: ImportOpenApiCommand, validator: ContractValidator, policies: LintPolicies | None
) -> tuple[str, SemVer, list[LintFinding], int]:
    errors = validator.validate(cmd.contract)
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
    if policies is not None:
        findings, lint_score, block_below = policies.evaluate(cmd.owner_team_id, findings)
    if block_below is not None and lint_score < block_below:
        raise InvalidContract(
            [
                (
                    f"Lint score {lint_score} is below the organization policy threshold "
                    f"of {block_below} for team '{cmd.owner_team_id}'"
                )
            ]
        )
    return version_label, semver, findings, lint_score


class ImportOpenApi:
    """Validate -> lint -> create the API if needed -> add an unpublished version, atomically."""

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
        version_label, semver, findings, lint_score = validate_import_contract(
            cmd, self._validator, self._policies
        )
        info = cmd.contract["info"]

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


class UpdateDraftVersion:
    """Edit an unpublished version without creating a new number; invalidate its CI evidence."""

    def __init__(
        self,
        uow_factory: UnitOfWorkFactory,
        validator: ContractValidator,
        policies: LintPolicies | None = None,
    ) -> None:
        self._uow_factory = uow_factory
        self._validator = validator
        self._policies = policies

    def execute(
        self, slug: str, version: str, contract: dict[str, Any], expected_sha256: str
    ) -> ApiVersion:
        with self._uow_factory() as uow:
            api = uow.apis.get_by_slug(slug)
            if api is None:
                raise ApiNotFound(slug)
            current = uow.versions.get(slug, version)
            if current is None:
                raise VersionNotFound(f"{slug}@{version}")
            if current.lifecycle is not Lifecycle.DRAFT or api.lifecycle is Lifecycle.RETIRED:
                raise InvalidDraft("Only an unpublished draft version can be edited")
            if current.contract_sha256 != expected_sha256:
                raise InvalidDraft("The draft changed since you opened it. Reload before saving")
            label, semver, findings, score = validate_import_contract(
                ImportOpenApiCommand(slug, api.owner_team_id, contract),
                self._validator,
                self._policies,
            )
            if label != version:
                raise InvalidDraft("Keep info.version unchanged while editing this draft")
            before = predecessor(uow.versions.list(slug), semver)
            if before is not None:
                previous, previous_semver = before
                changes = compat.breaking(compat.diff(previous.contract, contract))
                if changes and not semver.allows_breaking_over(previous_semver):
                    raise BreakingChange(previous.version, version, changes)
            changed = replace(
                current,
                contract=contract,
                contract_sha256=contract_sha256(contract),
                lint_findings=findings,
                lint_score=score,
                test_evidence=None,
            )
            uow.versions.save_draft(changed, expected_sha256)
            versions = uow.versions.list(slug)
            if api.lifecycle is Lifecycle.DRAFT and versions[-1].version == version:
                api = replace(
                    api,
                    name=str(contract["info"]["title"]),
                    description=str(contract["info"].get("description", "")),
                    tags=_tag_names(contract),
                )
                uow.apis.save(api)
            uow.commit()
            return changed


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
            if target is Lifecycle.PUBLISHED and (
                found.test_evidence is None
                or found.test_evidence.get("contract_sha256") != found.contract_sha256
            ):
                raise TestEvidenceRequired(
                    "CI test evidence is required before publishing this version"
                )
            found.transition_to(target)
        self._versions.save_lifecycle(found)
        return found


@dataclass(frozen=True)
class TestEvidenceCommand:
    contract_sha256: str
    covered_operations: list[str]
    owner_tests_total: int
    owner_tests_passed: int
    consumer_tests_total: int = 0
    consumer_tests_passed: int = 0
    consumer_test_ids_sampled: list[str] | None = None
    consumer_test_ids_passed: list[str] | None = None
    consumer_sample_id: str | None = None
    commit: str = ""
    run_url: str = ""


def validated_test_evidence(
    contract: dict[str, Any], contract_hash: str, cmd: TestEvidenceCommand
) -> dict[str, Any]:
    if cmd.contract_sha256 != contract_hash:
        raise TestEvidenceRequired("CI evidence contract_sha256 does not match this version")
    expected = {f"{op.method} {op.path}" for op in extract_operations(contract)}
    supplied = cmd.covered_operations
    if len(set(supplied)) != len(supplied) or set(supplied) != expected:
        missing = sorted(expected - set(supplied))
        extra = sorted(set(supplied) - expected)
        raise TestEvidenceRequired(
            f"Every operation must be covered exactly once; missing={missing}, extra={extra}"
        )
    if cmd.owner_tests_total < len(expected) or cmd.owner_tests_passed != cmd.owner_tests_total:
        raise TestEvidenceRequired("All owner tests must pass and cover every operation")
    if (
        cmd.consumer_tests_total < 0
        or cmd.consumer_tests_passed != cmd.consumer_tests_total
        or cmd.consumer_tests_passed < 0
    ):
        raise TestEvidenceRequired("All selected consumer tests must pass")
    sampled = cmd.consumer_test_ids_sampled or []
    passed = cmd.consumer_test_ids_passed or []
    if len(set(sampled)) != len(sampled) or len(set(passed)) != len(passed):
        raise TestEvidenceRequired("Consumer test IDs must be unique")
    if len(sampled) != cmd.consumer_tests_total or set(sampled) != set(passed):
        raise TestEvidenceRequired("Every sampled consumer test must pass")
    return {
        "contract_sha256": cmd.contract_sha256,
        "covered_operations": sorted(supplied),
        "owner_tests_total": cmd.owner_tests_total,
        "owner_tests_passed": cmd.owner_tests_passed,
        "consumer_tests_total": cmd.consumer_tests_total,
        "consumer_tests_passed": cmd.consumer_tests_passed,
        "consumer_test_ids_sampled": sorted(sampled),
        "consumer_test_ids_passed": sorted(passed),
        "consumer_sample_id": cmd.consumer_sample_id,
        "commit": cmd.commit,
        "run_url": cmd.run_url,
        "recorded_at": datetime.now(UTC).isoformat(),
    }


class RecordTestEvidence:
    """Record an authenticated CI attestation for the exact contract hash."""

    def __init__(
        self, versions: ApiVersionRepository, consumer_cases: ConsumerTestCaseRepository
    ) -> None:
        self._versions = versions
        self._consumer_cases = consumer_cases

    def execute(self, slug: str, version: str, cmd: TestEvidenceCommand) -> ApiVersion:
        found = GetVersion(self._versions).execute(slug, version)
        if found.lifecycle is not Lifecycle.DRAFT:
            raise TestEvidenceRequired("CI evidence can only be recorded for a draft version")
        approved_ids = {
            case.id for case in self._consumer_cases.list_for_api(slug, approved_only=True)
        }
        sampled_ids = set(cmd.consumer_test_ids_sampled or [])
        if approved_ids and not sampled_ids:
            raise TestEvidenceRequired(
                "A consumer test sample is required because approved consumer cases exist"
            )
        if not sampled_ids.issubset(approved_ids):
            raise TestEvidenceRequired("Sampled consumer tests must be approved cases of this API")
        if sampled_ids and not cmd.consumer_sample_id:
            raise TestEvidenceRequired("The CI report must reference the sample returned by Mason")
        evidence = validated_test_evidence(found.contract, found.contract_sha256, cmd)
        if sampled_ids and not self._consumer_cases.consume_sample(
            cmd.consumer_sample_id or "",
            slug,
            version,
            found.contract_sha256,
            list(sampled_ids),
        ):
            raise TestEvidenceRequired(
                "Consumer sample is unknown, already used, or does not match"
            )
        found.test_evidence = evidence
        self._versions.save_test_evidence(found)
        return found


class CompareVersions:
    """What changes for clients going from one version to another."""

    def __init__(self, versions: ApiVersionRepository) -> None:
        self._versions = versions

    def execute(self, slug: str, old: str, new: str) -> list[compat.Change]:
        a = GetVersion(self._versions).execute(slug, old)
        b = GetVersion(self._versions).execute(slug, new)
        return compat.diff(a.contract, b.contract)
