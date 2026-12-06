"""Browser sign-in (Backend for Frontend): the only routes that answer without a session."""

import logging
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, Request, Response, status
from fastapi.responses import RedirectResponse

from catalog.adapters.inbound.http.dependencies import (
    login_cookie_name,
    require_csrf_header,
    session_cookie_name,
    use_cases,
)
from catalog.application.ports.outbound.oidc_client import SignInFailed
from catalog.application.use_cases.web_sessions import WebSessions

log = logging.getLogger(__name__)
router = APIRouter(prefix="/auth", tags=["auth"])

LOGIN_COOKIE_MAX_AGE_S = 600
# The UI turns this into a message; the reason stays in the operator's log, never in the URL.
FAILED = "/?auth_error=sign_in_failed"


def _sessions(request: Request) -> WebSessions:
    ws = use_cases(request).web_sessions
    if ws is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Browser sign-in is not configured")
    return ws


def _cookie(response: Response, name: str, value: str, max_age: int, secure: bool) -> None:
    response.set_cookie(
        name, value, max_age=max_age, path="/", secure=secure, httponly=True, samesite="lax"
    )


@router.get("/login")
def login(request: Request, return_to: Annotated[str, Query(max_length=2000)] = "/") -> Response:
    ws, secure = _sessions(request), use_cases(request).secure_cookie
    try:
        start = ws.start_login(return_to)
    except SignInFailed as e:
        log.warning("sign-in could not start: %s", e)
        return RedirectResponse(FAILED, status.HTTP_303_SEE_OTHER)
    response = RedirectResponse(start.redirect_url, status.HTTP_302_FOUND)
    _cookie(response, login_cookie_name(secure), start.state, LOGIN_COOKIE_MAX_AGE_S, secure)
    return response


@router.get("/callback")
def callback(
    request: Request,
    code: Annotated[str | None, Query(max_length=4096)] = None,
    state: Annotated[str | None, Query(max_length=512)] = None,
    error: Annotated[str | None, Query(max_length=200)] = None,
) -> Response:
    ws, secure = _sessions(request), use_cases(request).secure_cookie
    try:
        if error or not code or not state:
            raise SignInFailed(f"identity provider answered {error or 'without a code'}")
        done = ws.finish_login(state, request.cookies.get(login_cookie_name(secure)), code)
    except SignInFailed as e:
        log.warning("sign-in rejected: %s", e)
        response = RedirectResponse(FAILED, status.HTTP_303_SEE_OTHER)
    else:
        response = RedirectResponse(done.return_to, status.HTTP_303_SEE_OTHER)
        max_age = int(ws.policy.absolute.total_seconds())
        _cookie(response, session_cookie_name(secure), done.session_id, max_age, secure)
    response.delete_cookie(
        login_cookie_name(secure), path="/", secure=secure, httponly=True, samesite="lax"
    )
    return response


@router.post("/logout")
def logout(request: Request, response: Response) -> dict[str, str | None]:
    """Ends Mason's session; `logout_url` (if any) ends the identity provider's session too."""
    require_csrf_header(request)
    ws, secure = _sessions(request), use_cases(request).secure_cookie
    url = ws.logout(request.cookies.get(session_cookie_name(secure)))
    response.delete_cookie(
        session_cookie_name(secure), path="/", secure=secure, httponly=True, samesite="lax"
    )
    return {"logout_url": url}
