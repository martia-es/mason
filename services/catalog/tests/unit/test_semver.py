import pytest

from catalog.domain.services.semver import SemVer


def v(text: str) -> SemVer:
    parsed = SemVer.parse(text)
    assert parsed is not None, text
    return parsed


@pytest.mark.parametrize(
    "bad", ["1", "1.0", "v1.0.0", "01.0.0", "1.0.0-", "1.0.0+", "1.0.0.0", "", "a.b.c", "1.0.0-01"]
)
def test_invalid(bad: str) -> None:
    assert SemVer.parse(bad) is None


@pytest.mark.parametrize("ok", ["0.0.0", "1.2.3", "1.0.0-rc.1", "1.0.0-alpha+build.5", "10.20.30"])
def test_valid(ok: str) -> None:
    assert SemVer.parse(ok) is not None


def test_precedence_follows_the_spec_example() -> None:
    order = ["1.0.0-alpha", "1.0.0-alpha.1", "1.0.0-alpha.beta", "1.0.0-beta", "1.0.0-beta.2",
             "1.0.0-beta.11", "1.0.0-rc.1", "1.0.0", "1.0.1", "1.1.0", "2.0.0"]  # fmt: skip
    parsed = [v(x) for x in order]
    shuffled = parsed[::-1]
    assert sorted(shuffled) == parsed


def test_numbers_compare_numerically_not_lexically() -> None:
    assert v("1.10.0") > v("1.9.0")
    assert v("10.0.0") > v("2.0.0")


def test_build_metadata_is_ignored_for_precedence() -> None:
    assert not v("1.0.0+a") < v("1.0.0+b") and not v("1.0.0+b") < v("1.0.0+a")


@pytest.mark.parametrize(
    ("new", "old", "allowed"),
    [
        ("2.0.0", "1.9.9", True),
        ("1.1.0", "1.0.0", False),
        ("1.0.1", "1.0.0", False),
        ("0.2.0", "0.1.0", True),  # 0.x is unstable: a minor may break
        ("0.1.1", "0.1.0", False),
        ("1.0.0", "0.9.0", True),  # leaving 0.x
    ],
)
def test_who_may_break_whom(new: str, old: str, allowed: bool) -> None:
    assert v(new).allows_breaking_over(v(old)) is allowed
