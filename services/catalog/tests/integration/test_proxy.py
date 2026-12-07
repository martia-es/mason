import base64
import json
from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine

from catalog.bootstrap.app_factory import create_app
from catalog.bootstrap.container import (
    ProxyWiring,
    build_memory_container,
    build_sql_container,
)
from tests.proxy_support import (
    ALL_SECRETS,
    CREDENTIALS,
    LOOPBACK,
    PROXY_CONTRACT,
    SECRET_BASIC,
    SECRET_KEY,
    SECRET_QUERY,
    SECRET_TOKEN,
    FakeClock,
    Upstream,
    running_upstream,
    wiring,
)
from tests.publishing import report_ci_success


@pytest.fixture(scope="module")
def upstream() -> Iterator[Upstream]:
    with running_upstream() as up:
        yield up


@pytest.fixture(autouse=True)
def _clear(upstream: Upstream) -> None:
    upstream.requests.clear()


class Env:
    """An app with one API 'orders' imported, published and with a 'dev' environment."""

    def __init__(self, client: TestClient, upstream: Upstream) -> None:
        self.client = client
        self.up = upstream

    def call(self, **overrides: Any) -> Any:
        body = {"environment": "dev", "method": "GET", "path": "/public"}
        body.update(overrides)
        return self.client.post("/apis/orders/versions/1.0.0/try", json=body)

    def audit(self) -> list[dict[str, Any]]:
        r = self.client.get("/audit-events")
        assert r.status_code == 200
        return r.json()  # type: ignore[no-any-return]


def make(
    backend: str,
    request: pytest.FixtureRequest,
    upstream: Upstream,
    proxy: ProxyWiring,
    base_url: str | None = None,
    credentials: dict[str, str] | None = None,
) -> Env:
    if backend == "memory":
        client = TestClient(create_app(build_memory_container(proxy)))
    else:
        engine: Engine = request.getfixturevalue("clean_pg")
        client = TestClient(create_app(build_sql_container(engine, proxy)))
    r = client.post(
        "/apis/import",
        json={"slug": "orders", "owner_team_id": "t", "contract": PROXY_CONTRACT},
    )
    assert r.status_code == 201, r.text
    report_ci_success(client, "orders", "1.0.0")
    client.post("/apis/orders/versions/1.0.0/lifecycle", json={"target": "published"})
    r = client.put(
        "/apis/orders/environments/dev",
        json={
            "base_url": base_url or upstream.base_url,
            "credentials": CREDENTIALS if credentials is None else credentials,
        },
    )
    assert r.status_code == 200, r.text
    return Env(client, upstream)


@pytest.fixture(params=["memory", "sql"])
def env(request: pytest.FixtureRequest, upstream: Upstream) -> Env:
    return make(request.param, request, upstream, wiring())


def seen(env: Env) -> dict[str, Any]:
    assert len(env.up.requests) == 1, env.up.requests
    return env.up.requests[0]


# ---------------- apagado por defecto ----------------


def test_proxy_is_disabled_by_default(upstream: Upstream) -> None:
    app = TestClient(create_app(build_memory_container()))  # sin MASON_PROXY_ENABLED
    r = app.post("/apis/x/versions/1/try", json={"environment": "d", "method": "GET", "path": "/"})
    assert r.status_code == 403 and "disabled" in r.json()["detail"]
    assert upstream.requests == []
    assert app.get("/audit-events").json()[0]["outcome"] == "disabled"


# ---------------- entornos ----------------


def test_environment_crud_and_validation(env: Env) -> None:
    c = env.client
    assert [e["name"] for e in c.get("/apis/orders/environments").json()] == ["dev"]
    put = c.put(
        "/apis/orders/environments/prod",
        json={
            "base_url": "https://api.example.com/",
            "credentials": {"key": "env://MASON_SECRET_KEY"},
        },
    )
    assert put.status_code == 200 and put.json()["base_url"] == "https://api.example.com"
    assert put.json()["credentials"] == {"key": "env://MASON_SECRET_KEY"}  # solo referencias
    # upsert: reemplaza
    c.put("/apis/orders/environments/prod", json={"base_url": "https://other.example.com"})
    prod = next(e for e in c.get("/apis/orders/environments").json() if e["name"] == "prod")
    assert prod["base_url"] == "https://other.example.com" and prod["credentials"] == {}
    assert c.delete("/apis/orders/environments/prod").status_code == 204
    assert c.delete("/apis/orders/environments/prod").status_code == 404
    assert (
        c.put("/apis/nope/environments/dev", json={"base_url": "https://x.com"}).status_code == 404
    )


@pytest.mark.parametrize(
    "payload",
    [
        {"base_url": "ftp://x.com"},
        {"base_url": "https://user:pw@x.com"},
        {"base_url": "https://x.com", "credentials": {"key": "env://DATABASE_URL"}},
        {"base_url": "https://x.com", "credentials": {"key": "plain-secret-value"}},
    ],
)
def test_environment_rejects_unsafe_input(env: Env, payload: dict[str, Any]) -> None:
    assert env.client.put("/apis/orders/environments/bad", json=payload).status_code == 422
    assert (
        env.client.put(
            "/apis/orders/environments/Bad!", json={"base_url": "https://x.com"}
        ).status_code
        == 422
    )


# ---------------- inyección de credenciales y enmascarado ----------------


def test_api_key_header_is_injected_and_masked(env: Env) -> None:
    r = env.call(
        path="/echo/{id}", path_params={"id": "42"}, headers={"X-Key": "caller-tries-to-override"}
    )
    assert r.status_code == 200, r.text
    got = seen(env)
    assert got["headers"]["x-key"] == SECRET_KEY  # el del servidor gana al del llamante
    assert got["path"] == "/echo/42" and got["headers"]["host"] == f"127.0.0.1:{env.up.port}"
    body = r.json()
    assert body["status"] == 200 and body["request"]["headers"]["X-Key"] == "***"
    assert SECRET_KEY not in r.text  # ni en el eco de la petición ni en la respuesta


def test_bearer_with_json_body_and_query(env: Env) -> None:
    r = env.call(
        method="POST", path="/echo/{id}", path_params={"id": "7"},
        query={"a": "1", "tag": ["x", "y"]}, body={"name": "Ana", "n": 3},
    )  # fmt: skip
    assert r.status_code == 200, r.text
    got = seen(env)
    assert got["headers"]["authorization"] == f"Bearer {SECRET_TOKEN}"
    assert got["headers"]["content-type"] == "application/json"
    assert json.loads(got["body"]) == {"name": "Ana", "n": 3}
    assert got["query"] == "a=1&tag=x&tag=y"
    assert SECRET_TOKEN not in r.text


def test_basic_auth_and_its_base64_never_leak(env: Env) -> None:
    r = env.call(method="PUT", path="/echo/{id}", path_params={"id": "1"}, body="raw text")
    assert r.status_code == 200, r.text
    got = seen(env)
    encoded = base64.b64encode(SECRET_BASIC.encode()).decode()
    assert got["headers"]["authorization"] == f"Basic {encoded}"
    assert got["headers"]["content-type"] == "text/plain" and got["body"] == "raw text"
    assert encoded not in r.text and SECRET_BASIC not in r.text


def test_query_api_key_is_injected_masked_and_cannot_be_overridden(env: Env) -> None:
    r = env.call(path="/qecho", query={"api_key": "caller-value", "x": "1"})
    assert r.status_code == 200, r.text
    assert seen(env)["query"] == f"x=1&api_key={SECRET_QUERY}"
    assert r.json()["request"]["url"].endswith("/qecho?x=1&api_key=***")
    assert SECRET_QUERY not in r.text and "caller-value" not in r.json()["request"]["url"]


def test_public_operation_sends_no_credentials(env: Env) -> None:
    assert env.call(path="/public").status_code == 200
    h = seen(env)["headers"]
    assert "authorization" not in h and "x-key" not in h


def test_alternative_requirements_pick_the_one_with_credentials(
    request: pytest.FixtureRequest, upstream: Upstream
) -> None:
    e = make("memory", request, upstream, wiring(), credentials={"bearer": CREDENTIALS["bearer"]})
    assert e.call(path="/either").status_code == 200
    assert seen(e)["headers"]["authorization"] == f"Bearer {SECRET_TOKEN}"


def test_secrets_echoed_by_the_upstream_are_redacted_in_the_response(env: Env) -> None:
    r = env.call(path="/leak")  # el upstream devuelve las cabeceras recibidas en el cuerpo
    assert r.status_code == 200
    assert SECRET_KEY in json.dumps(seen(env)["headers"])  # sí llegó al upstream...
    for secret in ALL_SECRETS:
        assert secret not in r.text  # ...pero no vuelve al consumidor
    assert "***" in r.json()["body"]


def test_missing_credentials_and_unavailable_secret(
    request: pytest.FixtureRequest, upstream: Upstream
) -> None:
    e = make("memory", request, upstream, wiring(), credentials={})
    r = e.call(path="/echo/{id}", path_params={"id": "1"})
    assert r.status_code == 200  # las credenciales son opcionales: sale sin inyectar nada
    assert "x-api-key" not in {k.lower() for k in seen(e)["headers"]}
    assert e.call(path="/public").status_code == 200  # las públicas no necesitan nada
    upstream.requests.clear()
    # referencia válida pero variable sin definir en el servidor
    e.client.put("/apis/orders/environments/dev", json={
        "base_url": upstream.base_url, "credentials": {"key": "env://MASON_SECRET_UNSET"}})  # fmt: skip
    r = e.call(path="/echo/{id}", path_params={"id": "1"})
    assert r.status_code == 503 and upstream.requests == []


# ---------------- validación de la petición ----------------


def test_only_contract_operations_are_proxied(env: Env) -> None:
    assert env.call(path="/not/in/contract").status_code == 422
    assert env.call(method="DELETE", path="/public").status_code == 422  # método no declarado
    assert env.call(path="/echo/42", path_params={}).status_code == 422  # plantilla literal ≠ ruta
    assert env.up.requests == []


def test_missing_path_param_and_path_traversal_is_encoded(env: Env) -> None:
    assert env.call(path="/echo/{id}").status_code == 422
    r = env.call(path="/echo/{id}", path_params={"id": "../admin?x=1#f"})
    assert r.status_code == 200, r.text
    assert seen(env)["raw_path"] == "/echo/..%2Fadmin%3Fx%3D1%23f"


def test_header_injection_and_forbidden_headers(env: Env) -> None:
    bad = env.call(headers={"X-A": "ok\r\nX-Evil: 1"})
    assert bad.status_code == 422
    assert env.call(headers={"Bad Name": "v"}).status_code == 422
    ok = env.call(headers={"Host": "evil.example.com", "Content-Length": "999", "X-Custom": "1"})
    assert ok.status_code == 200
    h = seen(env)["headers"]
    assert h["host"] == f"127.0.0.1:{env.up.port}" and h["x-custom"] == "1"


def test_cookie_header_rejects_crlf_injection(env: Env) -> None:
    bad = env.call(headers={"Cookie": "sid=ok\r\nX-Evil: 1"})
    assert bad.status_code == 422
    assert env.up.requests == []


def test_request_body_size_limit(request: pytest.FixtureRequest, upstream: Upstream) -> None:
    e = make("memory", request, upstream, wiring(max_request_bytes=100))
    r = e.call(method="POST", path="/echo/{id}", path_params={"id": "1"}, body="x" * 101)
    assert r.status_code == 422 and upstream.requests == []


def test_unknown_api_version_environment_are_404(env: Env) -> None:
    c = env.client
    body = {"environment": "dev", "method": "GET", "path": "/public"}
    assert c.post("/apis/nope/versions/1.0.0/try", json=body).status_code == 404
    assert c.post("/apis/orders/versions/9.9.9/try", json=body).status_code == 404
    assert env.call(environment="prod").status_code == 404
    assert (
        c.post("/apis/orders/versions/1.0.0/try", json={**body, "method": "TRACE"}).status_code
        == 422
    )


# ---------------- límites del destino ----------------


def test_redirects_are_not_followed(env: Env) -> None:
    r = env.call(path="/redirect")
    assert r.status_code == 200 and r.json()["status"] == 302
    assert r.json()["headers"]["location"].startswith("http://169.254.169.254")
    assert len(env.up.requests) == 1  # solo la petición original


def test_overall_timeout(request: pytest.FixtureRequest, upstream: Upstream) -> None:
    e = make("memory", request, upstream, wiring(timeout_s=1.0))
    assert e.call(path="/slow").status_code == 504


def test_response_is_truncated_at_the_cap(
    request: pytest.FixtureRequest, upstream: Upstream
) -> None:
    e = make("memory", request, upstream, wiring(max_response_bytes=1000))
    r = e.call(path="/big")
    assert r.status_code == 200
    assert r.json()["truncated"] is True and len(r.json()["body"]) == 1000


def test_hostname_is_used_for_host_header_but_connection_goes_to_validated_ip(
    request: pytest.FixtureRequest, upstream: Upstream
) -> None:
    e = make("memory", request, upstream, wiring(), base_url=f"http://localhost:{upstream.port}")
    assert e.call(path="/public").status_code == 200
    assert seen(e)["headers"]["host"] == f"localhost:{upstream.port}"


def test_loopback_is_blocked_without_allowlist_and_audited(
    request: pytest.FixtureRequest, upstream: Upstream
) -> None:
    e = make("memory", request, upstream, wiring(allowed=[]))
    r = e.call(path="/public")
    assert r.status_code == 403 and "not allowed" in r.json()["detail"]
    assert upstream.requests == []
    assert e.audit()[0]["outcome"] == "blocked"


@pytest.mark.parametrize(
    "url",
    ["http://169.254.169.254", "http://[fe80::1]", "http://100.100.100.200", "http://0.0.0.0"],
)
def test_cloud_metadata_is_blocked_even_with_everything_allowed(
    request: pytest.FixtureRequest, upstream: Upstream, url: str
) -> None:
    import ipaddress

    allow_all = [ipaddress.ip_network("0.0.0.0/0"), ipaddress.ip_network("::/0")]
    e = make("memory", request, upstream, wiring(allowed=allow_all), base_url=url)
    r = e.call(path="/public")
    assert r.status_code == 403, r.text


def test_internal_network_can_be_enabled_by_the_operator(
    request: pytest.FixtureRequest, upstream: Upstream
) -> None:
    e = make("memory", request, upstream, wiring(allowed=LOOPBACK))
    assert e.call(path="/public").status_code == 200


# ---------------- rate limit ----------------


def test_per_client_rate_limit_with_retry_after(
    request: pytest.FixtureRequest, upstream: Upstream
) -> None:
    clock = FakeClock()
    e = make("memory", request, upstream, wiring(clock=clock, rate_per_client_per_minute=3))
    assert [e.call().status_code for _ in range(3)] == [200, 200, 200]
    r = e.call()
    assert r.status_code == 429 and r.headers["retry-after"] == "60"
    assert len(upstream.requests) == 3
    clock.now += 61
    assert e.call().status_code == 200
    assert "rate_limited" in {ev["outcome"] for ev in e.audit()}


def test_per_api_rate_limit_is_separate(request: pytest.FixtureRequest, upstream: Upstream) -> None:
    e = make("memory", request, upstream, wiring(clock=FakeClock(), rate_per_api_per_minute=2))
    assert [e.call().status_code for _ in range(3)] == [200, 200, 429]


# ---------------- auditoría ----------------


def test_audit_records_what_happened_but_never_payloads_or_secrets(env: Env) -> None:
    env.call(method="POST", path="/echo/{id}", path_params={"id": "secret-id-123"},
             query={"q": "private-query"}, body={"card": "4111-secret-body"})  # fmt: skip
    env.call(path="/not/in/contract")
    events = env.audit()
    assert [e["outcome"] for e in events] == ["rejected", "ok"]  # más reciente primero
    ok = events[1]
    assert (ok["action"], ok["api_slug"], ok["version"], ok["environment"]) == (
        "proxy.request", "orders", "1.0.0", "dev",
    )  # fmt: skip
    assert (ok["method"], ok["path"], ok["status"]) == ("POST", "/echo/{id}", 200)  # plantilla
    assert ok["duration_ms"] >= 0 and ok["actor"]
    dump = json.dumps(events)
    for forbidden in ["secret-id-123", "private-query", "4111-secret-body", *ALL_SECRETS]:
        assert forbidden not in dump


def test_audit_filters_and_validation(env: Env) -> None:
    env.call()
    assert env.client.get("/audit-events", params={"api": "orders"}).json()
    assert env.client.get("/audit-events", params={"api": "other"}).json() == []
    assert len(env.client.get("/audit-events", params={"limit": 1}).json()) == 1
    assert env.client.get("/audit-events", params={"limit": 0}).status_code == 422
    assert env.client.get("/audit-events", params={"limit": 201}).status_code == 422


def test_upstream_connection_failure_is_a_502_without_internal_details(
    request: pytest.FixtureRequest, upstream: Upstream
) -> None:
    e = make("memory", request, upstream, wiring(), base_url="http://127.0.0.1:1")
    r = e.call()
    assert r.status_code == 502 and "127.0.0.1" not in r.text
    assert e.audit()[0]["outcome"] == "upstream_error" and e.audit()[0]["detail"] == "UpstreamError"


@pytest.mark.parametrize(
    ("method", "path", "name", "secret_value"),
    [
        ("GET", "/echo/{id}", "x-key", SECRET_KEY),  # apiKey en cabecera, distinta capitalización
        ("GET", "/echo/{id}", "X-KEY", SECRET_KEY),
        ("POST", "/echo/{id}", "authorization", f"Bearer {SECRET_TOKEN}"),
        ("POST", "/echo/{id}", "AUTHORIZATION", f"Bearer {SECRET_TOKEN}"),
    ],
)
def test_caller_cannot_inject_a_second_credential_header_with_other_capitalization(
    env: Env, method: str, path: str, name: str, secret_value: str
) -> None:
    r = env.call(
        method=method, path=path, path_params={"id": "1"}, headers={name: "caller-controlled"}
    )
    assert r.status_code == 200, r.text
    received = [v for k, v in seen(env)["header_list"] if k == name.lower()]
    assert received == [secret_value]  # una sola, la del servidor
    assert "caller-controlled" not in json.dumps(seen(env)["header_list"])


# ---------------- cuerpos: multipart y formularios ----------------


def _parse_multipart(
    headers: dict[str, str], raw_b64: str
) -> list[tuple[str, str | None, bytes, str]]:
    from email.parser import BytesParser
    from email.policy import HTTP

    raw = base64.b64decode(raw_b64)
    msg = BytesParser(policy=HTTP).parsebytes(
        f"Content-Type: {headers['content-type']}\r\n\r\n".encode() + raw
    )
    return [
        (
            p.get_param("name", header="content-disposition"),
            p.get_filename(),  # type: ignore[misc]
            p.get_payload(decode=True),
            p.get_content_type(),
        )
        for p in msg.iter_parts()
    ]


def _b64(data: bytes) -> str:
    return base64.b64encode(data).decode()


def test_multipart_upload_with_text_and_binary_file(env: Env) -> None:
    blob = bytes(range(256)) + b"\r\n--x\r\n\x00"
    r = env.call(
        method="POST", path="/echo/{id}", path_params={"id": "1"},
        headers={"Content-Type": "application/json"},  # el del llamante se descarta: el boundary debe coincidir
        multipart=[
            {"name": "title", "value": "Informe ñ"},
            {"name": "doc", "content_base64": _b64(blob), "filename": "r.pdf", "content_type": "application/pdf"},
        ],
    )  # fmt: skip
    assert r.status_code == 200, r.text
    got = seen(env)
    assert got["headers"]["content-type"].startswith("multipart/form-data; boundary=")
    assert (
        got["headers"]["authorization"] == f"Bearer {SECRET_TOKEN}"
    )  # sigue inyectando credenciales
    parts = _parse_multipart(got["headers"], got["body_b64"])
    assert [(n, f, t) for n, f, _, t in parts] == [
        ("title", None, "text/plain"),
        ("doc", "r.pdf", "application/pdf"),
    ]
    assert parts[0][2].decode() == "Informe ñ" and parts[1][2] == blob
    assert SECRET_TOKEN not in r.text


def test_multipart_rejects_injection_bad_base64_and_oversize(
    request: pytest.FixtureRequest, upstream: Upstream
) -> None:
    e = make("memory", request, upstream, wiring(max_request_bytes=1000))
    base = {"method": "POST", "path": "/echo/{id}", "path_params": {"id": "1"}}

    def post(parts: list[dict[str, Any]]) -> Any:
        return e.call(**base, multipart=parts)

    assert post([{"name": "a\r\nX-Evil: 1", "value": "v"}]).status_code == 422
    assert (
        post([{"name": "f", "content_base64": _b64(b"x"), "filename": "a\r\nb"}]).status_code == 422
    )
    assert (
        post(
            [{"name": "f", "content_base64": _b64(b"x"), "content_type": "text/plain\r\nX: 1"}]
        ).status_code
        == 422
    )
    assert post([{"name": "f", "content_base64": "***not base64***"}]).status_code == 422
    assert post([{"name": "f", "value": "v", "content_base64": _b64(b"x")}]).status_code == 422
    assert post([{"name": "f", "content_base64": _b64(b"z" * 5000)}]).status_code == 422  # > límite
    assert post([]).status_code == 422
    assert upstream.requests == []


def test_only_one_body_kind_is_accepted(env: Env) -> None:
    both = env.call(
        method="POST", path="/echo/{id}", path_params={"id": "1"}, body={"a": 1}, form={"b": "2"}
    )
    assert both.status_code == 422
    three = env.call(
        method="POST", path="/echo/{id}", path_params={"id": "1"},
        body="x", multipart=[{"name": "a", "value": "1"}],
    )  # fmt: skip
    assert three.status_code == 422 and env.up.requests == []


def test_form_urlencoded_body(env: Env) -> None:
    r = env.call(
        method="POST", path="/echo/{id}", path_params={"id": "1"},
        headers={"content-type": "application/json"},
        form={"q": "a b&c=d", "tag": ["x", "ñ"]},
    )  # fmt: skip
    assert r.status_code == 200, r.text
    got = seen(env)
    assert got["headers"]["content-type"] == "application/x-www-form-urlencoded"
    assert got["body"] == "q=a+b%26c%3Dd&tag=x&tag=%C3%B1"
    assert [k for k, _ in got["header_list"] if k == "content-type"] == ["content-type"]  # solo una


def test_buffered_response_cut_by_the_size_cap_in_the_middle_of_a_secret_does_not_leak_it(
    request: pytest.FixtureRequest, upstream: Upstream
) -> None:
    probe = make("memory", request, upstream, wiring())
    probe.call(path="/leak")
    payload = json.dumps(upstream.requests[-1])  # lo que el upstream devolvió en ese cuerpo
    cap = payload.find(SECRET_KEY) + 10  # el corte cae a mitad del secreto
    upstream.requests.clear()

    e = make("memory", request, upstream, wiring(max_response_bytes=cap))
    r = e.call(path="/leak")
    assert r.status_code == 200 and r.json()["truncated"] is True
    body = r.json()["body"]
    assert SECRET_KEY[:4] not in body and body.endswith("***")


def test_oversized_multipart_part_is_refused_before_it_is_decoded(
    request: pytest.FixtureRequest, upstream: Upstream
) -> None:
    e = make("memory", request, upstream, wiring(max_request_bytes=1000))
    garbage = (
        "!" * 5000
    )  # base64 inválido Y demasiado grande: si se intentara decodificar daría otro error
    r = e.call(
        method="POST", path="/echo/{id}", path_params={"id": "1"},
        multipart=[{"name": "f", "content_base64": garbage}],
    )  # fmt: skip
    assert r.status_code == 422 and "exceeds" in r.json()["detail"]
