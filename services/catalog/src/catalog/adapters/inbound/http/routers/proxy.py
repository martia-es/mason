from collections.abc import Iterator
from contextlib import contextmanager
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status

from catalog.adapters.inbound.http.client_address import client_address
from catalog.adapters.inbound.http.dependencies import current_principal
from catalog.adapters.inbound.http.dependencies import use_cases as _c
from catalog.adapters.inbound.http.schemas import (
    AuditEventResponse,
    TryRequest,
    TryRequestEcho,
    TryResponse,
)
from catalog.adapters.inbound.http.sse import SessionSseResponse
from catalog.application.errors import (
    ApiNotFound,
    AuditUnavailable,
    DestinationBlocked,
    EnvironmentNotFound,
    Forbidden,
    InvalidProxyRequest,
    MissingCredentials,
    ProxyDisabled,
    RateLimited,
    RateLimiterUnavailable,
    SecretUnavailable,
    UnresolvedVariable,
    UpstreamError,
    UpstreamTimeout,
    VersionNotFound,
)
from catalog.application.use_cases.proxy import MultipartPart, TryCommand
from catalog.domain.entities.principal import Principal

router = APIRouter(tags=["proxy"])
Who = Annotated[Principal, Depends(current_principal)]


@contextmanager
def _proxy_errors() -> Iterator[None]:
    try:
        yield
    except ProxyDisabled as e:
        raise HTTPException(status.HTTP_403_FORBIDDEN, str(e)) from e
    except RateLimited as e:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            str(e),
            headers={"Retry-After": str(e.retry_after_s)},
        ) from e
    except (ApiNotFound, VersionNotFound, EnvironmentNotFound) as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, f"Not found: {e}") from e
    except InvalidProxyRequest as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(e)) from e
    except UnresolvedVariable as e:
        raise HTTPException(status.HTTP_409_CONFLICT, str(e)) from e
    except MissingCredentials as e:
        raise HTTPException(status.HTTP_409_CONFLICT, str(e)) from e
    except DestinationBlocked as e:
        raise HTTPException(status.HTTP_403_FORBIDDEN, str(e)) from e
    except AuditUnavailable as e:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Audit trail unavailable") from e
    except RateLimiterUnavailable as e:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Rate limiter unavailable") from e
    except SecretUnavailable as e:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(e)) from e
    except UpstreamTimeout as e:
        raise HTTPException(status.HTTP_504_GATEWAY_TIMEOUT, "Upstream timed out") from e
    except UpstreamError as e:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "Upstream request failed") from e


def _command(
    slug: str, version: str, body: TryRequest, request: Request, who: Principal
) -> TryCommand:
    return TryCommand(
        slug=slug,
        version=version,
        environment=body.environment,
        method=body.method,
        path=body.path,
        client=client_address(request, request.app.state.trusted_proxy_hops),
        actor=who.subject if _c(request).access.enabled else "",
        path_params=body.path_params,
        query=body.query,
        headers={
            **body.headers,
            **(
                {"Cookie": "; ".join(f"{k}={v}" for k, v in body.cookies.items())}
                if body.cookies
                else {}
            ),
        },
        body=body.body,
        form=body.form,
        multipart=(
            [MultipartPart(**p.model_dump()) for p in body.multipart]
            if body.multipart is not None
            else None
        ),
    )


@router.post("/apis/{slug}/versions/{version}/try", response_model=TryResponse)
def try_operation(
    slug: str, version: str, body: TryRequest, request: Request, who: Who
) -> TryResponse:
    """Call an operation of the contract on one of the API's environments, through Mason."""
    with _proxy_errors():
        _c(request).access.ensure_version_visible(who, slug, version)
        r = _c(request).try_operation.execute(_command(slug, version, body, request, who))
    return TryResponse(
        status=r.status,
        headers=r.headers,
        body=r.body,
        body_encoding=r.body_encoding,
        truncated=r.truncated,
        duration_ms=r.duration_ms,
        request=TryRequestEcho(
            method=r.request_method, url=r.request_url, headers=r.request_headers
        ),
    )


@router.post("/apis/{slug}/versions/{version}/try/stream", response_class=SessionSseResponse)
def try_operation_stream(
    slug: str,
    version: str,
    body: TryRequest,
    request: Request,
    who: Who,
    format: Annotated[
        Literal["mason", "raw"],
        Query(description="`raw` reenvía el cuerpo del upstream tal cual (SSE nativo)"),
    ] = "mason",
) -> SessionSseResponse:
    """Like `/try`, but relays the response as it arrives (SSE, chunked, LLM token streams...).

    Errors before the first byte are normal HTTP errors. Afterwards the body is a
    `text/event-stream` with Mason's own events: `start` (status, headers, request echo),
    `chunk` ({text}), and finally `end` or `error`.
    """
    with _proxy_errors():
        _c(request).access.ensure_version_visible(who, slug, version)
        session = _c(request).try_operation.open_stream(_command(slug, version, body, request, who))
    return SessionSseResponse(
        session,
        headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
        mode=format,
    )


@router.get("/audit-events", response_model=list[AuditEventResponse])
def audit_events(
    request: Request,
    who: Who,
    api: str | None = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
) -> list[AuditEventResponse]:
    access = _c(request).access
    if access.enabled and not who.is_admin:
        # Who called what is the owner team's business: ask per API.
        if api is None:
            raise Forbidden("Only platform admins can list all audit events; pass ?api=")
        access.require_api_writer(who, api)
    events = _c(request).list_audit_events.execute(limit, api)
    return [AuditEventResponse(**vars(e)) for e in events]
