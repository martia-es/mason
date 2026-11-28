import itertools

from catalog.domain.services.redaction import MASK, Redactor, StreamMasker

SECRET = "sk-live-TOPSECRET-123456"
TEXT = f"data: Bearer {SECRET} and again {SECRET}!"
EXPECTED = f"data: Bearer {MASK} and again {MASK}!"


def stream(pieces: list[str], values: list[str]) -> tuple[str, list[str]]:
    masker = StreamMasker(Redactor(values))
    out = [masker.feed(p) for p in pieces]
    out.append(masker.finish())
    return "".join(out), out


def test_mask_longest_first_and_ignores_empty_values() -> None:
    r = Redactor(["abc", "abcdef", ""])
    assert r.mask("x abcdef y abc") == f"x {MASK} y {MASK}"


def test_secret_split_at_every_single_position_is_masked() -> None:
    for i in range(len(TEXT) + 1):
        joined, outputs = stream([TEXT[:i], TEXT[i:]], [SECRET])
        assert joined == EXPECTED, i
        cumulative = ""
        for piece in outputs:  # ni siquiera un trozo del secreto aparece en ningún momento
            cumulative += piece
            assert SECRET[:4] not in cumulative, (i, cumulative)


def test_secret_split_at_every_pair_of_positions_is_masked() -> None:
    for i, j in itertools.combinations(range(len(TEXT) + 1), 2):
        joined, _ = stream([TEXT[:i], TEXT[i:j], TEXT[j:]], [SECRET])
        assert joined == EXPECTED, (i, j)


def test_secret_fed_one_character_at_a_time() -> None:
    joined, outputs = stream(list(TEXT), [SECRET])
    assert joined == EXPECTED
    assert SECRET[:4] not in "".join(outputs)


def test_text_is_not_delayed_unless_it_could_start_a_secret() -> None:
    masker = StreamMasker(Redactor([SECRET]))
    assert masker.feed("hello world ") == "hello world "  # nada retenido
    assert masker.feed("abc sk-li") == "abc "  # "sk-li" podría ser el inicio
    assert masker.feed("ve-TOPSECRET-123456 ok") == f"{MASK} ok"


def test_false_alarm_prefix_is_released_with_the_next_chunk() -> None:
    masker = StreamMasker(Redactor([SECRET]))
    assert masker.feed("sk-li") == ""
    assert masker.feed("ghtning") == "sk-lightning"  # no era el secreto


def test_truncated_tail_that_looks_like_a_secret_is_masked_at_the_end() -> None:
    masker = StreamMasker(Redactor([SECRET]))
    assert masker.feed("value: sk-live-TOP") == "value: "
    assert masker.finish() == MASK  # el corte dejó medio secreto: no se devuelve


def test_short_trailing_prefix_is_kept_so_normal_text_is_not_corrupted() -> None:
    masker = StreamMasker(Redactor([SECRET]))
    assert masker.feed("yes") == "ye"  # la "s" final podría empezar el secreto
    assert masker.finish() == "s"  # < 4 caracteres: se devuelve tal cual


def test_buffered_truncation_masks_a_cut_secret() -> None:
    r = Redactor([SECRET])
    cut = f'{{"x-key": "{SECRET[:10]}'
    assert r.mask(cut) == cut  # sin la opción, el trozo se colaría
    assert r.mask(cut, trailing_partial=True) == '{"x-key": "' + MASK
    assert r.mask("ends in yes", trailing_partial=True) == "ends in yes"


def test_several_secrets_and_encoded_variants() -> None:
    values = ["alpha-secret-1", "alpha%2Dsecret%2D1", "YWxwaGEtc2VjcmV0LTE=", "beta-secret-2"]
    text = "a alpha-secret-1 b alpha%2Dsecret%2D1 c YWxwaGEtc2VjcmV0LTE= d beta-secret-2 e"
    for i in range(len(text) + 1):
        joined, _ = stream([text[:i], text[i:]], values)
        assert joined == f"a {MASK} b {MASK} c {MASK} d {MASK} e", i


def test_overlapping_secrets_are_masked_as_one_block() -> None:
    values = ["abcd1234", "1234efgh"]  # en "abcd1234efgh" se solapan en "1234"
    text = "xx abcd1234efgh yy"
    for i in range(len(text) + 1):
        joined, _ = stream([text[:i], text[i:]], values)
        assert joined == f"xx {MASK} yy", i  # no queda "abcd" ni "efgh"


def test_overlap_of_the_same_secret_with_itself() -> None:
    assert Redactor(["aaaa"]).mask("x aaaaaaa y") == f"x {MASK} y"  # no deja "aaa" suelto


def test_back_to_back_secrets_stay_masked() -> None:
    assert Redactor(["secret-1"]).mask("secret-1secret-1") == MASK + MASK


def test_no_secrets_means_passthrough_without_delay() -> None:
    masker = StreamMasker(Redactor([]))
    assert masker.feed("anything at all") == "anything at all"
    assert masker.finish() == ""
