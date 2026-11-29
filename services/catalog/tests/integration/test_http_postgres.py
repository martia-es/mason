from fastapi.testclient import TestClient
from sqlalchemy import Engine

from catalog.bootstrap.app_factory import create_app
from catalog.bootstrap.container import build_sql_container
from tests.publishing import publish_api

BODY = {"slug": "payments", "name": "Payments", "owner_team_id": "team-a", "tags": ["core"]}


def test_state_survives_new_app_instance(clean_pg: Engine) -> None:
    c1 = TestClient(create_app(build_sql_container(clean_pg)))
    assert c1.post("/apis", json=BODY).status_code == 201
    assert publish_api(c1, "payments").status_code == 200

    # "restart": nueva app y nuevo repositorio sobre la misma BD
    c2 = TestClient(create_app(build_sql_container(clean_pg)))
    got = c2.get("/apis/payments").json()
    assert got["lifecycle"] == "published" and got["tags"] == ["core"]
    assert c2.post("/apis", json=BODY).status_code == 409
