from datetime import UTC, datetime

from sqlalchemy import Engine, delete, func, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from catalog.adapters.outbound.persistence.models import TeamMemberRow, TeamRow, UserRow
from catalog.adapters.outbound.persistence.sql_repository import escape_like
from catalog.application.errors import TeamAlreadyExists, UserUnknown
from catalog.domain.entities.principal import Principal
from catalog.domain.entities.team import Member, Team, TeamRole, User


def _upsert_user(s: Session, p: Principal) -> None:
    stmt = insert(UserRow).values(
        subject=p.subject, email=p.email, name=p.name, last_seen=datetime.now(UTC)
    )
    s.execute(
        stmt.on_conflict_do_update(
            index_elements=["subject"],
            set_={
                "email": stmt.excluded.email,
                "name": stmt.excluded.name,
                "last_seen": stmt.excluded.last_seen,
            },
        )
    )


class SqlTeamRepository:
    def __init__(self, engine: Engine) -> None:
        self._factory: sessionmaker[Session] = sessionmaker(engine, expire_on_commit=False)

    def add(self, team: Team, first_owner: Principal) -> None:
        try:
            with self._factory.begin() as s:
                _upsert_user(s, first_owner)
                s.add(TeamRow(slug=team.slug, name=team.name))
                s.flush()
                s.add(
                    TeamMemberRow(
                        team_slug=team.slug, subject=first_owner.subject, role=TeamRole.OWNER
                    )
                )
        except IntegrityError as e:
            raise TeamAlreadyExists(team.slug) from e

    def get(self, slug: str) -> Team | None:
        with self._factory() as s:
            row = s.get(TeamRow, slug)
            return Team(row.slug, row.name) if row else None

    def list_all(self) -> list[Team]:
        with self._factory() as s:
            rows = s.execute(select(TeamRow).order_by(TeamRow.slug)).scalars()
            return [Team(r.slug, r.name) for r in rows]

    def role_of(self, slug: str, subject: str) -> TeamRole | None:
        with self._factory() as s:
            row = s.get(TeamMemberRow, (slug, subject))
            return TeamRole(row.role) if row else None

    def teams_of(self, subject: str) -> frozenset[str]:
        with self._factory() as s:
            rows = s.execute(
                select(TeamMemberRow.team_slug).where(TeamMemberRow.subject == subject)
            ).scalars()
            return frozenset(rows)

    def members(self, slug: str) -> list[Member]:
        with self._factory() as s:
            rows = s.execute(
                select(TeamMemberRow, UserRow)
                .join(UserRow, UserRow.subject == TeamMemberRow.subject)
                .where(TeamMemberRow.team_slug == slug)
                .order_by(UserRow.subject)
            ).all()
            return [Member(slug, m.subject, TeamRole(m.role), u.email, u.name) for m, u in rows]

    def set_member(self, slug: str, subject: str, role: TeamRole) -> None:
        try:
            with self._factory.begin() as s:
                stmt = insert(TeamMemberRow).values(team_slug=slug, subject=subject, role=role)
                s.execute(
                    stmt.on_conflict_do_update(
                        index_elements=["team_slug", "subject"], set_={"role": stmt.excluded.role}
                    )
                )
        except IntegrityError as e:  # FK on app_user: never signed in
            raise UserUnknown(subject) from e

    def remove_member(self, slug: str, subject: str) -> bool:
        with self._factory.begin() as s:
            result = s.execute(
                delete(TeamMemberRow).where(
                    TeamMemberRow.team_slug == slug, TeamMemberRow.subject == subject
                )
            )
            return bool(result.rowcount)  # type: ignore[attr-defined]

    def owner_count(self, slug: str) -> int:
        with self._factory() as s:
            return int(
                s.execute(
                    select(func.count()).where(
                        TeamMemberRow.team_slug == slug, TeamMemberRow.role == TeamRole.OWNER
                    )
                ).scalar_one()
            )

    def list_users(self, query: str = "", limit: int = 50) -> list[User]:
        stmt = select(UserRow)
        q = query.strip()
        if q:
            like = f"%{escape_like(q)}%"
            stmt = stmt.where(
                or_(
                    UserRow.name.ilike(like, escape="\\"),
                    UserRow.email.ilike(like, escape="\\"),
                    UserRow.subject.ilike(like, escape="\\"),
                )
            )
        stmt = stmt.order_by(func.lower(UserRow.name), func.lower(UserRow.email), UserRow.subject)
        with self._factory() as s:
            rows = s.execute(stmt.limit(limit)).scalars()
            return [User(r.subject, r.email, r.name) for r in rows]

    def touch_user(self, principal: Principal) -> None:
        with self._factory.begin() as s:
            _upsert_user(s, principal)
