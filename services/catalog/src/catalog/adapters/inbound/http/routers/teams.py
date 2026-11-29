from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status

from catalog.adapters.inbound.http.dependencies import current_principal
from catalog.adapters.inbound.http.dependencies import use_cases as _c
from catalog.adapters.inbound.http.schemas import (
    MemberRequest,
    MemberResponse,
    MeResponse,
    MigrationItem,
    TeamRequest,
    TeamResponse,
    UserResponse,
)
from catalog.application.errors import LastOwner, TeamAlreadyExists, TeamNotFound, UserUnknown
from catalog.domain.entities.principal import Principal

router = APIRouter(tags=["teams"])
Who = Annotated[Principal, Depends(current_principal)]


@router.get("/me", response_model=MeResponse)
def me(request: Request, who: Who) -> MeResponse:
    return MeResponse(
        subject=who.subject,
        email=who.email,
        name=who.name,
        is_admin=who.is_admin,
        auth_enabled=_c(request).access.enabled,
    )


@router.get("/users", response_model=list[UserResponse])
def list_users(
    request: Request,
    who: Who,
    q: Annotated[str, Query(max_length=100)] = "",
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
) -> list[UserResponse]:
    """People who have signed in to Mason, to pick from when adding a team member."""
    return [UserResponse(**vars(u)) for u in _c(request).list_users.execute(q, limit)]


@router.post("/teams", status_code=status.HTTP_201_CREATED, response_model=TeamResponse)
def create_team(body: TeamRequest, request: Request, who: Who) -> TeamResponse:
    """Any signed-in user can create a team; they become its first owner."""
    try:
        team = _c(request).create_team.execute(who, body.slug, body.name)
    except TeamAlreadyExists as e:
        raise HTTPException(status.HTTP_409_CONFLICT, f"Team '{e}' already exists") from e
    return TeamResponse(slug=team.slug, name=team.name)


@router.get("/teams", response_model=list[TeamResponse])
def list_teams(request: Request) -> list[TeamResponse]:
    return [TeamResponse(slug=t.slug, name=t.name) for t in _c(request).list_teams.execute()]


@router.get("/teams/{slug}", response_model=TeamResponse)
def get_team(slug: str, request: Request) -> TeamResponse:
    try:
        team = _c(request).get_team.execute(slug)
    except TeamNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Team not found") from e
    return TeamResponse(slug=team.slug, name=team.name)


@router.get("/teams/{slug}/members", response_model=list[MemberResponse])
def list_members(slug: str, request: Request) -> list[MemberResponse]:
    try:
        members = _c(request).list_members.execute(slug)
    except TeamNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Team not found") from e
    return [MemberResponse(**vars(m)) for m in members]


@router.put("/teams/{slug}/members/{subject}", status_code=status.HTTP_204_NO_CONTENT)
def set_member(
    slug: str, subject: str, body: MemberRequest, request: Request, who: Who
) -> Response:
    """Add a member or change their role. The user must have signed in to Mason once."""
    try:
        _c(request).set_member.execute(who, slug, subject, body.role)
    except TeamNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Team not found") from e
    except UserUnknown as e:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            f"User '{e}' has not signed in to Mason yet",
        ) from e
    except LastOwner as e:
        raise HTTPException(
            status.HTTP_409_CONFLICT, f"Team '{e}' must keep at least one owner"
        ) from e
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/teams/{slug}/members/{subject}", status_code=status.HTTP_204_NO_CONTENT)
def remove_member(slug: str, subject: str, request: Request, who: Who) -> Response:
    try:
        removed = _c(request).remove_member.execute(who, slug, subject)
    except TeamNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Team not found") from e
    except LastOwner as e:
        raise HTTPException(
            status.HTTP_409_CONFLICT, f"Team '{e}' must keep at least one owner"
        ) from e
    if not removed:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Member not found")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/me/migrations", response_model=list[MigrationItem])
def my_migrations(request: Request, who: Who) -> list[MigrationItem]:
    """What your teams must migrate: dependencies of your APIs that are deprecated or retired,
    earliest sunset first."""
    return [MigrationItem(**vars(i)) for i in _c(request).list_migrations.execute(who)]
