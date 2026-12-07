from typing import Annotated

from fastapi import APIRouter, Depends, Request, Response, status

from catalog.adapters.inbound.http.dependencies import current_principal
from catalog.adapters.inbound.http.dependencies import use_cases as _c
from catalog.adapters.inbound.http.schemas import NotificationListResponse, NotificationResponse
from catalog.domain.entities.principal import Principal

router = APIRouter(prefix="/notifications", tags=["notifications"])
Who = Annotated[Principal, Depends(current_principal)]


@router.get("", response_model=NotificationListResponse)
def list_notifications(request: Request, who: Who) -> NotificationListResponse:
    items, unread_count = _c(request).notifications.list(who)
    return NotificationListResponse(
        items=[NotificationResponse.from_domain(item) for item in items],
        unread_count=unread_count,
    )


@router.post("/{notification_id}/read", status_code=status.HTTP_204_NO_CONTENT)
def mark_notification_read(notification_id: str, request: Request, who: Who) -> Response:
    # Idempotent and owner-scoped; unknown IDs are intentionally indistinguishable.
    _c(request).notifications.mark_read(who, notification_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
