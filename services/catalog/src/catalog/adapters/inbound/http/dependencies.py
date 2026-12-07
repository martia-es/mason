import logging
import time
from typing import Protocol

from fastapi import Request

from catalog.application.errors import Forbidden, NotAuthenticated
from catalog.application.ports.outbound.consumer_test_case_repository import (
    ConsumerTestCaseRepository,
)
from catalog.application.ports.outbound.rate_limiter import RateLimiter
from catalog.application.ports.outbound.token_verifier import InvalidToken, TokenVerifier
from catalog.application.ports.outbound.workflow_repository import WorkflowRepository
from catalog.application.use_cases.access import AccessPolicy
from catalog.application.use_cases.apis import (
    DeleteApi,
    GetApi,
    RegisterApi,
    RestoreApi,
    SearchApis,
    TransitionApi,
)
from catalog.application.use_cases.audit import ListAuditEvents
from catalog.application.use_cases.check import CheckContract
from catalog.application.use_cases.consumer_tests import ConsumerTestReviews
from catalog.application.use_cases.dependencies import (
    DeleteDependency,
    ListDependencies,
    PutDependency,
)
from catalog.application.use_cases.deployments import ListDeployments, PromoteVersion
from catalog.application.use_cases.discussions import Discussions
from catalog.application.use_cases.docs import GetApiDocs
from catalog.application.use_cases.drafts import (
    CreateDraft,
    DiscardDraft,
    GetDraft,
    ListDrafts,
    PublishDraft,
    UpdateDraft,
)
from catalog.application.use_cases.environments import (
    DeleteEnvironment,
    DeleteGlobalEnvironment,
    ListEnvironments,
    ListGlobalEnvironments,
    PutEnvironment,
    PutGlobalEnvironment,
)
from catalog.application.use_cases.example_sets import ExampleSets
from catalog.application.use_cases.fetch_contract import FetchContract
from catalog.application.use_cases.metadata import UpdateApi
from catalog.application.use_cases.migrations import ListMigrations
from catalog.application.use_cases.notifications import Notifications
from catalog.application.use_cases.operations import SearchOperations
from catalog.application.use_cases.proxy import TryOperation
from catalog.application.use_cases.teams import (
    CreateTeam,
    GetTeam,
    ListMembers,
    ListTeams,
    ListUsers,
    RecordSignIn,
    RemoveMember,
    SetMember,
)
from catalog.application.use_cases.variables import (
    DeleteVariable,
    ListVariables,
    PutVariable,
    ResolveVariables,
)
from catalog.application.use_cases.versions import (
    CompareVersions,
    GetVersion,
    ImportOpenApi,
    ListVersions,
    RecordTestEvidence,
    TransitionVersion,
    UpdateDraftVersion,
)
from catalog.application.use_cases.web_sessions import WebSessions
from catalog.application.use_cases.workflow_runs import WorkflowRuns
from catalog.domain.entities.principal import ANONYMOUS_DEV, Principal
from catalog.domain.services.lint_policy import LintPolicies

log = logging.getLogger(__name__)


class UseCases(Protocol):
    register_api: RegisterApi
    get_api: GetApi
    search_apis: SearchApis
    transition_api: TransitionApi
    delete_api: DeleteApi
    restore_api: RestoreApi
    import_openapi: ImportOpenApi
    record_test_evidence: RecordTestEvidence
    fetch_contract: FetchContract
    rate_limiter: RateLimiter
    contract_fetch_rate_limit: int
    list_versions: ListVersions
    update_draft_version: UpdateDraftVersion
    get_version: GetVersion
    transition_version: TransitionVersion
    compare_versions: CompareVersions
    create_draft: CreateDraft
    list_drafts: ListDrafts
    get_draft: GetDraft
    update_draft: UpdateDraft
    discard_draft: DiscardDraft
    publish_draft: PublishDraft
    check_contract: CheckContract
    promote_version: PromoteVersion
    list_deployments: ListDeployments
    search_operations: SearchOperations
    put_environment: PutEnvironment
    list_environments: ListEnvironments
    delete_environment: DeleteEnvironment
    put_global_environment: PutGlobalEnvironment
    list_global_environments: ListGlobalEnvironments
    delete_global_environment: DeleteGlobalEnvironment
    put_variable: PutVariable
    list_variables: ListVariables
    delete_variable: DeleteVariable
    resolve_variables: ResolveVariables
    lint_policies: LintPolicies
    try_operation: TryOperation
    list_audit_events: ListAuditEvents
    get_api_docs: GetApiDocs
    access: AccessPolicy
    token_verifier: TokenVerifier | None
    create_team: CreateTeam
    get_team: GetTeam
    list_teams: ListTeams
    list_members: ListMembers
    list_users: ListUsers
    set_member: SetMember
    remove_member: RemoveMember
    record_sign_in: RecordSignIn
    update_api: UpdateApi
    put_dependency: PutDependency
    delete_dependency: DeleteDependency
    list_dependencies: ListDependencies
    list_migrations: ListMigrations
    discussions: Discussions
    notifications: Notifications
    consumer_test_cases: ConsumerTestCaseRepository
    consumer_test_reviews: ConsumerTestReviews
    example_sets: ExampleSets
    workflows: WorkflowRepository
    workflow_runs: WorkflowRuns
    web_sessions: WebSessions | None
    secure_cookie: bool


def use_cases(request: Request) -> UseCases:
    container: UseCases = request.app.state.container
    return container


_SIGN_IN_TTL_S = 300.0


# `__Host-` (over https) pins the cookie to this exact host and path: no subdomain can set or read it.
SESSION_COOKIE, SESSION_COOKIE_DEV = "__Host-mason_session", "mason_session"
LOGIN_COOKIE, LOGIN_COOKIE_DEV = "__Host-mason_login", "mason_login"
# Sent by Mason's UI on every request. A custom header cannot be set cross-site without a CORS
# preflight Mason never approves, so a forged form or link cannot ride the session cookie.
CSRF_HEADER = "x-mason-csrf"
_SAFE_METHODS = ("GET", "HEAD", "OPTIONS")


def session_cookie_name(secure: bool) -> str:
    return SESSION_COOKIE if secure else SESSION_COOKIE_DEV


def login_cookie_name(secure: bool) -> str:
    return LOGIN_COOKIE if secure else LOGIN_COOKIE_DEV


def require_csrf_header(request: Request) -> None:
    if request.method not in _SAFE_METHODS and request.headers.get(CSRF_HEADER) != "1":
        raise Forbidden("Missing X-Mason-CSRF header")


def current_principal(request: Request) -> Principal:
    """Authenticate the request: a bearer token (scripts, CI) or the browser's session cookie (BFF).

    With auth off (local development) everyone is a dev admin.
    """
    c = use_cases(request)
    if not c.access.enabled:
        return ANONYMOUS_DEV
    header = request.headers.get("authorization", "")
    scheme, _, token = header.partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        return _from_session(request, c)
    if c.token_verifier is None:  # misconfiguration: fail closed
        raise NotAuthenticated("Authentication is not configured")
    try:
        who = c.token_verifier.verify(token.strip())
    except InvalidToken as e:
        # The client only learns "Invalid token" (no oracle); the operator learns why (never the token).
        log.warning("token rejected: %s", e)
        raise NotAuthenticated("Invalid token") from e
    _remember(request, c, who)
    return who


def _remember(request: Request, c: UseCases, who: Principal) -> None:
    """Keep the user's display data fresh without writing on every request."""
    seen: dict[Principal, float] = request.app.state.__dict__.setdefault("seen", {})
    now = time.monotonic()
    if now - seen.get(who, -_SIGN_IN_TTL_S) >= _SIGN_IN_TTL_S:
        c.record_sign_in.execute(who)
        seen[who] = now


def _from_session(request: Request, c: UseCases) -> Principal:
    session_id = request.cookies.get(session_cookie_name(c.secure_cookie))
    if not session_id or c.web_sessions is None:
        raise NotAuthenticated("Sign-in required")
    who = c.web_sessions.resolve(session_id)
    if who is None:
        raise NotAuthenticated("Session expired")
    require_csrf_header(request)
    return who
