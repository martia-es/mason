from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status

from catalog.adapters.inbound.http.dependencies import current_principal
from catalog.adapters.inbound.http.dependencies import use_cases as _c
from catalog.adapters.inbound.http.schemas import (
    DiscussionCreateRequest,
    DiscussionReplyRequest,
    DiscussionThreadResponse,
)
from catalog.application.errors import ApiNotFound, Forbidden
from catalog.domain.entities.principal import Principal

router = APIRouter(prefix="/apis/{slug}/discussions", tags=["discussions"])
Who = Annotated[Principal, Depends(current_principal)]


@router.get("", response_model=list[DiscussionThreadResponse])
def list_discussions(
    slug: str,
    request: Request,
    who: Who,
    audience: Annotated[Literal["team", "open"], Query()] = "open",
) -> list[DiscussionThreadResponse]:
    try:
        return [
            DiscussionThreadResponse.from_domain(t)
            for t in _c(request).discussions.list(who, slug, audience)
        ]
    except ApiNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "API not found") from e


@router.post("", response_model=DiscussionThreadResponse, status_code=status.HTTP_201_CREATED)
def create_discussion(
    slug: str, body: DiscussionCreateRequest, request: Request, who: Who
) -> DiscussionThreadResponse:
    try:
        thread = _c(request).discussions.create(who, slug, body.audience, body.title, body.body)
        return DiscussionThreadResponse.from_domain(thread)
    except ApiNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "API not found") from e


@router.post("/{thread_id}/messages", response_model=DiscussionThreadResponse)
def reply_to_discussion(
    slug: str, thread_id: str, body: DiscussionReplyRequest, request: Request, who: Who
) -> DiscussionThreadResponse:
    try:
        thread = _c(request).discussions.reply(who, slug, thread_id, body.body)
        return DiscussionThreadResponse.from_domain(thread)
    except ApiNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Discussion not found") from e
    except Forbidden as e:
        raise HTTPException(status.HTTP_403_FORBIDDEN, str(e)) from e
