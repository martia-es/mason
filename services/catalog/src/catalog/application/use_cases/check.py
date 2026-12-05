from dataclasses import dataclass
from typing import Any

from catalog.application.errors import ApiNotFound, VersionNotFound
from catalog.application.ports.outbound.api_repository import ApiRepository
from catalog.application.ports.outbound.api_version_repository import ApiVersionRepository
from catalog.application.ports.outbound.contract_validator import ContractValidator
from catalog.application.use_cases.versions import predecessor
from catalog.domain.entities.api_version import ApiVersion, LintFinding
from catalog.domain.services import compat, linter
from catalog.domain.services.evolution import next_version
from catalog.domain.services.hashing import contract_sha256
from catalog.domain.services.lint_policy import LintPolicies
from catalog.domain.services.semver import SemVer


@dataclass(frozen=True)
class ContractCheck:
    """What would happen if this contract were imported, without saving anything.

    `blockers` are the reasons an import (or a publish) would be refused. `identical` is True
    when the declared version already exists with exactly this contract (no drift).
    """

    version: str | None
    against: str | None
    errors: list[str]
    lint_score: int | None
    lint_findings: list[LintFinding]
    changes: list[compat.Change]
    suggested_version: str | None
    blockers: list[str]
    identical: bool


class CheckContract:
    """Dry run of an import, for CI: validation, lint policy, immutability and compatibility."""

    def __init__(
        self,
        apis: ApiRepository,
        versions: ApiVersionRepository,
        validator: ContractValidator,
        policies: LintPolicies | None = None,
    ) -> None:
        self._apis = apis
        self._versions = versions
        self._validator = validator
        self._policies = policies

    def execute(self, slug: str, contract: dict[str, Any], against: str | None) -> ContractCheck:
        api = self._apis.get_by_slug(slug)
        if api is None:
            raise ApiNotFound(slug)
        errors = self._validator.validate(contract)
        if errors:
            return ContractCheck(None, against, errors, None, [], [], None, list(errors), False)

        declared = str(contract["info"]["version"])
        semver = SemVer.parse(declared)
        blockers: list[str] = []
        if semver is None:
            blockers.append(f"info.version '{declared}' must be semantic versioning")

        existing = self._versions.get(slug, declared)
        identical = existing is not None and existing.contract_sha256 == contract_sha256(contract)
        if existing is not None and not identical:
            blockers.append(
                f"{declared} already exists with a different contract: versions are immutable, "
                "bump info.version"
            )

        base, base_semver = self._base(slug, against, existing, semver)
        changes = compat.diff(base.contract, contract) if base else []
        if (
            base is not None
            and semver is not None
            and base_semver is not None
            and base_semver < semver
            and (breaking := compat.breaking(changes))
            and not semver.allows_breaking_over(base_semver)
        ):
            blockers.append(
                f"{declared} breaks {base.version} ({len(breaking)} breaking change(s)) without a "
                "major version bump"
            )

        findings = linter.lint(contract)
        score = linter.score(findings)
        if self._policies is not None:
            findings, score, block_below = self._policies.evaluate(api.owner_team_id, findings)
            if block_below is not None and score < block_below:
                blockers.append(
                    f"Lint score {score} is below the policy threshold of {block_below} for team "
                    f"'{api.owner_team_id}'"
                )
        suggested = next_version(base_semver, changes) if base_semver else None
        return ContractCheck(
            declared,
            base.version if base else None,
            [],
            score,
            findings,
            changes,
            suggested,
            blockers,
            identical,
        )

    def _base(
        self,
        slug: str,
        against: str | None,
        existing: ApiVersion | None,
        semver: SemVer | None,
    ) -> tuple[ApiVersion | None, SemVer | None]:
        """What to compare with: the asked version; else what is published under the same
        number (drift); else the predecessor (what an import would compare with)."""
        if against is not None:
            found = self._versions.get(slug, against)
            if found is None:
                raise VersionNotFound(f"{slug}@{against}")
            return found, SemVer.parse(found.version)
        if existing is not None:
            return existing, semver
        if semver is not None:
            before = predecessor(self._versions.list(slug), semver)
            if before is not None:
                return before
        return None, None
