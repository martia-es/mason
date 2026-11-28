"""Against a real Vault in dev mode. Run one with:
docker run -d -p 58200:8200 -e VAULT_DEV_ROOT_TOKEN_ID=root-test-token hashicorp/vault:1.17
and set TEST_VAULT_ADDR=http://127.0.0.1:58200 TEST_VAULT_TOKEN=root-test-token
"""

import os

import httpx
import pytest

from catalog.adapters.outbound.secrets.vault import VaultSecretResolver
from catalog.application.errors import SecretUnavailable

ADDR = os.environ.get("TEST_VAULT_ADDR")
TOKEN = os.environ.get("TEST_VAULT_TOKEN", "")

pytestmark = pytest.mark.skipif(not ADDR, reason="TEST_VAULT_ADDR not set")


@pytest.fixture(scope="module")
def seeded() -> None:
    assert ADDR
    for path, data in {
        "mason/pay": {"api_key": "sk-from-real-vault"},
        "private/other": {"api_key": "must-not-be-reachable"},
    }.items():
        r = httpx.post(
            f"{ADDR}/v1/secret/data/{path}", headers={"X-Vault-Token": TOKEN}, json={"data": data}
        )
        r.raise_for_status()


def test_reads_a_kv2_field(seeded: None) -> None:
    assert ADDR
    r = VaultSecretResolver(ADDR, TOKEN, "secret/mason")
    assert r.resolve("vault://secret/mason/pay#api_key") == "sk-from-real-vault"


def test_other_paths_are_out_of_scope_even_though_the_token_could_read_them(seeded: None) -> None:
    assert ADDR
    r = VaultSecretResolver(ADDR, TOKEN, "secret/mason")
    with pytest.raises(SecretUnavailable):
        r.resolve("vault://secret/private/other#api_key")


def test_missing_secret_and_bad_token(seeded: None) -> None:
    assert ADDR
    with pytest.raises(SecretUnavailable):
        VaultSecretResolver(ADDR, TOKEN, "secret/mason").resolve("vault://secret/mason/nope#k")
    with pytest.raises(SecretUnavailable):
        VaultSecretResolver(ADDR, "bad-token", "secret/mason").resolve(
            "vault://secret/mason/pay#api_key"
        )
