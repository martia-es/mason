import uuid
from datetime import date, datetime
from typing import Any

from sqlalchemy import Boolean, Date, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    pass


class ApiRow(Base):
    __tablename__ = "api"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    slug: Mapped[str] = mapped_column(String(100), unique=True, index=True)
    name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text, default="")
    owner_team_id: Mapped[str] = mapped_column(String(100))
    lifecycle: Mapped[str] = mapped_column(String(20))
    tags: Mapped[list[str]] = mapped_column(ARRAY(String), default=list)
    repo_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    deleted_by: Mapped[str | None] = mapped_column(String(200), nullable=True)


class ApiVersionRow(Base):
    __tablename__ = "api_version"
    __table_args__ = (UniqueConstraint("api_id", "version"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    api_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("api.id"), index=True)
    version: Mapped[str] = mapped_column(String(100))
    contract: Mapped[dict[str, Any]] = mapped_column(JSONB)
    contract_sha256: Mapped[str] = mapped_column(String(64))
    lifecycle: Mapped[str] = mapped_column(String(20))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    deprecated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    sunset: Mapped[date | None] = mapped_column(Date, nullable=True)
    successor: Mapped[str | None] = mapped_column(String(100), nullable=True)
    test_evidence: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)


class ConsumerTestCaseRow(Base):
    __tablename__ = "consumer_test_case"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    api_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("api.id", ondelete="CASCADE"), index=True)
    submitted_by: Mapped[str] = mapped_column(String(255), index=True)
    method: Mapped[str] = mapped_column(String(10))
    path: Mapped[str] = mapped_column(Text)
    request: Mapped[dict[str, Any]] = mapped_column(JSONB)
    expected_status: Mapped[int] = mapped_column(Integer)
    expected_body: Mapped[Any] = mapped_column(JSONB, nullable=True)
    approved: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class ConsumerTestSampleRow(Base):
    __tablename__ = "consumer_test_sample"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    api_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("api.id", ondelete="CASCADE"), index=True)
    version: Mapped[str] = mapped_column(String(100))
    contract_sha256: Mapped[str] = mapped_column(String(64))
    case_ids: Mapped[list[str]] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    consumed: Mapped[bool] = mapped_column(Boolean, default=False)


class LintReportRow(Base):
    __tablename__ = "lint_report"

    api_version_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("api_version.id"), primary_key=True
    )
    findings: Mapped[list[dict[str, Any]]] = mapped_column(JSONB)
    score: Mapped[int] = mapped_column(Integer)


class OperationRow(Base):
    """Search index of a version's operations; written in the same transaction as the version."""

    __tablename__ = "api_operation"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    api_version_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("api_version.id"), index=True)
    method: Mapped[str] = mapped_column(String(10), index=True)
    path: Mapped[str] = mapped_column(Text)
    operation_id: Mapped[str | None] = mapped_column(Text, nullable=True)
    summary: Mapped[str] = mapped_column(Text, default="")
    description: Mapped[str] = mapped_column(Text, default="")
    tags: Mapped[list[str]] = mapped_column(ARRAY(String), default=list)
    deprecated: Mapped[bool] = mapped_column(Boolean, default=False)


class GlobalEnvironmentRow(Base):
    __tablename__ = "global_environment"

    name: Mapped[str] = mapped_column(String(32), primary_key=True)
    description: Mapped[str] = mapped_column(Text, default="")
    console_rule: Mapped[str] = mapped_column(String(10), default="open")
    requires_published: Mapped[bool] = mapped_column(Boolean, default=False)
    requires_deployed_in: Mapped[str | None] = mapped_column(String(32), nullable=True)
    allows_example_sets: Mapped[bool] = mapped_column(Boolean, default=False)


class EnvironmentRow(Base):
    __tablename__ = "environment"
    __table_args__ = (UniqueConstraint("api_id", "name"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    api_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("api.id"), index=True)
    name: Mapped[str] = mapped_column(String(32), ForeignKey("global_environment.name"))
    base_url: Mapped[str] = mapped_column(Text)
    credentials: Mapped[dict[str, str]] = mapped_column(JSONB, default=dict)  # references only


class ContractDraftRow(Base):
    """Mutable working copy of a version's contract; becomes an `api_version` when published."""

    __tablename__ = "contract_draft"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    api_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("api.id", ondelete="CASCADE"), index=True)
    base_version: Mapped[str] = mapped_column(String(100))
    contract: Mapped[dict[str, Any]] = mapped_column(JSONB)
    author: Mapped[str] = mapped_column(String(255))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class DeploymentRow(Base):
    """Append-only: the current deployment of an environment is the latest one."""

    __tablename__ = "deployment"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    api_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("api.id", ondelete="CASCADE"))
    environment: Mapped[str] = mapped_column(
        String(32), ForeignKey("global_environment.name", ondelete="CASCADE")
    )
    version: Mapped[str] = mapped_column(String(100))
    by: Mapped[str] = mapped_column(String(255))
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class DiscussionThreadRow(Base):
    __tablename__ = "discussion_thread"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    api_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("api.id", ondelete="CASCADE"), index=True)
    audience: Mapped[str] = mapped_column(String(10), index=True)
    title: Mapped[str] = mapped_column(String(200))
    created_by: Mapped[str] = mapped_column(String(255), index=True)
    created_by_name: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)


class DiscussionMessageRow(Base):
    __tablename__ = "discussion_message"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    thread_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("discussion_thread.id", ondelete="CASCADE"), index=True
    )
    author: Mapped[str] = mapped_column(String(255))
    author_name: Mapped[str] = mapped_column(Text)
    body: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)


class NotificationRow(Base):
    __tablename__ = "notification"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    recipient: Mapped[str] = mapped_column(String(255), index=True)
    kind: Mapped[str] = mapped_column(String(30))
    api_slug: Mapped[str] = mapped_column(String(100))
    thread_id: Mapped[str] = mapped_column(String(36))
    audience: Mapped[str] = mapped_column(String(10))
    actor: Mapped[str] = mapped_column(String(255))
    title: Mapped[str] = mapped_column(String(200))
    body: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class ExampleSetRow(Base):
    """Example request data for one operation in one environment, shared by the owner team."""

    __tablename__ = "example_set"
    __table_args__ = (UniqueConstraint("api_id", "environment", "method", "path", "name"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    api_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("api.id", ondelete="CASCADE"), index=True)
    environment: Mapped[str] = mapped_column(
        String(32), ForeignKey("global_environment.name", ondelete="CASCADE")
    )
    method: Mapped[str] = mapped_column(String(10))
    path: Mapped[str] = mapped_column(Text)
    name: Mapped[str] = mapped_column(String(80))
    description: Mapped[str] = mapped_column(Text, default="")
    request: Mapped[dict[str, Any]] = mapped_column(JSONB)
    updated_by: Mapped[str] = mapped_column(String(255))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class WorkflowRow(Base):
    """A workflow definition (ordered steps as JSON). Not executed by the catalog."""

    __tablename__ = "workflow"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text, default="")
    steps: Mapped[list[dict[str, Any]]] = mapped_column(JSONB)
    status: Mapped[str] = mapped_column(String(20), default="draft")
    owner_team_id: Mapped[str] = mapped_column(String(100), default="")
    created_by: Mapped[str] = mapped_column(String(255), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class WorkflowRunRow(Base):
    """One execution of a workflow: status per step, never request or response payloads."""

    __tablename__ = "workflow_run"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    workflow_id: Mapped[str] = mapped_column(
        ForeignKey("workflow.id", ondelete="CASCADE"), index=True
    )
    workflow_name: Mapped[str] = mapped_column(String(200))
    environment: Mapped[str] = mapped_column(String(32))
    status: Mapped[str] = mapped_column(String(20), index=True)
    started_by: Mapped[str] = mapped_column(String(255))
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    heartbeat_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    input_keys: Mapped[list[str]] = mapped_column(JSONB)
    results: Mapped[list[dict[str, Any]]] = mapped_column(JSONB)


class VariableRow(Base):
    """Key and secrecy of a variable. `api_id` NULL = global."""

    __tablename__ = "env_variable"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    api_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("api.id", ondelete="CASCADE"), nullable=True, index=True
    )
    key: Mapped[str] = mapped_column(String(64))
    is_secret: Mapped[bool] = mapped_column(Boolean, default=False)


class VariableValueRow(Base):
    __tablename__ = "env_variable_value"

    variable_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("env_variable.id", ondelete="CASCADE"), primary_key=True
    )
    environment: Mapped[str] = mapped_column(
        String(32), ForeignKey("global_environment.name", ondelete="CASCADE"), primary_key=True
    )
    value: Mapped[str] = mapped_column(Text)  # a reference when the variable is secret


class AuditEventRow(Base):
    __tablename__ = "audit_event"
    __table_args__ = {"info": {"audit_retention_index": True}}  # noqa: RUF012  (SQLAlchemy declares it per instance)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    action: Mapped[str] = mapped_column(String(50))
    outcome: Mapped[str] = mapped_column(String(30))
    actor: Mapped[str] = mapped_column(Text)
    api_slug: Mapped[str | None] = mapped_column(Text, nullable=True, index=True)
    version: Mapped[str | None] = mapped_column(Text, nullable=True)
    environment: Mapped[str | None] = mapped_column(Text, nullable=True)
    method: Mapped[str | None] = mapped_column(String(10), nullable=True)
    path: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[int | None] = mapped_column(Integer, nullable=True)
    duration_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    detail: Mapped[str | None] = mapped_column(Text, nullable=True)


class UserRow(Base):
    __tablename__ = "app_user"

    subject: Mapped[str] = mapped_column(String(255), primary_key=True)
    email: Mapped[str] = mapped_column(Text, default="")
    name: Mapped[str] = mapped_column(Text, default="")
    last_seen: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class TeamRow(Base):
    __tablename__ = "team"

    slug: Mapped[str] = mapped_column(String(100), primary_key=True)
    name: Mapped[str] = mapped_column(String(200))


class TeamMemberRow(Base):
    __tablename__ = "team_member"

    team_slug: Mapped[str] = mapped_column(
        ForeignKey("team.slug", ondelete="CASCADE"), primary_key=True
    )
    subject: Mapped[str] = mapped_column(ForeignKey("app_user.subject"), primary_key=True)
    role: Mapped[str] = mapped_column(String(20))


class ApiDependencyRow(Base):
    __tablename__ = "api_dependency"

    api_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("api.id", ondelete="CASCADE"), primary_key=True
    )
    depends_on_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("api.id", ondelete="CASCADE"), primary_key=True, index=True
    )
    note: Mapped[str] = mapped_column(Text, default="")
    source: Mapped[str] = mapped_column(Text, default="declared", server_default="declared")
    last_seen: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class WebSessionRow(Base):
    """A signed-in browser (BFF). `id_hash` is the SHA-256 of the cookie, never the cookie."""

    __tablename__ = "web_session"

    id_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    subject: Mapped[str] = mapped_column(String(255), index=True)
    email: Mapped[str] = mapped_column(Text, default="")
    name: Mapped[str] = mapped_column(Text, default="")
    is_admin: Mapped[bool] = mapped_column(Boolean, default=False)
    id_token: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)


class LoginAttemptRow(Base):
    __tablename__ = "login_attempt"

    state_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    code_verifier: Mapped[str] = mapped_column(Text)
    nonce: Mapped[str] = mapped_column(Text)
    return_to: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
