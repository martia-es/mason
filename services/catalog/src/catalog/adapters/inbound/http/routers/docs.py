from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.responses import HTMLResponse

from catalog.adapters.inbound.http import html_docs
from catalog.adapters.inbound.http.dependencies import current_principal
from catalog.adapters.inbound.http.dependencies import use_cases as _c
from catalog.adapters.inbound.http.schemas import DocsResponse
from catalog.application.errors import ApiNotFound, VersionNotFound
from catalog.application.use_cases.docs import DocsResult
from catalog.domain.entities.api import Lifecycle
from catalog.domain.entities.principal import Principal

router = APIRouter(tags=["docs"])
Who = Annotated[Principal, Depends(current_principal)]


def _fetch(request: Request, who: Principal, slug: str, version: str | None) -> DocsResult:
    try:
        access = _c(request).access
        if version is None:
            access.require_api_visible(who, slug)
        else:
            access.require_version_visible(who, slug, version)
        return _c(request).get_api_docs.execute(slug, version)
    except ApiNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "API not found") from e
    except VersionNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, str(e)) from e


def _json(r: DocsResult) -> DocsResponse:
    d = r.docs
    return DocsResponse.model_validate(
        {
            "api_slug": r.api.slug,
            "owner_team_id": r.api.owner_team_id,
            "repo_url": r.api.repo_url,
            "api_lifecycle": r.api.lifecycle,
            "version_lifecycle": r.version.lifecycle,
            "deprecated": Lifecycle.DEPRECATED in (r.api.lifecycle, r.version.lifecycle),
            "title": d.title,
            "version": d.version,
            "description": d.description,
            "base_url": d.base_url,
            "tags": d.tags,
            "auth_schemes": d.auth_schemes,
            "operations": d.operations,
        },
        from_attributes=True,
    )


def _html(r: DocsResult) -> Response:
    return HTMLResponse(html_docs.render(r), headers={"Content-Security-Policy": html_docs.CSP})


@router.get("/apis/{slug}/docs", response_model=DocsResponse)
def latest_docs(slug: str, request: Request, who: Who) -> DocsResponse:
    return _json(_fetch(request, who, slug, None))


@router.get("/apis/{slug}/docs.html")
def latest_docs_html(slug: str, request: Request, who: Who) -> Response:
    return _html(_fetch(request, who, slug, None))


@router.get("/apis/{slug}/versions/{version}/docs", response_model=DocsResponse)
def version_docs(slug: str, version: str, request: Request, who: Who) -> DocsResponse:
    return _json(_fetch(request, who, slug, version))


@router.get("/apis/{slug}/versions/{version}/docs.html")
def version_docs_html(slug: str, version: str, request: Request, who: Who) -> Response:
    return _html(_fetch(request, who, slug, version))
