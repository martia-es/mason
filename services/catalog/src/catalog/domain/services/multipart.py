"""multipart/form-data encoding (RFC 7578). Pure. Rejects anything that could inject headers."""

import re
import secrets
from dataclasses import dataclass

_BAD = re.compile(r"[\r\n\0]")
_MEDIA_TYPE = re.compile(
    r"^[A-Za-z0-9!#$&^_.+-]+/[A-Za-z0-9!#$&^_.+-]+(\s*;\s*[A-Za-z0-9_.-]+=[^\r\n\0;]+)*$"
)
MAX_NAME = 200


class InvalidMultipart(ValueError):
    pass


@dataclass(frozen=True)
class Part:
    name: str
    value: str | None = None  # text field
    content: bytes | None = None  # file part
    filename: str | None = None
    content_type: str | None = None


def _quoted(text: str, what: str) -> str:
    if not text or len(text) > MAX_NAME or _BAD.search(text):
        raise InvalidMultipart(f"Invalid {what}")
    return text.replace('"', "%22")  # RFC 7578 section 4.2


def build_multipart(parts: list[Part]) -> tuple[str, bytes]:
    """Returns (Content-Type header value, body)."""
    if not parts:
        raise InvalidMultipart("multipart needs at least one part")
    chunks: list[tuple[bytes, bytes]] = []  # (header block, payload)
    for p in parts:
        if (p.value is None) == (p.content is None):
            raise InvalidMultipart(f"Part '{p.name[:50]}' needs exactly one of value or content")
        disposition = f'Content-Disposition: form-data; name="{_quoted(p.name, "part name")}"'
        lines = []
        if p.content is not None:
            fname = p.filename if p.filename is not None else "file"
            disposition += f'; filename="{_quoted(fname, "filename")}"'
            ctype = p.content_type or "application/octet-stream"
            if _BAD.search(ctype) or not _MEDIA_TYPE.match(ctype) or len(ctype) > MAX_NAME:
                raise InvalidMultipart("Invalid part content type")
            lines.append(f"Content-Type: {ctype}")
            payload = p.content
        else:
            if p.filename is not None or p.content_type is not None:
                raise InvalidMultipart("Text fields cannot have filename or content type")
            payload = (p.value or "").encode()
        head = "\r\n".join([disposition, *lines]).encode() + b"\r\n\r\n"
        chunks.append((head, payload))

    boundary = _fresh_boundary(chunks)
    out = bytearray()
    for head, payload in chunks:
        out += b"--" + boundary + b"\r\n" + head + payload + b"\r\n"
    out += b"--" + boundary + b"--\r\n"
    return f"multipart/form-data; boundary={boundary.decode()}", bytes(out)


def _fresh_boundary(chunks: list[tuple[bytes, bytes]]) -> bytes:
    """A boundary that appears nowhere in the data, as the RFC requires."""
    for _ in range(10):
        candidate = b"----MasonFormBoundary" + secrets.token_hex(16).encode()
        if not any(candidate in head or candidate in payload for head, payload in chunks):
            return candidate
    raise InvalidMultipart("Could not find a safe multipart boundary")
