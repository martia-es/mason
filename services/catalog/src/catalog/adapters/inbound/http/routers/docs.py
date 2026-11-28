from datetime import UTC, datetime
from email.utils import format_datetime
from typing import Annotated
from urllib.parse import quote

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
            "sunset": r.version.sunset,
            "successor": r.version.successor,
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


def deprecation_headers(r: DocsResult) -> dict[str, str]:
    """RFC 9745 `Deprecation` and RFC 8594 `Sunset`, so tooling can warn without parsing docs."""
    v = r.version
    if v.lifecycle is not Lifecycle.DEPRECATED:
        return {}
    headers = {"Deprecation": f"@{int(v.deprecated_at.timestamp())}" if v.deprecated_at else "true"}
    if v.sunset is not None:
        end = datetime(v.sunset.year, v.sunset.month, v.sunset.day, 23, 59, 59, tzinfo=UTC)
        headers["Sunset"] = format_datetime(end, usegmt=True)
    if v.successor is not None:
        target = f"/apis/{quote(r.api.slug, safe='')}/versions/{quote(v.successor, safe='')}/docs"
        headers["Link"] = f'<{target}>; rel="successor-version"'
    return headers


def _html(r: DocsResult) -> Response:
    return HTMLResponse(
        html_docs.render(r),
        headers={"Content-Security-Policy": html_docs.CSP, **deprecation_headers(r)},
    )


@router.get("/apis/{slug}/docs", response_model=DocsResponse)
def latest_docs(slug: str, request: Request, response: Response, who: Who) -> DocsResponse:
    result = _fetch(request, who, slug, None)
    response.headers.update(deprecation_headers(result))
    return _json(result)


@router.get("/apis/{slug}/docs.html")
def latest_docs_html(slug: str, request: Request, who: Who) -> Response:
    return _html(_fetch(request, who, slug, None))


@router.get("/apis/{slug}/versions/{version}/docs", response_model=DocsResponse)
def version_docs(
    slug: str, version: str, request: Request, response: Response, who: Who
) -> DocsResponse:
    result = _fetch(request, who, slug, version)
    response.headers.update(deprecation_headers(result))
    return _json(result)


@router.get("/apis/{slug}/versions/{version}/docs.html")
def version_docs_html(slug: str, version: str, request: Request, who: Who) -> Response:
    return _html(_fetch(request, who, slug, version))
