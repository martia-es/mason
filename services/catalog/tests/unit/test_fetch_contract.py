import json

import pytest

from catalog.application.errors import ContractFetchFailed, DestinationBlocked
from catalog.application.ports.outbound.http_forwarder import ForwardRequest, ForwardResponse
from catalog.application.use_cases.fetch_contract import FetchContract
from catalog.domain.services.spec_discovery import (
    conventional_candidates,
    parse_spec,
    spec_urls_from_html,
)

SPEC = {"openapi": "3.0.2", "info": {"title": "Pets", "version": "1.0.0"}, "paths": {}}
SWAGGER_UI = '<script>SwaggerUIBundle({ url: "/api/v3/openapi.json", dom_id: "#ui" })</script>'


class FakeForwarder:
    """url -> (status, headers, body). Unknown URLs are 404; `blocked` raise like the SSRF policy."""

    def __init__(self, routes: dict, blocked: set[str] = frozenset()) -> None:  # type: ignore[type-arg]
        self.routes, self.blocked, self.calls = routes, blocked, []

    def send(self, r: ForwardRequest) -> ForwardResponse:
        self.calls.append(r.url)
        if r.url in self.blocked:
            raise DestinationBlocked("Destination not allowed: private address")
        status, headers, body = self.routes.get(r.url, (404, {}, b""))
        return ForwardResponse(status, headers, body, truncated=False)

    def open(self, r):  # type: ignore[no-untyped-def]
        raise NotImplementedError


def _json(doc: dict = SPEC):  # type: ignore[no-untyped-def,type-arg]
    return 200, {"content-type": "application/json"}, json.dumps(doc).encode()


def _html(body: str):  # type: ignore[no-untyped-def]
    return 200, {"content-type": "text/html"}, body.encode()


def test_direct_json_url() -> None:
    f = FakeForwarder({"https://x.io/openapi.json": _json()})
    got = FetchContract(f).execute("https://x.io/openapi.json")
    assert got.contract == SPEC and got.source_url == "https://x.io/openapi.json"
    assert f.calls == ["https://x.io/openapi.json"]


def test_direct_yaml_url() -> None:
    body = b"openapi: 3.0.2\ninfo: {title: Y, version: 1.0.0}\npaths: {}\n"
    f = FakeForwarder({"https://x.io/spec.yaml": (200, {}, body)})
    assert FetchContract(f).execute("https://x.io/spec.yaml").contract["info"]["title"] == "Y"


def test_docs_page_with_swagger_ui_hint() -> None:
    f = FakeForwarder(
        {
            "https://x.io/docs": _html(SWAGGER_UI),
            "https://x.io/api/v3/openapi.json": _json(),
        }
    )
    got = FetchContract(f).execute("https://x.io/docs")
    assert got.source_url == "https://x.io/api/v3/openapi.json"


def test_docs_page_without_hint_falls_back_to_conventions() -> None:
    f = FakeForwarder(
        {"https://x.io/docs": _html("<html>app</html>"), "https://x.io/docs/openapi.json": _json()}
    )
    assert FetchContract(f).execute("https://x.io/docs").source_url.endswith("/docs/openapi.json")


def test_redirect_is_followed_and_revalidated() -> None:
    f = FakeForwarder(
        {
            "https://x.io/old": (302, {"Location": "/openapi.json"}, b""),
            "https://x.io/openapi.json": _json(),
        }
    )
    assert FetchContract(f).execute("https://x.io/old").source_url == "https://x.io/openapi.json"
    f = FakeForwarder(
        {"https://x.io/old": (302, {"Location": "http://169.254.169.254/x"}, b"")},
        blocked={"http://169.254.169.254/x"},
    )
    with pytest.raises(ContractFetchFailed):
        FetchContract(f).execute("https://x.io/old")


def test_blocked_destination_is_reported() -> None:
    f = FakeForwarder({}, blocked={"http://10.0.0.1/openapi.json"})
    with pytest.raises(ContractFetchFailed, match="not allowed"):
        FetchContract(f).execute("http://10.0.0.1/openapi.json")
    assert f.calls == ["http://10.0.0.1/openapi.json"]  # no guessing against a blocked host


def test_rejects_non_http_schemes_without_any_request() -> None:
    f = FakeForwarder({})
    for url in ("file:///etc/passwd", "ftp://x.io/a", "gopher://x.io"):
        with pytest.raises(ContractFetchFailed):
            FetchContract(f).execute(url)
    assert f.calls == []


def test_nothing_found_lists_what_was_tried() -> None:
    f = FakeForwarder({"https://x.io/docs": _html("<html></html>")})
    with pytest.raises(ContractFetchFailed) as e:
        FetchContract(f).execute("https://x.io/docs")
    assert "https://x.io/docs" in e.value.errors[1]
    assert len(f.calls) <= 12


def test_json_that_is_not_openapi_is_not_accepted() -> None:
    f = FakeForwarder({"https://x.io/a.json": _json({"hello": "world"})})
    with pytest.raises(ContractFetchFailed):
        FetchContract(f).execute("https://x.io/a.json")


def test_discovery_helpers() -> None:
    assert spec_urls_from_html("https://x.io/docs", '<redoc spec-url="../spec.yaml">') == [
        "https://x.io/spec.yaml"
    ]
    assert (
        spec_urls_from_html("https://x.io/", '<a href="javascript:x">url: "javascript:a.json"')
        == []
    )
    assert parse_spec(b"\xff\xfe") is None and parse_spec(b"- a\n- b") is None
    assert conventional_candidates("https://x.io/docs?x=1")[0] == "https://x.io/docs/openapi.json"
