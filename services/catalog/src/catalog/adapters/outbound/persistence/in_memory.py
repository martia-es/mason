from __future__ import annotations

import copy
import dataclasses
import threading
import uuid
from collections.abc import Sequence
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from types import TracebackType
from typing import Self

from catalog.application.errors import (
    ApiAlreadyExists,
    TeamAlreadyExists,
    UserUnknown,
    VersionAlreadyExists,
)
from catalog.application.ports.outbound.api_repository import ApiPage, ApiQuery
from catalog.application.ports.outbound.operation_search import (
    OperationHit,
    OperationPage,
    OperationQuery,
)
from catalog.domain.entities.api import Api, Lifecycle
from catalog.domain.entities.api_version import ApiVersion
from catalog.domain.entities.audit_event import AuditEvent
from catalog.domain.entities.consumer_test_case import ConsumerTestCase, ConsumerTestSample
from catalog.domain.entities.contract_draft import ContractDraft
from catalog.domain.entities.dependency import Dependency
from catalog.domain.entities.deployment import Deployment
from catalog.domain.entities.discussion import Audience, DiscussionMessage, DiscussionThread
from catalog.domain.entities.environment import Environment
from catalog.domain.entities.example_set import ExampleSet
from catalog.domain.entities.global_environment import GlobalEnvironment
from catalog.domain.entities.notification import Notification, NotificationKind
from catalog.domain.entities.principal import Principal
from catalog.domain.entities.team import Member, Team, TeamRole, User
from catalog.domain.entities.variable import Variable
from catalog.domain.entities.web_session import LoginAttempt, WebSession
from catalog.domain.entities.workflow import Workflow
from catalog.domain.entities.workflow_run import RUNNING, WorkflowRun
from catalog.domain.services.operations import extract_operations
from catalog.domain.services.relevance import api_score, operation_score


def _haystack(api: Api) -> str:
    return " ".join([api.slug, api.name, api.description, *api.tags]).lower()


class InMemoryApiRepository:
    def __init__(self) -> None:
        self._apis: dict[str, Api] = {}

    def add(self, api: Api) -> None:
        if api.slug in self._apis:
            raise ApiAlreadyExists(api.slug)
        self._apis[api.slug] = api

    def save(self, api: Api) -> None:
        self._apis[api.slug] = api

    def get_by_slug(self, slug: str, *, include_deleted: bool = False) -> Api | None:
        api = self._apis.get(slug)
        return api if api is not None and (include_deleted or not api.is_deleted) else None

    def search(self, query: ApiQuery) -> ApiPage:
        needle = query.text.lower() if query.text else None
        matches = [
            a
            for a in sorted(self._apis.values(), key=lambda a: a.slug)
            if a.is_deleted is query.deleted
            and (needle is None or needle in _haystack(a))
            and (query.tag is None or query.tag in a.tags)
            and (query.lifecycle is None or a.lifecycle is query.lifecycle)
            and (query.owner_team_id is None or a.owner_team_id == query.owner_team_id)
            and query.visibility.can_see(a.owner_team_id, a.lifecycle)
        ]
        if needle:  # most relevant first; the slug order above breaks ties (sort is stable)
            matches.sort(key=lambda a: -api_score(needle, a.slug, a.name, a.tags, a.description))
        return ApiPage(matches[query.offset : query.offset + query.limit], len(matches))

    def snapshot(self) -> dict[str, Api]:
        return dict(self._apis)

    def restore(self, snapshot: dict[str, Api]) -> None:
        self._apis = snapshot


class InMemoryApiVersionRepository:
    def __init__(self) -> None:
        self._items: dict[tuple[str, str], ApiVersion] = {}

    def add(self, version: ApiVersion) -> None:
        key = (version.api_slug, version.version)
        if key in self._items:
            raise VersionAlreadyExists(f"{key[0]}@{key[1]}")
        self._items[key] = version

    def save_draft(self, version: ApiVersion, expected_sha256: str) -> None:
        from catalog.domain.exceptions import InvalidDraft

        current = self.get(version.api_slug, version.version)
        if current is None or current.lifecycle is not Lifecycle.DRAFT:
            raise InvalidDraft("Only an unpublished draft version can be edited")
        if current.contract_sha256 != expected_sha256:
            raise InvalidDraft("The draft changed since you opened it. Reload before saving")
        self._items[(version.api_slug, version.version)] = version

    def _require_same_contract(self, version: ApiVersion) -> ApiVersion:
        from catalog.domain.exceptions import InvalidDraft

        current = self.get(version.api_slug, version.version)
        if current is None or current.contract_sha256 != version.contract_sha256:
            raise InvalidDraft("The contract changed. Reload before continuing")
        return current

    def save_lifecycle(self, version: ApiVersion) -> None:
        self._require_same_contract(version)
        self._items[(version.api_slug, version.version)] = version

    def save_test_evidence(self, version: ApiVersion) -> None:
        from catalog.domain.exceptions import InvalidDraft

        current = self._require_same_contract(version)
        if current.lifecycle is not Lifecycle.DRAFT:
            raise InvalidDraft("CI evidence can only be recorded for an unpublished draft")
        self._items[(version.api_slug, version.version)] = version

    def get(self, api_slug: str, version: str) -> ApiVersion | None:
        return self._items.get((api_slug, version))

    def list(self, api_slug: str) -> list[ApiVersion]:
        found = [v for (slug, _), v in self._items.items() if slug == api_slug]
        return sorted(found, key=lambda v: (v.created_at, v.version))

    def all_versions(self) -> Sequence[ApiVersion]:
        return tuple(self._items.values())

    def has_deprecated(self, slug: str) -> bool:
        return any(
            v.api_slug == slug and v.lifecycle is Lifecycle.DEPRECATED for v in self._items.values()
        )

    def has_deprecated_for(self, slug: str) -> bool:
        return any(
            v.api_slug == slug and v.lifecycle is Lifecycle.DEPRECATED for v in self._items.values()
        )

    def snapshot(self) -> dict[tuple[str, str], ApiVersion]:
        return dict(self._items)

    def restore(self, snapshot: dict[tuple[str, str], ApiVersion]) -> None:
        self._items = snapshot


class InMemoryConsumerTestCaseRepository:
    def __init__(self) -> None:
        self._items: dict[str, ConsumerTestCase] = {}
        self._samples: dict[str, ConsumerTestSample] = {}

    def add(self, case: ConsumerTestCase) -> None:
        self._items[case.id] = case

    def get(self, case_id: str) -> ConsumerTestCase | None:
        return self._items.get(case_id)

    def list_for_api(self, api_slug: str, *, approved_only: bool = False) -> list[ConsumerTestCase]:
        return sorted(
            (
                c
                for c in self._items.values()
                if c.api_slug == api_slug and (c.approved or not approved_only)
            ),
            key=lambda c: (c.created_at or datetime.min.replace(tzinfo=UTC), c.id),
        )

    def save(self, case: ConsumerTestCase) -> None:
        self._items[case.id] = case

    def delete(self, case_id: str) -> bool:
        return self._items.pop(case_id, None) is not None

    def create_sample(
        self, api_slug: str, version: str, contract_sha256: str, case_ids: list[str]
    ) -> ConsumerTestSample:
        sample = ConsumerTestSample(
            str(uuid.uuid4()),
            api_slug,
            version,
            contract_sha256,
            sorted(case_ids),
            datetime.now(UTC),
        )
        self._samples[sample.id] = sample
        return sample

    def consume_sample(
        self, sample_id: str, api_slug: str, version: str, contract_sha256: str, case_ids: list[str]
    ) -> bool:
        sample = self._samples.get(sample_id)
        if (
            sample is None
            or sample.consumed
            or sample.api_slug != api_slug
            or sample.version != version
            or sample.contract_sha256 != contract_sha256
            or sample.case_ids != sorted(case_ids)
        ):
            return False
        sample.consumed = True
        return True


class InMemoryUnitOfWork:
    """Snapshot/restore semantics; meant for tests and local runs without a database."""

    def __init__(self, apis: InMemoryApiRepository, versions: InMemoryApiVersionRepository) -> None:
        self.apis = apis
        self.versions = versions
        self._committed = False
        self._snapshots: tuple[dict[str, Api], dict[tuple[str, str], ApiVersion]] | None = None

    def __enter__(self) -> Self:
        self._committed = False
        self._snapshots = (self.apis.snapshot(), self.versions.snapshot())
        return self

    def commit(self) -> None:
        self._committed = True

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        tb: TracebackType | None,
    ) -> None:
        if not self._committed and self._snapshots is not None:
            self.apis.restore(self._snapshots[0])
            self.versions.restore(self._snapshots[1])


class InMemoryOperationSearch:
    def __init__(self, apis: InMemoryApiRepository, versions: InMemoryApiVersionRepository) -> None:
        self._apis = apis
        self._versions = versions

    def search(self, query: OperationQuery) -> OperationPage:
        latest: dict[str, ApiVersion] = {}
        for v in self._versions.all_versions():
            if v.lifecycle not in (Lifecycle.PUBLISHED, Lifecycle.DEPRECATED):
                continue
            current = latest.get(v.api_slug)
            if current is None or (v.created_at, v.version) > (current.created_at, current.version):
                latest[v.api_slug] = v

        needle = query.text.lower() if query.text else None
        hits: list[tuple[int, OperationHit]] = []
        for slug, v in latest.items():
            if query.api_slug and slug != query.api_slug:
                continue
            api = self._apis.get_by_slug(slug, include_deleted=True)
            if api is not None and api.is_deleted:
                continue
            if api is not None and not query.visibility.can_see(api.owner_team_id, api.lifecycle):
                continue
            for op in extract_operations(v.contract):
                haystack = " ".join(
                    [op.path, op.operation_id or "", op.summary, op.description, *op.tags]
                ).lower()
                if (
                    (needle is None or needle in haystack)
                    and (query.method is None or op.method == query.method.upper())
                    and (query.tag is None or query.tag in op.tags)
                ):
                    score = (
                        operation_score(
                            needle, op.path, op.operation_id, op.summary, op.tags, op.description
                        )
                        if needle
                        else 0
                    )
                    hits.append(
                        (
                            score,
                            OperationHit(
                                slug,
                                api.name if api else slug,
                                v.version,
                                op.method,
                                op.path,
                                op.operation_id,
                                op.summary,
                                op.tags,
                                op.deprecated or v.lifecycle is Lifecycle.DEPRECATED,
                            ),
                        )
                    )
        hits.sort(key=lambda sh: (-sh[0], sh[1].api_slug, sh[1].path, sh[1].method))
        page = [h for _, h in hits[query.offset : query.offset + query.limit]]
        return OperationPage(page, len(hits))


class InMemoryEnvironmentRepository:
    def __init__(self) -> None:
        self._items: dict[tuple[str, str], Environment] = {}

    def put(self, env: Environment) -> None:
        self._items[(env.api_slug, env.name)] = env

    def get(self, api_slug: str, name: str) -> Environment | None:
        return self._items.get((api_slug, name))

    def list(self, api_slug: str) -> list[Environment]:
        return sorted(
            (e for (slug, _), e in self._items.items() if slug == api_slug), key=lambda e: e.name
        )

    def delete(self, api_slug: str, name: str) -> bool:
        return self._items.pop((api_slug, name), None) is not None

    def count_by_name(self, name: str) -> int:
        return sum(1 for (_, n) in self._items if n == name)


class InMemoryExampleSetRepository:
    def __init__(self) -> None:
        self._items: dict[str, ExampleSet] = {}

    def list_for_api(self, api_slug: str) -> list[ExampleSet]:
        return sorted(
            (copy.deepcopy(e) for e in self._items.values() if e.api_slug == api_slug),
            key=lambda e: (e.method, e.path, e.environment, e.name),
        )

    def get(self, set_id: str) -> ExampleSet | None:
        e = self._items.get(set_id)
        return copy.deepcopy(e) if e else None

    def put(self, example: ExampleSet) -> None:
        self._items[example.id] = copy.deepcopy(example)

    def delete(self, set_id: str) -> bool:
        return self._items.pop(set_id, None) is not None


class InMemoryWorkflowRepository:
    def __init__(self) -> None:
        self._items: dict[str, Workflow] = {}

    def list(self) -> list[Workflow]:
        return sorted(
            (copy.deepcopy(w) for w in self._items.values()),
            key=lambda w: (w.created_at or datetime.min.replace(tzinfo=UTC), w.id),
        )

    def get(self, workflow_id: str) -> Workflow | None:
        w = self._items.get(workflow_id)
        return copy.deepcopy(w) if w else None

    def put(self, workflow: Workflow) -> None:
        now = datetime.now(UTC)
        old = self._items.get(workflow.id)
        saved = copy.deepcopy(workflow)
        saved.created_at = old.created_at if old else workflow.created_at or now
        saved.created_by = old.created_by if old else workflow.created_by
        saved.owner_team_id = old.owner_team_id if old else workflow.owner_team_id
        saved.updated_at = workflow.updated_at or now
        self._items[workflow.id] = saved

    def delete(self, workflow_id: str) -> bool:
        return self._items.pop(workflow_id, None) is not None


class InMemoryWorkflowRunRepository:
    def __init__(self) -> None:
        self._items: dict[str, WorkflowRun] = {}
        self._lock = threading.Lock()

    def add(self, run: WorkflowRun) -> None:
        with self._lock:
            self._items[run.id] = copy.deepcopy(run)

    def save(self, run: WorkflowRun) -> None:
        with self._lock:
            if run.id in self._items:
                self._items[run.id] = copy.deepcopy(run)

    def get(self, run_id: str) -> WorkflowRun | None:
        with self._lock:
            r = self._items.get(run_id)
            return copy.deepcopy(r) if r else None

    def list_for_workflow(self, workflow_id: str, limit: int = 20) -> list[WorkflowRun]:
        with self._lock:
            rows = [r for r in self._items.values() if r.workflow_id == workflow_id]
            rows.sort(key=lambda r: r.started_at, reverse=True)
            return [copy.deepcopy(r) for r in rows[:limit]]

    def count_running(self) -> int:
        with self._lock:
            return sum(1 for r in self._items.values() if r.status == RUNNING)

    def mark_stale(self, heartbeat_before: datetime, now: datetime) -> int:
        with self._lock:
            stale = [
                r for r in self._items.values()
                if r.status == RUNNING and r.heartbeat_at < heartbeat_before
            ]  # fmt: skip
            for r in stale:
                r.status, r.finished_at = "interrupted", now
            return len(stale)


class InMemoryGlobalEnvironmentRepository:
    def __init__(self) -> None:
        self._items: dict[str, GlobalEnvironment] = {}

    def put(self, env: GlobalEnvironment) -> None:
        self._items[env.name] = env

    def ensure(self, name: str) -> None:
        self._items.setdefault(name, GlobalEnvironment(name))

    def get(self, name: str) -> GlobalEnvironment | None:
        return self._items.get(name)

    def list(self) -> list[GlobalEnvironment]:
        return sorted(self._items.values(), key=lambda e: e.name)

    def delete(self, name: str) -> bool:
        return self._items.pop(name, None) is not None


class InMemoryVariableRepository:
    def __init__(self) -> None:
        self._items: dict[tuple[str | None, str], Variable] = {}

    @staticmethod
    def _copy(v: Variable) -> Variable:
        return Variable(v.key, v.is_secret, dict(v.values), v.api_slug)

    def list(self, api_slug: str | None) -> list[Variable]:
        return [
            self._copy(v)
            for (scope, _), v in sorted(self._items.items(), key=lambda kv: kv[0][1])
            if scope == api_slug
        ]

    def get(self, api_slug: str | None, key: str) -> Variable | None:
        v = self._items.get((api_slug, key))
        return self._copy(v) if v else None

    def put(self, var: Variable) -> None:
        self._items[(var.api_slug, var.key)] = self._copy(var)

    def delete(self, api_slug: str | None, key: str) -> bool:
        return self._items.pop((api_slug, key), None) is not None

    def drop_environment(self, name: str) -> None:
        for v in self._items.values():
            v.values.pop(name, None)


class InMemoryAuditLog:
    def __init__(self, retention_days: int | None = None) -> None:
        if retention_days is not None and retention_days < 1:
            raise ValueError("retention_days must be >= 1 or None")
        self._events: list[AuditEvent] = []
        self._open: dict[str, AuditEvent] = {}  # started, not yet completed
        self._retention_days = retention_days

    def record(self, event: AuditEvent) -> None:
        self._events.append(event)

    def begin(self, event: AuditEvent) -> str:
        audit_id = str(uuid.uuid4())
        self._events.append(event)
        self._open[audit_id] = event
        return audit_id

    def complete(
        self,
        audit_id: str,
        outcome: str,
        status: int | None,
        duration_ms: int | None,
        detail: str | None,
    ) -> None:
        old = self._open.pop(audit_id, None)
        if old is None:
            return
        new = dataclasses.replace(
            old, outcome=outcome, status=status, duration_ms=duration_ms, detail=detail
        )
        for i, e in enumerate(self._events):
            if e is old:
                self._events[i] = new
                return

    def recent(self, limit: int = 50, api_slug: str | None = None) -> list[AuditEvent]:
        events = [e for e in self._events if api_slug is None or e.api_slug == api_slug]
        if self._retention_days is not None:
            cutoff = datetime.now(UTC) - timedelta(days=self._retention_days)
            events = [e for e in events if e.at >= cutoff]
        return list(reversed(events))[:limit]

    def purge_expired(self, now: datetime | None = None) -> int:
        if self._retention_days is None:
            return 0
        cutoff = (now or datetime.now(UTC)) - timedelta(days=self._retention_days)
        before = len(self._events)
        self._events = [event for event in self._events if event.at >= cutoff]
        return before - len(self._events)


class InMemoryTeamRepository:
    def __init__(self) -> None:
        self._teams: dict[str, Team] = {}
        self._members: dict[tuple[str, str], TeamRole] = {}
        self._users: dict[str, Principal] = {}

    def add(self, team: Team, first_owner: Principal) -> None:
        if team.slug in self._teams:
            raise TeamAlreadyExists(team.slug)
        self._users[first_owner.subject] = first_owner
        self._teams[team.slug] = team
        self._members[(team.slug, first_owner.subject)] = TeamRole.OWNER

    def get(self, slug: str) -> Team | None:
        return self._teams.get(slug)

    def list_all(self) -> list[Team]:
        return sorted(self._teams.values(), key=lambda t: t.slug)

    def role_of(self, slug: str, subject: str) -> TeamRole | None:
        return self._members.get((slug, subject))

    def teams_of(self, subject: str) -> frozenset[str]:
        return frozenset(t for (t, sub) in self._members if sub == subject)

    def members(self, slug: str) -> list[Member]:
        out = []
        for (team, subject), role in sorted(self._members.items()):
            if team == slug:
                user = self._users[subject]
                out.append(Member(slug, subject, role, user.email, user.name))
        return out

    def set_member(self, slug: str, subject: str, role: TeamRole) -> None:
        if subject not in self._users:
            raise UserUnknown(subject)
        self._members[(slug, subject)] = role

    def remove_member(self, slug: str, subject: str) -> bool:
        return self._members.pop((slug, subject), None) is not None

    def owner_count(self, slug: str) -> int:
        return sum(1 for (t, _), r in self._members.items() if t == slug and r is TeamRole.OWNER)

    def list_users(self, query: str = "", limit: int = 50) -> list[User]:
        q = query.strip().lower()
        found = [
            User(u.subject, u.email, u.name)
            for u in self._users.values()
            if not q or q in f"{u.name}\n{u.email}\n{u.subject}".lower()
        ]
        return sorted(found, key=lambda u: (u.name.lower(), u.email.lower(), u.subject))[:limit]

    def touch_user(self, principal: Principal) -> None:
        self._users[principal.subject] = principal


class InMemoryDependencyRepository:
    def __init__(self) -> None:
        self._items: dict[tuple[str, str], Dependency] = {}

    def put(self, dep: Dependency) -> None:
        self._items[(dep.api_slug, dep.depends_on_slug)] = dep

    def observe(self, dep: Dependency) -> None:
        key = (dep.api_slug, dep.depends_on_slug)
        old = self._items.get(key)
        if old is None:
            self._items[key] = dep
        else:
            self._items[key] = replace(old, last_seen=dep.last_seen)

    def delete(self, api_slug: str, depends_on_slug: str) -> bool:
        return self._items.pop((api_slug, depends_on_slug), None) is not None

    def dependencies_of(self, api_slug: str) -> list[Dependency]:
        return [d for (a, _), d in sorted(self._items.items()) if a == api_slug]

    def dependents_of(self, api_slug: str) -> list[Dependency]:
        return sorted(
            (d for (_, b), d in self._items.items() if b == api_slug), key=lambda d: d.api_slug
        )


class InMemoryContractDraftRepository:
    def __init__(self) -> None:
        self._items: dict[tuple[str, str], ContractDraft] = {}

    @staticmethod
    def _copy(d: ContractDraft) -> ContractDraft:
        return ContractDraft(
            d.api_slug,
            d.base_version,
            copy.deepcopy(d.contract),
            d.author,
            d.id,
            d.created_at,
            d.updated_at,
        )

    def add(self, draft: ContractDraft) -> None:
        self._items[(draft.api_slug, draft.id)] = self._copy(draft)

    def get(self, api_slug: str, draft_id: str) -> ContractDraft | None:
        d = self._items.get((api_slug, draft_id))
        return self._copy(d) if d else None

    def save(self, draft: ContractDraft) -> None:
        if (draft.api_slug, draft.id) in self._items:
            self._items[(draft.api_slug, draft.id)] = self._copy(draft)

    def list(self, api_slug: str) -> list[ContractDraft]:
        found = [self._copy(d) for (slug, _), d in self._items.items() if slug == api_slug]
        return sorted(found, key=lambda d: d.updated_at, reverse=True)

    def delete(self, api_slug: str, draft_id: str) -> bool:
        return self._items.pop((api_slug, draft_id), None) is not None


class InMemoryDeploymentRepository:
    def __init__(self) -> None:
        self._items: list[Deployment] = []

    def add(self, deployment: Deployment) -> None:
        self._items.append(deployment)

    def history(self, api_slug: str, environment: str, limit: int = 50) -> list[Deployment]:
        found = [d for d in self._items if d.api_slug == api_slug and d.environment == environment]
        return list(reversed(found))[:limit]

    def current(self, api_slug: str, environment: str) -> Deployment | None:
        found = self.history(api_slug, environment, 1)
        return found[0] if found else None

    def list_current(self, api_slug: str) -> list[Deployment]:
        envs = sorted({d.environment for d in self._items if d.api_slug == api_slug})
        return [d for e in envs if (d := self.current(api_slug, e)) is not None]

    def was_deployed(self, api_slug: str, environment: str, version: str) -> bool:
        return any(
            d.api_slug == api_slug and d.environment == environment and d.version == version
            for d in self._items
        )


class InMemoryDiscussionRepository:
    def __init__(self) -> None:
        self._threads: dict[str, DiscussionThread] = {}

    def list_for_api(self, api_slug: str, audience: Audience) -> list[DiscussionThread]:
        rows = [
            t for t in self._threads.values() if t.api_slug == api_slug and t.audience == audience
        ]
        return sorted(rows, key=lambda t: t.created_at, reverse=True)

    def create(
        self,
        api_slug: str,
        audience: Audience,
        title: str,
        body: str,
        author: str,
        author_name: str,
    ) -> DiscussionThread:
        now = datetime.now(UTC)
        mid, tid = str(uuid.uuid4()), str(uuid.uuid4())
        message = DiscussionMessage(mid, author, author_name, body, now)
        thread = DiscussionThread(
            tid, api_slug, audience, title, author, author_name, now, (message,)
        )
        self._threads[tid] = thread
        return thread

    def reply(
        self, thread_id: str, body: str, author: str, author_name: str
    ) -> DiscussionThread | None:
        thread = self._threads.get(thread_id)
        if thread is None:
            return None
        message = DiscussionMessage(str(uuid.uuid4()), author, author_name, body, datetime.now(UTC))
        updated = DiscussionThread(
            thread.id,
            thread.api_slug,
            thread.audience,
            thread.title,
            thread.created_by,
            thread.created_by_name,
            thread.created_at,
            (*thread.messages, message),
        )
        self._threads[thread_id] = updated
        return updated


class InMemoryNotificationRepository:
    def __init__(self) -> None:
        self._items: dict[str, Notification] = {}

    def add_many(self, notifications: list[Notification]) -> None:
        self._items.update({item.id: item for item in notifications})

    def list_for_user(self, subject: str, limit: int = 50) -> list[Notification]:
        rows = [item for item in self._items.values() if item.recipient == subject]
        return sorted(rows, key=lambda item: item.created_at, reverse=True)[:limit]

    def unread_count(self, subject: str) -> int:
        return sum(
            item.recipient == subject and item.read_at is None for item in self._items.values()
        )

    def has_unread(self, subject: str, kind: NotificationKind, api_slug: str) -> bool:
        return any(
            item.recipient == subject
            and item.kind == kind
            and item.api_slug == api_slug
            and item.read_at is None
            for item in self._items.values()
        )

    def mark_read(self, notification_id: str, subject: str) -> bool:
        item = self._items.get(notification_id)
        if item is None or item.recipient != subject or item.read_at is not None:
            return False
        self._items[notification_id] = replace(item, read_at=datetime.now(UTC))
        return True


class InMemorySessionStore:
    def __init__(self) -> None:
        self._sessions: dict[str, WebSession] = {}
        self._logins: dict[str, LoginAttempt] = {}

    def add(self, session: WebSession) -> None:
        self._sessions[session.id_hash] = session

    def get(self, id_hash: str) -> WebSession | None:
        return self._sessions.get(id_hash)

    def touch(self, id_hash: str, at: datetime) -> None:
        if id_hash in self._sessions:
            self._sessions[id_hash] = replace(self._sessions[id_hash], last_seen_at=at)

    def remove(self, id_hash: str) -> None:
        self._sessions.pop(id_hash, None)

    def add_login(self, attempt: LoginAttempt) -> None:
        self._logins[attempt.state_hash] = attempt

    def take_login(self, state_hash: str) -> LoginAttempt | None:
        return self._logins.pop(state_hash, None)

    def purge(self, sessions_idle_before: datetime, logins_before: datetime, now: datetime) -> None:
        self._sessions = {
            k: v
            for k, v in self._sessions.items()
            if v.expires_at > now and v.last_seen_at > sessions_idle_before
        }
        self._logins = {k: v for k, v in self._logins.items() if v.created_at > logins_before}
