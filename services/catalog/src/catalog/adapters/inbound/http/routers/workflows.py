"""Workflow definitions and their executions (Mason runs the steps through its proxy)."""

import re
from collections.abc import Callable
from datetime import datetime
from typing import Annotated, Any
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field

from catalog.adapters.inbound.http.client_address import client_address
from catalog.adapters.inbound.http.dependencies import current_principal
from catalog.adapters.inbound.http.dependencies import use_cases as _c
from catalog.application.errors import (
    Forbidden,
    InvalidWorkflowRun,
    ProxyDisabled,
    TeamNotFound,
    TooManyRuns,
    WorkflowNotFound,
)
from catalog.domain.entities.principal import Principal
from catalog.domain.entities.workflow import Workflow
from catalog.domain.entities.workflow_run import WorkflowRun
from catalog.domain.services.workflow_templates import references, step_of

router = APIRouter(prefix="/workflows", tags=["workflows"])
Who = Annotated[Principal, Depends(current_principal)]


STEP_ID = re.compile(r"^[A-Za-z0-9_-]{1,80}$")  # no dots: ids appear in `{{steps.<id>.…}}`
MAPPING_KEYS = {"path_params", "query", "headers", "body"}
ON_ERROR = {"fail", "continue", "compensate"}


class StepCompensation(BaseModel):
    """What undoes a step when a later one fails with `on_error: compensate`."""

    api_slug: str = Field(min_length=1, max_length=100)
    version: str | None = None
    operation_id: str = Field(min_length=1, max_length=200)
    input_mapping: dict[str, Any] = Field(default_factory=dict)


class WorkflowStep(BaseModel):
    id: str = Field(min_length=1, max_length=80)
    api_slug: str = Field(min_length=1, max_length=100)
    version: str | None = None
    operation_id: str = Field(min_length=1, max_length=200)
    name: str = Field(min_length=1, max_length=200)
    input_mapping: dict[str, Any] = Field(default_factory=dict)
    on_error: str = "fail"
    compensation: StepCompensation | None = None


class WorkflowWrite(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=2000)
    steps: list[WorkflowStep] = Field(min_length=1, max_length=50)


class WorkflowCreate(WorkflowWrite):
    owner_team_id: str = Field(min_length=1, max_length=100)


class WorkflowResponse(WorkflowWrite):
    id: str
    status: str = "draft"
    owner_team_id: str = ""
    can_edit: bool = False


def _check_operation(
    request: Request, label: str, api_slug: str, version: str | None, operation_id: str
) -> None:
    """The referenced API, version and operation must exist."""
    try:
        _c(request).get_api.execute(api_slug)
        versions = _c(request).list_versions.execute(api_slug)
        selected = next((v for v in versions if version is None or v.version == version), None)
        if selected is None:
            raise ValueError("version not found")
        paths = selected.contract.get("paths", {})
        found = any(
            isinstance(operation, dict) and operation.get("operationId") == operation_id
            for path_item in paths.values()
            if isinstance(path_item, dict)
            for method, operation in path_item.items()
            if method.lower() in {"get", "post", "put", "patch", "delete", "options", "head"}
        )
        if not found:
            raise ValueError("operation not found")
    except Exception as exc:
        raise HTTPException(
            422, f"{label} must reference an existing API version and operation"
        ) from exc


def _check_mapping(label: str, mapping: dict[str, Any], visible_steps: set[str]) -> None:
    unknown = sorted(set(mapping) - MAPPING_KEYS)
    if unknown:
        raise HTTPException(
            422, f"{label}: unknown input_mapping keys {unknown}; use {sorted(MAPPING_KEYS)}"
        )
    for ref in references(mapping):
        target = step_of(ref)
        if target is not None and target not in visible_steps:
            raise HTTPException(
                422, f"{label}: '{{{{{ref}}}}}' refers to a step that has not run before it"
            )


def _validate_steps(request: Request, steps: list[WorkflowStep]) -> None:
    seen: set[str] = set()
    for step in steps:
        if not STEP_ID.match(step.id):
            raise HTTPException(422, f"Step id '{step.id}' may only use letters, digits, - and _")
        if step.id in seen:
            raise HTTPException(422, f"Duplicate step id: {step.id}")
        before = set(seen)  # a step may only read the output of those before it
        seen.add(step.id)
        if step.on_error not in ON_ERROR:
            raise HTTPException(422, f"Invalid error policy for step {step.id}")
        label = f"Step {step.id}"
        _check_operation(request, label, step.api_slug, step.version, step.operation_id)
        _check_mapping(label, step.input_mapping, before)
        if step.compensation is not None:
            comp = step.compensation
            clabel = f"Compensation of step {step.id}"
            _check_operation(request, clabel, comp.api_slug, comp.version, comp.operation_id)
            _check_mapping(clabel, comp.input_mapping, seen)  # it may also read its own step


def _authorize(check: Callable[[], None]) -> None:
    try:
        check()
    except (Forbidden, TeamNotFound) as e:
        code = 404 if isinstance(e, TeamNotFound) else 403
        raise HTTPException(code, str(e)) from e


def _response(w: Workflow, request: Request, who: Principal) -> WorkflowResponse:
    return WorkflowResponse(
        id=w.id,
        name=w.name,
        description=w.description,
        status=w.status,
        owner_team_id=w.owner_team_id,
        can_edit=_c(request).access.is_team_member(who, w.owner_team_id),
        steps=[WorkflowStep(**step) for step in w.steps],
    )


@router.get("", response_model=list[WorkflowResponse])
def list_workflows(request: Request, who: Who) -> list[WorkflowResponse]:
    return [_response(w, request, who) for w in _c(request).workflows.list()]


@router.post("", response_model=WorkflowResponse, status_code=status.HTTP_201_CREATED)
def create_workflow(body: WorkflowCreate, request: Request, who: Who) -> WorkflowResponse:
    _authorize(lambda: _c(request).access.authorize_new_api(who, body.owner_team_id))
    _validate_steps(request, body.steps)
    workflow = Workflow(
        id=str(uuid4()),
        name=body.name,
        description=body.description,
        steps=[step.model_dump() for step in body.steps],
        owner_team_id=body.owner_team_id,
        created_by=who.subject,
    )
    _c(request).workflows.put(workflow)
    return _response(workflow, request, who)


@router.put("/{workflow_id}", response_model=WorkflowResponse)
def update_workflow(
    workflow_id: str, body: WorkflowWrite, request: Request, who: Who
) -> WorkflowResponse:
    current = _c(request).workflows.get(workflow_id)
    if current is None:
        raise HTTPException(404, "Workflow not found")
    _authorize(lambda: _c(request).access.require_team_writer(who, current.owner_team_id))
    _validate_steps(request, body.steps)
    current.name, current.description = body.name, body.description
    current.steps = [step.model_dump() for step in body.steps]
    current.updated_at = None
    _c(request).workflows.put(current)
    return _response(current, request, who)


@router.delete("/{workflow_id}", status_code=204)
def delete_workflow(workflow_id: str, request: Request, who: Who) -> None:
    current = _c(request).workflows.get(workflow_id)
    if current is None:
        raise HTTPException(404, "Workflow not found")
    _authorize(lambda: _c(request).access.require_team_writer(who, current.owner_team_id))
    _c(request).workflows.delete(workflow_id)


# ---------------------------------------------------------------- executions


class RunRequest(BaseModel):
    environment: str = Field(min_length=1, max_length=32)
    inputs: dict[str, Any] = Field(default_factory=dict)


class StepResult(BaseModel):
    step_id: str
    name: str
    kind: str  # step | compensation
    status: str  # succeeded | failed | skipped
    api_slug: str
    version: str
    operation_id: str
    http_status: int | None = None
    duration_ms: int = 0
    error: str | None = None


class RunResponse(BaseModel):
    id: str
    workflow_id: str
    workflow_name: str
    environment: str
    status: str  # running | succeeded | failed | partial | compensated | interrupted
    started_by: str
    started_at: datetime
    finished_at: datetime | None
    input_keys: list[str]
    results: list[StepResult]

    @classmethod
    def from_domain(cls, r: WorkflowRun) -> "RunResponse":
        return cls(
            id=r.id,
            workflow_id=r.workflow_id,
            workflow_name=r.workflow_name,
            environment=r.environment,
            status=r.status,
            started_by=r.started_by,
            started_at=r.started_at,
            finished_at=r.finished_at,
            input_keys=r.input_keys,
            results=[StepResult(**x) for x in r.results],
        )


@router.post(
    "/{workflow_id}/runs", response_model=RunResponse, status_code=status.HTTP_202_ACCEPTED
)
def start_run(workflow_id: str, body: RunRequest, request: Request, who: Who) -> RunResponse:
    """Run the workflow now, through the proxy, with the environment's credentials.

    Returns at once (202); poll `GET /workflows/{id}/runs/{run_id}` until `status` is not `running`.
    Only members of the owning team (and admins) may run it.
    """
    client = client_address(request, request.app.state.trusted_proxy_hops)
    try:
        run = _c(request).workflow_runs.start(
            who, workflow_id, body.environment, body.inputs, client
        )
    except WorkflowNotFound as e:
        raise HTTPException(404, "Workflow not found") from e
    except Forbidden as e:
        raise HTTPException(403, str(e)) from e
    except ProxyDisabled as e:
        raise HTTPException(status.HTTP_409_CONFLICT, str(e)) from e
    except InvalidWorkflowRun as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(e)) from e
    except TooManyRuns as e:
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, str(e)) from e
    return RunResponse.from_domain(run)


@router.get("/{workflow_id}/runs", response_model=list[RunResponse])
def list_runs(workflow_id: str, request: Request, who: Who, limit: int = 20) -> list[RunResponse]:
    if _c(request).workflows.get(workflow_id) is None:
        raise HTTPException(404, "Workflow not found")
    runs = _c(request).workflow_runs.recent(workflow_id, max(1, min(limit, 100)))
    return [RunResponse.from_domain(r) for r in runs]


@router.get("/{workflow_id}/runs/{run_id}", response_model=RunResponse)
def get_run(workflow_id: str, run_id: str, request: Request, who: Who) -> RunResponse:
    try:
        return RunResponse.from_domain(_c(request).workflow_runs.get(workflow_id, run_id))
    except WorkflowNotFound as e:
        raise HTTPException(404, "Run not found") from e
