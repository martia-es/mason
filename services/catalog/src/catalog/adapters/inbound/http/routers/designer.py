from typing import Any

from fastapi import APIRouter, HTTPException, status

from catalog.adapters.inbound.http.schemas import (
    ActionPatternRequest,
    AsyncJobPatternRequest,
    GenerateContractResponse,
    PatternFieldRequest,
    PatternRequest,
)
from catalog.domain.services.patterns import (
    ActionSpec,
    AsyncJobSpec,
    CrudSpec,
    FieldSpec,
    InvalidPattern,
    generate_action,
    generate_async_job,
    generate_crud,
)

router = APIRouter(tags=["designer"])


def _fields(fs: list[PatternFieldRequest]) -> tuple[FieldSpec, ...]:
    return tuple(FieldSpec(f.name, f.type, f.required, tuple(f.enum), f.description) for f in fs)


def _build(body: PatternRequest) -> dict[str, Any]:
    common = {"title": body.title, "version": body.version, "description": body.description}
    if isinstance(body, AsyncJobPatternRequest):
        return generate_async_job(
            AsyncJobSpec(
                resource=body.resource,
                input_fields=_fields(body.input_fields),
                result_fields=_fields(body.result_fields),
                cancellable=body.cancellable,
                **common,
            )
        )
    if isinstance(body, ActionPatternRequest):
        return generate_action(
            ActionSpec(
                resource=body.resource,
                verb=body.verb,
                input_fields=_fields(body.input_fields),
                result_fields=_fields(body.result_fields),
                **common,
            )
        )
    return generate_crud(
        CrudSpec(
            resource=body.resource,
            fields=_fields(body.fields),
            operations=tuple(dict.fromkeys(body.operations)),
            **common,
        )
    )


@router.post("/designer/generate", response_model=GenerateContractResponse)
def generate(body: PatternRequest) -> GenerateContractResponse:
    """Expand a pattern (`crud`, `async_job`, `action`) into an OpenAPI 3.1 contract.

    Stateless: nothing is saved."""
    try:
        return GenerateContractResponse(contract=_build(body))
    except InvalidPattern as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, {"errors": [str(e)]}) from e
