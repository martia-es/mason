from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status

from catalog.adapters.inbound.http.dependencies import current_principal
from catalog.adapters.inbound.http.dependencies import use_cases as _c
from catalog.adapters.inbound.http.schemas import (
    EnvironmentRequest,
    EnvironmentResponse,
    GlobalEnvironmentRequest,
    GlobalEnvironmentResponse,
)
from catalog.application.errors import ApiNotFound, EnvironmentInUse, EnvironmentNotFound
from catalog.domain.entities.environment import Environment
from catalog.domain.entities.global_environment import GlobalEnvironment
from catalog.domain.entities.principal import Principal
from catalog.domain.exceptions import InvalidEnvironment

router = APIRouter(prefix="/apis/{slug}/environments", tags=["environments"])
Who = Annotated[Principal, Depends(current_principal)]


def _out(e: Environment) -> EnvironmentResponse:
    return EnvironmentResponse(name=e.name, base_url=e.base_url, credentials=e.credentials)


@router.put("/{name}", response_model=EnvironmentResponse)
def put_environment(
    slug: str, name: str, body: EnvironmentRequest, request: Request, who: Who
) -> EnvironmentResponse:
    try:
        _c(request).access.require_api_writer(who, slug)
        env = _c(request).put_environment.execute(slug, name, body.base_url, body.credentials)
    except ApiNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "API not found") from e
    except InvalidEnvironment as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(e)) from e
    return _out(env)


@router.get("", response_model=list[EnvironmentResponse])
def list_environments(slug: str, request: Request, who: Who) -> list[EnvironmentResponse]:
    try:
        _c(request).access.require_api_team_member(who, slug)
        return [_out(e) for e in _c(request).list_environments.execute(slug)]
    except ApiNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "API not found") from e


@router.delete("/{name}", status_code=status.HTTP_204_NO_CONTENT)
def delete_environment(slug: str, name: str, request: Request, who: Who) -> Response:
    try:
        _c(request).access.require_api_writer(who, slug)
        _c(request).delete_environment.execute(slug, name)
    except ApiNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "API not found") from e
    except EnvironmentNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Environment not found") from e
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --- global environments: shared by the organisation, written by platform admins ---

global_router = APIRouter(prefix="/environments", tags=["environments"])


def _global_out(e: GlobalEnvironment) -> GlobalEnvironmentResponse:
    return GlobalEnvironmentResponse(
        name=e.name,
        description=e.description,
        console_rule=e.console_rule.value,
        requires_published=e.requires_published,
        requires_deployed_in=e.requires_deployed_in,
        allows_example_sets=e.allows_example_sets,
    )


@global_router.get("", response_model=list[GlobalEnvironmentResponse])
def list_global_environments(request: Request, who: Who) -> list[GlobalEnvironmentResponse]:
    return [_global_out(e) for e in _c(request).list_global_environments.execute()]


@global_router.put("/{name}", response_model=GlobalEnvironmentResponse)
def put_global_environment(
    name: str, body: GlobalEnvironmentRequest, request: Request, who: Who
) -> GlobalEnvironmentResponse:
    _c(request).access.require_admin(who)
    try:
        env = _c(request).put_global_environment.execute(
            name,
            body.description,
            body.console_rule,
            body.requires_published,
            body.requires_deployed_in,
            body.allows_example_sets,
        )
    except InvalidEnvironment as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(e)) from e
    return _global_out(env)


@global_router.delete("/{name}", status_code=status.HTTP_204_NO_CONTENT)
def delete_global_environment(name: str, request: Request, who: Who) -> Response:
    _c(request).access.require_admin(who)
    try:
        _c(request).delete_global_environment.execute(name)
    except EnvironmentNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Environment not found") from e
    except EnvironmentInUse as e:
        raise HTTPException(status.HTTP_409_CONFLICT, str(e)) from e
    return Response(status_code=status.HTTP_204_NO_CONTENT)
