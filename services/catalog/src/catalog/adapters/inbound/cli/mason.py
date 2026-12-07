"""`mason`: ask a Mason catalog whether a contract file is safe to publish, from CI.

Only the standard library, so this single file can be dropped into any pipeline:

    mason check openapi.yaml --api orders              # would an import be accepted?
    mason drift openapi.yaml --api orders --env prod   # does the code still match what prod serves?

Environment: MASON_URL (default http://localhost:8765), MASON_TOKEN (bearer token).
Exit code: 0 ok, 1 the check failed (blockers, or drift), 2 usage or connection error.
"""

import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from collections.abc import Callable
from pathlib import Path
from typing import Any

Request = Callable[[str, str, dict[str, Any] | None], tuple[int, Any]]


class CliError(Exception):
    pass


def http_request(base_url: str, token: str | None) -> Request:
    def send(method: str, path: str, body: dict[str, Any] | None) -> tuple[int, Any]:
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(base_url.rstrip("/") + path, data=data, method=method)
        req.add_header("Content-Type", "application/json")
        req.add_header("Accept", "application/json")
        if token:
            req.add_header("Authorization", f"Bearer {token}")
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                return resp.status, json.loads(resp.read() or "null")
        except urllib.error.HTTPError as e:
            try:
                return e.code, json.loads(e.read() or "null")
            except ValueError:
                return e.code, None
        except (urllib.error.URLError, TimeoutError) as e:
            raise CliError(f"Cannot reach Mason at {base_url}: {e}") from e

    return send


def _detail(payload: Any) -> str:
    detail = payload.get("detail") if isinstance(payload, dict) else payload
    return detail if isinstance(detail, str) else json.dumps(detail)


def version_in_force(send: Request, api: str, env: str) -> str:
    status, payload = send("GET", f"/apis/{api}/deployments", None)
    if status != 200:
        raise CliError(f"Cannot read deployments of '{api}' ({status}): {_detail(payload)}")
    for d in payload:
        if d["environment"] == env:
            return str(d["version"])
    raise CliError(f"No version of '{api}' has been deployed in '{env}' yet")


def run_check(send: Request, api: str, spec: str, against: str | None) -> dict[str, Any]:
    body: dict[str, Any] = {"contract_yaml": spec}  # JSON is valid YAML
    if against:
        body["against"] = against
    status, payload = send("POST", f"/apis/{api}/check", body)
    if status == 404:
        raise CliError(
            f"{_detail(payload)} ('{api}' must exist in Mason; import its first version)"
        )
    if status == 422:
        raise CliError(f"The file is not a valid contract document: {_detail(payload)}")
    if status != 200:
        raise CliError(f"Mason answered {status}: {_detail(payload)}")
    result: dict[str, Any] = payload
    return result


# ---------------------------------------------------------------- rendering

_ICON = {"breaking": "❌", "warning": "⚠️", "non_breaking": "✅"}


def _lines(result: dict[str, Any], mode: str) -> list[str]:
    out: list[str] = []
    against = result["against"]
    version = result["version"] or "?"
    if mode == "drift":
        if result["errors"]:
            out.append("The spec is not a valid OpenAPI 3.1 document:")
            out += [f"  - {e}" for e in result["errors"]]
        elif not result["changes"]:
            out.append(f"No drift: the spec matches {against}.")
        else:
            out.append(
                f"Drift: the spec differs from {against} ({len(result['changes'])} change(s))."
            )
    else:
        if result["blockers"]:
            out.append(f"Cannot publish {version}:")
            out += [f"  - {b}" for b in result["blockers"]]
        else:
            out.append(f"{version} can be published" + (f" over {against}." if against else "."))
        if against and result["changes"] and not result["errors"]:
            out.append(
                f"Compared with {against}: {result['breaking']} breaking, {result['warnings']} to review."
            )
        if result["suggested_version"] and not result["errors"]:
            out.append(f"Suggested version for these changes: {result['suggested_version']}")
    for c in result["changes"]:
        out.append(
            f"  {_ICON.get(c['severity'], '-')} {c['location']}: {c['message']} [{c['rule']}]"
        )
    if mode == "check" and result["lint_score"] is not None:
        out.append(f"Lint score: {result['lint_score']}")
    return out


def render_text(result: dict[str, Any], mode: str) -> str:
    return "\n".join(_lines(result, mode))


def render_markdown(result: dict[str, Any], mode: str) -> str:
    """For a pull-request comment."""
    lines = _lines(result, mode)
    head = "### Mason: " + ("contract drift" if mode == "drift" else "contract check")
    return "\n".join([head, "", lines[0], "", *lines[1:]])


def failed(result: dict[str, Any], mode: str) -> bool:
    if mode == "drift":
        return bool(result["errors"] or result["changes"])
    return bool(result["blockers"])


# ---------------------------------------------------------------- entry point


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="mason", description=__doc__.split("\n")[0])
    sub = p.add_subparsers(dest="command", required=True)
    for name, text in (
        (
            "check",
            "Would importing this contract be accepted? (validation, lint, semver, breaking)",
        ),
        ("drift", "Does this contract still match the version published or in force?"),
    ):
        c = sub.add_parser(name, help=text, description=text)
        c.add_argument("spec", help="OpenAPI file (YAML or JSON)")
        c.add_argument("--api", required=True, help="slug of the API in Mason")
        c.add_argument("--against", help="version to compare with")
        c.add_argument("--url", default=os.environ.get("MASON_URL", "http://localhost:8765"))
        c.add_argument("--token", default=os.environ.get("MASON_TOKEN"))
        c.add_argument("--format", choices=("text", "markdown", "json"), default="text")
        if name == "drift":
            c.add_argument("--env", help="compare with the version in force in this environment")
    return p


def main(argv: list[str] | None = None, send: Request | None = None) -> int:
    args = build_parser().parse_args(argv)
    mode: str = args.command
    try:
        spec = Path(args.spec).read_text(encoding="utf-8")
    except OSError as e:
        print(f"Cannot read {args.spec}: {e}", file=sys.stderr)
        return 2
    send = send or http_request(args.url, args.token)
    try:
        against = args.against
        if mode == "drift" and getattr(args, "env", None):
            if against:
                raise CliError("Use --against or --env, not both")
            against = version_in_force(send, args.api, args.env)
        result = run_check(send, args.api, spec, against)
    except CliError as e:
        print(f"mason: {e}", file=sys.stderr)
        return 2
    if args.format == "json":
        print(json.dumps(result, indent=2))
    elif args.format == "markdown":
        print(render_markdown(result, mode))
    else:
        print(render_text(result, mode))
    return 1 if failed(result, mode) else 0


if __name__ == "__main__":
    sys.exit(main())
