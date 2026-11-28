import pytest

from catalog.domain.entities.api import Api, Lifecycle
from catalog.domain.exceptions import InvalidLifecycleTransition, OwnerRequired


def test_owner_is_required() -> None:
    with pytest.raises(OwnerRequired):
        Api(slug="x", name="X", owner_team_id=" ")


def test_valid_chain() -> None:
    api = Api(slug="x", name="X", owner_team_id="t1")
    for state in (Lifecycle.PUBLISHED, Lifecycle.DEPRECATED, Lifecycle.RETIRED):
        api.transition_to(state)
    assert api.lifecycle is Lifecycle.RETIRED


def test_skipping_states_is_rejected() -> None:
    api = Api(slug="x", name="X", owner_team_id="t1")
    with pytest.raises(InvalidLifecycleTransition):
        api.transition_to(Lifecycle.RETIRED)
