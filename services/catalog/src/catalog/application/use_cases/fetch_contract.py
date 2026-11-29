from dataclasses import dataclass
from typing import Any
from urllib.parse import urljoin, urlsplit

from catalog.application.errors import (
    ContractFetchFailed,
    DestinationBlocked,
    UpstreamError,
    UpstreamTimeout,
)
from catalog.application.ports.outbound.http_forwarder import ForwardRequest, HttpForwarder
from catalog.domain.services.spec_discovery import (
    conventional_candidates,
    looks_like_html,
    parse_spec,
    spec_urls_from_html,
)

_MAX_REDIRECTS = 3
_MAX_CANDIDATES = 12  # bounds the work a single request can trigger


@dataclass(frozen=True)
class FetchPolicy:
    timeout_s: float = 10.0
    max_bytes: int = 5_242_880


@dataclass(frozen=True)
class _Page:
    url: str  # after redirects: relative links in the page resolve against this
    body: bytes
    content_type: str


@dataclass(frozen=True)
class FetchedContract:
    contract: dict[str, Any]
    source_url: str  # where the spec was really found (differs from the input for docs pages)


class FetchContract:
    """Downloads an OpenAPI document from a public URL, or finds it from a docs page.

    Every request goes through the SSRF-safe forwarder, redirects included (each hop is
    re-validated because the forwarder never follows them on its own).
    """

    def __init__(self, forwarder: HttpForwarder, policy: FetchPolicy = FetchPolicy()) -> None:
        self._forwarder = forwarder
        self._policy = policy

    def execute(self, url: str) -> FetchedContract:
        if urlsplit(url).scheme not in ("http", "https"):
            raise ContractFetchFailed(["contract_url must be an http(s) URL"])
        tried: list[str] = []
        spec, page = self._try(url, tried)
        if spec:
            return spec
        # `url` was a docs page (or served nothing usable): follow its hints, then conventions.
        for candidate in self._candidates(url, page):
            if candidate in tried:
                continue
            if len(tried) >= _MAX_CANDIDATES:
                break
            spec, _ = self._try(candidate, tried)
            if spec:
                return spec
        raise ContractFetchFailed(
            [
                f"No OpenAPI document found at {url}",
                "Tried: " + ", ".join(tried),
                "Paste the direct link to the openapi.json/yaml file instead",
            ]
        )

    # -- internals -------------------------------------------------------------------------

    def _candidates(self, page_url: str, page: _Page | None) -> list[str]:
        hinted: list[str] = []
        if page and looks_like_html(page.content_type, page.body):
            hinted = spec_urls_from_html(page.url, page.body.decode("utf-8", "replace"))
        return hinted + conventional_candidates(page_url)

    def _try(self, url: str, tried: list[str]) -> tuple[FetchedContract | None, _Page | None]:
        tried.append(url)
        final_url = url
        for _ in range(_MAX_REDIRECTS + 1):
            try:
                resp = self._forwarder.send(
                    ForwardRequest(
                        method="GET",
                        url=final_url,
                        headers={"Accept": "application/json, application/yaml, text/html;q=0.5"},
                        body=None,
                        timeout_s=self._policy.timeout_s,
                        max_response_bytes=self._policy.max_bytes,
                    )
                )
            except DestinationBlocked as e:
                # The user's own URL being blocked is an error; a guessed candidate is just skipped.
                if final_url == url and len(tried) == 1:
                    raise ContractFetchFailed([str(e)]) from e
                return None, None
            except UpstreamTimeout as e:
                if len(tried) == 1:
                    raise ContractFetchFailed([f"{url} timed out"]) from e
                return None, None
            except UpstreamError as e:
                if len(tried) == 1:
                    raise ContractFetchFailed([f"Could not fetch {url}: {e}"]) from e
                return None, None
            location = next((v for k, v in resp.headers.items() if k.lower() == "location"), None)
            if resp.status in (301, 302, 303, 307, 308) and location:
                final_url = urljoin(final_url, location)
                if urlsplit(final_url).scheme not in ("http", "https"):
                    return None, None
                continue
            if resp.status != 200:
                return None, None
            if resp.truncated:
                raise ContractFetchFailed(
                    [f"{final_url} is larger than {self._policy.max_bytes} bytes"]
                )
            doc = parse_spec(resp.body)
            if doc is not None:
                return FetchedContract(doc, final_url), None
            ctype = next((v for k, v in resp.headers.items() if k.lower() == "content-type"), "")
            return None, _Page(final_url, resp.body, ctype)
        return None, None
