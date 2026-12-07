import ipaddress
import socket
from typing import Any

import pytest

from catalog.adapters.outbound.http import ssrf
from catalog.adapters.outbound.rate_limit.sliding_window import SlidingWindowRateLimiter
from catalog.adapters.outbound.secrets.env import EnvSecretResolver
from catalog.application.errors import DestinationBlocked, SecretUnavailable
from catalog.application.use_cases.proxy import ProxyPolicy
from catalog.bootstrap.settings import load_proxy_settings
from catalog.domain.entities.environment import Environment
from catalog.domain.exceptions import InvalidEnvironment
from catalog.domain.services.auth_injection import build_injection, choose_requirement
from tests.proxy_support import FakeClock


def net(*cidrs: str) -> list[Any]:
    return [ipaddress.ip_network(c) for c in cidrs]


def ip(text: str) -> Any:
    return ipaddress.ip_address(text)


# ---------------- SSRF ----------------


@pytest.mark.parametrize("addr", ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"])
def test_public_addresses_are_allowed(addr: str) -> None:
    assert ssrf.check_ip(ip(addr), []) is None


@pytest.mark.parametrize(
    "addr",
    [
        "127.0.0.1", "10.1.2.3", "172.16.0.5", "192.168.1.1", "100.64.0.1",  # privadas/CGNAT
        "::1", "fd12:3456::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1",  # IPv6 y mapeadas a IPv4
        "169.254.169.254", "fe80::1", "fd00:ec2::254", "100.100.100.200",  # metadatos/link-local
        "0.0.0.0", "224.0.0.1", "255.255.255.255",
    ],
)  # fmt: skip
def test_non_public_addresses_are_blocked_by_default(addr: str) -> None:
    assert ssrf.check_ip(ip(addr), []) is not None


def test_allowed_networks_open_private_and_loopback() -> None:
    assert ssrf.check_ip(ip("10.1.2.3"), net("10.0.0.0/8")) is None
    assert ssrf.check_ip(ip("127.0.0.1"), net("127.0.0.0/8")) is None
    assert ssrf.check_ip(ip("::ffff:10.1.2.3"), net("10.0.0.0/8")) is None  # mapeada normalizada
    assert ssrf.check_ip(ip("192.168.1.1"), net("10.0.0.0/8")) is not None  # fuera de la lista


@pytest.mark.parametrize(
    "addr", ["169.254.169.254", "fe80::1", "fd00:ec2::254", "100.100.100.200", "224.0.0.1"]
)
def test_metadata_and_link_local_stay_blocked_even_if_allowed(addr: str) -> None:
    everything = net("0.0.0.0/0", "::/0", "169.254.0.0/16", "100.64.0.0/10")
    assert ssrf.check_ip(ip(addr), everything) is not None


def test_hostname_resolving_to_loopback_is_blocked_unless_allowed() -> None:
    with pytest.raises(DestinationBlocked):
        ssrf.resolve_and_check("localhost", 80, [])
    assert ssrf.resolve_and_check("localhost", 80, net("127.0.0.0/8", "::1/128")) == "127.0.0.1"


def test_every_resolved_address_must_be_acceptable(monkeypatch: pytest.MonkeyPatch) -> None:
    """A DNS answer mixing a public and an internal address must be rejected as a whole."""

    def fake(host: str, port: int, **_: object) -> list[Any]:
        return [
            (socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", port)),
            (socket.AF_INET, socket.SOCK_STREAM, 6, "", ("10.0.0.7", port)),
        ]

    monkeypatch.setattr(ssrf.socket, "getaddrinfo", fake)
    with pytest.raises(DestinationBlocked, match="not allowed"):
        ssrf.resolve_and_check("rebind.example", 443, [])


def test_unresolvable_host_is_blocked() -> None:
    with pytest.raises(DestinationBlocked):
        ssrf.resolve_and_check("no-such-host.invalid", 80, [])


def test_decimal_and_octal_ip_tricks_are_judged_by_the_resolved_address() -> None:
    # 2130706433 == 127.0.0.1; getaddrinfo normalizes it and the policy sees the real address
    with pytest.raises(DestinationBlocked):
        ssrf.resolve_and_check("2130706433", 80, [])


def test_parse_networks() -> None:
    assert len(ssrf.parse_networks("10.0.0.0/8, 127.0.0.1 ,")) == 2
    assert ssrf.parse_networks("") == []
    with pytest.raises(ValueError):
        ssrf.parse_networks("10.0.0.0/8,not-a-cidr")


# ---------------- secretos ----------------


def test_secret_references_are_restricted_to_the_mason_prefix() -> None:
    r = EnvSecretResolver({"MASON_SECRET_A": "v", "DATABASE_URL": "postgres://x", "HOME": "/root"})
    assert r.validate("env://MASON_SECRET_A") is None
    for bad in ["env://DATABASE_URL", "env://HOME", "MASON_SECRET_A", "env://mason_secret_a",
                "env://MASON_SECRET_", "file:///etc/passwd", "env://MASON_SECRET_A;ls", ""]:  # fmt: skip
        assert r.validate(bad) is not None, bad
    assert r.resolve("env://MASON_SECRET_A") == "v"
    with pytest.raises(SecretUnavailable):
        r.resolve("env://DATABASE_URL")  # ni siquiera existiendo se puede leer
    with pytest.raises(SecretUnavailable):
        r.resolve("env://MASON_SECRET_MISSING")


# ---------------- rate limit ----------------


def test_rate_limiter_blocks_after_limit_and_window_slides() -> None:
    clock = FakeClock()
    rl = SlidingWindowRateLimiter(clock)
    assert all(rl.hit("k", 3).allowed for _ in range(3))
    denied = rl.hit("k", 3)
    assert not denied.allowed and denied.retry_after_s == 60
    clock.now += 45
    assert rl.hit("k", 3).retry_after_s == 15
    clock.now += 15
    assert rl.hit("k", 3).allowed  # la ventana avanzó


def test_rate_limiter_keys_are_independent_and_swept() -> None:
    clock = FakeClock()
    rl = SlidingWindowRateLimiter(clock)
    assert rl.hit("a", 1).allowed and not rl.hit("a", 1).allowed
    assert rl.hit("b", 1).allowed
    clock.now += 120
    for i in range(1000):  # dispara el barrido periódico
        rl.hit(f"x{i}", 5)
    assert "a" not in rl._hits and "b" not in rl._hits


# ---------------- inyección de credenciales ----------------

SCHEMES: dict[str, Any] = {
    "k": {"type": "apiKey", "in": "header", "name": "X-Key"},
    "q": {"type": "apiKey", "in": "query", "name": "api_key"},
    "c": {"type": "apiKey", "in": "cookie", "name": "sid"},
    "b": {"type": "http", "scheme": "bearer"},
    "u": {"type": "http", "scheme": "basic"},
    "o": {"type": "oauth2", "flows": {}},
}


def test_choose_requirement() -> None:
    assert choose_requirement([], set()) == []  # pública
    assert choose_requirement([["k"], ["b"]], {"b"}) == ["b"]
    assert choose_requirement([["k", "q"]], {"k"}) is None  # incompleta
    assert choose_requirement([["k"]], set()) is None


def test_build_injection_per_scheme_type_and_redaction_list() -> None:
    secrets = {n: f"secret-{n}" for n in SCHEMES}
    inj = build_injection(["k", "q", "c"], SCHEMES, secrets)
    assert inj.headers == {"X-Key": "secret-k", "Cookie": "sid=secret-c"}
    assert inj.query == [("api_key", "secret-q")]
    assert build_injection(["b"], SCHEMES, secrets).headers == {"Authorization": "Bearer secret-b"}
    assert build_injection(["o"], SCHEMES, secrets).headers == {"Authorization": "Bearer secret-o"}
    basic = build_injection(["u"], SCHEMES, {"u": "alice:pw"})
    assert basic.headers["Authorization"] == "Basic YWxpY2U6cHc="
    assert "YWxpY2U6cHc=" in basic.redact and "alice:pw" in basic.redact


# ---------------- entidad Environment y configuración ----------------


def test_environment_validation() -> None:
    env = Environment("a", "prod", "https://api.example.com/v1/")
    assert env.base_url == "https://api.example.com/v1"
    for name in ["", "Prod", "-x", "a" * 33, "a b", "../x"]:
        with pytest.raises(InvalidEnvironment):
            Environment("a", name, "https://x.com")
    for url in ["ftp://x.com", "x.com", "http://", "https://user:pw@x.com", "https://x.com?a=1",
                "https://x.com#f", "https://x.com:99999", "https://x.com:0", "file:///etc/passwd"]:  # fmt: skip
        with pytest.raises(InvalidEnvironment):
            Environment("a", "prod", url)
    with pytest.raises(InvalidEnvironment):
        Environment("a", "prod", "https://x.com", {"bad scheme!": "env://MASON_SECRET_X"})


def test_settings_defaults_are_safe_and_invalid_values_fail_fast() -> None:
    s = load_proxy_settings({})
    assert s.policy.enabled is False and s.allowed_networks == []
    assert s.policy.rate_per_contract_fetch_per_minute == 10
    assert s.audit_retention_days is None
    assert ProxyPolicy().enabled is False  # el valor por defecto del propio modelo también
    for off in ("", "false", "0", "no", "maybe"):
        assert load_proxy_settings({"MASON_PROXY_ENABLED": off}).policy.enabled is False
    on = load_proxy_settings(
        {
            "MASON_PROXY_ENABLED": "true",
            "MASON_PROXY_ALLOWED_NETWORKS": "10.0.0.0/8",
            "MASON_PROXY_RATE_PER_CLIENT": "5",
            "MASON_CONTRACT_FETCH_RATE_PER_MINUTE": "7",
        }
    )
    assert on.policy.enabled and on.policy.rate_per_client_per_minute == 5
    assert on.policy.rate_per_contract_fetch_per_minute == 7
    assert len(on.allowed_networks) == 1
    assert load_proxy_settings({"MASON_AUDIT_RETENTION_DAYS": "90"}).audit_retention_days == 90
    for bad in [{"MASON_PROXY_RATE_PER_API": "x"}, {"MASON_PROXY_TIMEOUT_S": "0"},
                {"MASON_PROXY_ALLOWED_NETWORKS": "oops"},
                {"MASON_AUDIT_RETENTION_DAYS": "0"},
                {"MASON_AUDIT_RETENTION_DAYS": "abc"},
                {"MASON_CONTRACT_FETCH_RATE_PER_MINUTE": "0"}]:  # fmt: skip
        with pytest.raises(ValueError):
            load_proxy_settings(bad)
