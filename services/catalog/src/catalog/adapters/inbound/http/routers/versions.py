from typing import Annotated, Any

import yaml
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field

from catalog.adapters.inbound.http.dependencies import current_principal
from catalog.adapters.inbound.http.dependencies import use_cases as _c
from catalog.adapters.inbound.http.schemas import (
    ApiResponse,
    ChangeResponse,
    CompatibilityResponse,
    DiffResponse,
    FetchContractRequest,
    FetchContractResponse,
    ImportRequest,
    ImportResponse,
    TestEvidenceRequest,
    VersionDetail,
    VersionSummary,
    VersionTransitionRequest,
)
from catalog.application.errors import (
    ApiAlreadyExists,
    ApiNotFound,
    BreakingChange,
    ContractFetchFailed,
    Forbidden,
    InvalidContract,
    TeamNotFound,
    VersionAlreadyExists,
    VersionNotFound,
)
from catalog.application.use_cases.fetch_contract import FetchedContract
from catalog.application.use_cases.versions import (
    ImportOpenApiCommand,
    ImportResult,
    TestEvidenceCommand,
    TransitionOptions,
)
from catalog.domain.entities.principal import Principal
from catalog.domain.exceptions import DomainError, InvalidDeprecation, SunsetNotReached
from catalog.domain.services.compat import Change, Severity

router = APIRouter(tags=["versions"])
Who = Annotated[Principal, Depends(current_principal)]


def _change(c: Change) -> ChangeResponse:
    return ChangeResponse(
        rule=c.rule, severity=c.severity.value, location=c.location, message=c.message
    )


def breaking_conflict(e: BreakingChange) -> HTTPException:
    return HTTPException(
        status.HTTP_409_CONFLICT,
        {
            "errors": [
                (
                    f"{e.version} breaks {e.against} without a major version bump "
                    "(semver): publish it as the next major, or make the change compatible"
                )
            ],
            "against": e.against,
            "changes": [_change(c).model_dump() for c in e.changes],
        },
    )


def import_response(result: ImportResult) -> ImportResponse:
    compat = result.compatibility
    return ImportResponse(
        compatibility=(
            CompatibilityResponse(
                against=compat.against,
                breaking=sum(c.severity is Severity.BREAKING for c in compat.changes),
                changes=[_change(c) for c in compat.changes],
            )
            if compat
            else None
        ),
        api=ApiResponse.from_domain(result.api),
        api_created=result.api_created,
        version=VersionSummary.from_domain(result.version),
    )


def _fetch_contract(url: str, request: Request, who: Principal) -> FetchedContract:
    c = _c(request)
    decision = c.rate_limiter.hit(f"contract-fetch:{who.subject}", c.contract_fetch_rate_limit)
    if not decision.allowed:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            "Contract fetch rate limit exceeded",
            headers={"Retry-After": str(decision.retry_after_s)},
        )
    try:
        return c.fetch_contract.execute(url)
    except ContractFetchFailed as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, {"errors": e.errors}) from e


def _parse(body: ImportRequest, request: Request, who: Principal) -> dict[str, Any]:
    if body.contract is not None:
        return body.contract
    if body.contract_url is not None:
        return _fetch_contract(body.contract_url, request, who).contract
    try:
        parsed = yaml.safe_load(body.contract_yaml or "")
    except yaml.YAMLError as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, {"errors": [str(e)]}) from e
    if not isinstance(parsed, dict):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, {"errors": ["contract_yaml must be a mapping"]}
        )
    return parsed


@router.post("/contracts/fetch", response_model=FetchContractResponse)
def fetch_contract(body: FetchContractRequest, request: Request, who: Who) -> FetchContractResponse:
    """Preview of `contract_url`: downloads and returns the document without saving anything."""
    got = _fetch_contract(body.url, request, who)
    return FetchContractResponse(source_url=got.source_url, contract=got.contract)


@router.post("/apis/import", status_code=status.HTTP_201_CREATED, response_model=ImportResponse)
def import_openapi(body: ImportRequest, request: Request, who: Who) -> ImportResponse:
    try:
        # Authorize BEFORE fetching: an unauthorized caller must not make the server fetch URLs.
        _c(request).access.authorize_publish(who, body.slug, body.owner_team_id)
        cmd = ImportOpenApiCommand(body.slug, body.owner_team_id, _parse(body, request, who))
        result = _c(request).import_openapi.execute(cmd)
    except TeamNotFound as e:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, f"Owner team '{e}' does not exist"
        ) from e
    except InvalidContract as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, {"errors": e.errors}) from e
    except BreakingChange as e:
        raise breaking_conflict(e) from e
    except (VersionAlreadyExists, ApiAlreadyExists) as e:
        raise HTTPException(status.HTTP_409_CONFLICT, f"'{e}' already exists") from e
    return import_response(result)


@router.get("/apis/{slug}/versions", response_model=list[VersionSummary])
def list_versions(slug: str, request: Request, who: Who) -> list[VersionSummary]:
    try:
        access = _c(request).access
        api = access.require_api_visible(who, slug)
        see = access.visibility(who)
        return [
            VersionSummary.from_domain(v)
            for v in _c(request).list_versions.execute(slug)
            if see.can_see(api.owner_team_id, v.lifecycle)
        ]
    except ApiNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "API not found") from e


@router.get("/apis/{slug}/versions/{version}", response_model=VersionDetail)
def get_version(slug: str, version: str, request: Request, who: Who) -> VersionDetail:
    try:
        found = _c(request).access.require_version_visible(who, slug, version)
        return VersionDetail.from_domain(found)
    except (ApiNotFound, VersionNotFound) as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Version not found") from e


class DraftVersionUpdate(BaseModel):
    contract_yaml: str
    expected_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")


@router.put("/apis/{slug}/versions/{version}/contract", response_model=VersionDetail)
def update_draft_version(
    slug: str, version: str, body: DraftVersionUpdate, request: Request, who: Who
) -> VersionDetail:
    try:
        cases = _c(request)
        cases.access.require_api_writer(who, slug)
        try:
            contract = yaml.safe_load(body.contract_yaml)
        except yaml.YAMLError as error:
            raise InvalidContract([str(error)]) from error
        if not isinstance(contract, dict):
            raise InvalidContract(["The contract must be a YAML or JSON object"])
        result = cases.update_draft_version.execute(slug, version, contract, body.expected_sha256)
        return VersionDetail.from_domain(result)
    except (ApiNotFound, VersionNotFound) as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Version not found") from e
    except InvalidContract as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, {"errors": e.errors}) from e
    except BreakingChange as e:
        raise breaking_conflict(e) from e
    except DomainError as e:
        raise HTTPException(status.HTTP_409_CONFLICT, str(e)) from e


@router.post("/apis/{slug}/versions/{version}/lifecycle", response_model=VersionSummary)
def transition_version(
    slug: str, version: str, body: VersionTransitionRequest, request: Request, who: Who
) -> VersionSummary:
    """Mover una versión de estado. Al deprecar se puede indicar `sunset` y `successor`."""
    try:
        access = _c(request).access
        access.require_api_writer(who, slug)
        if body.force and access.enabled and not who.is_admin:
            raise Forbidden("Only platform admins can retire a version before its sunset date")
        options = TransitionOptions(body.sunset, body.successor, body.force)
        done = _c(request).transition_version.execute(slug, version, body.target, options)
    except (ApiNotFound, VersionNotFound) as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Version not found") from e
    except SunsetNotReached as e:
        raise HTTPException(status.HTTP_409_CONFLICT, str(e)) from e
    except InvalidDeprecation as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(e)) from e
    except DomainError as e:
        raise HTTPException(status.HTTP_409_CONFLICT, str(e)) from e
    return VersionSummary.from_domain(done)


@router.put("/apis/{slug}/versions/{version}/test-results", response_model=VersionSummary)
def record_test_results(
    slug: str, version: str, body: TestEvidenceRequest, request: Request, who: Who
) -> VersionSummary:
    """Record the CI attestation for a draft; it must match the immutable contract hash."""
    try:
        _c(request).access.require_api_writer(who, slug)
        evidence = TestEvidenceCommand(**body.model_dump())
        found = _c(request).record_test_evidence.execute(slug, version, evidence)
    except (ApiNotFound, VersionNotFound) as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Version not found") from e
    except DomainError as e:
        raise HTTPException(status.HTTP_409_CONFLICT, str(e)) from e
    return VersionSummary.from_domain(found)


@router.get("/apis/{slug}/diff", response_model=DiffResponse)
def diff_versions(
    slug: str,
    request: Request,
    who: Who,
    old: Annotated[str, Query(alias="from", description="versión de partida")],
    to: Annotated[str, Query(description="versión de llegada")],
) -> DiffResponse:
    """Qué cambia para los clientes al pasar de `from` a `to` (rompe / revisar / compatible)."""
    try:
        access = _c(request).access
        access.require_version_visible(who, slug, old)
        access.require_version_visible(who, slug, to)
        changes = _c(request).compare_versions.execute(slug, old, to)
    except (ApiNotFound, VersionNotFound) as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Version not found") from e
    return DiffResponse(
        old=old,
        new=to,
        breaking=sum(c.severity is Severity.BREAKING for c in changes),
        warnings=sum(c.severity is Severity.WARNING for c in changes),
        changes=[_change(c) for c in changes],
    )
