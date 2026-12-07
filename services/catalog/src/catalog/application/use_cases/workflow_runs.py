import copy
import json
import logging
import time
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

from catalog.application.errors import (
    ApiNotFound,
    InvalidWorkflowRun,
    ProxyDisabled,
    TooManyRuns,
    VersionNotFound,
    WorkflowNotFound,
)
from catalog.application.ports.outbound.api_version_repository import ApiVersionRepository
from catalog.application.ports.outbound.dependency_repository import DependencyRepository
from catalog.application.ports.outbound.global_environment_repository import (
    GlobalEnvironmentRepository,
)
from catalog.application.ports.outbound.workflow_repository import WorkflowRepository
from catalog.application.ports.outbound.workflow_run_repository import WorkflowRunRepository
from catalog.application.use_cases.access import AccessPolicy
from catalog.application.use_cases.proxy import TryCommand, TryOperation, TryResult
from catalog.domain.entities.api import Lifecycle
from catalog.domain.entities.dependency import Dependency
from catalog.domain.entities.principal import Principal
from catalog.domain.entities.workflow import Workflow
from catalog.domain.entities.workflow_run import WorkflowRun
from catalog.domain.services.operations import extract_operations
from catalog.domain.services.workflow_templates import (
    UnresolvedReference,
    references,
    render,
    step_of,
)

log = logging.getLogger(__name__)
_ERROR_CLIP = 300


@dataclass(frozen=True)
class _Call:
    """One operation to call: a step, or the compensation of a step."""

    step_id: str
    name: str
    kind: str  # step | compensation
    api_slug: str
    version: str
    operation_id: str
    method: str
    path: str
    mapping: dict[str, Any]
    on_error: str = "fail"
    needs: tuple[str, ...] = ()  # step ids whose output this call consumes


def _error_text(e: Exception) -> str:
    """Upstream errors keep only their class name: their text may carry URLs."""
    name = type(e).__name__
    text = name if name.startswith("Upstream") else (str(e) or name)
    return text[:_ERROR_CLIP]


def _strings(value: Any, what: str) -> dict[str, str]:
    if value is None:
        return {}
    if not isinstance(value, dict):
        raise InvalidWorkflowRun(f"'{what}' must be an object")
    out: dict[str, str] = {}
    for k, v in value.items():
        if isinstance(v, dict | list):
            raise InvalidWorkflowRun(f"'{what}.{k}' must be a single value")
        out[str(k)] = (
            "" if v is None else ("true" if v is True else "false" if v is False else str(v))
        )
    return out


def _query(value: Any) -> dict[str, str | list[str]]:
    if value is None:
        return {}
    if not isinstance(value, dict):
        raise InvalidWorkflowRun("'query' must be an object")
    out: dict[str, str | list[str]] = {}
    for k, v in value.items():
        if isinstance(v, list):
            out[str(k)] = [str(x) for x in v]
        else:
            out[str(k)] = _strings({k: v}, "query")[str(k)]
    return out


def _parsed(result: TryResult) -> Any:
    if result.body_encoding != "text":
        return None
    try:
        return json.loads(result.body)
    except ValueError:
        return result.body


class WorkflowRuns:
    """Executes workflows: calls each step through the proxy, in order, in the background.

    A step's output feeds the next through `{{steps.<id>…}}`. `on_error` decides what a failure
    does: `fail` stops, `continue` goes on, `compensate` stops and undoes the completed steps (in
    reverse) that declare a `compensation`. Results keep status and timing, never bodies.
    """

    def __init__(
        self,
        workflows: WorkflowRepository,
        runs: WorkflowRunRepository,
        versions: ApiVersionRepository,
        global_envs: GlobalEnvironmentRepository,
        try_operation: TryOperation,
        access: AccessPolicy,
        submit: Callable[[Callable[[], None]], object],
        *,
        stale_after: timedelta = timedelta(seconds=120),
        max_running: int = 20,
        max_seconds: float = 300.0,
        dependencies: DependencyRepository | None = None,
    ) -> None:
        self._deps = dependencies
        self._workflows = workflows
        self._runs = runs
        self._versions = versions
        self._globals = global_envs
        self._try = try_operation
        self._access = access
        self._submit = submit
        self._stale_after = stale_after
        self._max_running = max_running
        self._max_seconds = max_seconds

    # --- queries ---

    def get(self, workflow_id: str, run_id: str) -> WorkflowRun:
        self._reap()
        run = self._runs.get(run_id)
        if run is None or run.workflow_id != workflow_id:
            raise WorkflowNotFound(run_id)
        return run

    def recent(self, workflow_id: str, limit: int = 20) -> list[WorkflowRun]:
        self._reap()
        return self._runs.list_for_workflow(workflow_id, limit)

    def _reap(self) -> None:
        now = datetime.now(UTC)
        self._runs.mark_stale(now - self._stale_after, now)

    # --- start ---

    def start(
        self,
        who: Principal,
        workflow_id: str,
        environment: str,
        inputs: dict[str, Any],
        client: str,
    ) -> WorkflowRun:
        workflow = self._workflows.get(workflow_id)
        if workflow is None:
            raise WorkflowNotFound(workflow_id)
        # Running calls real APIs with the environments' credentials: it is a write.
        self._access.require_team_writer(who, workflow.owner_team_id)
        if not self._try.enabled:
            raise ProxyDisabled("The test proxy is disabled")
        if self._globals.get(environment) is None:
            raise InvalidWorkflowRun(f"Unknown environment '{environment}'")
        calls, undo = self._plan(who, workflow)
        self._reap()
        if self._runs.count_running() >= self._max_running:
            raise TooManyRuns("Too many workflow runs in progress")
        actor = who.subject if self._access.enabled else ""
        now = datetime.now(UTC)
        run = WorkflowRun(
            id=str(uuid.uuid4()),
            workflow_id=workflow.id,
            workflow_name=workflow.name,
            environment=environment,
            started_by=actor or client,
            started_at=now,
            heartbeat_at=now,
            input_keys=sorted(inputs),
        )
        self._runs.add(run)
        started_view = copy.deepcopy(run)  # the executor mutates `run` from here on
        self._submit(lambda: self._execute(run, calls, undo, dict(inputs), actor, client))
        return started_view

    def _plan(self, who: Principal, workflow: Workflow) -> tuple[list[_Call], dict[str, _Call]]:
        """Resolve every step and compensation now, so a typo fails the start, not halfway."""
        calls: list[_Call] = []
        undo: dict[str, _Call] = {}
        for s in workflow.steps:
            calls.append(
                self._resolve(who, s, "step", s["id"], s["name"], s.get("on_error", "fail"))
            )
            if s.get("compensation"):
                undo[s["id"]] = self._resolve(
                    who, s["compensation"], "compensation", s["id"], f"Undo {s['name']}", "fail"
                )
        return calls, undo

    def _resolve(
        self,
        who: Principal,
        spec: dict[str, Any],
        kind: str,
        step_id: str,
        name: str,
        on_error: str,
    ) -> _Call:
        slug, op_id = spec["api_slug"], spec["operation_id"]
        version = spec.get("version") or self._latest(slug)
        try:
            self._access.ensure_version_visible(who, slug, version)
            found = self._versions.get(slug, version)
        except (ApiNotFound, VersionNotFound):
            found = None
        if found is None:
            raise InvalidWorkflowRun(f"Step '{step_id}': {slug}@{version} not found")
        op = next((o for o in extract_operations(found.contract) if o.operation_id == op_id), None)
        if op is None:
            raise InvalidWorkflowRun(
                f"Step '{step_id}': operation '{op_id}' not in {slug}@{version}"
            )
        return _Call(
            step_id, name, kind, slug, version, op_id, op.method, op.path,
            spec.get("input_mapping") or {}, on_error,
            tuple(sorted({s for r in references(spec.get("input_mapping")) if (s := step_of(r))})),
        )  # fmt: skip

    def _latest(self, slug: str) -> str:
        published = [v for v in self._versions.list(slug) if v.lifecycle is Lifecycle.PUBLISHED]
        if not published:
            raise InvalidWorkflowRun(f"{slug} has no published version; pin one in the step")
        return max(published, key=lambda v: v.created_at).version

    # --- execution (background thread) ---

    def _execute(
        self,
        run: WorkflowRun,
        calls: list[_Call],
        undo: dict[str, _Call],
        inputs: dict[str, Any],
        actor: str,
        client: str,
    ) -> None:
        try:
            self._loop(run, calls, undo, inputs, actor, client)
        except Exception:
            log.exception("workflow run %s crashed", run.id)
            run.status = "failed"
        finally:
            run.finished_at = datetime.now(UTC)
            self._save(run)

    def _loop(
        self,
        run: WorkflowRun,
        calls: list[_Call],
        undo: dict[str, _Call],
        inputs: dict[str, Any],
        actor: str,
        client: str,
    ) -> None:
        ctx: dict[str, Any] = {"input": inputs, "steps": {}}
        started = time.monotonic()
        done: list[_Call] = []
        failed, stopped, policy = False, False, "fail"
        for call in calls:
            if stopped or time.monotonic() - started > self._max_seconds:
                reason = None
                if not stopped:  # the clock ran out
                    failed = stopped = True
                    reason = "Run time limit reached"
                self._push(run, call, "skipped", None, 0, reason)
                continue
            if self._call(run, call, ctx, actor, client):
                done.append(call)
                continue
            failed = True
            if call.on_error != "continue":
                stopped, policy = True, call.on_error
        undone = False
        if stopped and policy == "compensate":
            # Undo what completed, newest first. Nothing to undo is not "compensated".
            todo = [undo[c.step_id] for c in reversed(done) if c.step_id in undo]
            undone = bool(todo)
            for comp in todo:
                undone = self._call(run, comp, ctx, actor, client) and undone
        if not failed:
            run.status = "succeeded"
        elif undone:
            run.status = "compensated"
        else:
            run.status = "failed" if stopped else "partial"

    def _call(
        self, run: WorkflowRun, call: _Call, ctx: dict[str, Any], actor: str, client: str
    ) -> bool:
        t0 = time.monotonic()
        try:
            rendered = render(call.mapping, ctx)
            cmd = TryCommand(
                slug=call.api_slug,
                version=call.version,
                environment=run.environment,
                method=call.method,
                path=call.path,
                client=client,
                actor=actor,
                path_params=_strings(rendered.get("path_params"), "path_params"),
                query=_query(rendered.get("query")),
                headers=_strings(rendered.get("headers"), "headers"),
                body=rendered.get("body"),
            )
            result = self._try.execute(cmd)
        except (UnresolvedReference, InvalidWorkflowRun) as e:
            self._push(run, call, "failed", None, _ms(t0), str(e))
            return False
        except Exception as e:  # noqa: BLE001 - proxy refusals and upstream failures alike
            self._push(run, call, "failed", None, _ms(t0), _error_text(e))
            return False
        if call.kind == "step":
            ctx["steps"][call.step_id] = {
                "status": result.status,
                "headers": {k.lower(): v for k, v in result.headers.items()},
                "body": _parsed(result),
            }
        ok = result.status < 400
        if ok and call.kind == "step":
            self._observe(run, call)
        self._push(run, call, "succeeded" if ok else "failed", result.status, _ms(t0),
                   None if ok else f"HTTP {result.status}")  # fmt: skip
        return ok

    def _observe(self, run: WorkflowRun, call: _Call) -> None:
        """A step fed by another API's output is evidence that its API depends on that one."""
        if self._deps is None:
            return
        apis = {r["step_id"]: r["api_slug"] for r in run.results if r["kind"] == "step"}
        for need in call.needs:
            upstream = apis.get(need)
            if upstream is None or upstream == call.api_slug:
                continue
            try:
                self._deps.observe(
                    Dependency(
                        call.api_slug,
                        upstream,
                        f"observed in workflow '{run.workflow_name}'",
                        "observed",
                        datetime.now(UTC),
                    )
                )
            except Exception:  # inference must never break a run
                log.exception("could not record observed dependency %s", call.api_slug)

    def _push(
        self,
        run: WorkflowRun,
        call: _Call,
        status: str,
        http_status: int | None,
        duration_ms: int,
        error: str | None,
    ) -> None:
        run.results.append(
            {
                "step_id": call.step_id,
                "name": call.name,
                "kind": call.kind,
                "status": status,
                "api_slug": call.api_slug,
                "version": call.version,
                "operation_id": call.operation_id,
                "http_status": http_status,
                "duration_ms": duration_ms,
                "error": error,
            }
        )
        run.heartbeat_at = datetime.now(UTC)
        self._save(run)

    def _save(self, run: WorkflowRun) -> None:
        try:
            self._runs.save(run)
        except Exception:
            log.exception("could not save workflow run %s", run.id)


def _ms(t0: float) -> int:
    return int((time.monotonic() - t0) * 1000)
