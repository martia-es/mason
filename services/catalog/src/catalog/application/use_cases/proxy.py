import base64
import binascii
import json
import logging
import re
import time
from collections.abc import Callable
from dataclasses import dataclass, field, replace
from typing import Any, Literal
from urllib.parse import quote, quote_plus, urlencode

from catalog.application.errors import (
    ApiNotFound,
    AuditUnavailable,
    ConsoleReadOnly,
    DestinationBlocked,
    EnvironmentNotFound,
    InvalidProxyRequest,
    ProxyDisabled,
    RateLimited,
    RateLimiterUnavailable,
    UpstreamError,
    UpstreamTimeout,
    VersionNotFound,
)
from catalog.application.ports.outbound.api_repository import ApiRepository
from catalog.application.ports.outbound.api_version_repository import ApiVersionRepository
from catalog.application.ports.outbound.audit_log import AuditLog
from catalog.application.ports.outbound.environment_repository import EnvironmentRepository
from catalog.application.ports.outbound.global_environment_repository import (
    GlobalEnvironmentRepository,
)
from catalog.application.ports.outbound.http_forwarder import ForwardRequest, HttpForwarder
from catalog.application.ports.outbound.rate_limiter import RateLimiter
from catalog.application.ports.outbound.secret_resolver import SecretResolver
from catalog.application.use_cases.proxy_stream import StreamSession
from catalog.application.use_cases.variables import ResolveVariables
from catalog.domain.entities.audit_event import AuditEvent
from catalog.domain.entities.environment import Environment
from catalog.domain.entities.global_environment import ConsoleRule
from catalog.domain.exceptions import InvalidEnvironment
from catalog.domain.services.auth_injection import build_injection, choose_requirement
from catalog.domain.services.content_types import is_textual
from catalog.domain.services.multipart import InvalidMultipart, Part, build_multipart
from catalog.domain.services.operations import find_operation, operation_security
from catalog.domain.services.placeholders import placeholders, substitute
from catalog.domain.services.redaction import MASK, Redactor
from catalog.domain.services.schema_tools import resolve_refs

_MASK_TOKEN = "MASONMASKTOKEN"
_PATH_PARAM = re.compile(r"\{([^}/]+)\}")
_HEADER_NAME = re.compile(r"^[A-Za-z0-9-]+$")
_FORBIDDEN_HEADERS = {
    "host", "content-length", "connection", "transfer-encoding", "upgrade", "te", "trailer",
    "expect", "keep-alive", "proxy-authorization", "proxy-connection",
}  # fmt: skip
_CLIP = 200
_READONLY_METHODS = {"GET", "HEAD"}

log = logging.getLogger(__name__)


@dataclass(frozen=True)
class ProxyPolicy:
    enabled: bool = False  # off until authentication exists
    rate_per_api_per_minute: int = 60
    rate_per_client_per_minute: int = 30
    rate_per_contract_fetch_per_minute: int = 10
    timeout_s: float = 10.0
    max_response_bytes: int = 1_048_576
    max_request_bytes: int = 262_144
    stream_max_seconds: float = 60.0  # total time of one streamed response
    stream_max_bytes: int = 10_485_760


@dataclass(frozen=True)
class MultipartPart:
    """A text field (`value`) or a file (`content_base64`, optional filename/content_type)."""

    name: str
    value: str | None = None
    content_base64: str | None = None
    filename: str | None = None
    content_type: str | None = None


@dataclass(frozen=True)
class TryCommand:
    slug: str
    version: str
    environment: str
    method: str
    path: str  # path template exactly as declared in the contract, e.g. /orders/{id}
    client: str
    path_params: dict[str, str] = field(default_factory=dict)
    query: dict[str, str | list[str]] = field(default_factory=dict)
    headers: dict[str, str] = field(default_factory=dict)
    body: Any = None
    form: dict[str, str | list[str]] | None = None  # application/x-www-form-urlencoded
    multipart: list[MultipartPart] | None = None  # multipart/form-data
    actor: str = ""  # authenticated user (subject); falls back to the client address


@dataclass(frozen=True)
class TryResult:
    status: int
    headers: dict[str, str]
    body: str
    truncated: bool
    duration_ms: int
    request_method: str
    request_url: str  # secrets masked
    request_headers: dict[str, str]  # secrets masked
    body_encoding: Literal["text", "base64"] = "text"  # base64 for binary responses


@dataclass(frozen=True)
class _Prepared:
    request: ForwardRequest
    redactor: Redactor
    method: str
    masked_url: str
    masked_headers: dict[str, str]


def _clip(value: str | None) -> str | None:
    return value[:_CLIP] if value is not None else None


def _detail(e: Exception) -> str:
    """Audit detail. Upstream errors only keep the class name: their text may carry URLs."""
    return type(e).__name__ if isinstance(e, UpstreamTimeout | UpstreamError) else str(e)


def _outcome(e: Exception) -> str:
    if isinstance(e, ProxyDisabled):
        return "disabled"
    if isinstance(e, RateLimited):
        return "rate_limited"
    if isinstance(e, RateLimiterUnavailable):
        return "unavailable"
    if isinstance(e, DestinationBlocked):
        return "blocked"
    if isinstance(e, UpstreamTimeout | UpstreamError):
        return "upstream_error"
    return "rejected"


class TryOperation:
    """Calls an operation of a catalogued API on one of its environments, on behalf of a consumer.

    Guarantees: only operations declared in the contract, only to the environment's base URL,
    credentials come from secret references and are masked everywhere, every attempt is audited.
    """

    @property
    def enabled(self) -> bool:
        return self._policy.enabled

    @property
    def max_request_bytes(self) -> int:
        return self._policy.max_request_bytes

    def __init__(
        self,
        apis: ApiRepository,
        versions: ApiVersionRepository,
        envs: EnvironmentRepository,
        secrets: SecretResolver,
        forwarder: HttpForwarder,
        limiter: RateLimiter,
        audit: AuditLog,
        policy: ProxyPolicy,
        global_envs: GlobalEnvironmentRepository,
        variables: ResolveVariables,
    ) -> None:
        self._apis = apis
        self._versions = versions
        self._envs = envs
        self._secrets = secrets
        self._forwarder = forwarder
        self._limiter = limiter
        self._audit = audit
        self._policy = policy
        self._globals = global_envs
        self._variables = variables

    def execute(self, cmd: TryCommand) -> TryResult:
        started = time.monotonic()
        prepared = self._checked(cmd, started)
        audit_id = self._begin(cmd)
        try:
            result = self._run(prepared, started)
        except Exception as e:
            self._complete(audit_id, _outcome(e), None, started, _detail(e))
            raise
        self._complete(audit_id, "ok", result.status, started, None)
        return result

    def open_stream(self, cmd: TryCommand) -> StreamSession:
        """Same checks as `execute`; returns once the upstream headers arrive, body still unread."""
        started = time.monotonic()
        prepared = self._checked(cmd, started)
        audit_id = self._begin(cmd)
        try:
            stream = self._forwarder.open(prepared.request)
        except Exception as e:
            self._complete(audit_id, _outcome(e), None, started, _detail(e))
            raise
        return StreamSession(
            stream,
            prepared.redactor,
            self._policy.stream_max_seconds,
            self._policy.stream_max_bytes,
            lambda outcome, status, detail: self._complete(
                audit_id, outcome, status, started, detail
            ),
            prepared.method,
            prepared.masked_url,
            prepared.masked_headers,
        )

    def _checked(self, cmd: TryCommand, started: float) -> _Prepared:
        """Validate the request. A rejection never reaches the network, so one record suffices."""
        try:
            return self._prepare(cmd)
        except Exception as e:
            self._record(cmd, _outcome(e), None, started, _detail(e))
            raise

    def _event(
        self, cmd: TryCommand, outcome: str, status: int | None, started: float, detail: str | None
    ) -> AuditEvent:
        return AuditEvent(
            action="proxy.request",
            outcome=outcome,
            actor=cmd.actor or cmd.client,
            api_slug=_clip(cmd.slug),
            version=_clip(cmd.version),
            environment=_clip(cmd.environment),
            method=_clip(cmd.method.upper()),
            path=_clip(cmd.path),
            status=status,
            duration_ms=int((time.monotonic() - started) * 1000),
            detail=_clip(detail),
        )

    def _record(
        self, cmd: TryCommand, outcome: str, status: int | None, started: float, detail: str | None
    ) -> None:
        self._audit.record(self._event(cmd, outcome, status, started, detail))

    def _begin(self, cmd: TryCommand) -> str:
        """Audit the intent before sending. If it cannot be written, nothing is sent."""
        try:
            return self._audit.begin(self._event(cmd, "started", None, time.monotonic(), None))
        except Exception as e:
            log.error("audit unavailable, request not sent: %s", type(e).__name__)
            raise AuditUnavailable("Audit trail unavailable") from e

    def _complete(
        self, audit_id: str, outcome: str, status: int | None, started: float, detail: str | None
    ) -> None:
        """The request already ran, so a failure here is logged, not raised: the event stays
        "started", which reads as "result unknown"."""
        try:
            self._audit.complete(
                audit_id, outcome, status, int((time.monotonic() - started) * 1000), _clip(detail)
            )
        except Exception as e:  # noqa: BLE001 - the upstream call already happened
            log.error("audit %s left at 'started': %s", audit_id, type(e).__name__)

    def _prepare(self, cmd: TryCommand) -> _Prepared:
        p = self._policy
        if not p.enabled:
            raise ProxyDisabled("The test proxy is disabled")
        client = self._limiter.hit(
            f"client:{cmd.actor or cmd.client}", p.rate_per_client_per_minute
        )
        if not client.allowed:
            raise RateLimited(client.retry_after_s)

        if self._apis.get_by_slug(cmd.slug) is None:
            raise ApiNotFound(cmd.slug)
        version = self._versions.get(cmd.slug, cmd.version)
        if version is None:
            raise VersionNotFound(f"{cmd.slug}@{cmd.version}")
        env = self._envs.get(cmd.slug, cmd.environment)
        if env is None:
            raise EnvironmentNotFound(f"{cmd.slug}/{cmd.environment}")
        glob = self._globals.get(cmd.environment)
        if (
            glob is not None
            and glob.console_rule is ConsoleRule.READONLY
            and cmd.method.upper() not in _READONLY_METHODS
        ):
            raise ConsoleReadOnly(
                f"Environment '{cmd.environment}' is read-only: only GET and HEAD are allowed"
            )
        contract = version.contract
        op = find_operation(contract, cmd.method, cmd.path)
        if op is None:
            raise InvalidProxyRequest(f"{cmd.method.upper()} {cmd.path} is not in the contract")

        api = self._limiter.hit(f"api:{cmd.slug}", p.rate_per_api_per_minute)
        if not api.allowed:
            raise RateLimited(api.retry_after_s)

        cmd = self._expand_variables(cmd)
        path = self._fill_path(cmd.path, cmd.path_params)
        headers = self._check_headers(cmd.headers)
        body = self._encode_body(cmd, headers)

        resolved = self._variables.execute(cmd.slug, cmd.environment, env.base_url)
        try:  # a value could make the URL invalid (scheme, credentials, query...)
            base_url = Environment(cmd.slug, cmd.environment, resolved.text).base_url
        except InvalidEnvironment as e:
            raise InvalidProxyRequest(f"Base URL after resolving variables: {e}") from e

        # --- credentials ---
        schemes = {
            n: resolve_refs(contract, s)
            for n, s in ((contract.get("components") or {}).get("securitySchemes") or {}).items()
        }
        requirement = choose_requirement(operation_security(contract, op), set(env.credentials))
        if requirement is None:  # credentials are optional: send without them, the API decides
            requirement = []
        secrets = {name: self._secrets.resolve(env.credentials[name]) for name in requirement}
        injection = build_injection(requirement, schemes, secrets)

        injected = {k.lower() for k in injection.headers}
        headers = {k: v for k, v in headers.items() if k.lower() not in injected}
        headers.update(injection.headers)
        injected_q = {k for k, _ in injection.query}
        pairs = [(k, v) for k, v in self._query_pairs(cmd.query) if k not in injected_q]

        def url_with(query: list[tuple[str, str]]) -> str:
            qs = urlencode(query)
            return f"{base_url}{path}" + (f"?{qs}" if qs else "")

        real_url = url_with(pairs + injection.query)
        # mask after URL-encoding, otherwise "***" would be echoed as "%2A%2A%2A"
        masked_url = url_with(pairs + [(k, _MASK_TOKEN) for k, _ in injection.query]).replace(
            _MASK_TOKEN, MASK
        )

        redactor = Redactor(self._redaction_values(injection.redact + list(resolved.secrets)))
        return _Prepared(
            request=ForwardRequest(
                method=cmd.method.upper(),
                url=real_url,
                headers=headers,
                body=body,
                timeout_s=p.timeout_s,
                max_response_bytes=p.max_response_bytes,
            ),
            redactor=redactor,
            method=cmd.method.upper(),
            masked_url=redactor.mask(masked_url),
            masked_headers={k: redactor.mask(v) for k, v in headers.items()},
        )

    def _run(self, prepared: _Prepared, started: float) -> TryResult:
        forwarded = self._forwarder.send(prepared.request)
        redactor = prepared.redactor
        content_type = next(
            (v for k, v in forwarded.headers.items() if k.lower() == "content-type"), None
        )
        encoding: Literal["text", "base64"]
        if is_textual(content_type):
            body, encoding = (
                redactor.mask(
                    forwarded.body.decode("utf-8", errors="replace"),
                    trailing_partial=forwarded.truncated,  # a cut can leave half a secret at the end
                ),
                "text",
            )
        else:  # bytes: mask first, then encode, so a secret inside a binary is never exposed
            masked = redactor.mask_bytes(forwarded.body, trailing_partial=forwarded.truncated)
            body, encoding = base64.b64encode(masked).decode("ascii"), "base64"
        return TryResult(
            status=forwarded.status,
            headers={k: redactor.mask(v) for k, v in forwarded.headers.items()},
            body=body,
            body_encoding=encoding,
            truncated=forwarded.truncated,
            duration_ms=int((time.monotonic() - started) * 1000),
            request_method=prepared.method,
            request_url=prepared.masked_url,
            request_headers=prepared.masked_headers,
        )

    def _expand_variables(self, cmd: TryCommand) -> TryCommand:
        """Fills `{{KEY}}` typed in the path, query, header values, body, form and text parts."""
        found: list[str] = []

        def collect(text: str) -> str:
            found.extend(placeholders(text))
            return text

        self._rewrite(cmd, collect)
        if not found:
            return cmd
        values = self._variables.for_request(cmd.slug, cmd.environment, list(dict.fromkeys(found)))
        return self._rewrite(cmd, lambda text: substitute(text, values))

    @staticmethod
    def _rewrite(cmd: TryCommand, fn: Callable[[str], str]) -> TryCommand:
        def walk(node: Any) -> Any:
            if isinstance(node, str):
                return fn(node)
            if isinstance(node, list):
                return [walk(x) for x in node]
            if isinstance(node, dict):
                return {k: walk(v) for k, v in node.items()}  # keys are never templates
            return node

        return replace(
            cmd,
            path_params=walk(cmd.path_params),
            query=walk(cmd.query),
            headers=walk(cmd.headers),
            body=walk(cmd.body),
            form=walk(cmd.form) if cmd.form is not None else None,
            multipart=[
                replace(p, value=fn(p.value)) if p.value is not None else p for p in cmd.multipart
            ]
            if cmd.multipart is not None
            else None,
        )

    @staticmethod
    def _fill_path(template: str, params: dict[str, str]) -> str:
        missing = [n for n in _PATH_PARAM.findall(template) if n not in params]
        if missing:
            raise InvalidProxyRequest("Missing path parameters: " + ", ".join(sorted(missing)))
        return _PATH_PARAM.sub(lambda m: quote(str(params[m.group(1)]), safe=""), template)

    @staticmethod
    def _check_headers(headers: dict[str, str]) -> dict[str, str]:
        clean: dict[str, str] = {}
        for name, value in headers.items():
            if not _HEADER_NAME.match(name):
                raise InvalidProxyRequest(f"Invalid header name: {name[:50]!r}")
            if any(c in value for c in "\r\n\0"):
                raise InvalidProxyRequest(f"Invalid value for header {name}")
            if name.lower() not in _FORBIDDEN_HEADERS:
                clean[name] = value
        return clean

    def _encode_body(self, cmd: TryCommand, headers: dict[str, str]) -> bytes | None:
        if sum(x is not None for x in (cmd.body, cmd.form, cmd.multipart)) > 1:
            raise InvalidProxyRequest("Use only one of body, form or multipart")
        limit = self._policy.max_request_bytes
        if cmd.multipart is not None:
            raw, content_type = self._multipart(cmd.multipart, limit)
            self._set_content_type(headers, content_type, force=True)  # boundary must match
        elif cmd.form is not None:
            raw = urlencode(self._query_pairs(cmd.form)).encode()
            self._set_content_type(headers, "application/x-www-form-urlencoded", force=True)
        elif cmd.body is None:
            return None
        elif isinstance(cmd.body, str):
            raw = cmd.body.encode()
            self._set_content_type(headers, "text/plain")
        else:
            raw = json.dumps(cmd.body, ensure_ascii=False).encode()
            self._set_content_type(headers, "application/json")
        if len(raw) > limit:
            raise InvalidProxyRequest(f"Request body exceeds {limit} bytes")
        return raw

    @staticmethod
    def _set_content_type(headers: dict[str, str], value: str, force: bool = False) -> None:
        present = [k for k in headers if k.lower() == "content-type"]
        if force:
            for k in present:
                del headers[k]
        if force or not present:
            headers["Content-Type"] = value

    @staticmethod
    def _multipart(parts: list[MultipartPart], limit: int) -> tuple[bytes, str]:
        built: list[Part] = []
        for p in parts:
            content: bytes | None = None
            if p.content_base64 is not None:
                if len(p.content_base64) > limit * 4 // 3 + 8:  # refuse before decoding
                    raise InvalidProxyRequest(f"Part '{p.name[:50]}' exceeds {limit} bytes")
                try:
                    content = base64.b64decode(p.content_base64, validate=True)
                except (binascii.Error, ValueError) as e:
                    raise InvalidProxyRequest(f"Part '{p.name[:50]}': invalid base64") from e
            built.append(Part(p.name, p.value, content, p.filename, p.content_type))
        try:
            content_type, raw = build_multipart(built)
        except InvalidMultipart as e:
            raise InvalidProxyRequest(str(e)) from e
        return raw, content_type

    @staticmethod
    def _query_pairs(query: dict[str, str | list[str]]) -> list[tuple[str, str]]:
        pairs: list[tuple[str, str]] = []
        for key, value in query.items():
            for item in value if isinstance(value, list) else [value]:
                pairs.append((str(key), str(item)))
        return pairs

    @staticmethod
    def _redaction_values(secrets: list[str]) -> list[str]:
        variants: set[str] = set()
        for s in secrets:
            if s:
                variants.update({s, quote(s, safe=""), quote_plus(s)})
        return sorted(variants, key=len, reverse=True)  # longest first
