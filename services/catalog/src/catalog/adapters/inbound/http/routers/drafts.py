from datetime import datetime
from typing import Annotated, Any, Self

import yaml
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, Field, model_validator

from catalog.adapters.inbound.http.dependencies import current_principal
from catalog.adapters.inbound.http.dependencies import use_cases as _c
from catalog.adapters.inbound.http.routers.versions import breaking_conflict, import_response
from catalog.adapters.inbound.http.schemas import (
    ChangeResponse,
    ImportResponse,
    LintFindingResponse,
    TestEvidenceRequest,
)
from catalog.application.errors import (
    ApiNotFound,
    BreakingChange,
    DraftNotFound,
    InvalidContract,
    VersionAlreadyExists,
    VersionNotFound,
)
from catalog.application.use_cases.check import ContractCheck
from catalog.application.use_cases.drafts import DraftView
from catalog.application.use_cases.versions import TestEvidenceCommand
from catalog.domain.entities.contract_draft import ContractDraft
from catalog.domain.entities.principal import Principal
from catalog.domain.exceptions import DomainError, InvalidDraft
from catalog.domain.services.compat import Severity
from catalog.domain.services.hashing import contract_sha256

router = APIRouter(tags=["drafts"])
Who = Annotated[Principal, Depends(current_principal)]


class DraftCreate(BaseModel):
    base_version: str = Field(min_length=1, max_length=100)


class DraftUpdate(BaseModel):
    contract: dict[str, Any] | None = None
    contract_yaml: str | None = None

    @model_validator(mode="after")
    def exactly_one_source(self) -> Self:
        if (self.contract is None) == (self.contract_yaml is None):
            raise ValueError("Provide exactly one of 'contract' or 'contract_yaml'")
        return self


class CheckRequest(DraftUpdate):
    against: str | None = Field(
        default=None,
        max_length=100,
        description="Version to compare with. Default: the same version if it exists, else the "
        "highest published one below it.",
    )


class CheckResponse(BaseModel):
    version: str | None
    against: str | None
    identical: bool  # the declared version exists with exactly this contract: no drift
    blockers: list[str]  # why an import would be refused; empty = it would be accepted
    errors: list[str]
    lint_score: int | None
    lint_findings: list[LintFindingResponse]
    breaking: int
    warnings: int
    changes: list[ChangeResponse]
    suggested_version: str | None

    @classmethod
    def from_domain(cls, r: ContractCheck) -> "CheckResponse":
        return cls(
            version=r.version,
            against=r.against,
            identical=r.identical,
            blockers=r.blockers,
            errors=r.errors,
            lint_score=r.lint_score,
            lint_findings=[
                LintFindingResponse(
                    rule=f.rule, severity=f.severity, location=f.location, message=f.message
                )
                for f in r.lint_findings
            ],
            breaking=sum(c.severity is Severity.BREAKING for c in r.changes),
            warnings=sum(c.severity is Severity.WARNING for c in r.changes),
            changes=[
                ChangeResponse(
                    rule=c.rule, severity=c.severity.value, location=c.location, message=c.message
                )
                for c in r.changes
            ],
            suggested_version=r.suggested_version,
        )


class DraftSummary(BaseModel):
    id: str
    base_version: str
    author: str
    created_at: datetime
    updated_at: datetime

    @classmethod
    def from_domain(cls, d: ContractDraft) -> "DraftSummary":
        return cls(
            id=d.id,
            base_version=d.base_version,
            author=d.author,
            created_at=d.created_at,
            updated_at=d.updated_at,
        )


class DraftAnalysisResponse(BaseModel):
    errors: list[str]
    lint_score: int | None
    lint_findings: list[LintFindingResponse]
    breaking: int
    warnings: int
    changes: list[ChangeResponse]
    suggested_version: str
    modified: bool  # differs from the base version, even if only in documentation


class DraftDetail(DraftSummary):
    contract: dict[str, Any]
    contract_sha256: str
    analysis: DraftAnalysisResponse

    @classmethod
    def from_view(cls, view: DraftView) -> "DraftDetail":
        a = view.analysis
        return cls(
            **DraftSummary.from_domain(view.draft).model_dump(),
            contract=view.draft.contract,
            contract_sha256=contract_sha256(view.draft.contract),
            analysis=DraftAnalysisResponse(
                errors=a.errors,
                lint_score=a.lint_score,
                lint_findings=[
                    LintFindingResponse(
                        rule=f.rule, severity=f.severity, location=f.location, message=f.message
                    )
                    for f in a.lint_findings
                ],
                breaking=sum(c.severity is Severity.BREAKING for c in a.changes),
                warnings=sum(c.severity is Severity.WARNING for c in a.changes),
                changes=[
                    ChangeResponse(
                        rule=c.rule,
                        severity=c.severity.value,
                        location=c.location,
                        message=c.message,
                    )
                    for c in a.changes
                ],
                suggested_version=a.suggested_version,
                modified=a.modified,
            ),
        )


def _contract(body: DraftUpdate) -> dict[str, Any]:
    if body.contract is not None:
        return body.contract
    try:
        parsed = yaml.safe_load(body.contract_yaml or "")
    except yaml.YAMLError as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, {"errors": [str(e)]}) from e
    if not isinstance(parsed, dict):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, {"errors": ["contract_yaml must be a mapping"]}
        )
    return parsed


_NOT_FOUND = HTTPException(status.HTTP_404_NOT_FOUND, "Draft not found")


@router.post("/apis/{slug}/drafts", status_code=status.HTTP_201_CREATED, response_model=DraftDetail)
def create_draft(slug: str, body: DraftCreate, request: Request, who: Who) -> DraftDetail:
    """Open an editable working copy of a published version, to evolve its contract."""
    try:
        _c(request).access.require_api_writer(who, slug)
        view = _c(request).create_draft.execute(slug, body.base_version, who.subject)
    except (ApiNotFound, VersionNotFound) as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Version not found") from e
    except InvalidDraft as e:
        raise HTTPException(status.HTTP_409_CONFLICT, str(e)) from e
    return DraftDetail.from_view(view)


@router.get("/apis/{slug}/drafts", response_model=list[DraftSummary])
def list_drafts(slug: str, request: Request, who: Who) -> list[DraftSummary]:
    try:
        _c(request).access.require_api_writer(who, slug)
        return [DraftSummary.from_domain(d) for d in _c(request).list_drafts.execute(slug)]
    except ApiNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "API not found") from e


@router.get("/apis/{slug}/drafts/{draft_id}", response_model=DraftDetail)
def get_draft(slug: str, draft_id: str, request: Request, who: Who) -> DraftDetail:
    """The draft plus its analysis: validation, lint, diff against the base version, next semver."""
    try:
        _c(request).access.require_api_writer(who, slug)
        return DraftDetail.from_view(_c(request).get_draft.execute(slug, draft_id))
    except (ApiNotFound, DraftNotFound) as e:
        raise _NOT_FOUND from e


@router.put("/apis/{slug}/drafts/{draft_id}", response_model=DraftDetail)
def update_draft(
    slug: str, draft_id: str, body: DraftUpdate, request: Request, who: Who
) -> DraftDetail:
    """Save a new version of the draft's contract. It is saved even if invalid (see `errors`)."""
    contract = _contract(body)
    try:
        _c(request).access.require_api_writer(who, slug)
        view = _c(request).update_draft.execute(slug, draft_id, contract)
    except (ApiNotFound, DraftNotFound) as e:
        raise _NOT_FOUND from e
    return DraftDetail.from_view(view)


@router.delete("/apis/{slug}/drafts/{draft_id}", status_code=status.HTTP_204_NO_CONTENT)
def discard_draft(slug: str, draft_id: str, request: Request, who: Who) -> Response:
    try:
        _c(request).access.require_api_writer(who, slug)
        _c(request).discard_draft.execute(slug, draft_id)
    except (ApiNotFound, DraftNotFound) as e:
        raise _NOT_FOUND from e
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/apis/{slug}/drafts/{draft_id}/publish",
    status_code=status.HTTP_201_CREATED,
    response_model=ImportResponse,
)
def publish_draft(
    slug: str, draft_id: str, body: TestEvidenceRequest, request: Request, who: Who
) -> ImportResponse:
    """Turn the draft into a new published version (same rules as an import) and discard it."""
    try:
        _c(request).access.require_api_writer(who, slug)
        result = _c(request).publish_draft.execute(
            slug, draft_id, TestEvidenceCommand(**body.model_dump())
        )
    except (ApiNotFound, DraftNotFound) as e:
        raise _NOT_FOUND from e
    except InvalidContract as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, {"errors": e.errors}) from e
    except BreakingChange as e:
        raise breaking_conflict(e) from e
    except VersionAlreadyExists as e:
        raise HTTPException(status.HTTP_409_CONFLICT, f"'{e}' already exists") from e
    except DomainError as e:
        raise HTTPException(status.HTTP_409_CONFLICT, str(e)) from e
    return import_response(result)


@router.post("/apis/{slug}/check", response_model=CheckResponse, tags=["check"])
def check_contract(slug: str, body: CheckRequest, request: Request, who: Who) -> CheckResponse:
    """Dry run of an import for CI: nothing is saved. Used by `mason check` and `mason drift`."""
    contract = _contract(body)
    try:
        _c(request).access.require_api_visible(who, slug)
        result = _c(request).check_contract.execute(slug, contract, body.against)
    except ApiNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "API not found") from e
    except VersionNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Version not found") from e
    return CheckResponse.from_domain(result)
