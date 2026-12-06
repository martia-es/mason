import pytest

from catalog.domain.services.workflow_templates import (
    UnresolvedReference,
    lookup,
    references,
    render,
    step_of,
)

CTX = {
    "input": {"n": 7, "name": "Ada", "flag": True},
    "steps": {
        "s1": {
            "status": 201,
            "headers": {"location": "/o/9"},
            "body": {"id": "o-9", "items": [{"sku": "A"}]},
        }
    },
}


def test_a_whole_reference_keeps_its_type() -> None:
    assert render("{{input.n}}", CTX) == 7
    assert render(" {{ steps.s1.status }} ", CTX) == 201
    assert render("{{steps.s1.body.items}}", CTX) == [{"sku": "A"}]


def test_embedded_references_become_text() -> None:
    assert render("order {{steps.s1.body.id}} for {{input.name}}", CTX) == "order o-9 for Ada"
    assert render("{{input.flag}}/{{input.n}}", CTX) == "true/7"


def test_paths_support_indexes_and_headers() -> None:
    assert lookup("steps.s1.body.items[0].sku", CTX) == "A"
    assert lookup("steps.s1.headers.location", CTX) == "/o/9"


def test_it_walks_dicts_and_lists_and_leaves_other_values_alone() -> None:
    value = {"a": ["{{input.n}}", 3, None], "b": {"c": "{{input.name}}"}}
    assert render(value, CTX) == {"a": [7, 3, None], "b": {"c": "Ada"}}


def test_environment_variables_are_left_for_the_proxy() -> None:
    assert render("{{BASE}}/x/{{input.n}}", CTX) == "{{BASE}}/x/7"
    assert render("{{TOKEN}}", CTX) == "{{TOKEN}}"


@pytest.mark.parametrize(
    "path", ["input.missing", "steps.s2.status", "steps.s1.body.items[3]", "steps.s1.body.id.x"]
)
def test_missing_things_are_errors_not_empty_strings(path: str) -> None:
    with pytest.raises(UnresolvedReference):
        render("{{" + path + "}}", CTX)


def test_references_and_step_of() -> None:
    mapping = {
        "body": {"a": "{{steps.s1.body.id}}"},
        "query": {"q": "x{{input.n}}"},
        "k": "{{KEY}}",
    }
    assert sorted(references(mapping)) == ["input.n", "steps.s1.body.id"]
    assert step_of("steps.s1.body.id") == "s1"
    assert step_of("steps.s1[0]") == "s1"
    assert step_of("input.n") is None
