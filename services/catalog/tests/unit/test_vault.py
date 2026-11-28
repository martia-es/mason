import json

import httpx
import pytest

from catalog.adapters.outbound.secrets.composite import CompositeSecretResolver
from catalog.adapters.outbound.secrets.env import EnvSecretResolver
from catalog.adapters.outbound.secrets.vault import VaultSecretResolver
from catalog.application.errors import SecretUnavailable
from catalog.bootstrap.settings import load_vault_settings

TOKEN = "hvs.SUPER-SECRET-TOKEN"
STORE = {"secret/data/mason/pay": {"api_key": "sk-live-123", "empty": "", "num": 5}}


class Clock:
    now = 0.0

    def __call__(self) -> float:
        return self.now


def make(
    clock: Clock | None = None, calls: list[httpx.Request] | None = None, **kw: object
) -> VaultSecretResolver:
    def handler(request: httpx.Request) -> httpx.Response:
        if calls is not None:
            calls.append(request)
        if request.headers.get("x-vault-token") != TOKEN:
            return httpx.Response(403, json={"errors": ["permission denied"]})
        key = request.url.path.removeprefix("/v1/")
        if key in STORE:
            return httpx.Response(200, json={"data": {"data": STORE[key], "metadata": {}}})
        return httpx.Response(404, json={"errors": []})

    return VaultSecretResolver(
        "https://vault.example.com",
        TOKEN,
        "secret/mason",
        clock=clock or Clock(),
        transport=httpx.MockTransport(handler),
        **kw,  # type: ignore[arg-type]
    )


def test_resolves_a_field_and_sends_the_token() -> None:
    calls: list[httpx.Request] = []
    assert make(calls=calls).resolve("vault://secret/mason/pay#api_key") == "sk-live-123"
    assert calls[0].url.path == "/v1/secret/data/mason/pay"
    assert calls[0].headers["x-vault-token"] == TOKEN


def test_values_are_cached_until_the_ttl() -> None:
    clock, calls = Clock(), []
    r = make(clock, calls, cache_ttl_s=60)
    r.resolve("vault://secret/mason/pay#api_key")
    clock.now = 59
    r.resolve("vault://secret/mason/pay#api_key")
    assert len(calls) == 1
    clock.now = 61  # rotated secrets are picked up after the ttl
    r.resolve("vault://secret/mason/pay#api_key")
    assert len(calls) == 2


@pytest.mark.parametrize(
    "ref",
    [
        "vault://secret/other/pay#api_key",  # outside the allowed prefix
        "vault://secret/mason/../other/x#k",  # traversal
        "vault://secret/mason/%2e%2e/x#k",
        "vault://secret/mason/pay",  # no field
        "vault://secret/mason/pay#",
        "vault://secret/mason/pay#a b",
        "vault://secret//mason/pay#k",
        "vault://secret/mason/pa y#k",
        "vault://secret/masonic/pay#k",  # prefix must match whole segments
        "vault://mason#k",
        "http://vault/x#k",
        "env://MASON_SECRET_X",
    ],
)
def test_invalid_or_out_of_scope_references_are_refused_without_calling_vault(ref: str) -> None:
    calls: list[httpx.Request] = []
    r = make(calls=calls)
    assert r.validate(ref) is not None
    with pytest.raises(SecretUnavailable):
        r.resolve(ref)
    assert calls == []


@pytest.mark.parametrize(
    "ref",
    [
        "vault://secret/mason/missing#api_key",  # 404
        "vault://secret/mason/pay#nofield",
        "vault://secret/mason/pay#empty",
        "vault://secret/mason/pay#num",  # not a string
    ],
)
def test_unavailable_secrets_give_a_generic_error(ref: str) -> None:
    with pytest.raises(SecretUnavailable) as e:
        make().resolve(ref)
    assert TOKEN not in str(e.value)


def test_wrong_token_looks_like_any_other_unavailable_secret() -> None:
    r = VaultSecretResolver(
        "https://v.example.com",
        "wrong",
        "secret/mason",
        transport=httpx.MockTransport(lambda req: httpx.Response(403)),
    )
    with pytest.raises(SecretUnavailable, match="not available") as e:
        r.resolve("vault://secret/mason/pay#api_key")
    assert "wrong" not in str(e.value)


def test_network_failure_does_not_leak_the_token() -> None:
    def boom(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError(f"cannot connect with {request.headers['x-vault-token']}")

    r = VaultSecretResolver(
        "https://v.example.com", TOKEN, "secret/mason", transport=httpx.MockTransport(boom)
    )
    with pytest.raises(SecretUnavailable) as e:
        r.resolve("vault://secret/mason/pay#api_key")
    assert TOKEN not in str(e.value) and TOKEN not in repr(e.value.__cause__ or "")


def test_redirects_are_not_followed() -> None:
    seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(str(request.url))
        return httpx.Response(302, headers={"Location": "https://evil.example/steal"})

    r = VaultSecretResolver(
        "https://v.example.com", TOKEN, "secret/mason", transport=httpx.MockTransport(handler)
    )
    with pytest.raises(SecretUnavailable):
        r.resolve("vault://secret/mason/pay#api_key")
    assert len(seen) == 1  # the token was never sent to the redirect target


@pytest.mark.parametrize(
    ("addr", "ok"),
    [
        ("https://vault.example.com", True),
        ("http://localhost:8200", True),
        ("http://127.0.0.1:8200", True),
        ("http://vault.internal:8200", False),
        ("ftp://vault", False),
        ("vault.example.com", False),
    ],
)
def test_address_must_be_https_except_on_loopback(addr: str, ok: bool) -> None:
    if ok:
        VaultSecretResolver(addr, TOKEN, "secret/mason")
    else:
        with pytest.raises(ValueError):
            VaultSecretResolver(addr, TOKEN, "secret/mason")


def test_insecure_http_can_be_allowed_explicitly() -> None:
    VaultSecretResolver("http://vault.internal:8200", TOKEN, "secret/mason", allow_insecure=True)


@pytest.mark.parametrize("prefix", ["", "/", "..", "secret/../x", "secret/ma son"])
def test_bad_prefix_is_rejected(prefix: str) -> None:
    with pytest.raises(ValueError):
        VaultSecretResolver("https://v.example.com", TOKEN, prefix)


def test_composite_dispatches_by_scheme() -> None:
    r = CompositeSecretResolver(
        {"env://": EnvSecretResolver({"MASON_SECRET_A": "from-env"}), "vault://": make()}
    )
    assert r.resolve("env://MASON_SECRET_A") == "from-env"
    assert r.resolve("vault://secret/mason/pay#api_key") == "sk-live-123"
    assert r.validate("file:///etc/passwd") is not None
    assert r.validate("nonsense") is not None
    with pytest.raises(SecretUnavailable):
        r.resolve("file:///etc/passwd")


def test_vault_settings() -> None:
    assert load_vault_settings({}) is None
    s = load_vault_settings(
        {
            "MASON_VAULT_ADDR": "https://v",
            "MASON_VAULT_TOKEN": "t",
            "MASON_VAULT_PREFIX": "secret/mason",
        }
    )
    assert s is not None and s.prefix == "secret/mason"


def test_partial_vault_configuration_fails_at_startup() -> None:
    with pytest.raises(ValueError, match="MASON_VAULT_TOKEN"):
        load_vault_settings({"MASON_VAULT_ADDR": "https://v", "MASON_VAULT_PREFIX": "secret/m"})


def test_token_can_come_from_a_file(tmp_path: pytest.TempPathFactory) -> None:
    f = tmp_path / "token"  # type: ignore[operator]
    f.write_text("from-file\n")
    s = load_vault_settings(
        {
            "MASON_VAULT_ADDR": "https://v",
            "MASON_VAULT_TOKEN_FILE": str(f),
            "MASON_VAULT_PREFIX": "secret/m",
        }
    )
    assert s is not None and s.token == "from-file"


def test_response_shape_is_not_trusted() -> None:
    for body in (["x"], {"data": None}, {"data": {"data": []}}, "str"):
        r = VaultSecretResolver(
            "https://v.example.com",
            TOKEN,
            "secret/mason",
            transport=httpx.MockTransport(
                lambda req, b=body: httpx.Response(200, content=json.dumps(b))
            ),
        )
        with pytest.raises(SecretUnavailable):
            r.resolve("vault://secret/mason/pay#k")
