from datetime import UTC, datetime

from catalog.adapters.outbound.persistence.in_memory import InMemoryNotificationRepository
from catalog.application.use_cases.consumer_tests import ConsumerTestReviews
from catalog.domain.entities.api import Api
from catalog.domain.entities.consumer_test_case import ConsumerTestCase
from catalog.domain.entities.principal import Principal
from catalog.domain.entities.team import Member, TeamRole

API = Api(slug="orders", name="Orders", owner_team_id="team-orders")


class FakeAccess:
    def team_members(self, team_slug: str) -> list[Member]:
        assert team_slug == "team-orders"
        return [
            Member("team-orders", "alice", TeamRole.OWNER),
            Member("team-orders", "bob", TeamRole.MEMBER),
        ]


def case(n: int) -> ConsumerTestCase:
    return ConsumerTestCase(
        id=f"case-{n}",
        api_slug="orders",
        submitted_by="carol",
        method="GET",
        path="/orders/{id}",
        request={},
        expected_status=200,
        expected_body={},
        created_at=datetime.now(UTC),
    )


def reviews() -> tuple[ConsumerTestReviews, InMemoryNotificationRepository]:
    repo = InMemoryNotificationRepository()
    return ConsumerTestReviews(repo, FakeAccess()), repo  # type: ignore[arg-type]


def test_owner_team_is_told_once_per_api_until_it_reads_it() -> None:
    uc, repo = reviews()
    carol = Principal(subject="carol", name="Carol")
    for n in range(5):  # a consumer saving several tests at once
        uc.submitted(carol, API, case(n))

    for member in ("alice", "bob"):
        items = repo.list_for_user(member)
        assert len(items) == 1
        assert items[0].kind == "consumer_test"
        assert items[0].api_slug == "orders"
        assert items[0].actor == "Carol"
        assert "GET /orders/{id} → 200" in items[0].body

    repo.mark_read(repo.list_for_user("alice")[0].id, "alice")
    uc.submitted(carol, API, case(9))
    assert len(repo.list_for_user("alice")) == 2  # read, so the next test reminds again
    assert len(repo.list_for_user("bob")) == 1  # still unread: no new one


def test_a_team_member_submitting_is_not_notified_about_their_own_test() -> None:
    uc, repo = reviews()
    uc.submitted(Principal(subject="alice"), API, case(1))
    assert repo.list_for_user("alice") == []
    assert len(repo.list_for_user("bob")) == 1
