"""Organization-scoped, version-controlled configuration for design linting."""

from dataclasses import dataclass
from typing import Any

from catalog.domain.entities.api_version import LintFinding

VALID_RULES = frozenset(
    {
        "operation-summary",
        "operation-id",
        "error-responses",
        "security",
        "pagination",
        "request-example",
    }
)
VALID_SEVERITIES = frozenset({"error", "warning", "info"})


@dataclass(frozen=True)
class RulePolicy:
    enabled: bool | None = None
    severity: str | None = None


@dataclass(frozen=True)
class OrganizationPolicy:
    block_below: int | None = None
    rules: dict[str, RulePolicy] | None = None


@dataclass(frozen=True)
class LintPolicies:
    """Policies keyed by owner team slug; omitted teams use the default policy."""

    default: OrganizationPolicy
    organizations: dict[str, OrganizationPolicy]

    def evaluate(
        self, organization: str, findings: list[LintFinding]
    ) -> tuple[list[LintFinding], int, int | None]:
        organization_policy = self.organizations.get(organization)
        defaults = self.default.rules or {}
        overrides = organization_policy.rules if organization_policy else {}
        block_below = (
            organization_policy.block_below
            if organization_policy is not None and organization_policy.block_below is not None
            else self.default.block_below
        )
        effective: list[LintFinding] = []
        for finding in findings:
            default_rule = defaults.get(finding.rule, RulePolicy(enabled=True))
            override = (overrides or {}).get(finding.rule, RulePolicy())
            enabled = override.enabled if override.enabled is not None else default_rule.enabled
            severity = override.severity or default_rule.severity or finding.severity
            if not enabled:
                continue
            effective.append(
                LintFinding(
                    finding.rule,
                    severity,
                    finding.location,
                    finding.message,
                )
            )
        weights = {"error": 15, "warning": 5, "info": 0}
        lint_score = max(0, 100 - sum(weights[f.severity] for f in effective))
        return effective, lint_score, block_below


def parse_policies(raw: Any) -> LintPolicies:
    """Parse and validate the checked-in YAML policy document."""
    if not isinstance(raw, dict) or raw.get("version") != 1:
        raise ValueError("lint policies must be a mapping with version: 1")

    def parse_policy(value: Any, label: str) -> OrganizationPolicy:
        if not isinstance(value, dict):
            raise ValueError(f"lint policy '{label}' must be a mapping")  # noqa: TRY004 - callers catch ValueError
        threshold = value.get("block_below")
        if threshold is not None and (type(threshold) is not int or not 0 <= threshold <= 100):
            raise ValueError(f"lint policy '{label}' block_below must be an integer from 0 to 100")
        raw_rules = value.get("rules", {})
        if not isinstance(raw_rules, dict):
            raise ValueError(f"lint policy '{label}' rules must be a mapping")  # noqa: TRY004 - callers catch ValueError
        rules: dict[str, RulePolicy] = {}
        for name, config in raw_rules.items():
            if name not in VALID_RULES:
                raise ValueError(f"lint policy '{label}' refers to unknown rule '{name}'")
            if not isinstance(config, dict):
                raise ValueError(f"lint policy '{label}' rule '{name}' must be a mapping")  # noqa: TRY004 - callers catch ValueError
            enabled = config.get("enabled")
            severity = config.get("severity")
            if enabled is not None and type(enabled) is not bool:
                raise ValueError(f"lint policy '{label}' rule '{name}' enabled must be boolean")
            if severity is not None and severity not in VALID_SEVERITIES:
                raise ValueError(
                    f"lint policy '{label}' rule '{name}' severity must be one of "
                    f"{', '.join(sorted(VALID_SEVERITIES))}"
                )
            rules[name] = RulePolicy(enabled=enabled, severity=severity)
        return OrganizationPolicy(block_below=threshold, rules=rules)

    default = parse_policy(raw.get("default", {}), "default")
    raw_orgs = raw.get("organizations", {})
    if not isinstance(raw_orgs, dict):
        raise ValueError("lint policy organizations must be a mapping")  # noqa: TRY004 - callers catch ValueError
    organizations = {str(name): parse_policy(value, str(name)) for name, value in raw_orgs.items()}
    return LintPolicies(default=default, organizations=organizations)
