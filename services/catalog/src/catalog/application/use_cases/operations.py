from catalog.application.ports.outbound.operation_search import (
    OperationPage,
    OperationQuery,
    OperationSearch,
)


class SearchOperations:
    def __init__(self, index: OperationSearch) -> None:
        self._index = index

    def execute(self, query: OperationQuery) -> OperationPage:
        return self._index.search(query)
