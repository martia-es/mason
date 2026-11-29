import time
from typing import Protocol

from fastapi import Request

from catalog.application.errors import NotAuthenticated
from catalog.application.ports.outbound.token_verifier import InvalidToken, TokenVerifier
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
from catalog.application.use_cases.dependencies import (
    DeleteDependency,
    ListDependencies,
    PutDependency,
)
from catalog.application.use_cases.docs import GetApiDocs
from catalog.application.use_cases.environments import (
    DeleteEnvironment,
    DeleteGlobalEnvironment,
    ListEnvironments,
    ListGlobalEnvironments,
    PutEnvironment,
    PutGlobalEnvironment,
)
from catalog.application.use_cases.fetch_contract import FetchContract
from catalog.application.use_cases.metadata import UpdateApi
from catalog.application.use_cases.migrations import ListMigrations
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
    TransitionVersion,
)
from catalog.domain.entities.principal import ANONYMOUS_DEV, Principal
from catalog.domain.services.lint_policy import LintPolicies


class UseCases(Protocol):
    register_api: RegisterApi
    get_api: GetApi
    search_apis: SearchApis
    transition_api: TransitionApi
    delete_api: DeleteApi
    restore_api: RestoreApi
    import_openapi: ImportOpenApi
    fetch_contract: FetchContract
    list_versions: ListVersions
    get_version: GetVersion
    transition_version: TransitionVersion
    compare_versions: CompareVersions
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


def use_cases(request: Request) -> UseCases:
    container: UseCases = request.app.state.container
    return container


_SIGN_IN_TTL_S = 300.0


def current_principal(request: Request) -> Principal:
    """Authenticate the request. With auth off (local development) everyone is a dev admin."""
    c = use_cases(request)
    if not c.access.enabled:
        return ANONYMOUS_DEV
    header = request.headers.get("authorization", "")
    scheme, _, token = header.partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        raise NotAuthenticated("Missing bearer token")
    if c.token_verifier is None:  # misconfiguration: fail closed
        raise NotAuthenticated("Authentication is not configured")
    try:
        who = c.token_verifier.verify(token.strip())
    except InvalidToken as e:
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
