from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request

from catalog.adapters.inbound.http.dependencies import current_principal
from catalog.adapters.inbound.http.dependencies import use_cases as _c
from catalog.adapters.inbound.http.schemas import OperationHitResponse, OperationPageResponse
from catalog.application.ports.outbound.operation_search import OperationQuery
from catalog.domain.entities.principal import Principal

router = APIRouter(tags=["operations"])


@router.get("/operations", response_model=OperationPageResponse)
def search_operations(
    request: Request,
    who: Annotated[Principal, Depends(current_principal)],
    q: Annotated[
        str | None,
        Query(description="Texto en ruta, operationId, resumen, descripción o etiquetas"),
    ] = None,
    method: Annotated[
        str | None, Query(pattern="(?i)^(get|put|post|delete|options|head|patch|trace)$")
    ] = None,
    tag: str | None = None,
    api: Annotated[str | None, Query(description="slug de la API")] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> OperationPageResponse:
    """Busca en la última versión **publicada** de cada API."""
    page = _c(request).search_operations.execute(
        OperationQuery(
            q or None, method, tag, api, limit, offset, _c(request).access.visibility(who)
        )
    )
    return OperationPageResponse(
        items=[OperationHitResponse(**vars(h)) for h in page.items],
        total=page.total,
        limit=limit,
        offset=offset,
    )
