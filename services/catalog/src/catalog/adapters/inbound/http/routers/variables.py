from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status

from catalog.adapters.inbound.http.dependencies import current_principal
from catalog.adapters.inbound.http.dependencies import use_cases as _c
from catalog.adapters.inbound.http.schemas import (
    ResolvedBaseUrlResponse,
    VariableRequest,
    VariableResponse,
)
from catalog.application.errors import (
    ApiNotFound,
    EnvironmentNotFound,
    UnresolvedVariable,
    VariableNotFound,
)
from catalog.domain.entities.principal import Principal
from catalog.domain.entities.variable import Variable
from catalog.domain.exceptions import InvalidVariable
from catalog.domain.services.placeholders import placeholders
from catalog.domain.services.redaction import Redactor

router = APIRouter(tags=["variables"])
Who = Annotated[Principal, Depends(current_principal)]


def _out(request: Request, v: Variable) -> VariableResponse:
    envs = [e.name for e in _c(request).list_global_environments.execute()]
    return VariableResponse(
        key=v.key,
        is_secret=v.is_secret,
        scope="global" if v.api_slug is None else "api",
        values={e: v.values.get(e, "") for e in envs},  # the matrix: every key in every env
    )


def _put(request: Request, slug: str | None, key: str, body: VariableRequest) -> VariableResponse:
    try:
        v = _c(request).put_variable.execute(slug, key, body.is_secret, body.values)
    except ApiNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "API not found") from e
    except InvalidVariable as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(e)) from e
    return _out(request, v)


def _delete(request: Request, slug: str | None, key: str) -> Response:
    try:
        _c(request).delete_variable.execute(slug, key)
    except VariableNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Variable not found") from e
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --- global: platform admins write ---


@router.get("/variables", response_model=list[VariableResponse])
def list_global(request: Request, who: Who) -> list[VariableResponse]:
    return [_out(request, v) for v in _c(request).list_variables.execute(None)]


@router.put("/variables/{key}", response_model=VariableResponse)
def put_global(key: str, body: VariableRequest, request: Request, who: Who) -> VariableResponse:
    _c(request).access.require_admin(who)
    return _put(request, None, key, body)


@router.delete("/variables/{key}", status_code=status.HTTP_204_NO_CONTENT)
def delete_global(key: str, request: Request, who: Who) -> Response:
    _c(request).access.require_admin(who)
    return _delete(request, None, key)


# --- per API: the owner team writes ---


@router.get("/apis/{slug}/variables", response_model=list[VariableResponse])
def list_api(slug: str, request: Request, who: Who) -> list[VariableResponse]:
    try:
        _c(request).access.require_api_visible(who, slug)
        return [_out(request, v) for v in _c(request).list_variables.execute(slug)]
    except ApiNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "API not found") from e


@router.put("/apis/{slug}/variables/{key}", response_model=VariableResponse)
def put_api(
    slug: str, key: str, body: VariableRequest, request: Request, who: Who
) -> VariableResponse:
    try:
        _c(request).access.require_api_writer(who, slug)
    except ApiNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "API not found") from e
    return _put(request, slug, key, body)


@router.delete("/apis/{slug}/variables/{key}", status_code=status.HTTP_204_NO_CONTENT)
def delete_api(slug: str, key: str, request: Request, who: Who) -> Response:
    try:
        _c(request).access.require_api_writer(who, slug)
    except ApiNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "API not found") from e
    return _delete(request, slug, key)


@router.get("/apis/{slug}/environments/{name}/resolved", response_model=ResolvedBaseUrlResponse)
def resolved_base_url(slug: str, name: str, request: Request, who: Who) -> ResolvedBaseUrlResponse:
    """Preview of the base URL with its `{{KEY}}` filled in; secret values are masked."""
    try:
        _c(request).access.require_api_visible(who, slug)
        env = next((e for e in _c(request).list_environments.execute(slug) if e.name == name), None)
        if env is None:
            raise EnvironmentNotFound(f"{slug}/{name}")
        r = _c(request).resolve_variables.execute(slug, name, env.base_url)
    except (ApiNotFound, EnvironmentNotFound) as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Environment not found") from e
    except UnresolvedVariable as e:
        raise HTTPException(status.HTTP_409_CONFLICT, str(e)) from e
    return ResolvedBaseUrlResponse(
        base_url=Redactor(list(r.secrets)).mask(r.text), variables=placeholders(env.base_url)
    )
