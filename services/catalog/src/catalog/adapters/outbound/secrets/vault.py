"""`vault://<mount>/<path>#<field>`: a field of a HashiCorp Vault KV v2 secret.

Only paths under a configured prefix can be referenced, so an environment definition can never
point at unrelated secrets (the token Mason holds may be able to read far more than Mason needs).
The token never appears in errors or logs. Values are cached briefly.
"""

import re
import time
from collections.abc import Callable
from urllib.parse import urlsplit

import httpx

from catalog.application.errors import SecretUnavailable

SCHEME = "vault://"
_SEGMENT = re.compile(r"^[A-Za-z0-9_.-]+$")
_FIELD = re.compile(r"^[A-Za-z0-9_.-]{1,100}$")
_LOOPBACK = ("localhost", "127.0.0.1", "::1")


class VaultSecretResolver:
    def __init__(
        self,
        addr: str,
        token: str,
        prefix: str,
        *,
        cache_ttl_s: float = 60.0,
        timeout_s: float = 3.0,
        allow_insecure: bool = False,
        clock: Callable[[], float] = time.monotonic,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        parts = urlsplit(addr)
        if parts.scheme not in ("http", "https") or not parts.hostname:
            raise ValueError("MASON_VAULT_ADDR must be an http(s) URL")
        if parts.scheme == "http" and parts.hostname not in _LOOPBACK and not allow_insecure:
            raise ValueError("MASON_VAULT_ADDR must be https (http only for localhost)")
        if not token:
            raise ValueError("MASON_VAULT_TOKEN is required")
        self._prefix = self._clean_prefix(prefix)
        self._base = addr.rstrip("/")
        self._token = token
        self._ttl = cache_ttl_s
        self._clock = clock
        self._cache: dict[str, tuple[float, str]] = {}
        self._client = httpx.Client(
            timeout=timeout_s, follow_redirects=False, trust_env=False, transport=transport
        )

    @staticmethod
    def _clean_prefix(prefix: str) -> str:
        segments = [s for s in prefix.strip("/").split("/") if s]
        if not segments or not all(_SEGMENT.match(s) and s not in (".", "..") for s in segments):
            raise ValueError("MASON_VAULT_PREFIX must be a path like secret/mason")
        return "/".join(segments) + "/"

    def _parse(self, ref: str) -> tuple[str, str, str] | str:
        """(mount, path, field) or an error message."""
        if not ref.startswith(SCHEME) or "#" not in ref:
            return "reference must look like vault://<mount>/<path>#<field>"
        location, _, field = ref[len(SCHEME) :].partition("#")
        segments = location.split("/")
        if (
            len(segments) < 2
            or not all(_SEGMENT.match(s) and s not in (".", "..") for s in segments)
            or not _FIELD.match(field)
        ):
            return "reference must look like vault://<mount>/<path>#<field> (A-Z a-z 0-9 . _ -)"
        if not (location + "/").startswith(self._prefix):
            return f"secret path must be under {self._prefix}"
        return segments[0], "/".join(segments[1:]), field

    def validate(self, ref: str) -> str | None:
        parsed = self._parse(ref)
        return parsed if isinstance(parsed, str) else None

    def resolve(self, ref: str) -> str:
        parsed = self._parse(ref)
        if isinstance(parsed, str):
            raise SecretUnavailable(parsed)
        mount, path, field = parsed
        hit = self._cache.get(ref)
        if hit is not None and self._clock() - hit[0] < self._ttl:
            return hit[1]
        try:
            response = self._client.get(
                f"{self._base}/v1/{mount}/data/{path}", headers={"X-Vault-Token": self._token}
            )
        except httpx.HTTPError:
            # `from None`: the original error is dropped so no traceback can carry the token
            raise SecretUnavailable(f"Vault unreachable for {ref}") from None
        if response.status_code != 200:
            # 403/404 look the same to the caller: do not reveal what exists
            raise SecretUnavailable(f"Secret not available: {ref}")
        try:
            value = response.json()["data"]["data"][field]
        except (ValueError, KeyError, TypeError) as e:
            raise SecretUnavailable(f"Secret not available: {ref}") from e
        if not isinstance(value, str) or not value:
            raise SecretUnavailable(f"Secret not available: {ref}")
        self._cache[ref] = (self._clock(), value)
        return value
