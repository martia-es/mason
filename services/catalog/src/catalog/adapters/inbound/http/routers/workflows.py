"""Catalog-level workflow definitions (execution is delegated to a runtime)."""

from collections.abc import Callable
from typing import Annotated, Any
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field

from catalog.adapters.inbound.http.dependencies import current_principal
from catalog.adapters.inbound.http.dependencies import use_cases as _c
from catalog.application.errors import Forbidden, TeamNotFound
from catalog.domain.entities.principal import Principal
from catalog.domain.entities.workflow import Workflow

router = APIRouter(prefix="/workflows", tags=["workflows"])
Who = Annotated[Principal, Depends(current_principal)]


class WorkflowStep(BaseModel):
    id: str = Field(min_length=1, max_length=80)
    api_slug: str = Field(min_length=1, max_length=100)
    version: str | None = None
    operation_id: str = Field(min_length=1, max_length=200)
    name: str = Field(min_length=1, max_length=200)
    input_mapping: dict[str, Any] = Field(default_factory=dict)
    on_error: str = "fail"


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


def _validate_steps(request: Request, steps: list[WorkflowStep]) -> None:
    seen: set[str] = set()
    for step in steps:
        if step.id in seen:
            raise HTTPException(422, f"Duplicate step id: {step.id}")
        seen.add(step.id)
        if step.on_error not in {"fail", "continue", "compensate"}:
            raise HTTPException(422, f"Invalid error policy for step {step.id}")
        # Verify the referenced API and operation using the catalog's own access and version use cases.
        try:
            _c(request).get_api.execute(step.api_slug)
            versions = _c(request).list_versions.execute(step.api_slug)
            selected = next(
                (v for v in versions if step.version is None or v.version == step.version), None
            )
            if selected is None:
                raise ValueError("version not found")
            paths = selected.contract.get("paths", {})
            found = any(
                isinstance(operation, dict) and operation.get("operationId") == step.operation_id
                for path_item in paths.values()
                if isinstance(path_item, dict)
                for method, operation in path_item.items()
                if method.lower() in {"get", "post", "put", "patch", "delete", "options", "head"}
            )
            if not found:
                raise ValueError("operation not found")
        except Exception as exc:
            raise HTTPException(
                422, f"Step {step.id} must reference an existing API version and operation"
            ) from exc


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
