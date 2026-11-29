from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status

from catalog.adapters.inbound.http.dependencies import current_principal
from catalog.adapters.inbound.http.dependencies import use_cases as _c
from catalog.adapters.inbound.http.schemas import (
    ApiPageResponse,
    ApiResponse,
    RegisterApiRequest,
    TransitionRequest,
    UpdateApiRequest,
)
from catalog.application.errors import ApiAlreadyExists, ApiNotFound, TeamNotFound
from catalog.application.ports.outbound.api_repository import ApiQuery
from catalog.application.use_cases.apis import RegisterApiCommand
from catalog.application.use_cases.metadata import UpdateApiCommand
from catalog.domain.entities.api import Lifecycle
from catalog.domain.entities.principal import Principal
from catalog.domain.exceptions import DomainError

router = APIRouter(prefix="/apis", tags=["apis"])
Who = Annotated[Principal, Depends(current_principal)]


@router.post("", status_code=status.HTTP_201_CREATED, response_model=ApiResponse)
def register(body: RegisterApiRequest, request: Request, who: Who) -> ApiResponse:
    try:
        _c(request).access.authorize_new_api(who, body.owner_team_id)
        api = _c(request).register_api.execute(RegisterApiCommand(**body.model_dump()))
    except TeamNotFound as e:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, f"Owner team '{e}' does not exist"
        ) from e
    except ApiAlreadyExists as e:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"API '{e}' already exists (a deleted API keeps its slug: restore it)",
        ) from e
    return ApiResponse.from_domain(api)


@router.get("", response_model=ApiPageResponse)
def search_apis(
    request: Request,
    who: Who,
    q: Annotated[
        str | None, Query(description="Texto en slug, nombre, descripción o etiquetas")
    ] = None,
    tag: str | None = None,
    lifecycle: Lifecycle | None = None,
    owner_team_id: str | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    offset: Annotated[int, Query(ge=0)] = 0,
    deleted: Annotated[bool, Query(description="Only deleted APIs (the trash)")] = False,
) -> ApiPageResponse:
    query = ApiQuery(
        q or None,
        tag,
        lifecycle,
        owner_team_id,
        limit,
        offset,
        _c(request).access.visibility(who),
        deleted,
    )
    page = _c(request).search_apis.execute(query)
    return ApiPageResponse(
        items=[ApiResponse.from_domain(a) for a in page.items],
        total=page.total,
        limit=limit,
        offset=offset,
    )


@router.get("/{slug}", response_model=ApiResponse)
def get_api(slug: str, request: Request, who: Who) -> ApiResponse:
    try:
        return ApiResponse.from_domain(_c(request).access.require_api_visible(who, slug))
    except ApiNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "API not found") from e


@router.post("/{slug}/lifecycle", response_model=ApiResponse)
def transition(slug: str, body: TransitionRequest, request: Request, who: Who) -> ApiResponse:
    try:
        _c(request).access.require_api_writer(who, slug)
        return ApiResponse.from_domain(_c(request).transition_api.execute(slug, body.target))
    except ApiNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "API not found") from e
    except DomainError as e:
        raise HTTPException(status.HTTP_409_CONFLICT, str(e)) from e


@router.patch("/{slug}", response_model=ApiResponse)
def update_api(slug: str, body: UpdateApiRequest, request: Request, who: Who) -> ApiResponse:
    """Edit name, description, tags or repository. Only the fields sent change."""
    cmd = UpdateApiCommand(
        name=body.name,
        description=body.description,
        tags=body.tags,
        repo_url=body.repo_url,
        clear_repo="repo_url" in body.model_fields_set and body.repo_url is None,
    )
    try:
        return ApiResponse.from_domain(_c(request).update_api.execute(who, slug, cmd))
    except ApiNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "API not found") from e
    except DomainError as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(e)) from e


@router.delete("/{slug}", response_model=ApiResponse)
def delete_api(slug: str, request: Request, who: Who) -> ApiResponse:
    """Soft delete (audited). Restore it with POST /apis/{slug}/restore."""
    try:
        return ApiResponse.from_domain(_c(request).delete_api.execute(who, slug))
    except ApiNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "API not found") from e
    except DomainError as e:
        raise HTTPException(status.HTTP_409_CONFLICT, str(e)) from e


@router.post("/{slug}/restore", response_model=ApiResponse)
def restore_api(slug: str, request: Request, who: Who) -> ApiResponse:
    try:
        return ApiResponse.from_domain(_c(request).restore_api.execute(who, slug))
    except ApiNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "API not found") from e
