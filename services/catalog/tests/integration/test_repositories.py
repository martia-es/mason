import pytest
from sqlalchemy import Engine

from catalog.adapters.outbound.persistence.in_memory import InMemoryApiRepository
from catalog.adapters.outbound.persistence.sql_repository import SqlApiRepository
from catalog.application.errors import ApiAlreadyExists
from catalog.application.ports.outbound.api_repository import ApiQuery, ApiRepository
from catalog.domain.entities.api import Api, Lifecycle


@pytest.fixture(params=["memory", "sql"])
def repo(request: pytest.FixtureRequest) -> ApiRepository:
    if request.param == "memory":
        return InMemoryApiRepository()
    engine: Engine = request.getfixturevalue("clean_pg")
    return SqlApiRepository(engine)


def _api(slug: str = "payments") -> Api:
    return Api(slug=slug, name="Payments", owner_team_id="team-a", tags=["core", "pci"])


def test_add_and_get_roundtrip(repo: ApiRepository) -> None:
    repo.add(_api())
    got = repo.get_by_slug("payments")
    assert got == _api()


def test_get_missing_returns_none(repo: ApiRepository) -> None:
    assert repo.get_by_slug("nope") is None


def test_save_persists_lifecycle(repo: ApiRepository) -> None:
    api = _api()
    repo.add(api)
    api.transition_to(Lifecycle.PUBLISHED)
    repo.save(api)
    stored = repo.get_by_slug("payments")
    assert stored is not None and stored.lifecycle is Lifecycle.PUBLISHED


def test_search_without_filters_is_ordered_by_slug(repo: ApiRepository) -> None:
    repo.add(_api("zeta"))
    repo.add(_api("alpha"))
    page = repo.search(ApiQuery())
    assert [a.slug for a in page.items] == ["alpha", "zeta"] and page.total == 2


def test_duplicate_slug_raises_domain_level_error(repo: ApiRepository) -> None:
    repo.add(_api())
    with pytest.raises(ApiAlreadyExists):
        repo.add(_api())


def _seed(repo: ApiRepository) -> None:
    repo.add(Api("payments", "Payments", "team-a", "Cobros con tarjeta", tags=["finance", "core"]))
    repo.add(Api("refunds", "Refunds", "team-a", "Devoluciones", tags=["finance"]))
    repo.add(Api("catalog", "Product Catalog", "team-b", "Productos 100% reales", tags=["retail"]))
    repo.add(Api("search_v2", "Search", "team-b", "", tags=[]))


def _slugs(repo: ApiRepository, **kw: object) -> list[str]:
    return [a.slug for a in repo.search(ApiQuery(**kw)).items]  # type: ignore[arg-type]


def test_search_text_is_case_insensitive_over_all_fields(repo: ApiRepository) -> None:
    _seed(repo)
    assert _slugs(repo, text="PAYM") == ["payments"]  # slug / name
    assert _slugs(repo, text="devolu") == ["refunds"]  # descripción
    assert _slugs(repo, text="retail") == ["catalog"]  # etiqueta
    assert _slugs(repo, text="nada") == []


def test_search_treats_like_wildcards_literally(repo: ApiRepository) -> None:
    _seed(repo)
    assert _slugs(repo, text="100%") == ["catalog"]
    assert _slugs(repo, text="%") == ["catalog"]  # no es un comodín
    assert _slugs(repo, text="search_") == ["search_v2"]
    assert _slugs(repo, text="search_v") == ["search_v2"]
    assert _slugs(repo, text="_") == ["search_v2"]  # '_' no casa con cualquier carácter


def test_search_filters_combine(repo: ApiRepository) -> None:
    _seed(repo)
    assert _slugs(repo, tag="finance") == ["payments", "refunds"]
    assert _slugs(repo, tag="fin") == []  # la etiqueta es exacta
    assert _slugs(repo, owner_team_id="team-b") == ["catalog", "search_v2"]
    assert _slugs(repo, tag="finance", text="refund") == ["refunds"]
    assert _slugs(repo, lifecycle=Lifecycle.PUBLISHED) == []
    assert _slugs(repo, lifecycle=Lifecycle.DRAFT, owner_team_id="team-a") == [
        "payments",
        "refunds",
    ]


def test_deprecated_filter_matches_only_apis_with_deprecated_lifecycle(repo: ApiRepository) -> None:
    api = _api()
    api.transition_to(Lifecycle.PUBLISHED)
    repo.add(api)
    assert _slugs(repo, lifecycle=Lifecycle.DEPRECATED) == []
    api.transition_to(Lifecycle.DEPRECATED)
    repo.save(api)
    assert _slugs(repo, lifecycle=Lifecycle.DEPRECATED) == ["payments"]


def test_search_pagination_reports_total_before_limit(repo: ApiRepository) -> None:
    _seed(repo)
    page = repo.search(ApiQuery(limit=2, offset=1))
    assert [a.slug for a in page.items] == ["payments", "refunds"] and page.total == 4
    assert repo.search(ApiQuery(limit=2, offset=10)).items == []
