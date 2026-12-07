import pytest

from catalog.domain.services.compat import Change, Severity
from catalog.domain.services.evolution import next_version
from catalog.domain.services.semver import SemVer


def _changes(*severities: Severity) -> list[Change]:
    return [Change("r", s, "GET /x", "m") for s in severities]


@pytest.mark.parametrize(
    ("base", "severities", "expected"),
    [
        ("1.4.2", [], "1.4.3"),
        ("1.4.2", [Severity.NON_BREAKING], "1.5.0"),
        ("1.4.2", [Severity.WARNING], "1.5.0"),
        ("1.4.2", [Severity.NON_BREAKING, Severity.BREAKING], "2.0.0"),
        ("0.3.1", [Severity.BREAKING], "0.4.0"),  # 0.x: a minor may break
        ("0.3.1", [Severity.NON_BREAKING], "0.4.0"),
        ("1.0.0-rc.1", [], "1.0.1"),
    ],
)
def test_next_version_follows_the_most_severe_change(
    base: str, severities: list[Severity], expected: str
) -> None:
    parsed = SemVer.parse(base)
    assert parsed is not None
    assert next_version(parsed, _changes(*severities)) == expected
