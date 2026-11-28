"""Secret masking that also holds back text which might be the start of a secret.

A secret can arrive split across stream chunks, or be cut in half by a size limit; masking only
complete occurrences would leak the pieces. Pure, no I/O.
"""

MASK = "***"
MIN_PARTIAL = (
    4  # a cut-off tail shorter than this is not worth masking (it would corrupt normal text)
)


class Redactor:
    def __init__(self, values: list[str]) -> None:
        self._values = sorted({v for v in values if v}, key=len, reverse=True)  # longest first
        self._bytes_twin: Redactor | None = None

    def mask_bytes(self, data: bytes, trailing_partial: bool = False) -> bytes:
        """Same masking over raw bytes (binary bodies): secrets are matched by their UTF-8 bytes.

        latin-1 maps bytes 1:1 to characters, so the text algorithm can be reused unchanged on a
        twin whose secrets are spelled in latin-1; the mask itself is plain ASCII.
        """
        if self._bytes_twin is None:
            self._bytes_twin = Redactor([v.encode("utf-8").decode("latin-1") for v in self._values])
        return self._bytes_twin.mask(data.decode("latin-1"), trailing_partial).encode("latin-1")

    def spans(self, text: str) -> list[tuple[int, int]]:
        """Disjoint [begin, end) ranges covering every occurrence; overlapping ones are merged."""
        found: list[tuple[int, int]] = []
        for v in self._values:
            start = text.find(v)
            while start != -1:
                found.append((start, start + len(v)))
                start = text.find(v, start + 1)  # +1: also catches overlaps of the same secret
        found.sort()
        merged: list[tuple[int, int]] = []
        for begin, end in found:
            if merged and begin < merged[-1][1]:
                merged[-1] = (merged[-1][0], max(merged[-1][1], end))
            else:
                merged.append((begin, end))
        return merged

    def mask(self, text: str, trailing_partial: bool = False) -> str:
        pieces: list[str] = []
        pos = 0
        for begin, end in self.spans(text):
            pieces.append(text[pos:begin])
            pieces.append(MASK)
            pos = end
        pieces.append(text[pos:])
        masked = "".join(pieces)
        return self.mask_trailing_partial(masked) if trailing_partial else masked

    def held_suffix(self, text: str) -> int:
        """Length of the longest suffix of `text` that is a proper prefix of some secret."""
        best = 0
        for v in self._values:
            for k in range(min(len(v) - 1, len(text)), best, -1):
                if text.endswith(v[:k]):
                    best = k
                    break
        return best

    def mask_trailing_partial(self, text: str) -> str:
        k = self.held_suffix(text)
        return text[:-k] + MASK if k >= MIN_PARTIAL else text


class StreamMasker:
    """Feed text pieces in order; returns what is safe to emit now. `finish()` returns the rest.

    The held-back text is kept RAW (unmasked): masking a secret that ends at the cut would erase
    the characters needed to recognise a second secret that overlaps it. Only the emitted prefix
    is masked, and the cut never falls inside an occurrence.
    """

    def __init__(self, redactor: Redactor) -> None:
        self._redactor = redactor
        self._held = ""

    def feed(self, text: str) -> str:
        buf = self._held + text
        cut = len(buf) - self._redactor.held_suffix(buf)  # tail that may start a secret
        for begin, end in self._redactor.spans(buf):
            if begin < cut < end:  # never cut through a secret
                cut = begin
                break
        self._held = buf[cut:]
        return self._redactor.mask(buf[:cut])

    def finish(self) -> str:
        out = self._redactor.mask(self._held, trailing_partial=True)
        self._held = ""
        return out
