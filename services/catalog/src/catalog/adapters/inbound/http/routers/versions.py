from typing import Annotated, Any

import yaml
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status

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
from catalog.application.use_cases.versions import ImportOpenApiCommand, TransitionOptions
from catalog.domain.entities.principal import Principal
from catalog.domain.exceptions import DomainError, InvalidDeprecation, SunsetNotReached
from catalog.domain.services.compat import Change, Severity

router = APIRouter(tags=["versions"])
Who = Annotated[Principal, Depends(current_principal)]


def _change(c: Change) -> ChangeResponse:
    return ChangeResponse(
        rule=c.rule, severity=c.severity.value, location=c.location, message=c.message
    )


def _parse(body: ImportRequest, request: Request) -> dict[str, Any]:
    if body.contract is not None:
        return body.contract
    if body.contract_url is not None:
        try:
            return _c(request).fetch_contract.execute(body.contract_url).contract
        except ContractFetchFailed as e:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, {"errors": e.errors}) from e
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
    try:
        got = _c(request).fetch_contract.execute(body.url)
    except ContractFetchFailed as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, {"errors": e.errors}) from e
    return FetchContractResponse(source_url=got.source_url, contract=got.contract)


@router.post("/apis/import", status_code=status.HTTP_201_CREATED, response_model=ImportResponse)
def import_openapi(body: ImportRequest, request: Request, who: Who) -> ImportResponse:
    try:
        # Authorize BEFORE fetching: an unauthorized caller must not make the server fetch URLs.
        _c(request).access.authorize_publish(who, body.slug, body.owner_team_id)
        cmd = ImportOpenApiCommand(body.slug, body.owner_team_id, _parse(body, request))
        result = _c(request).import_openapi.execute(cmd)
    except TeamNotFound as e:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, f"Owner team '{e}' does not exist"
        ) from e
    except InvalidContract as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, {"errors": e.errors}) from e
    except BreakingChange as e:
        raise HTTPException(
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
        ) from e
    except (VersionAlreadyExists, ApiAlreadyExists) as e:
        raise HTTPException(status.HTTP_409_CONFLICT, f"'{e}' already exists") from e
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
