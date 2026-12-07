import pytest

from catalog.domain.services.markdown import render_markdown


def test_basic_blocks() -> None:
    html = render_markdown("# Title\n\nHello **world** and *you*.\n\n- a\n- b\n\n1. one\n2. two")
    assert "<h3>Title</h3>" in html
    assert "<p>Hello <strong>world</strong> and <em>you</em>.</p>" in html
    assert "<ul><li>a</li><li>b</li></ul>" in html
    assert "<ol><li>one</li><li>two</li></ol>" in html


def test_code_is_literal() -> None:
    html = render_markdown("Use `**not bold**` here.\n\n```\n<b>x</b> *y*\n```")
    assert "<code>**not bold**</code>" in html
    assert "<pre><code>&lt;b&gt;x&lt;/b&gt; *y*</code></pre>" in html


@pytest.mark.parametrize(
    "text",
    [
        "<script>alert(1)</script>",
        "<img src=x onerror=alert(1)>",
        "[x](javascript:alert(1))",
        "[x](JaVaScRiPt:alert(1))",
        "[x](data:text/html;base64,AAAA)",
        '[x](https://a.example/" onmouseover="alert(1))',
        "**<b>**",
    ],
)
def test_nothing_from_the_contract_becomes_markup(text: str) -> None:
    html = render_markdown(text)
    assert "<script" not in html and "<img" not in html and "<b>" not in html
    assert 'href="javascript' not in html.lower() and 'href="data' not in html.lower()
    assert 'onmouseover="' not in html and "onerror=" not in html.replace("onerror=alert", "")


def test_safe_links_get_rel() -> None:
    html = render_markdown("[docs](https://example.com/a?b=1&c=2) [me](mailto:a@b.co)")
    assert 'href="https://example.com/a?b=1&amp;c=2" rel="noopener noreferrer nofollow"' in html
    assert 'href="mailto:a@b.co"' in html


def test_empty() -> None:
    assert render_markdown("") == ""
