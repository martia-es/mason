from typing import Protocol

from catalog.domain.entities.example_set import ExampleSet


class ExampleSetRepository(Protocol):
    def list_for_api(self, api_slug: str) -> list[ExampleSet]:
        """Every set of the API, ordered by method, path, environment and name."""
        ...

    def get(self, set_id: str) -> ExampleSet | None: ...

    def put(self, example: ExampleSet) -> None:
        """Insert or replace by id. The API and the environment must exist."""
        ...

    def delete(self, set_id: str) -> bool: ...
