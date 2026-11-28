from email.parser import BytesParser
from email.policy import HTTP

import pytest

from catalog.domain.services import multipart
from catalog.domain.services.multipart import InvalidMultipart, Part, build_multipart


def parse(content_type: str, body: bytes) -> list[tuple[str, str | None, bytes, str]]:
    msg = BytesParser(policy=HTTP).parsebytes(
        f"Content-Type: {content_type}\r\n\r\n".encode() + body
    )
    return [
        (
            p.get_param("name", header="content-disposition"),  # type: ignore[misc]
            p.get_filename(),
            p.get_payload(decode=True),
            p.get_content_type(),
        )
        for p in msg.iter_parts()
    ]


def test_text_and_file_parts_roundtrip_with_binary_content() -> None:
    blob = b"\x00\x01\r\n--not-a-boundary\r\n\xff\xfe" + bytes(range(256))
    ctype, body = build_multipart(
        [
            Part("title", value="Héllo ñ"),
            Part("doc", content=blob, filename="a.bin", content_type="application/pdf"),
            Part("plain", content=b"x"),
        ]
    )
    assert ctype.startswith("multipart/form-data; boundary=----MasonFormBoundary")
    parts = parse(ctype, body)
    assert [(n, f) for n, f, _, _ in parts] == [
        ("title", None),
        ("doc", "a.bin"),
        ("plain", "file"),
    ]
    assert parts[0][2].decode() == "Héllo ñ"
    assert parts[1][2] == blob and parts[1][3] == "application/pdf"
    assert parts[2][3] == "application/octet-stream"


def test_quotes_in_names_are_percent_encoded_not_breaking_out() -> None:
    _, body = build_multipart([Part('a"b', content=b"x", filename='f"; evil="1.txt')])
    head = body.split(b"\r\n\r\n")[0].decode()
    assert 'name="a%22b"' in head and 'filename="f%22; evil=%221.txt"' in head
    assert head.count('"') == 4  # solo las comillas propias del formato: nada se escapó


@pytest.mark.parametrize("bad", ["a\r\nX-Evil: 1", "a\nb", "a\rb", "a\0b", "", "x" * 201])
def test_names_and_filenames_with_control_characters_are_rejected(bad: str) -> None:
    with pytest.raises(InvalidMultipart):
        build_multipart([Part(bad, value="v")])
    with pytest.raises(InvalidMultipart):
        build_multipart([Part("n", content=b"x", filename=bad)])


@pytest.mark.parametrize(
    "bad", ["text/plain\r\nX-Evil: 1", "nonsense", "text/plain;\nx=1", "a/b; c", "a b/c", ""]
)
def test_part_content_type_is_validated(bad: str) -> None:
    if bad == "":
        return  # vacío significa "usar el valor por defecto"
    with pytest.raises(InvalidMultipart):
        build_multipart([Part("n", content=b"x", content_type=bad)])


def test_part_shape_rules() -> None:
    with pytest.raises(InvalidMultipart):
        build_multipart([])
    with pytest.raises(InvalidMultipart):
        build_multipart([Part("n")])  # ni valor ni contenido
    with pytest.raises(InvalidMultipart):
        build_multipart([Part("n", value="v", content=b"x")])  # ambos
    with pytest.raises(InvalidMultipart):
        build_multipart([Part("n", value="v", filename="f")])  # campo de texto con filename


def test_boundary_never_collides_with_the_data(monkeypatch: pytest.MonkeyPatch) -> None:
    tokens = iter(["a" * 32, "a" * 32, "b" * 32])
    monkeypatch.setattr(multipart.secrets, "token_hex", lambda n: next(tokens))
    hostile = b"----MasonFormBoundary" + b"a" * 32  # el contenido contiene el primer candidato
    ctype, body = build_multipart([Part("f", content=hostile, filename="x")])
    assert "b" * 32 in ctype and hostile in body
    assert parse(ctype, body)[0][2] == hostile


def test_boundary_gives_up_after_repeated_collisions(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(multipart.secrets, "token_hex", lambda n: "c" * 32)
    with pytest.raises(InvalidMultipart, match="boundary"):
        build_multipart([Part("f", content=b"----MasonFormBoundary" + b"c" * 32, filename="x")])
