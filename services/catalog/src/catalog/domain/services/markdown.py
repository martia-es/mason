"""A small, safe Markdown renderer for contract descriptions. Contracts are user input.

Everything is HTML-escaped *before* any markup is recognised, so the only tags in the output are the
ones produced here. Supported: paragraphs, `#` headings, bullet and numbered lists, fenced code,
`code`, **bold**, *italic*, and [links](https://…) (http, https and mailto only).
"""

import re
from html import escape

_FENCE = re.compile(r"^\s*```")
_HEADING = re.compile(r"^(#{1,6})\s+(.*)$")
_BULLET = re.compile(r"^\s*[-*+]\s+(.*)$")
_NUMBERED = re.compile(r"^\s*\d+[.)]\s+(.*)$")
_CODE = re.compile(r"`([^`]+)`")
_LINK = re.compile(r"\[([^\]]+)\]\(([^)\s]+)\)")
_BOLD = re.compile(r"\*\*(.+?)\*\*")
_ITALIC = re.compile(r"(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?![\w*])")
_SAFE_URL = re.compile(r"^(https?://|mailto:)", re.IGNORECASE)


def _link(m: re.Match[str]) -> str:
    label, url = m.group(1), m.group(2)
    if not _SAFE_URL.match(url.replace("&amp;", "&")):
        return m.group(0)  # not a link we allow: leave the text as typed (already escaped)
    return f'<a href="{url}" rel="noopener noreferrer nofollow">{label}</a>'


def inline(text: str) -> str:
    """Inline formatting of one line or paragraph. Code spans are protected from the other rules."""
    safe = escape(text, quote=True)
    spans: list[str] = []

    def keep(m: re.Match[str]) -> str:
        spans.append(f"<code>{m.group(1)}</code>")
        return f"\0{len(spans) - 1}\0"

    safe = _CODE.sub(keep, safe)
    safe = _LINK.sub(_link, safe)
    safe = _BOLD.sub(r"<strong>\1</strong>", safe)
    safe = _ITALIC.sub(r"<em>\1</em>", safe)
    return re.sub(r"\0(\d+)\0", lambda m: spans[int(m.group(1))], safe)


def render_markdown(text: str) -> str:
    out: list[str] = []
    para: list[str] = []
    items: list[str] = []
    list_tag = ""
    lines = text.replace("\r\n", "\n").split("\n")

    def flush_para() -> None:
        if para:
            out.append("<p>" + "<br>".join(inline(p) for p in para) + "</p>")
            para.clear()

    def flush_list() -> None:
        nonlocal list_tag
        if items:
            out.append(
                f"<{list_tag}>" + "".join(f"<li>{inline(i)}</li>" for i in items) + f"</{list_tag}>"
            )
            items.clear()
        list_tag = ""

    i = 0
    while i < len(lines):
        line = lines[i]
        if _FENCE.match(line):
            flush_para()
            flush_list()
            code: list[str] = []
            i += 1
            while i < len(lines) and not _FENCE.match(lines[i]):
                code.append(lines[i])
                i += 1
            out.append("<pre><code>" + escape("\n".join(code), quote=True) + "</code></pre>")
        elif m := _HEADING.match(line):
            flush_para()
            flush_list()
            level = min(6, len(m.group(1)) + 2)  # the page owns h1-h3
            out.append(f"<h{level}>{inline(m.group(2))}</h{level}>")
        elif (m := _BULLET.match(line)) or (m := _NUMBERED.match(line)):
            flush_para()
            tag = "ul" if _BULLET.match(line) else "ol"
            if list_tag and list_tag != tag:
                flush_list()
            list_tag = tag
            items.append(m.group(1))
        elif not line.strip():
            flush_para()
            flush_list()
        else:
            flush_list()
            para.append(line.strip())
        i += 1
    flush_para()
    flush_list()
    return "\n".join(out)
