from fastapi import APIRouter, Request

from catalog.adapters.inbound.http.dependencies import use_cases as _c
from catalog.adapters.inbound.http.schemas import (
    LintPoliciesResponse,
    LintPolicyResponse,
    RulePolicyResponse,
)
from catalog.domain.services.lint_policy import OrganizationPolicy

router = APIRouter(tags=["governance"])


def _out(p: OrganizationPolicy) -> LintPolicyResponse:
    return LintPolicyResponse(
        block_below=p.block_below,
        rules={
            name: RulePolicyResponse(enabled=r.enabled, severity=r.severity)  # type: ignore[arg-type]
            for name, r in (p.rules or {}).items()
        },
    )


@router.get("/lint-policies", response_model=LintPoliciesResponse)
def lint_policies(request: Request) -> LintPoliciesResponse:
    """The policies in force. To change them, edit the versioned YAML and redeploy."""
    policies = _c(request).lint_policies
    return LintPoliciesResponse(
        default=_out(policies.default),
        organizations={k: _out(v) for k, v in policies.organizations.items()},
    )
