import os
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import timedelta

import redis
from sqlalchemy import Engine, create_engine

from catalog.adapters.outbound.auth.oidc import OidcJwtVerifier, jwks_key_resolver
from catalog.adapters.outbound.auth.oidc_client import HttpOidcClient
from catalog.adapters.outbound.http.forwarder import HttpxForwarder
from catalog.adapters.outbound.persistence.in_memory import (
    InMemoryApiRepository,
    InMemoryApiVersionRepository,
    InMemoryAuditLog,
    InMemoryConsumerTestCaseRepository,
    InMemoryContractDraftRepository,
    InMemoryDependencyRepository,
    InMemoryDeploymentRepository,
    InMemoryDiscussionRepository,
    InMemoryEnvironmentRepository,
    InMemoryExampleSetRepository,
    InMemoryGlobalEnvironmentRepository,
    InMemoryNotificationRepository,
    InMemoryOperationSearch,
    InMemorySessionStore,
    InMemoryTeamRepository,
    InMemoryUnitOfWork,
    InMemoryVariableRepository,
    InMemoryWorkflowRepository,
    InMemoryWorkflowRunRepository,
)
from catalog.adapters.outbound.persistence.sql_audit_log import SqlAuditLog
from catalog.adapters.outbound.persistence.sql_consumer_test_case_repository import (
    SqlConsumerTestCaseRepository,
)
from catalog.adapters.outbound.persistence.sql_contract_draft_repository import (
    SqlContractDraftRepository,
)
from catalog.adapters.outbound.persistence.sql_dependency_repository import SqlDependencyRepository
from catalog.adapters.outbound.persistence.sql_deployment_repository import (
    SqlDeploymentRepository,
)
from catalog.adapters.outbound.persistence.sql_discussion_repository import SqlDiscussionRepository
from catalog.adapters.outbound.persistence.sql_environment_repository import (
    SqlEnvironmentRepository,
    SqlGlobalEnvironmentRepository,
)
from catalog.adapters.outbound.persistence.sql_example_set_repository import (
    SqlExampleSetRepository,
)
from catalog.adapters.outbound.persistence.sql_notification_repository import (
    SqlNotificationRepository,
)
from catalog.adapters.outbound.persistence.sql_operation_search import SqlOperationSearch
from catalog.adapters.outbound.persistence.sql_repository import SqlApiRepository
from catalog.adapters.outbound.persistence.sql_session_store import SqlSessionStore
from catalog.adapters.outbound.persistence.sql_team_repository import SqlTeamRepository
from catalog.adapters.outbound.persistence.sql_unit_of_work import SqlUnitOfWork
from catalog.adapters.outbound.persistence.sql_variable_repository import SqlVariableRepository
from catalog.adapters.outbound.persistence.sql_version_repository import SqlApiVersionRepository
from catalog.adapters.outbound.persistence.sql_workflow_repository import SqlWorkflowRepository
from catalog.adapters.outbound.persistence.sql_workflow_run_repository import (
    SqlWorkflowRunRepository,
)
from catalog.adapters.outbound.rate_limit.redis_limiter import RedisRateLimiter
from catalog.adapters.outbound.rate_limit.sliding_window import SlidingWindowRateLimiter
from catalog.adapters.outbound.secrets.composite import CompositeSecretResolver
from catalog.adapters.outbound.secrets.env import EnvSecretResolver
from catalog.adapters.outbound.secrets.vault import VaultSecretResolver
from catalog.adapters.outbound.validation.openapi31 import OpenApi31Validator
from catalog.application.ports.outbound.api_repository import ApiRepository
from catalog.application.ports.outbound.api_version_repository import ApiVersionRepository
from catalog.application.ports.outbound.audit_log import AuditLog
from catalog.application.ports.outbound.consumer_test_case_repository import (
    ConsumerTestCaseRepository,
)
from catalog.application.ports.outbound.contract_draft_repository import ContractDraftRepository
from catalog.application.ports.outbound.dependency_repository import DependencyRepository
from catalog.application.ports.outbound.deployment_repository import DeploymentRepository
from catalog.application.ports.outbound.discussion_repository import DiscussionRepository
from catalog.application.ports.outbound.environment_repository import EnvironmentRepository
from catalog.application.ports.outbound.example_set_repository import ExampleSetRepository
from catalog.application.ports.outbound.global_environment_repository import (
    GlobalEnvironmentRepository,
)
from catalog.application.ports.outbound.http_forwarder import HttpForwarder
from catalog.application.ports.outbound.notification_repository import NotificationRepository
from catalog.application.ports.outbound.oidc_client import OidcClient
from catalog.application.ports.outbound.operation_search import OperationSearch
from catalog.application.ports.outbound.rate_limiter import RateLimiter
from catalog.application.ports.outbound.secret_resolver import SecretResolver
from catalog.application.ports.outbound.session_store import SessionStore
from catalog.application.ports.outbound.team_repository import TeamRepository
from catalog.application.ports.outbound.token_verifier import TokenVerifier
from catalog.application.ports.outbound.unit_of_work import UnitOfWorkFactory
from catalog.application.ports.outbound.variable_repository import VariableRepository
from catalog.application.ports.outbound.workflow_repository import WorkflowRepository
from catalog.application.ports.outbound.workflow_run_repository import WorkflowRunRepository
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
    AnalyzeDraft,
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
from catalog.application.use_cases.proxy import ProxyPolicy, TryOperation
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
from catalog.application.use_cases.web_sessions import SessionPolicy, WebSessions
from catalog.application.use_cases.workflow_runs import WorkflowRuns
from catalog.bootstrap.lint_policies import load_lint_policies
from catalog.bootstrap.migrations import upgrade_to_head
from catalog.bootstrap.settings import (
    check_proxy_needs_auth,
    load_auth_settings,
    load_proxy_settings,
    load_vault_settings,
)
from catalog.domain.services.lint_policy import LintPolicies


@dataclass
class ProxyWiring:
    policy: ProxyPolicy
    secrets: SecretResolver
    forwarder: HttpForwarder
    limiter: RateLimiter


def default_secret_resolver() -> SecretResolver:
    resolvers: dict[str, SecretResolver] = {"env://": EnvSecretResolver()}
    vault = load_vault_settings()
    if vault is not None:
        resolvers["vault://"] = VaultSecretResolver(
            vault.addr, vault.token, vault.prefix, allow_insecure=vault.allow_insecure
        )
    return resolvers["env://"] if len(resolvers) == 1 else CompositeSecretResolver(resolvers)


def default_proxy_wiring() -> ProxyWiring:
    settings = load_proxy_settings()
    limiter: RateLimiter
    if settings.redis_url:  # shared across replicas
        limiter = RedisRateLimiter(
            redis.Redis.from_url(settings.redis_url, socket_timeout=2, socket_connect_timeout=2)
        )
    else:  # per process: fine for a single instance / local development
        limiter = SlidingWindowRateLimiter()
    return ProxyWiring(
        policy=settings.policy,
        secrets=default_secret_resolver(),
        forwarder=HttpxForwarder(settings.allowed_networks),
        limiter=limiter,
    )


@dataclass
class AuthWiring:
    enabled: bool
    verifier: TokenVerifier | None = None
    oidc_client: OidcClient | None = None  # browser sign-in (BFF); None: bearer tokens only
    session_policy: SessionPolicy = field(default_factory=SessionPolicy)
    secure_cookie: bool = True


def default_auth_wiring() -> AuthWiring:
    settings = load_auth_settings()
    if not settings.enabled:
        return AuthWiring(enabled=False)
    issuer = (
        [settings.issuer, *settings.issuer_aliases] if settings.issuer_aliases else settings.issuer
    )
    keys = jwks_key_resolver(settings.jwks_url)
    browser = settings.browser
    return AuthWiring(
        enabled=True,
        oidc_client=HttpOidcClient(
            issuer,
            browser.client_id,
            browser.client_secret,
            browser.redirect_uri,
            browser.scope,
            keys,
            post_logout_redirect_uri=browser.app_origin + "/",
        )
        if browser
        else None,
        session_policy=SessionPolicy(
            idle=timedelta(minutes=browser.session_idle_minutes),
            absolute=timedelta(hours=browser.session_max_hours),
            principal_token=browser.principal_token,
        )
        if browser
        else SessionPolicy(),
        secure_cookie=browser.secure_cookie if browser else True,
        verifier=OidcJwtVerifier(
            issuer,
            settings.audience,
            keys,
            settings.admin_role,
            settings.roles_claim,
            admin_emails=settings.admin_emails,
            allowed_domains=settings.allowed_domains,
            domain_claim=settings.domain_claim,
        ),
    )


@dataclass
class Container:
    register_api: RegisterApi
    get_api: GetApi
    search_apis: SearchApis
    transition_api: TransitionApi
    delete_api: DeleteApi
    restore_api: RestoreApi
    import_openapi: ImportOpenApi
    fetch_contract: FetchContract
    rate_limiter: RateLimiter
    contract_fetch_rate_limit: int
    list_versions: ListVersions
    update_draft_version: UpdateDraftVersion
    get_version: GetVersion
    transition_version: TransitionVersion
    record_test_evidence: RecordTestEvidence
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
    get_api_docs: GetApiDocs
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
    web_sessions: WebSessions | None = None  # browser sign-in (BFF), when configured
    secure_cookie: bool = True


def _assemble(
    apis: ApiRepository,
    versions: ApiVersionRepository,
    uow_factory: UnitOfWorkFactory,
    operations: OperationSearch,
    envs: EnvironmentRepository,
    audit: AuditLog,
    proxy: ProxyWiring,
    teams: TeamRepository,
    auth: AuthWiring,
    deps: DependencyRepository,
    global_envs: GlobalEnvironmentRepository,
    variables: VariableRepository,
    drafts: ContractDraftRepository,
    deployments: DeploymentRepository,
    discussions: DiscussionRepository,
    notifications: NotificationRepository,
    consumer_cases: ConsumerTestCaseRepository,
    example_sets: ExampleSetRepository,
    workflows: WorkflowRepository,
    workflow_runs: WorkflowRunRepository,
    run_in_background: Callable[[Callable[[], None]], object],
    sessions: SessionStore,
) -> Container:
    access = AccessPolicy(auth.enabled, teams, apis, versions)
    try_operation = TryOperation(
        apis,
        versions,
        envs,
        proxy.secrets,
        proxy.forwarder,
        proxy.limiter,
        audit,
        proxy.policy,
        global_envs,
        ResolveVariables(variables, proxy.secrets),
    )
    record_sign_in = RecordSignIn(teams)
    web_sessions = (
        WebSessions(
            auth.oidc_client, auth.verifier, sessions, record_sign_in.execute, auth.session_policy
        )
        if auth.enabled and auth.oidc_client and auth.verifier
        else None
    )
    lint_policies = load_lint_policies()
    validator = OpenApi31Validator()
    import_openapi = ImportOpenApi(uow_factory, validator, lint_policies)
    transition_version = TransitionVersion(versions)
    record_test_evidence = RecordTestEvidence(versions, consumer_cases)
    analyze_draft = AnalyzeDraft(apis, versions, validator, lint_policies)
    return Container(
        register_api=RegisterApi(apis),
        get_api=GetApi(apis),
        search_apis=SearchApis(apis),
        transition_api=TransitionApi(apis, versions),
        delete_api=DeleteApi(apis, audit, access),
        restore_api=RestoreApi(apis, audit, access),
        import_openapi=import_openapi,
        lint_policies=lint_policies,
        fetch_contract=FetchContract(proxy.forwarder),
        rate_limiter=proxy.limiter,
        contract_fetch_rate_limit=proxy.policy.rate_per_contract_fetch_per_minute,
        list_versions=ListVersions(apis, versions),
        get_version=GetVersion(versions),
        update_draft_version=UpdateDraftVersion(uow_factory, validator, lint_policies),
        transition_version=transition_version,
        record_test_evidence=record_test_evidence,
        compare_versions=CompareVersions(versions),
        create_draft=CreateDraft(apis, versions, drafts, analyze_draft),
        list_drafts=ListDrafts(apis, drafts),
        get_draft=GetDraft(drafts, analyze_draft),
        update_draft=UpdateDraft(drafts, analyze_draft),
        discard_draft=DiscardDraft(drafts),
        publish_draft=PublishDraft(
            apis, drafts, import_openapi, transition_version, record_test_evidence
        ),
        check_contract=CheckContract(apis, versions, validator, lint_policies),
        promote_version=PromoteVersion(apis, versions, global_envs, deployments, audit),
        list_deployments=ListDeployments(apis, deployments),
        get_api_docs=GetApiDocs(apis, versions),
        search_operations=SearchOperations(operations),
        put_environment=PutEnvironment(apis, envs, proxy.secrets, global_envs),
        list_environments=ListEnvironments(apis, envs),
        delete_environment=DeleteEnvironment(envs),
        put_global_environment=PutGlobalEnvironment(global_envs),
        list_global_environments=ListGlobalEnvironments(global_envs),
        delete_global_environment=DeleteGlobalEnvironment(global_envs, envs, variables),
        put_variable=PutVariable(apis, variables, global_envs, proxy.secrets),
        list_variables=ListVariables(apis, variables),
        delete_variable=DeleteVariable(variables),
        resolve_variables=ResolveVariables(variables, proxy.secrets),
        try_operation=try_operation,
        list_audit_events=ListAuditEvents(audit),
        access=access,
        token_verifier=auth.verifier,
        create_team=CreateTeam(teams),
        get_team=GetTeam(teams),
        list_teams=ListTeams(teams),
        list_members=ListMembers(teams),
        list_users=ListUsers(teams),
        set_member=SetMember(teams, access),
        remove_member=RemoveMember(teams, access),
        record_sign_in=record_sign_in,
        web_sessions=web_sessions,
        secure_cookie=auth.secure_cookie,
        update_api=UpdateApi(apis, access),
        put_dependency=PutDependency(apis, deps, access),
        delete_dependency=DeleteDependency(deps, access),
        list_dependencies=ListDependencies(apis, deps, access),
        list_migrations=ListMigrations(apis, versions, deps, access),
        discussions=Discussions(apis, discussions, notifications, access),
        notifications=Notifications(notifications),
        consumer_test_cases=consumer_cases,
        consumer_test_reviews=ConsumerTestReviews(notifications, access),
        example_sets=ExampleSets(example_sets, versions, global_envs, access),
        workflows=workflows,
        workflow_runs=WorkflowRuns(
            workflows,
            workflow_runs,
            versions,
            global_envs,
            try_operation,
            access,
            run_in_background,
            dependencies=deps,
        ),
    )


def _background_runner() -> Callable[[Callable[[], None]], object]:
    """Where workflow runs execute: a small pool, so one slow run cannot starve the others."""
    return ThreadPoolExecutor(max_workers=4, thread_name_prefix="workflow-run").submit


def build_sql_container(
    engine: Engine, proxy: ProxyWiring | None = None, auth: AuthWiring | None = None
) -> Container:
    return _assemble(
        SqlApiRepository(engine),
        SqlApiVersionRepository(engine),
        lambda: SqlUnitOfWork(engine),
        SqlOperationSearch(engine),
        SqlEnvironmentRepository(engine),
        SqlAuditLog(engine, load_proxy_settings().audit_retention_days),
        proxy or default_proxy_wiring(),
        SqlTeamRepository(engine),
        auth or AuthWiring(enabled=False),
        SqlDependencyRepository(engine),
        SqlGlobalEnvironmentRepository(engine),
        SqlVariableRepository(engine),
        SqlContractDraftRepository(engine),
        SqlDeploymentRepository(engine),
        SqlDiscussionRepository(engine),
        SqlNotificationRepository(engine),
        SqlConsumerTestCaseRepository(engine),
        SqlExampleSetRepository(engine),
        SqlWorkflowRepository(engine),
        SqlWorkflowRunRepository(engine),
        _background_runner(),
        SqlSessionStore(engine),
    )


def build_memory_container(
    proxy: ProxyWiring | None = None, auth: AuthWiring | None = None
) -> Container:
    apis, versions = InMemoryApiRepository(), InMemoryApiVersionRepository()
    return _assemble(
        apis,
        versions,
        lambda: InMemoryUnitOfWork(apis, versions),
        InMemoryOperationSearch(apis, versions),
        InMemoryEnvironmentRepository(),
        InMemoryAuditLog(load_proxy_settings().audit_retention_days),
        proxy or default_proxy_wiring(),
        InMemoryTeamRepository(),
        auth or AuthWiring(enabled=False),
        InMemoryDependencyRepository(),
        InMemoryGlobalEnvironmentRepository(),
        InMemoryVariableRepository(),
        InMemoryContractDraftRepository(),
        InMemoryDeploymentRepository(),
        InMemoryDiscussionRepository(),
        InMemoryNotificationRepository(),
        InMemoryConsumerTestCaseRepository(),
        InMemoryExampleSetRepository(),
        InMemoryWorkflowRepository(),
        InMemoryWorkflowRunRepository(),
        _background_runner(),
        InMemorySessionStore(),
    )


def build_container() -> Container:
    """Production entry point: configuration from the environment, validated at startup.

    PostgreSQL if DATABASE_URL is set, in-memory otherwise.
    """
    proxy = default_proxy_wiring()
    auth = default_auth_wiring()
    check_proxy_needs_auth(load_proxy_settings(), load_auth_settings())
    url = os.environ.get("DATABASE_URL")
    if url and os.environ.get("MASON_AUTO_MIGRATE", "").strip().lower() in ("1", "true", "yes"):
        upgrade_to_head()
    if url:
        return build_sql_container(create_engine(url), proxy, auth)
    return build_memory_container(proxy, auth)
