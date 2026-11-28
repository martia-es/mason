from collections.abc import Callable
from types import TracebackType
from typing import Protocol, Self

from catalog.application.ports.outbound.api_repository import ApiRepository
from catalog.application.ports.outbound.api_version_repository import ApiVersionRepository


class UnitOfWork(Protocol):
    """All repository writes inside the `with` block are atomic.

    Nothing is persisted unless `commit()` is called; leaving the block without
    committing (or by exception) discards every change.
    """

    @property
    def apis(self) -> ApiRepository: ...

    @property
    def versions(self) -> ApiVersionRepository: ...

    def __enter__(self) -> Self: ...
    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        tb: TracebackType | None,
    ) -> None: ...
    def commit(self) -> None: ...


UnitOfWorkFactory = Callable[[], UnitOfWork]
