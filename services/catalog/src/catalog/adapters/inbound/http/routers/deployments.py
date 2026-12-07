from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, Field

from catalog.adapters.inbound.http.dependencies import current_principal
from catalog.adapters.inbound.http.dependencies import use_cases as _c
from catalog.application.errors import (
    ApiNotFound,
    EnvironmentNotFound,
    PromotionRefused,
    VersionNotFound,
)
from catalog.domain.entities.deployment import Deployment
from catalog.domain.entities.principal import Principal

router = APIRouter(tags=["deployments"])
Who = Annotated[Principal, Depends(current_principal)]


class PromoteRequest(BaseModel):
    version: str = Field(min_length=1, max_length=100)


class DeploymentResponse(BaseModel):
    environment: str
    version: str
    by: str
    at: datetime

    @classmethod
    def from_domain(cls, d: Deployment) -> "DeploymentResponse":
        return cls(environment=d.environment, version=d.version, by=d.by, at=d.at)


class PromotionResponse(DeploymentResponse):
    changed: bool
    previous: str | None


@router.post(
    "/apis/{slug}/environments/{env}/deployments",
    status_code=status.HTTP_201_CREATED,
    response_model=PromotionResponse,
)
def promote(
    slug: str, env: str, body: PromoteRequest, request: Request, response: Response, who: Who
) -> PromotionResponse:
    """Make a version the contract in force in an environment (200 if it already was)."""
    try:
        _c(request).access.require_api_writer(who, slug)
        done = _c(request).promote_version.execute(slug, env, body.version, who.subject)
    except ApiNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "API not found") from e
    except EnvironmentNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Environment not found") from e
    except VersionNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Version not found") from e
    except PromotionRefused as e:
        raise HTTPException(status.HTTP_409_CONFLICT, str(e)) from e
    if not done.changed:
        response.status_code = status.HTTP_200_OK
    return PromotionResponse(
        **DeploymentResponse.from_domain(done.deployment).model_dump(),
        changed=done.changed,
        previous=done.previous if done.changed else None,
    )


@router.get("/apis/{slug}/deployments", response_model=list[DeploymentResponse])
def current_deployments(slug: str, request: Request, who: Who) -> list[DeploymentResponse]:
    """The version in force in each environment."""
    try:
        _c(request).access.require_api_visible(who, slug)
        found = _c(request).list_deployments.current(slug)
    except ApiNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "API not found") from e
    return [DeploymentResponse.from_domain(d) for d in found]


@router.get("/apis/{slug}/environments/{env}/deployments", response_model=list[DeploymentResponse])
def deployment_history(slug: str, env: str, request: Request, who: Who) -> list[DeploymentResponse]:
    try:
        _c(request).access.require_api_visible(who, slug)
        found = _c(request).list_deployments.history(slug, env)
    except ApiNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "API not found") from e
    return [DeploymentResponse.from_domain(d) for d in found]
