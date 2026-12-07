"""Example data sets for the test console: read by any viewer, written by the owner team."""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status

from catalog.adapters.inbound.http.dependencies import current_principal
from catalog.adapters.inbound.http.dependencies import use_cases as _c
from catalog.adapters.inbound.http.schemas import ExampleSetRequest, ExampleSetResponse
from catalog.application.errors import (
    ApiNotFound,
    ExampleSetConflict,
    ExampleSetNotFound,
    ExampleSetsNotAllowed,
)
from catalog.application.use_cases.example_sets import ExampleSetInput
from catalog.domain.entities.example_set import ExampleSet
from catalog.domain.entities.principal import Principal
from catalog.domain.exceptions import InvalidExampleSet

router = APIRouter(tags=["example sets"])
Who = Annotated[Principal, Depends(current_principal)]


def _out(e: ExampleSet) -> ExampleSetResponse:
    return ExampleSetResponse(
        id=e.id,
        environment=e.environment,
        method=e.method,
        path=e.path,
        name=e.name,
        description=e.description,
        path_params=e.path_params,
        query=e.query,
        headers=e.headers,
        body=e.body,
        updated_by=e.updated_by,
        updated_at=e.updated_at,
    )


def _input(body: ExampleSetRequest) -> ExampleSetInput:
    return ExampleSetInput(**body.model_dump())


def _errors(e: Exception) -> HTTPException:
    if isinstance(e, ApiNotFound):
        return HTTPException(status.HTTP_404_NOT_FOUND, "API not found")
    if isinstance(e, ExampleSetNotFound):
        return HTTPException(status.HTTP_404_NOT_FOUND, "Example set not found")
    if isinstance(e, ExampleSetConflict):
        return HTTPException(
            status.HTTP_409_CONFLICT,
            f"An example set named '{e}' already exists for this operation and environment",
        )
    if isinstance(e, ExampleSetsNotAllowed):
        return HTTPException(
            status.HTTP_409_CONFLICT,
            f"Environment '{e}' does not allow example data (an admin can enable it)",
        )
    return HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(e))  # InvalidExampleSet


_KNOWN = (
    ApiNotFound,
    ExampleSetNotFound,
    ExampleSetConflict,
    ExampleSetsNotAllowed,
    InvalidExampleSet,
)


@router.get("/apis/{slug}/example-sets", response_model=list[ExampleSetResponse])
def list_example_sets(
    slug: str,
    request: Request,
    who: Who,
    environment: str | None = None,
    method: str | None = None,
    path: str | None = None,
) -> list[ExampleSetResponse]:
    try:
        found = _c(request).example_sets.list(who, slug, environment, method, path)
    except _KNOWN as e:
        raise _errors(e) from e
    return [_out(e) for e in found]


@router.post(
    "/apis/{slug}/example-sets",
    status_code=status.HTTP_201_CREATED,
    response_model=ExampleSetResponse,
)
def create_example_set(
    slug: str, body: ExampleSetRequest, request: Request, who: Who
) -> ExampleSetResponse:
    try:
        return _out(_c(request).example_sets.create(who, slug, _input(body)))
    except _KNOWN as e:
        raise _errors(e) from e


@router.put("/apis/{slug}/example-sets/{set_id}", response_model=ExampleSetResponse)
def update_example_set(
    slug: str, set_id: str, body: ExampleSetRequest, request: Request, who: Who
) -> ExampleSetResponse:
    try:
        return _out(_c(request).example_sets.update(who, slug, set_id, _input(body)))
    except _KNOWN as e:
        raise _errors(e) from e


@router.delete("/apis/{slug}/example-sets/{set_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_example_set(slug: str, set_id: str, request: Request, who: Who) -> Response:
    try:
        _c(request).example_sets.delete(who, slug, set_id)
    except _KNOWN as e:
        raise _errors(e) from e
    return Response(status_code=status.HTTP_204_NO_CONTENT)
