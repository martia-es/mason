from datetime import date, datetime
from typing import Annotated, Any, Literal, Self

from pydantic import BaseModel, Field, model_validator

from catalog.domain.entities.api import Api, Lifecycle
from catalog.domain.entities.api_version import ApiVersion
from catalog.domain.entities.discussion import DiscussionMessage, DiscussionThread
from catalog.domain.entities.notification import Notification
from catalog.domain.entities.team import TeamRole


class RegisterApiRequest(BaseModel):
    slug: str = Field(pattern=r"^[a-z0-9]+(-[a-z0-9]+)*$")
    name: str = Field(min_length=1)
    owner_team_id: str = Field(min_length=1)
    description: str = ""
    tags: list[str] = []


class UpdateApiRequest(BaseModel):
    """Only the fields sent change. `repo_url: null` clears the repository."""

    name: str | None = Field(default=None, max_length=200)
    description: str | None = None
    tags: list[str] | None = Field(default=None, max_length=50)
    repo_url: str | None = None


class DependencyRequest(BaseModel):
    note: str = Field(default="", max_length=500)


class DependencyResponse(BaseModel):
    api_slug: str
    depends_on_slug: str
    note: str
    source: Literal["declared", "observed"] = "declared"
    last_seen: datetime | None = None


class DiscussionCreateRequest(BaseModel):
    audience: Literal["team", "open"]
    title: str = Field(min_length=1, max_length=200)
    body: str = Field(min_length=1, max_length=10_000)


class DiscussionReplyRequest(BaseModel):
    body: str = Field(min_length=1, max_length=10_000)


class DiscussionMessageResponse(BaseModel):
    id: str
    author: str
    author_name: str
    body: str
    created_at: datetime

    @classmethod
    def from_domain(cls, message: DiscussionMessage) -> "DiscussionMessageResponse":
        return cls(
            id=message.id,
            author=message.author,
            author_name=message.author_name,
            body=message.body,
            created_at=message.created_at,
        )


class DiscussionThreadResponse(BaseModel):
    id: str
    api_slug: str
    audience: Literal["team", "open"]
    title: str
    created_by: str
    created_by_name: str
    created_at: datetime
    messages: list[DiscussionMessageResponse]

    @classmethod
    def from_domain(cls, thread: DiscussionThread) -> "DiscussionThreadResponse":
        return cls(
            id=thread.id,
            api_slug=thread.api_slug,
            audience=thread.audience,
            title=thread.title,
            created_by=thread.created_by,
            created_by_name=thread.created_by_name,
            created_at=thread.created_at,
            messages=[DiscussionMessageResponse.from_domain(m) for m in thread.messages],
        )


class NotificationResponse(BaseModel):
    id: str
    kind: str
    api_slug: str
    thread_id: str
    audience: Literal["team", "open"]
    actor: str
    title: str
    body: str
    created_at: datetime
    read_at: datetime | None

    @classmethod
    def from_domain(cls, notification: Notification) -> "NotificationResponse":
        return cls(
            id=notification.id,
            kind=notification.kind,
            api_slug=notification.api_slug,
            thread_id=notification.thread_id,
            audience=notification.audience,
            actor=notification.actor,
            title=notification.title,
            body=notification.body,
            created_at=notification.created_at,
            read_at=notification.read_at,
        )


class NotificationListResponse(BaseModel):
    items: list[NotificationResponse]
    unread_count: int


class TransitionRequest(BaseModel):
    target: Lifecycle


class VersionTransitionRequest(BaseModel):
    target: Lifecycle
    sunset: date | None = Field(default=None, description="solo al deprecar: último día de soporte")
    successor: str | None = Field(
        default=None, description="solo al deprecar: versión a la que migrar"
    )
    force: bool = Field(default=False, description="solo admin: retirar antes del sunset")


class TestEvidenceRequest(BaseModel):
    contract_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    covered_operations: list[str] = Field(min_length=1, max_length=1000)
    owner_tests_total: int = Field(ge=1)
    owner_tests_passed: int = Field(ge=0)
    consumer_tests_total: int = Field(default=0, ge=0)
    consumer_tests_passed: int = Field(default=0, ge=0)
    consumer_test_ids_sampled: list[str] = Field(default=[], max_length=1000)
    consumer_test_ids_passed: list[str] = Field(default=[], max_length=1000)
    consumer_sample_id: str | None = Field(default=None, max_length=36)
    commit: str = Field(default="", max_length=100)
    run_url: str = Field(default="", max_length=2048)


class ConsumerTestCaseRequest(BaseModel):
    method: str = Field(pattern=r"(?i)^(get|put|post|delete|options|head|patch|trace)$")
    path: str = Field(min_length=1, max_length=2048)
    path_params: dict[str, str] = {}
    query: dict[str, str | list[str]] = {}
    body: Any = None
    expected_status: int = Field(ge=100, le=599)
    expected_body: Any = None


class ExampleSetRequest(BaseModel):
    environment: str = Field(min_length=1, max_length=32)
    method: str = Field(pattern=r"(?i)^(get|put|post|delete|options|head|patch|trace)$")
    path: str = Field(min_length=1, max_length=2048)
    name: str = Field(min_length=1, max_length=80)
    description: str = Field(default="", max_length=500)
    path_params: dict[str, str] = Field(default={}, max_length=50)
    query: dict[str, str] = Field(default={}, max_length=50)
    headers: dict[str, str] = Field(default={}, max_length=50)
    body: Any = None


class ExampleSetResponse(BaseModel):
    id: str
    environment: str
    method: str
    path: str
    name: str
    description: str
    path_params: dict[str, str]
    query: dict[str, str]
    headers: dict[str, str]
    body: Any
    updated_by: str
    updated_at: datetime | None


class ConsumerTestCaseResponse(BaseModel):
    id: str
    submitted_by: str
    method: str
    path: str
    request: dict[str, Any]
    expected_status: int
    expected_body: Any
    approved: bool
    created_at: datetime | None


class ApiResponse(BaseModel):
    slug: str
    name: str
    owner_team_id: str
    description: str
    lifecycle: Lifecycle
    tags: list[str]
    repo_url: str | None = None
    deleted_at: datetime | None = None
    deleted_by: str | None = None

    @classmethod
    def from_domain(cls, api: Api) -> "ApiResponse":
        return cls(**{k: getattr(api, k) for k in cls.model_fields})


class ImportRequest(BaseModel):
    slug: str = Field(pattern=r"^[a-z0-9]+(-[a-z0-9]+)*$")
    owner_team_id: str = Field(min_length=1)
    contract: dict[str, Any] | None = None
    contract_yaml: str | None = None
    contract_url: str | None = Field(
        default=None,
        max_length=2048,
        description="Public URL of an OpenAPI document, or of its docs page (/docs, /swagger-ui...)",
    )

    @model_validator(mode="after")
    def exactly_one_source(self) -> Self:
        given = [x for x in (self.contract, self.contract_yaml, self.contract_url) if x is not None]
        if len(given) != 1:
            raise ValueError("Provide exactly one of 'contract', 'contract_yaml' or 'contract_url'")
        return self


class FetchContractRequest(BaseModel):
    url: str = Field(min_length=1, max_length=2048)


class FetchContractResponse(BaseModel):
    source_url: str  # where the document was really found (differs from `url` for docs pages)
    contract: dict[str, Any]


class LintFindingResponse(BaseModel):
    rule: str
    severity: str
    location: str
    message: str


class VersionSummary(BaseModel):
    version: str
    lifecycle: Lifecycle
    contract_sha256: str
    lint_score: int
    lint_findings: list[LintFindingResponse]
    created_at: datetime
    deprecated_at: datetime | None = None
    sunset: date | None = None
    successor: str | None = None
    test_evidence: dict[str, Any] | None = None

    @classmethod
    def from_domain(cls, v: ApiVersion) -> "VersionSummary":
        return cls(
            version=v.version,
            lifecycle=v.lifecycle,
            contract_sha256=v.contract_sha256,
            lint_score=v.lint_score,
            lint_findings=[LintFindingResponse(**vars(f)) for f in v.lint_findings],
            created_at=v.created_at,
            deprecated_at=v.deprecated_at,
            sunset=v.sunset,
            successor=v.successor,
            test_evidence=v.test_evidence,
        )


class VersionDetail(VersionSummary):
    contract: dict[str, Any]

    @classmethod
    def from_domain(cls, v: ApiVersion) -> "VersionDetail":
        return cls(**VersionSummary.from_domain(v).model_dump(), contract=v.contract)


class ChangeResponse(BaseModel):
    rule: str
    severity: str
    location: str
    message: str


class CompatibilityResponse(BaseModel):
    against: str
    breaking: int
    changes: list[ChangeResponse]


class DiffResponse(BaseModel):
    old: str
    new: str
    breaking: int
    warnings: int
    changes: list[ChangeResponse]


class ImportResponse(BaseModel):
    compatibility: CompatibilityResponse | None = None
    api: ApiResponse
    api_created: bool
    version: VersionSummary


class ApiPageResponse(BaseModel):
    items: list[ApiResponse]
    total: int
    limit: int
    offset: int


class ParameterDocModel(BaseModel):
    name: str
    location: str
    required: bool
    description: str
    type: str
    example: Any = None


class FieldDocModel(BaseModel):
    path: str
    type: str
    required: bool
    description: str
    constraints: list[str]


class BodyDocModel(BaseModel):
    media_type: str
    media_types: list[str]
    required: bool
    schema_: Any = Field(default=None, alias="schema")
    example: Any = None
    example_source: str
    fields: list[FieldDocModel] = []

    model_config = {"populate_by_name": True}


class ResponseDocModel(BaseModel):
    status: str
    description: str
    media_type: str | None
    schema_: Any = Field(default=None, alias="schema")
    example: Any = None
    example_source: str | None
    fields: list[FieldDocModel] = []

    model_config = {"populate_by_name": True}


class OperationDocModel(BaseModel):
    method: str
    path: str
    operation_id: str | None
    summary: str
    description: str
    tags: list[str]
    deprecated: bool
    parameters: list[ParameterDocModel]
    request_body: BodyDocModel | None
    responses: list[ResponseDocModel]
    security: list[list[str]]
    public: bool
    curl: str


class AuthSchemeDocModel(BaseModel):
    name: str
    type: str
    description: str
    how_to: str


class TagDocModel(BaseModel):
    name: str
    description: str


class DocsResponse(BaseModel):
    api_slug: str
    owner_team_id: str
    repo_url: str | None = None
    api_lifecycle: Lifecycle
    version_lifecycle: Lifecycle
    deprecated: bool
    sunset: date | None = None
    successor: str | None = None
    title: str
    version: str
    description: str
    base_url: str
    tags: list[TagDocModel]
    auth_schemes: list[AuthSchemeDocModel]
    operations: list[OperationDocModel]


class OperationHitResponse(BaseModel):
    api_slug: str
    api_name: str
    version: str
    method: str
    path: str
    operation_id: str | None
    summary: str
    tags: list[str]
    deprecated: bool


class OperationPageResponse(BaseModel):
    items: list[OperationHitResponse]
    total: int
    limit: int
    offset: int


class EnvironmentRequest(BaseModel):
    base_url: str
    credentials: dict[str, str] = {}


class EnvironmentResponse(BaseModel):
    name: str
    base_url: str
    credentials: dict[str, str]  # secret references only, never values


class GlobalEnvironmentRequest(BaseModel):
    description: str = ""
    console_rule: Literal["open", "confirm", "readonly"] = "open"
    requires_published: bool = False  # only published or deprecated versions can be deployed here
    requires_deployed_in: str | None = None  # a version must have been deployed in this one first
    allows_example_sets: bool = False  # owner teams may share example data for the console here


class GlobalEnvironmentResponse(BaseModel):
    name: str
    description: str
    console_rule: Literal["open", "confirm", "readonly"]
    requires_published: bool
    requires_deployed_in: str | None
    allows_example_sets: bool


class VariableRequest(BaseModel):
    is_secret: bool = False
    values: dict[str, str] = {}  # environment -> value (a reference when secret); missing = empty


class VariableResponse(BaseModel):
    key: str
    is_secret: bool
    scope: Literal["global", "api"]
    values: dict[str, str]  # one entry per global environment; secrets are references


class ResolvedBaseUrlResponse(BaseModel):
    base_url: str  # secrets masked
    variables: list[str]


class RulePolicyResponse(BaseModel):
    enabled: bool | None  # None = inherit the linter's built-in behaviour
    severity: Literal["error", "warning", "info"] | None


class LintPolicyResponse(BaseModel):
    block_below: int | None
    rules: dict[str, RulePolicyResponse]


class LintPoliciesResponse(BaseModel):
    """Read-only: policies are versioned as code (`lint-policies.yaml`), not edited here."""

    default: LintPolicyResponse
    organizations: dict[str, LintPolicyResponse]  # keyed by owner team slug


class MultipartPartModel(BaseModel):
    name: str
    value: str | None = None
    content_base64: str | None = None
    filename: str | None = None
    content_type: str | None = None


class TryRequest(BaseModel):
    environment: str
    method: str = Field(pattern="(?i)^(get|put|post|delete|options|head|patch)$")
    path: str  # path template exactly as in the contract
    path_params: dict[str, str] = {}
    query: dict[str, str | list[str]] = {}
    cookies: dict[str, str] = {}
    headers: dict[str, str] = {}
    body: Any = None  # JSON value or raw text
    form: dict[str, str | list[str]] | None = None  # application/x-www-form-urlencoded
    multipart: list[MultipartPartModel] | None = None  # multipart/form-data (files as base64)

    @model_validator(mode="after")
    def one_body_kind(self) -> Self:
        if sum(x is not None for x in (self.body, self.form, self.multipart)) > 1:
            raise ValueError("Use only one of body, form or multipart")
        return self


class TryRequestEcho(BaseModel):
    method: str
    url: str
    headers: dict[str, str]


class TryResponse(BaseModel):
    status: int
    headers: dict[str, str]
    body: str
    body_encoding: Literal["text", "base64"] = "text"  # base64 for binary responses
    truncated: bool
    duration_ms: int
    request: TryRequestEcho


class AuditEventResponse(BaseModel):
    at: datetime
    action: str
    outcome: str
    actor: str
    api_slug: str | None
    version: str | None
    environment: str | None
    method: str | None
    path: str | None
    status: int | None
    duration_ms: int | None
    detail: str | None


class TeamRequest(BaseModel):
    slug: str = Field(pattern=r"^[a-z0-9]+(-[a-z0-9]+)*$", max_length=100)
    name: str = Field(min_length=1, max_length=200)


class TeamResponse(BaseModel):
    slug: str
    name: str


class MemberRequest(BaseModel):
    role: TeamRole = TeamRole.MEMBER


class MemberResponse(BaseModel):
    subject: str
    role: TeamRole
    email: str
    name: str


class UserResponse(BaseModel):
    subject: str
    email: str
    name: str


class MeResponse(BaseModel):
    subject: str
    email: str
    name: str
    is_admin: bool
    auth_enabled: bool


class MigrationItem(BaseModel):
    """One thing a team has to act on: an API of theirs depends on something being phased out."""

    api_slug: str
    depends_on_slug: str
    version: str | None  # None: the whole API is deprecated
    status: Literal["deprecated", "retired"]
    sunset: date | None
    successor: str | None


class PatternFieldRequest(BaseModel):
    name: str = Field(min_length=1, max_length=64)
    type: Literal["string", "integer", "number", "boolean", "date", "datetime", "uuid", "enum"] = (
        "string"
    )
    required: bool = False
    enum: list[str] = []
    description: str = Field(default="", max_length=500)


class CrudPatternRequest(BaseModel):
    pattern: Literal["crud"]
    resource: str = Field(min_length=1, max_length=100)
    fields: list[PatternFieldRequest] = Field(default=[], max_length=100)
    operations: list[Literal["list", "get", "create", "update", "delete"]] = [
        "list",
        "get",
        "create",
        "update",
        "delete",
    ]
    title: str = Field(default="", max_length=200)
    version: str = Field(default="1.0.0", max_length=64)
    description: str = Field(default="", max_length=2000)


class _PatternBase(BaseModel):
    title: str = Field(default="", max_length=200)
    version: str = Field(default="1.0.0", max_length=64)
    description: str = Field(default="", max_length=2000)


class AsyncJobPatternRequest(_PatternBase):
    pattern: Literal["async_job"]
    resource: str = Field(min_length=1, max_length=100)
    input_fields: list[PatternFieldRequest] = Field(default=[], max_length=100)
    result_fields: list[PatternFieldRequest] = Field(default=[], max_length=100)
    cancellable: bool = True


class ActionPatternRequest(_PatternBase):
    pattern: Literal["action"]
    resource: str = Field(min_length=1, max_length=100)
    verb: str = Field(min_length=1, max_length=64)
    input_fields: list[PatternFieldRequest] = Field(default=[], max_length=100)
    result_fields: list[PatternFieldRequest] = Field(default=[], max_length=100)


PatternRequest = Annotated[
    CrudPatternRequest | AsyncJobPatternRequest | ActionPatternRequest,
    Field(discriminator="pattern"),
]


class GenerateContractResponse(BaseModel):
    contract: dict[str, Any]
