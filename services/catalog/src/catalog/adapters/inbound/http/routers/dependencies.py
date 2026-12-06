from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status

from catalog.adapters.inbound.http.dependencies import current_principal
from catalog.adapters.inbound.http.dependencies import use_cases as _c
from catalog.adapters.inbound.http.schemas import DependencyRequest, DependencyResponse
from catalog.application.errors import ApiNotFound, DependencyNotFound
from catalog.domain.entities.dependency import Dependency
from catalog.domain.entities.principal import Principal
from catalog.domain.exceptions import DomainError

router = APIRouter(prefix="/apis/{slug}", tags=["dependencies"])
Who = Annotated[Principal, Depends(current_principal)]


def _out(d: Dependency) -> DependencyResponse:
    return DependencyResponse(
        api_slug=d.api_slug,
        depends_on_slug=d.depends_on_slug,
        note=d.note,
        source=d.source,  # type: ignore[arg-type]
        last_seen=d.last_seen,
    )


@router.put("/dependencies/{target}", response_model=DependencyResponse)
def put_dependency(
    slug: str, target: str, body: DependencyRequest, request: Request, who: Who
) -> DependencyResponse:
    """Declare that `slug` calls `target`. Only the team that owns `slug` can declare it."""
    try:
        return _out(_c(request).put_dependency.execute(who, slug, target, body.note))
    except ApiNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "API not found") from e
    except DomainError as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(e)) from e


@router.delete("/dependencies/{target}", status_code=status.HTTP_204_NO_CONTENT)
def delete_dependency(slug: str, target: str, request: Request, who: Who) -> Response:
    try:
        _c(request).delete_dependency.execute(who, slug, target)
    except ApiNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "API not found") from e
    except DependencyNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Dependency not found") from e
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/dependencies", response_model=list[DependencyResponse])
def dependencies(slug: str, request: Request, who: Who) -> list[DependencyResponse]:
    """APIs that `slug` depends on."""
    try:
        return [_out(d) for d in _c(request).list_dependencies.dependencies(who, slug)]
    except ApiNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "API not found") from e


@router.get("/dependents", response_model=list[DependencyResponse])
def dependents(slug: str, request: Request, who: Who) -> list[DependencyResponse]:
    """APIs that depend on `slug`: who to warn before changing or retiring it."""
    try:
        return [_out(d) for d in _c(request).list_dependencies.dependents(who, slug)]
    except ApiNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "API not found") from e
