"""Load the checked-in governance policy document during application startup."""

import os
from pathlib import Path
from typing import Any

import yaml

from catalog.domain.services.lint_policy import LintPolicies, parse_policies


def load_lint_policies() -> LintPolicies:
    configured_path = os.getenv("CATALOG_LINT_POLICIES_FILE")
    if configured_path:
        path = Path(configured_path)
    else:
        path = Path.cwd() / "lint-policies.yaml"
        if not path.exists():
            path = Path(__file__).resolve().parents[3] / "lint-policies.yaml"
    try:
        raw: Any = yaml.safe_load(path.read_text(encoding="utf-8"))
    except OSError as e:
        raise RuntimeError(f"Cannot load lint policy file '{path}': {e}") from e
    try:
        return parse_policies(raw)
    except ValueError as e:
        raise RuntimeError(f"Invalid lint policy file '{path}': {e}") from e
