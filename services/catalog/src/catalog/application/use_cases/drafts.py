import copy
from dataclasses import dataclass
from typing import Any

from catalog.application.errors import ApiNotFound, DraftNotFound, VersionNotFound
from catalog.application.ports.outbound.api_repository import ApiRepository
from catalog.application.ports.outbound.api_version_repository import ApiVersionRepository
from catalog.application.ports.outbound.contract_draft_repository import ContractDraftRepository
from catalog.application.ports.outbound.contract_validator import ContractValidator
from catalog.application.use_cases.versions import (
    ImportOpenApi,
    ImportOpenApiCommand,
    ImportResult,
    RecordTestEvidence,
    TestEvidenceCommand,
    TransitionVersion,
    validated_test_evidence,
)
from catalog.domain.entities.api import Lifecycle
from catalog.domain.entities.api_version import LintFinding
from catalog.domain.entities.contract_draft import ContractDraft
from catalog.domain.exceptions import InvalidDraft
from catalog.domain.services import compat, linter
from catalog.domain.services.evolution import next_version
from catalog.domain.services.hashing import contract_sha256
from catalog.domain.services.lint_policy import LintPolicies
from catalog.domain.services.semver import SemVer

# Versions consumers can rely on: the only ones worth evolving from (same rule as compat checks).
_EVOLVABLE = (Lifecycle.PUBLISHED, Lifecycle.DEPRECATED)


@dataclass(frozen=True)
class DraftAnalysis:
    """What the current contents of a draft amount to, recomputed on every read and save.

    `errors` are OpenAPI validation errors. While there are any, linting and the diff are
    skipped (they assume a valid document) and `lint_score` is None.
    """

    errors: list[str]
    lint_findings: list[LintFinding]
    lint_score: int | None
    changes: list[compat.Change]
    suggested_version: str
    # The contract differs from the base version at all, even if only in documentation (summaries,
    # descriptions…), which the compatibility diff ignores because clients cannot notice it.
    modified: bool


@dataclass(frozen=True)
class DraftView:
    draft: ContractDraft
    analysis: DraftAnalysis


class AnalyzeDraft:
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

    def execute(self, draft: ContractDraft) -> DraftAnalysis:
        base = self._versions.get(draft.api_slug, draft.base_version)
        if base is None:
            raise VersionNotFound(f"{draft.api_slug}@{draft.base_version}")
        base_semver = SemVer.parse(base.version)
        if base_semver is None:  # versions are semver-checked on import: cannot happen
            raise InvalidDraft(f"Base version '{base.version}' is not semantic versioning")
        modified = contract_sha256(draft.contract) != base.contract_sha256
        errors = self._validator.validate(draft.contract)
        if errors:
            return DraftAnalysis(errors, [], None, [], next_version(base_semver, []), modified)
        findings = linter.lint(draft.contract)
        score = linter.score(findings)
        api = self._apis.get_by_slug(draft.api_slug)
        if self._policies is not None and api is not None:
            findings, score, _ = self._policies.evaluate(api.owner_team_id, findings)
        changes = compat.diff(base.contract, draft.contract)
        suggested = next_version(base_semver, changes)
        return DraftAnalysis(errors, findings, score, changes, suggested, modified)


class CreateDraft:
    """Open a working copy of a published (or deprecated) version."""

    def __init__(
        self,
        apis: ApiRepository,
        versions: ApiVersionRepository,
        drafts: ContractDraftRepository,
        analyze: AnalyzeDraft,
    ) -> None:
        self._apis = apis
        self._versions = versions
        self._drafts = drafts
        self._analyze = analyze

    def execute(self, slug: str, base_version: str, author: str) -> DraftView:
        if self._apis.get_by_slug(slug) is None:
            raise ApiNotFound(slug)
        base = self._versions.get(slug, base_version)
        if base is None:
            raise VersionNotFound(f"{slug}@{base_version}")
        if base.lifecycle not in _EVOLVABLE:
            raise InvalidDraft(
                f"Only a published or deprecated version can be evolved; {base_version} is "
                f"'{base.lifecycle}'"
            )
        draft = ContractDraft(slug, base_version, copy.deepcopy(base.contract), author)
        self._drafts.add(draft)
        return DraftView(draft, self._analyze.execute(draft))


def _get(drafts: ContractDraftRepository, slug: str, draft_id: str) -> ContractDraft:
    draft = drafts.get(slug, draft_id)
    if draft is None:
        raise DraftNotFound(f"{slug}/{draft_id}")
    return draft


class GetDraft:
    def __init__(self, drafts: ContractDraftRepository, analyze: AnalyzeDraft) -> None:
        self._drafts = drafts
        self._analyze = analyze

    def execute(self, slug: str, draft_id: str) -> DraftView:
        draft = _get(self._drafts, slug, draft_id)
        return DraftView(draft, self._analyze.execute(draft))


class UpdateDraft:
    """Replace the contract of a draft. It is saved even when invalid: the analysis says why."""

    def __init__(self, drafts: ContractDraftRepository, analyze: AnalyzeDraft) -> None:
        self._drafts = drafts
        self._analyze = analyze

    def execute(self, slug: str, draft_id: str, contract: dict[str, Any]) -> DraftView:
        draft = _get(self._drafts, slug, draft_id)
        draft.replace_contract(contract)
        self._drafts.save(draft)
        return DraftView(draft, self._analyze.execute(draft))


class ListDrafts:
    def __init__(self, apis: ApiRepository, drafts: ContractDraftRepository) -> None:
        self._apis = apis
        self._drafts = drafts

    def execute(self, slug: str) -> list[ContractDraft]:
        if self._apis.get_by_slug(slug) is None:
            raise ApiNotFound(slug)
        return self._drafts.list(slug)


class DiscardDraft:
    def __init__(self, drafts: ContractDraftRepository) -> None:
        self._drafts = drafts

    def execute(self, slug: str, draft_id: str) -> None:
        if not self._drafts.delete(slug, draft_id):
            raise DraftNotFound(f"{slug}/{draft_id}")


class PublishDraft:
    """Turn a draft into a published, immutable version and discard the draft.

    Goes through `ImportOpenApi`, so it gets every rule an import has: OpenAPI validation,
    lint policy, semver (`info.version` must be new) and the breaking-change check.
    """

    def __init__(
        self,
        apis: ApiRepository,
        drafts: ContractDraftRepository,
        import_openapi: ImportOpenApi,
        transition: TransitionVersion,
        record_test_evidence: RecordTestEvidence,
    ) -> None:
        self._apis = apis
        self._drafts = drafts
        self._import = import_openapi
        self._transition = transition
        self._record_test_evidence = record_test_evidence

    def execute(
        self, slug: str, draft_id: str, evidence: TestEvidenceCommand
    ) -> ImportResult:
        draft = _get(self._drafts, slug, draft_id)
        api = self._apis.get_by_slug(slug)
        if api is None:
            raise ApiNotFound(slug)
        candidate_hash = contract_sha256(draft.contract)
        validated_test_evidence(draft.contract, candidate_hash, evidence)
        imported = self._import.execute(
            ImportOpenApiCommand(slug, api.owner_team_id, draft.contract)
        )
        self._record_test_evidence.execute(slug, imported.version.version, evidence)
        published = self._transition.execute(slug, imported.version.version, Lifecycle.PUBLISHED)
        self._drafts.delete(slug, draft_id)
        return ImportResult(imported.api, published, imported.api_created, imported.compatibility)
