from collections.abc import Callable

from fastapi import Depends, FastAPI, Request
from fastapi.responses import JSONResponse

from catalog.adapters.inbound.http.dependencies import current_principal
from catalog.adapters.inbound.http.limits import BodyLimitMiddleware
from catalog.adapters.inbound.http.routers import (
    apis,
    auth,
    consumer_tests,
    dependencies,
    deployments,
    designer,
    discussions,
    docs,
    drafts,
    environments,
    example_sets,
    lint_policies,
    notifications,
    operations,
    proxy,
    teams,
    variables,
    versions,
    workflows,
)
from catalog.application.errors import Forbidden, NotAuthenticated
from catalog.bootstrap.container import Container, build_container
from catalog.bootstrap.settings import HttpSettings, load_http_settings


def _limit_for(settings: HttpSettings, try_limit: int) -> "Callable[[str], int]":
    def limit(path: str) -> int:
        # The console wraps files in base64 inside JSON: allow the envelope, not unbounded input.
        return try_limit if path.endswith(("/try", "/try/stream")) else settings.max_body_bytes

    return limit


def create_app(container: Container | None = None, http: HttpSettings | None = None) -> FastAPI:
    http = http or load_http_settings()
    app = FastAPI(title="Mason Catalog", version="0.1.0")
    app.state.container = container or build_container()
    app.state.workflows = {}
    app.state.trusted_proxy_hops = http.trusted_proxy_hops
    try_limit = 2 * app.state.container.try_operation.max_request_bytes + 65_536
    app.add_middleware(BodyLimitMiddleware, limit_for=_limit_for(http, try_limit))
    secured = [Depends(current_principal)]
    for r in (
        apis.router,
        versions.router,
        drafts.router,
        deployments.router,
        designer.router,
        docs.router,
        operations.router,
        environments.router,
        environments.global_router,
        variables.router,
        lint_policies.router,
        proxy.router,
        teams.router,
        dependencies.router,
        discussions.router,
        consumer_tests.router,
        example_sets.router,
        notifications.router,
        workflows.router,
    ):
        app.include_router(r, dependencies=secured)

    app.include_router(auth.router)  # sign-in itself cannot require a session

    @app.exception_handler(NotAuthenticated)
    def _unauthenticated(_: Request, e: NotAuthenticated) -> JSONResponse:
        return JSONResponse(
            {"detail": str(e)}, status_code=401, headers={"WWW-Authenticate": "Bearer"}
        )

    @app.exception_handler(Forbidden)
    def _forbidden(_: Request, e: Forbidden) -> JSONResponse:
        return JSONResponse({"detail": str(e)}, status_code=403)

    @app.get("/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    return app
