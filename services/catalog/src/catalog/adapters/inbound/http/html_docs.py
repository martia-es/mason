"""HTML rendering of generated docs. Everything coming from a contract is escaped: contracts are user input."""

import json
from html import escape
from typing import Any
from urllib.parse import quote

from catalog.application.use_cases.docs import DocsResult
from catalog.domain.entities.api import Lifecycle
from catalog.domain.services.docs import OperationDoc

CSP = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"

_CSS = """
body{font:15px/1.5 system-ui,sans-serif;max-width:60rem;margin:2rem auto;padding:0 1rem;color:#1a1a1a}
h1{margin-bottom:.2rem} h2{margin-top:2.2rem;border-bottom:1px solid #ddd;padding-bottom:.2rem}
.meta{color:#555} .banner{background:#fff4e5;border:1px solid #f0b866;padding:.6rem 1rem;border-radius:6px}
.op{border:1px solid #ddd;border-radius:6px;margin:1rem 0;padding:.8rem 1rem}
.m{display:inline-block;min-width:4.5rem;font-weight:700;font-family:monospace}
pre{background:#f6f8fa;padding:.7rem;border-radius:6px;overflow:auto;white-space:pre}
table{border-collapse:collapse;width:100%} td,th{border-bottom:1px solid #eee;text-align:left;padding:.25rem .5rem;vertical-align:top}
code{background:#f6f8fa;padding:0 .25rem;border-radius:3px} .dep{text-decoration:line-through}
.gen{color:#777;font-size:.85em} .text{white-space:pre-wrap}
"""


def _e(value: Any) -> str:
    return escape("" if value is None else str(value), quote=True)


def _json(value: Any) -> str:
    return _e(json.dumps(value, indent=2, ensure_ascii=False, default=str))


def _backticks(text: str) -> str:
    """Render `code` spans (generated text only) after escaping."""
    out, parts = [], _e(text).split("`")
    for i, part in enumerate(parts):
        out.append(f"<code>{part}</code>" if i % 2 else part)
    return "".join(out)


def _operation(op: OperationDoc) -> str:
    cls = ' class="dep"' if op.deprecated else ""
    h = [
        '<div class="op">',
        f'<div><span class="m">{_e(op.method)}</span><code{cls}>{_e(op.path)}</code></div>',
    ]
    if op.summary:
        h.append(f"<p><strong>{_e(op.summary)}</strong></p>")
    if op.description:
        h.append(f'<p class="text">{_e(op.description)}</p>')
    h.append(
        "<p class='meta'>Acceso público</p>"
        if op.public
        else f"<p class='meta'>Requiere: {_e(' o '.join(' + '.join(r) for r in op.security))}</p>"
    )
    if op.parameters:
        h.append(
            "<table><tr><th>Parámetro</th><th>En</th><th>Tipo</th><th>Req.</th><th>Descripción</th></tr>"
        )
        for p in op.parameters:
            h.append(
                f"<tr><td><code>{_e(p.name)}</code></td><td>{_e(p.location)}</td><td>{_e(p.type)}</td>"
                f"<td>{'sí' if p.required else 'no'}</td><td>{_e(p.description)}</td></tr>"
            )
        h.append("</table>")
    if op.request_body:
        b = op.request_body
        note = (
            " <span class='gen'>(generado desde el esquema)</span>"
            if b.example_source == "generated"
            else ""
        )
        h.append(
            f"<h4>Cuerpo — <code>{_e(b.media_type)}</code>{note}</h4><pre>{_json(b.example)}</pre>"
        )
    h.append("<h4>Respuestas</h4>")
    for r in op.responses:
        h.append(f"<p><strong>{_e(r.status)}</strong> — {_e(r.description)}</p>")
        if r.media_type and r.example is not None:
            note = " <span class='gen'>(generado)</span>" if r.example_source == "generated" else ""
            h.append(f"<pre>{_json(r.example)}</pre>{note}")
    h.append(f"<h4>Ejemplo</h4><pre>{_e(op.curl)}</pre></div>")
    return "\n".join(h)


def render(result: DocsResult) -> str:
    d, api, ver = result.docs, result.api, result.version
    deprecated = Lifecycle.DEPRECATED in (api.lifecycle, ver.lifecycle)
    h = [
        "<!doctype html><html lang='es'><head><meta charset='utf-8'>",
        "<meta name='viewport' content='width=device-width,initial-scale=1'>",
        f"<title>{_e(d.title)} {_e(d.version)}</title><style>{_CSS}</style></head><body>",
        f"<h1>{_e(d.title)}</h1>",
        (
            f"<p class='meta'>Versión <code>{_e(d.version)}</code> · "
            f"estado de la versión: {_e(ver.lifecycle.value)} · "
            f"responsable: <strong>{_e(api.owner_team_id)}</strong></p>"
        ),
    ]
    if api.repo_url:  # validated as http(s) without credentials when stored
        h.append(
            f"<p class='meta'>Repositorio: <a href='{_e(api.repo_url)}' "
            f"rel='noopener noreferrer'>{_e(api.repo_url)}</a></p>"
        )
    if deprecated:
        h.append(
            "<p class='banner'>Esta API (o esta versión) está <strong>deprecada</strong>. Planifica tu migración."
            + (
                f" Soporte hasta el <strong>{_e(ver.sunset.isoformat())}</strong>."
                if ver.sunset
                else ""
            )
            + (
                f" Migra a la versión <a href='/apis/{_e(quote(api.slug, safe=''))}/versions/"
                f"{_e(quote(ver.successor, safe=''))}/docs.html'>{_e(ver.successor)}</a>."
                if ver.successor
                else ""
            )
            + "</p>"
        )
    if d.description:
        h.append(f'<p class="text">{_e(d.description)}</p>')
    h.append(f"<p>URL base: <code>{_e(d.base_url or '{BASE_URL}')}</code></p>")
    if d.auth_schemes:
        h.append("<h2>Autenticación</h2><ul>")
        for a in d.auth_schemes:
            desc = f" — {_e(a.description)}" if a.description else ""
            h.append(
                f"<li><strong>{_e(a.name)}</strong> ({_e(a.type)}){desc}<br>{_backticks(a.how_to)}</li>"
            )
        h.append("</ul>")
    groups: dict[str, list[OperationDoc]] = {}
    for op in d.operations:
        groups.setdefault(op.tags[0] if op.tags else "Sin etiqueta", []).append(op)
    tag_desc = {t.name: t.description for t in d.tags}
    for name in sorted(groups, key=lambda n: (n == "Sin etiqueta", n)):
        h.append(f"<h2>{_e(name)}</h2>")
        if tag_desc.get(name):
            h.append(f'<p class="text">{_e(tag_desc[name])}</p>')
        h.extend(_operation(op) for op in groups[name])
    h.append("</body></html>")
    return "\n".join(h)
