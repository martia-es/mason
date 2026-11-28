import threading
from collections.abc import Callable
from typing import Any

import pytest
from sqlalchemy import Engine, text

from catalog.adapters.outbound.persistence.in_memory import (
    InMemoryApiRepository,
    InMemoryApiVersionRepository,
    InMemoryUnitOfWork,
)
from catalog.adapters.outbound.persistence.sql_unit_of_work import SqlUnitOfWork
from catalog.adapters.outbound.validation.openapi31 import OpenApi31Validator
from catalog.application.errors import ApiAlreadyExists, VersionAlreadyExists
from catalog.application.ports.outbound.unit_of_work import UnitOfWork
from catalog.application.use_cases.versions import ImportOpenApi, ImportOpenApiCommand
from catalog.domain.entities.api import Api
from catalog.domain.entities.api_version import ApiVersion
from catalog.domain.services.hashing import contract_sha256
from tests.contracts import good

Factory = Callable[[], UnitOfWork]


@pytest.fixture(params=["memory", "sql"])
def uow_factory(request: pytest.FixtureRequest) -> Factory:
    if request.param == "memory":
        apis, versions = InMemoryApiRepository(), InMemoryApiVersionRepository()
        return lambda: InMemoryUnitOfWork(apis, versions)
    engine: Engine = request.getfixturevalue("clean_pg")
    return lambda: SqlUnitOfWork(engine)


def _api(slug: str = "payments") -> Api:
    return Api(slug=slug, name=slug.title(), owner_team_id="team-a")


def _version(slug: str = "payments", version: str = "1.0.0") -> ApiVersion:
    contract: dict[str, Any] = good(version)
    return ApiVersion(slug, version, contract, contract_sha256(contract))


def test_commit_persists_everything(uow_factory: Factory) -> None:
    with uow_factory() as uow:
        uow.apis.add(_api())
        uow.versions.add(_version())
        uow.commit()
    with uow_factory() as uow:
        assert uow.apis.get_by_slug("payments") is not None
        assert uow.versions.get("payments", "1.0.0") is not None


def test_leaving_without_commit_discards_everything(uow_factory: Factory) -> None:
    with uow_factory() as uow:
        uow.apis.add(_api())
        uow.versions.add(_version())
    with uow_factory() as uow:
        assert uow.apis.get_by_slug("payments") is None
        assert uow.versions.list("payments") == []


def test_exception_discards_everything(uow_factory: Factory) -> None:
    with pytest.raises(RuntimeError), uow_factory() as uow:
        uow.apis.add(_api())
        raise RuntimeError("boom")
    with uow_factory() as uow:
        assert uow.apis.get_by_slug("payments") is None


def test_failing_write_rolls_back_earlier_writes_in_same_uow(uow_factory: Factory) -> None:
    with uow_factory() as uow:
        uow.apis.add(_api())
        uow.versions.add(_version())
        uow.commit()
    with pytest.raises(VersionAlreadyExists), uow_factory() as uow:
        uow.apis.add(_api("other"))
        uow.versions.add(_version())  # duplicada
        uow.commit()
    with uow_factory() as uow:
        assert uow.apis.get_by_slug("other") is None


def test_duplicate_api_raises_application_error(uow_factory: Factory) -> None:
    with uow_factory() as uow:
        uow.apis.add(_api())
        uow.commit()
    with pytest.raises(ApiAlreadyExists), uow_factory() as uow:
        uow.apis.add(_api())


def test_concurrent_imports_yield_one_success_and_one_conflict(clean_pg: Engine) -> None:
    """Both threads pass validation together, then race on the same new API + version."""
    barrier = threading.Barrier(2, timeout=10)

    class SyncedValidator(OpenApi31Validator):
        def validate(self, contract: dict[str, Any]) -> list[str]:
            errors = super().validate(contract)
            barrier.wait()
            return errors

    use_case = ImportOpenApi(lambda: SqlUnitOfWork(clean_pg), SyncedValidator())
    cmd = ImportOpenApiCommand("payments", "team-a", good())
    outcomes: list[object] = []

    def run() -> None:
        try:
            outcomes.append(use_case.execute(cmd))
        except Exception as e:  # noqa: BLE001
            outcomes.append(e)

    threads = [threading.Thread(target=run) for _ in range(2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=20)

    failures = [o for o in outcomes if isinstance(o, Exception)]
    assert len(outcomes) == 2 and len(failures) == 1
    assert isinstance(failures[0], ApiAlreadyExists | VersionAlreadyExists)
    with clean_pg.connect() as c:
        assert c.execute(text("SELECT count(*) FROM api")).scalar_one() == 1
        assert c.execute(text("SELECT count(*) FROM api_version")).scalar_one() == 1
        assert c.execute(text("SELECT count(*) FROM lint_report")).scalar_one() == 1
