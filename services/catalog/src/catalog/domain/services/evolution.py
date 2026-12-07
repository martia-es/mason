"""Which version number a set of contract changes calls for (semver)."""

from catalog.domain.services.compat import Change, Severity
from catalog.domain.services.semver import SemVer


def next_version(base: SemVer, changes: list[Change]) -> str:
    """The lowest version above `base` that semver allows for `changes`.

    - breaking: a new major (below 1.0.0 the API is unstable, so a new minor is enough);
    - warning (needs a human decision) or any compatible change: a new minor;
    - nothing the diff can see: a patch.
    """
    severities = {c.severity for c in changes}
    if Severity.BREAKING in severities:
        if base.major == 0:
            return f"0.{base.minor + 1}.0"
        return f"{base.major + 1}.0.0"
    if severities:
        return f"{base.major}.{base.minor + 1}.0"
    return f"{base.major}.{base.minor}.{base.patch + 1}"
