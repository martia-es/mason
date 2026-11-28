from catalog.domain.services.hashing import contract_sha256
from catalog.domain.services.linter import lint, score
from tests.contracts import GOOD, SLOPPY


def test_clean_contract_has_no_findings() -> None:
    assert lint(GOOD) == []
    assert score([]) == 100


def test_sloppy_contract_triggers_expected_rules() -> None:
    findings = lint(SLOPPY)
    rules = {(f.rule, f.location) for f in findings}
    assert ("operation-summary", "GET /things") in rules
    assert ("operation-id", "GET /things") in rules  # List_Things no es camelCase
    assert ("error-responses", "GET /things") in rules
    assert ("pagination", "GET /things") in rules
    assert ("security", "POST /things") in rules
    assert ("request-example", "POST /things") in rules
    assert score(findings) == 100 - 5 * len(findings)


def test_hash_is_stable_regardless_of_key_order() -> None:
    assert contract_sha256({"a": 1, "b": 2}) == contract_sha256({"b": 2, "a": 1})
    assert contract_sha256({"a": 1}) != contract_sha256({"a": 2})
