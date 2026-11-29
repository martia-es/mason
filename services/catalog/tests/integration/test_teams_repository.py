import pytest
from sqlalchemy import Engine

from catalog.adapters.outbound.persistence.in_memory import InMemoryTeamRepository
from catalog.adapters.outbound.persistence.sql_team_repository import SqlTeamRepository
from catalog.application.errors import TeamAlreadyExists, UserUnknown
from catalog.application.ports.outbound.team_repository import TeamRepository
from catalog.domain.entities.principal import Principal
from catalog.domain.entities.team import Team, TeamRole

ALICE = Principal("alice", "alice@example.com", "Alice")
BOB = Principal("bob", "bob@example.com", "Bob")


@pytest.fixture(params=["memory", "sql"])
def repo(request: pytest.FixtureRequest) -> TeamRepository:
    if request.param == "memory":
        return InMemoryTeamRepository()
    engine: Engine = request.getfixturevalue("clean_pg")
    return SqlTeamRepository(engine)


def test_create_makes_creator_the_owner(repo: TeamRepository) -> None:
    repo.add(Team("payments", "Payments"), ALICE)
    assert repo.get("payments") == Team("payments", "Payments")
    assert repo.role_of("payments", "alice") is TeamRole.OWNER
    assert repo.owner_count("payments") == 1


def test_duplicate_team_is_rejected_and_keeps_the_original(repo: TeamRepository) -> None:
    repo.add(Team("payments", "Payments"), ALICE)
    with pytest.raises(TeamAlreadyExists):
        repo.add(Team("payments", "Other"), BOB)
    assert repo.get("payments") == Team("payments", "Payments")
    assert repo.role_of("payments", "bob") is None


def test_unknown_user_cannot_be_added(repo: TeamRepository) -> None:
    repo.add(Team("payments", "Payments"), ALICE)
    with pytest.raises(UserUnknown):
        repo.set_member("payments", "ghost", TeamRole.MEMBER)


def test_member_lifecycle(repo: TeamRepository) -> None:
    repo.add(Team("payments", "Payments"), ALICE)
    repo.touch_user(BOB)
    repo.set_member("payments", "bob", TeamRole.MEMBER)
    assert repo.role_of("payments", "bob") is TeamRole.MEMBER
    repo.set_member("payments", "bob", TeamRole.OWNER)  # change role
    assert repo.owner_count("payments") == 2
    assert [(m.subject, m.role, m.email) for m in repo.members("payments")] == [
        ("alice", TeamRole.OWNER, "alice@example.com"),
        ("bob", TeamRole.OWNER, "bob@example.com"),
    ]
    assert repo.remove_member("payments", "bob") is True
    assert repo.remove_member("payments", "bob") is False
    assert repo.role_of("payments", "bob") is None


def test_touch_user_updates_display_data(repo: TeamRepository) -> None:
    repo.add(Team("payments", "Payments"), ALICE)
    repo.touch_user(Principal("alice", "new@example.com", "Alice B"))
    assert repo.members("payments")[0].email == "new@example.com"


def test_list_is_ordered_by_slug(repo: TeamRepository) -> None:
    repo.add(Team("zeta", "Z"), ALICE)
    repo.add(Team("alpha", "A"), ALICE)
    assert [t.slug for t in repo.list_all()] == ["alpha", "zeta"]


def test_list_users_searches_name_email_and_subject_and_escapes_like(repo: TeamRepository) -> None:
    repo.touch_user(BOB)
    repo.touch_user(ALICE)
    repo.touch_user(Principal("u-3", "100%@example.com", "Zoe"))
    assert [u.subject for u in repo.list_users()] == ["alice", "bob", "u-3"]  # by name
    assert [u.subject for u in repo.list_users("ALI")] == ["alice"]
    assert [u.subject for u in repo.list_users("bob@")] == ["bob"]
    assert [u.subject for u in repo.list_users("u-3")] == ["u-3"]
    assert [u.subject for u in repo.list_users("100%")] == ["u-3"]  # % is literal, not a wildcard
    assert repo.list_users("%") == [u for u in repo.list_users() if "%" in u.email]
    assert len(repo.list_users(limit=2)) == 2
    assert repo.list_users("nobody") == []
