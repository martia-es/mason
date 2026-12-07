"""Mason as a confidential OIDC client: it redeems the code itself, so no token reaches the browser."""

import threading
from collections.abc import Callable, Sequence
from typing import Any
from urllib.parse import urlencode

import httpx
import jwt

from catalog.adapters.outbound.auth.oidc import ALLOWED_ALGORITHMS, KeyResolver
from catalog.application.ports.outbound.oidc_client import SignInFailed, TokenSet

HttpPost = Callable[[str, dict[str, str]], httpx.Response]
HttpGet = Callable[[str], httpx.Response]


class HttpOidcClient:
    def __init__(
        self,
        issuer: str | Sequence[str],
        client_id: str,
        client_secret: str,
        redirect_uri: str,
        scope: str,
        key_resolver: KeyResolver,
        post_logout_redirect_uri: str = "",
        extra_params: dict[str, str] | None = None,
        leeway_s: int = 30,
        http_get: HttpGet | None = None,
        http_post: HttpPost | None = None,
    ) -> None:
        issuers = [issuer] if isinstance(issuer, str) else list(issuer)
        self._issuer = issuers[0]
        self._issuers = issuers
        self._client_id = client_id
        self._secret = client_secret
        self._redirect_uri = redirect_uri
        self._scope = scope
        self._keys = key_resolver
        self._post_logout = post_logout_redirect_uri
        self._extra = extra_params or {}
        self._leeway = leeway_s
        self._get = http_get or (lambda url: httpx.get(url, timeout=5))
        self._post = http_post or (lambda url, data: httpx.post(url, data=data, timeout=10))
        self._meta: dict[str, Any] | None = None
        self._lock = threading.Lock()

    def _metadata(self) -> dict[str, Any]:
        """The provider's discovery document, fetched once (endpoints don't move at runtime)."""
        with self._lock:
            if self._meta is None:
                url = self._issuer.rstrip("/") + "/.well-known/openid-configuration"
                try:
                    res = self._get(url)
                    if res.status_code != 200:
                        raise SignInFailed(f"discovery answered {res.status_code}")
                    meta = res.json()
                except (httpx.HTTPError, ValueError) as e:
                    raise SignInFailed(f"discovery failed: {e}") from e
                if not isinstance(meta, dict) or "authorization_endpoint" not in meta:
                    raise SignInFailed("discovery document has no authorization_endpoint")
                self._meta = meta
            return self._meta

    def authorization_url(self, state: str, nonce: str, code_challenge: str) -> str:
        params = {
            "response_type": "code",
            "client_id": self._client_id,
            "redirect_uri": self._redirect_uri,
            "scope": self._scope,
            "state": state,
            "nonce": nonce,
            "code_challenge": code_challenge,
            "code_challenge_method": "S256",
            **self._extra,
        }
        return f"{self._metadata()['authorization_endpoint']}?{urlencode(params)}"

    def exchange(self, code: str, code_verifier: str, nonce: str) -> TokenSet:
        endpoint = self._metadata().get("token_endpoint")
        if not isinstance(endpoint, str):
            raise SignInFailed("discovery document has no token_endpoint")
        try:
            res = self._post(
                endpoint,
                {
                    "grant_type": "authorization_code",
                    "code": code,
                    "redirect_uri": self._redirect_uri,
                    "client_id": self._client_id,
                    "client_secret": self._secret,
                    "code_verifier": code_verifier,
                },
            )
            body = res.json()
        except (httpx.HTTPError, ValueError) as e:
            raise SignInFailed(f"token endpoint unreachable: {e}") from e
        if res.status_code != 200 or not isinstance(body, dict):
            error = body.get("error") if isinstance(body, dict) else None
            raise SignInFailed(f"token endpoint refused the code ({res.status_code}, {error})")
        id_token, access_token = body.get("id_token"), body.get("access_token")
        if not isinstance(id_token, str) or not id_token:
            raise SignInFailed("no ID token (is the 'openid' scope requested?)")
        self._check_id_token(id_token, nonce)
        return TokenSet(access_token if isinstance(access_token, str) else "", id_token)

    def _check_id_token(self, id_token: str, nonce: str) -> None:
        """The ID token is addressed to Mason and answers this very sign-in (nonce)."""
        try:
            claims = jwt.decode(
                id_token,
                key=self._keys(id_token),
                algorithms=ALLOWED_ALGORITHMS,
                audience=self._client_id,
                issuer=self._issuers,
                leeway=self._leeway,
                options={"require": ["exp", "iss", "aud", "sub"]},
            )
        except (jwt.PyJWTError, ValueError) as e:
            raise SignInFailed(f"ID token rejected: {e}") from e
        if claims.get("nonce") != nonce:
            raise SignInFailed("ID token nonce does not match this sign-in")

    def logout_url(self, id_token_hint: str) -> str | None:
        try:
            endpoint = self._metadata().get("end_session_endpoint")
        except SignInFailed:
            return None
        if not isinstance(endpoint, str):
            return None  # Google has no RP-initiated logout: Mason's session is all there is
        params = {"client_id": self._client_id}
        if id_token_hint:
            params["id_token_hint"] = id_token_hint
        if self._post_logout:
            params["post_logout_redirect_uri"] = self._post_logout
        return f"{endpoint}?{urlencode(params)}"
